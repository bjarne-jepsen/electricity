import type { Device, MeterReading, PriceSlot, ReconciliationReport } from '../types';
import { getCycleTotalKwh } from '../devices/profiles';
import {
  FIFTEEN_MIN_MS,
  HOUR_MS,
  copenhagenWallClockToUtcMs,
  getCopenhagenParts,
} from '../pricing/time';

function parseDanishNumber(raw: string): number {
  const cleaned = raw.trim().replace(/^"|"$/g, '').replace(/\s/g, '').replace(',', '.');
  return Number(cleaned);
}

/**
 * Parses timestamps from Eloverblik CSV exports:
 * - "01-11-2026 00:00:00" (dd-MM-yyyy HH:mm:ss in Europe/Copenhagen)
 * - "2026-11-01 00:00:00" (yyyy-MM-dd HH:mm:ss in Europe/Copenhagen)
 * - "2026-11-01T00:00:00Z" (ISO UTC)
 */
function parseEloverblikTimestamp(raw: string): number | null {
  const s = raw.trim().replace(/^"|"$/g, '');
  if (!s) return null;

  // ISO with explicit timezone
  if (/^\d{4}-\d{2}-\d{2}T.*([zZ]|[+-]\d{2}:\d{2})$/.test(s)) {
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : null;
  }

  // dd-MM-yyyy HH:mm(:ss)
  const dkMatch = s.match(/^(\d{2})-(\d{2})-(\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (dkMatch) {
    const [, dd, mm, yyyy, hh, min] = dkMatch;
    return copenhagenWallClockToUtcMs(
      Number(yyyy),
      Number(mm),
      Number(dd),
      Number(hh),
      Number(min),
    );
  }

  // yyyy-MM-dd HH:mm(:ss)
  const isoLocalMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (isoLocalMatch) {
    const [, yyyy, mm, dd, hh, min] = isoLocalMatch;
    return copenhagenWallClockToUtcMs(
      Number(yyyy),
      Number(mm),
      Number(dd),
      Number(hh),
      Number(min),
    );
  }

  return null;
}

/**
 * Parses raw CSV exported from Eloverblik.dk (supports both PT1H and PT15M, semicolon or comma delimited).
 */
export function parseEloverblikCsv(csvText: string): MeterReading[] {
  const lines = csvText
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) return [];

  const delimiter = lines[0].includes(';') ? ';' : ',';
  const headerCols = lines[0].split(delimiter).map((c) => c.trim().replace(/^"|"$/g, '').toLowerCase());

  const fromIdx = headerCols.findIndex((h) => /fra|start|from|dato|tid/.test(h));
  // "to" must start a word, otherwise it also matches "fra_dato"
  const toIdx = headerCols.findIndex((h) => /til|slut|end|(^|[^a-z])to/.test(h));
  const kwhIdx = headerCols.findIndex((h) => /mængde|kwh|forbrug|quantity|value/.test(h));

  const startCol = fromIdx >= 0 ? fromIdx : 0;
  const endCol = toIdx >= 0 ? toIdx : 1;
  const valCol = kwhIdx >= 0 ? kwhIdx : 2;

  const readings: MeterReading[] = [];

  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(delimiter);
    if (cols.length <= Math.max(startCol, valCol)) continue;

    const startMs = parseEloverblikTimestamp(cols[startCol]);
    const kwh = parseDanishNumber(cols[valCol]);
    if (startMs === null || !Number.isFinite(kwh)) continue;

    let durationMinutes: 15 | 60 = 60;
    if (cols[endCol]) {
      const endMs = parseEloverblikTimestamp(cols[endCol]);
      if (endMs !== null) {
        const diffMin = Math.round((endMs - startMs) / 60000);
        if (diffMin === 15) durationMinutes = 15;
      }
    }

    readings.push({
      intervalStartUtcMs: startMs,
      durationMinutes,
      kwh,
    });
  }

  return readings.sort((a, b) => a.intervalStartUtcMs - b.intervalStartUtcMs);
}

/**
 * Reconciles real Eloverblik meter readings against the tariff engine and modeled devices.
 */
