import type {
  Device,
  DevicePeriodEstimate,
  PeriodCostSummary,
  PriceSlot,
  ShiftRecommendation,
  ShiftStartOption,
  ShiftableCycleDevice,
} from '../types';
import { getCycleTotalKwh } from '../devices/profiles';
import { FIFTEEN_MIN_MS, floorTo15MinUtc, getCopenhagenParts } from '../pricing/time';

/**
 * Convolves a shiftable device's 15-min kWh load profile across all valid start slots
 * from `nowUtcMs` up to `horizonHours` ahead, optionally constrained by `mustFinishByUtcMs`.
 */
export function evaluateShiftableDevice(
  device: ShiftableCycleDevice,
  slots: PriceSlot[],
  nowUtcMs: number,
  horizonHours = 24,
  mustFinishByUtcMs?: number,
): ShiftRecommendation | null {
  const profile = device.profileKwhPer15Min;
  if (profile.length === 0 || slots.length === 0) return null;

  const slotMap = new Map<number, PriceSlot>();
  for (const s of slots) {
    slotMap.set(s.slotStartUtcMs, s);
  }

  const startAnchor = floorTo15MinUtc(nowUtcMs);
  const durationMs = profile.length * FIFTEEN_MIN_MS;
  let maxStart = startAnchor + horizonHours * 4 * FIFTEEN_MIN_MS;
  if (mustFinishByUtcMs !== undefined) {
    maxStart = Math.min(maxStart, mustFinishByUtcMs - durationMs);
  }
  if (maxStart < startAnchor) return null;

  const startOptions: ShiftStartOption[] = [];

  for (let startUtc = startAnchor; startUtc <= maxStart; startUtc += FIFTEEN_MIN_MS) {
    let totalCost = 0;
    let complete = true;

    for (let i = 0; i < profile.length; i++) {
      const slot = slotMap.get(startUtc + i * FIFTEEN_MIN_MS);
      if (!slot) {
        complete = false;
        break;
      }
      totalCost += profile[i] * slot.totalInclVatDkkPerKwh;
    }

    if (complete) {
      startOptions.push({ startUtcMs: startUtc, totalCostDkk: totalCost });
    }
  }

  if (startOptions.length === 0) return null;

  const runNow = startOptions[0];
  let cheapest = startOptions[0];
  for (const opt of startOptions) {
    if (opt.totalCostDkk < cheapest.totalCostDkk) {
      cheapest = opt;
    }
  }

  const potentialSavingDkk = Math.max(0, runNow.totalCostDkk - cheapest.totalCostDkk);
  const savingPercent =
    runNow.totalCostDkk > 0 ? (potentialSavingDkk / runNow.totalCostDkk) * 100 : 0;

  return {
    deviceId: device.id,
    deviceName: device.name,
    cycleKwh: getCycleTotalKwh(profile),
    durationMinutes: profile.length * 15,
    evaluatedAtUtcMs: startAnchor,
    runNowCostDkk: runNow.totalCostDkk,
    cheapestWindowStartUtcMs: cheapest.startUtcMs,
    cheapestWindowCostDkk: cheapest.totalCostDkk,
    potentialSavingDkk,
    savingPercent,
    startOptions,
  };
}

/**
 * Computes average cycle cost across all valid start times per day vs. cheapest daily start window,
 * using exact load-curve convolution over the supplied price slots.
 */
function computeShiftableDailyCycleCosts(
  device: ShiftableCycleDevice,
  slots: PriceSlot[],
): { avgCycleCostDkk: number; cheapestCycleCostDkk: number } | null {
  const profile = device.profileKwhPer15Min;
  if (profile.length === 0 || slots.length < profile.length) return null;

  const slotMap = new Map<number, PriceSlot>();
  const slotsByLocalDay = new Map<string, PriceSlot[]>();
  for (const s of slots) {
    slotMap.set(s.slotStartUtcMs, s);
    const { localDate } = getCopenhagenParts(s.slotStartUtcMs);
    const arr = slotsByLocalDay.get(localDate) ?? [];
    arr.push(s);
    slotsByLocalDay.set(localDate, arr);
  }

  // Helper to evaluate avg & min cycle cost over a given list of candidate start slots
  const evalWindow = (candidateStarts: PriceSlot[]) => {
    let costSum = 0;
    let costCount = 0;
    let minCost = Infinity;

    for (const startSlot of candidateStarts) {
      let cycleCost = 0;
      let complete = true;
      for (let i = 0; i < profile.length; i++) {
        const s = slotMap.get(startSlot.slotStartUtcMs + i * FIFTEEN_MIN_MS);
        if (!s) {
          complete = false;
          break;
        }
        cycleCost += profile[i] * s.totalInclVatDkkPerKwh;
      }
      if (complete) {
        costSum += cycleCost;
        costCount++;
        if (cycleCost < minCost) minCost = cycleCost;
      }
    }

    if (costCount === 0 || !Number.isFinite(minCost)) return null;
    return { avg: costSum / costCount, min: minCost };
  };

  // Single rolling ~24h window (e.g. "1 dag" crossing midnight): evaluate as one continuous window
  if (slots.length <= 104) {
    const res = evalWindow(slots);
    return res ? { avgCycleCostDkk: res.avg, cheapestCycleCostDkk: res.min } : null;
  }

  let dayAvgSum = 0;
  let dayMinSum = 0;
  let validDays = 0;

  for (const daySlots of slotsByLocalDay.values()) {
    // Only evaluate days with enough slots for meaningful daily optimization (>= 18h)
    if (daySlots.length < 72) continue;
    const res = evalWindow(daySlots);
    if (res) {
      dayAvgSum += res.avg;
      dayMinSum += res.min;
      validDays++;
    }
  }

  if (validDays === 0) {
    const fallback = evalWindow(slots);
    return fallback ? { avgCycleCostDkk: fallback.avg, cheapestCycleCostDkk: fallback.min } : null;
  }
  return {
    avgCycleCostDkk: dayAvgSum / validDays,
    cheapestCycleCostDkk: dayMinSum / validDays,
  };
}