export function reconcileMeterData(
  readings: MeterReading[],
  priceSlots: PriceSlot[],
  devices: Device[],
): ReconciliationReport {
  const slotMap = new Map<number, PriceSlot>();
  for (const s of priceSlots) {
    slotMap.set(s.slotStartUtcMs, s);
  }

  let actualTotalKwh = 0;
  let matchedIntervals = 0;
  let unmatchedIntervals = 0;

  let spotCost = 0;
  let gridCost = 0;
  let energinetCost = 0;
  let taxCost = 0;
  let markupCost = 0;
  let vatCost = 0;

  let nightKwh = 0;
  let nightHours = 0;

  for (const r of readings) {
    actualTotalKwh += r.kwh;

    const local = getCopenhagenParts(r.intervalStartUtcMs);
    if (local.hour >= 2 && local.hour < 5) {
      nightKwh += r.kwh;
      nightHours += r.durationMinutes / 60;
    }

    if (r.durationMinutes === 15) {
      const slot = slotMap.get(r.intervalStartUtcMs);
      if (!slot) {
        unmatchedIntervals++;
        continue;
      }
      matchedIntervals++;
      spotCost += r.kwh * slot.spotDkkPerKwh;
      gridCost += r.kwh * slot.gridTariffDkkPerKwh;
      energinetCost += r.kwh * (slot.systemTariffDkkPerKwh + slot.transmissionTariffDkkPerKwh);
      taxCost += r.kwh * slot.electricityTaxDkkPerKwh;
      markupCost += r.kwh * slot.supplierMarkupDkkPerKwh;
      vatCost += r.kwh * slot.totalExclVatDkkPerKwh * slot.vatRate;
    } else {
      // 60-minute reading: distribute evenly across its 4 constituent 15-min slots
      const quarterSlots: PriceSlot[] = [];
      for (let q = 0; q < 4; q++) {
        const s = slotMap.get(r.intervalStartUtcMs + q * FIFTEEN_MIN_MS);
        if (s) quarterSlots.push(s);
      }
      if (quarterSlots.length === 0) {
        unmatchedIntervals++;
        continue;
      }
      matchedIntervals++;
      const kwhPerSub = r.kwh / quarterSlots.length;
      for (const slot of quarterSlots) {
        spotCost += kwhPerSub * slot.spotDkkPerKwh;
        gridCost += kwhPerSub * slot.gridTariffDkkPerKwh;
        energinetCost += kwhPerSub * (slot.systemTariffDkkPerKwh + slot.transmissionTariffDkkPerKwh);
        taxCost += kwhPerSub * slot.electricityTaxDkkPerKwh;
        markupCost += kwhPerSub * slot.supplierMarkupDkkPerKwh;
        vatCost += kwhPerSub * slot.totalExclVatDkkPerKwh * slot.vatRate;
      }
    }
  }

  const fromUtcMs = readings.length > 0 ? readings[0].intervalStartUtcMs : 0;
  const last = readings[readings.length - 1];
  const toUtcMs = last ? last.intervalStartUtcMs + last.durationMinutes * 60000 : 0;
  const totalDays = readings.length > 0 ? Math.max(1 / 24, (toUtcMs - fromUtcMs) / (24 * HOUR_MS)) : 0;

  let modeledTotalKwh = 0;
  let nightModeledBaseloadWatts = 0;

  for (const d of devices) {
    if (!d.enabled) continue;
    if (d.category === 'baseload') {
      modeledTotalKwh += (d.averageWatts / 1000) * 24 * totalDays;
      nightModeledBaseloadWatts += d.averageWatts;
    } else if (d.category === 'shiftable') {
      const cycleKwh = getCycleTotalKwh(d.profileKwhPer15Min);
      modeledTotalKwh += cycleKwh * (d.cyclesPerWeek / 7) * totalDays;
      modeledTotalKwh += ((d.standbyWatts ?? 0) / 1000) * 24 * totalDays;
      nightModeledBaseloadWatts += d.standbyWatts ?? 0;
    } else if (d.category === 'behavioral') {
      const activeH = Math.min(24, Math.max(0, d.typicalHoursPerDay));
      modeledTotalKwh += ((d.activeWatts / 1000) * activeH + (d.standbyWatts / 1000) * (24 - activeH)) * totalDays;
      nightModeledBaseloadWatts += d.standbyWatts;
    }
  }

  const calculatedVariableCostInclVatDkk =
    spotCost + gridCost + energinetCost + taxCost + markupCost + vatCost;

  return {
    fromUtcMs,
    toUtcMs,
    matchedIntervals,
    unmatchedIntervals,
    actualTotalKwh,
    modeledTotalKwh,
    residualKwh: actualTotalKwh - modeledTotalKwh,
    nightActualAvgWatts: nightHours > 0 ? (nightKwh / nightHours) * 1000 : 0,
    nightModeledBaseloadWatts,
    calculatedVariableCostInclVatDkk,
    costBreakdownDkk: {
      spot: spotCost,
      gridTariff: gridCost,
      energinetTariffs: energinetCost,
      electricityTax: taxCost,
      supplierMarkup: markupCost,
      vat: vatCost,
    },
  };
}