/**
 * Estimates device consumption and cost over a given number of days based on observed price slots.
 * - Baseload: priced at the period average.
 * - Behavioral: priced at the average price for their configured local usage hours.
 * - Shiftable: priced with exact daily convolution for both baseline (average start) and smart timing (cheapest daily window).
 */
export function calculatePeriodCost(
  devices: Device[],
  slots: PriceSlot[],
  days: number,
): PeriodCostSummary {
  const avgPriceAllSlots =
    slots.length > 0
      ? slots.reduce((acc, s) => acc + s.totalInclVatDkkPerKwh, 0) / slots.length
      : 0;

  // Average price per local hour (0..23) for behavioral devices
  const hourBuckets: number[][] = Array.from({ length: 24 }, () => []);
  const observedLocalDays = new Set<string>();
  for (const s of slots) {
    const { hour, localDate } = getCopenhagenParts(s.slotStartUtcMs);
    hourBuckets[hour].push(s.totalInclVatDkkPerKwh);
    observedLocalDays.add(localDate);
  }
  const avgPriceByHour = hourBuckets.map((b) =>
    b.length > 0 ? b.reduce((a, v) => a + v, 0) / b.length : avgPriceAllSlots,
  );

  const byDevice: DevicePeriodEstimate[] = [];
  let totalKwh = 0;
  let totalCost = 0;
  let optimizedTotalCost = 0;

  for (const d of devices) {
    if (!d.enabled) continue;

    let kwh = 0;
    let cost = 0;
    let optimizedCost = 0;

    if (d.category === 'baseload') {
      kwh = (d.averageWatts / 1000) * 24 * days;
      cost = kwh * avgPriceAllSlots;
      optimizedCost = cost;
    } else if (d.category === 'shiftable') {
      const cycleKwh = getCycleTotalKwh(d.profileKwhPer15Min);
      const cyclesInPeriod = (d.cyclesPerWeek / 7) * days;
      const activeKwh = cycleKwh * cyclesInPeriod;
      const standbyKwh = ((d.standbyWatts ?? 0) / 1000) * 24 * days;
      const standbyCost = standbyKwh * avgPriceAllSlots;
      kwh = activeKwh + standbyKwh;

      const dailyCycles = computeShiftableDailyCycleCosts(d, slots);
      if (dailyCycles) {
        cost = dailyCycles.avgCycleCostDkk * cyclesInPeriod + standbyCost;
        optimizedCost = dailyCycles.cheapestCycleCostDkk * cyclesInPeriod + standbyCost;
      } else {
        cost = kwh * avgPriceAllSlots;
        optimizedCost = cost;
      }
    } else if (d.category === 'behavioral') {
      const activeHours = Math.min(24, Math.max(0, d.typicalHoursPerDay));
      const standbyHours = 24 - activeHours;
      const activeKwh = (d.activeWatts / 1000) * activeHours * days;
      const standbyKwh = (d.standbyWatts / 1000) * standbyHours * days;

      let activeUnitPrice = avgPriceAllSlots;
      if (d.typicalStartHourLocal !== undefined && activeHours > 0) {
        const wholeHours = Math.max(1, Math.ceil(activeHours));
        let sum = 0;
        for (let h = 0; h < wholeHours; h++) {
          sum += avgPriceByHour[(d.typicalStartHourLocal + h) % 24];
        }
        activeUnitPrice = sum / wholeHours;
      }

      kwh = activeKwh + standbyKwh;
      cost = activeKwh * activeUnitPrice + standbyKwh * avgPriceAllSlots;
      optimizedCost = cost;
    }

    const smartSaving = Math.max(0, cost - optimizedCost);
    totalKwh += kwh;
    totalCost += cost;
    optimizedTotalCost += optimizedCost;

    byDevice.push({
      deviceId: d.id,
      deviceName: d.name,
      category: d.category,
      estimatedKwh: kwh,
      estimatedCostInclVatDkk: cost,
      optimizedCostInclVatDkk: optimizedCost,
      smartSavingDkk: smartSaving,
    });
  }

  byDevice.sort((a, b) => b.estimatedCostInclVatDkk - a.estimatedCostInclVatDkk);

  return {
    days,
    basisDaysObserved: observedLocalDays.size,
    totalKwh,
    totalCostInclVatDkk: totalCost,
    optimizedTotalCostInclVatDkk: optimizedTotalCost,
    smartTimingSavingDkk: Math.max(0, totalCost - optimizedTotalCost),
    averagePriceInclVatDkkPerKwh: totalKwh > 0 ? totalCost / totalKwh : avgPriceAllSlots,
    byDevice,
  };
}
