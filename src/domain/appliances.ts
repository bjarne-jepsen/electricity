import type { Device, PriceSlot, ShiftRecommendation } from './types';
import { evaluateShiftableDevice } from './convolution/scheduler';
import { tierForPrice, type PriceTier } from './horizon';
import { HOUR_MS, formatLocalTime, getCopenhagenParts } from './pricing/time';

export interface PowerNow {
  watts: number;
  /** True when the device is in actual use, not just on standby */
  isOn: boolean;
}

/**
 * Estimates what a device draws right now from its usual hours. Shiftable devices count
 * as standby only, because nothing tells us whether a cycle is running.
 */
export function estimatePowerNow(device: Device, nowUtcMs: number): PowerNow {
  if (device.category === 'baseload') return { watts: device.averageWatts, isOn: true };
  if (device.category === 'shiftable') return { watts: device.standbyWatts ?? 0, isOn: false };

  const hours = Math.min(24, Math.max(0, device.typicalHoursPerDay));
  let isOn = hours === 24;
  if (!isOn && device.typicalStartHourLocal !== undefined) {
    const { hour, minute } = getCopenhagenParts(nowUtcMs);
    const hoursSinceStart = (hour + minute / 60 - device.typicalStartHourLocal + 24) % 24;
    isOn = hoursSinceStart < hours;
  }
  return { watts: isOn ? device.activeWatts : device.standbyWatts, isOn };
}

/** Below this, waiting for the cheapest time is not worth the trouble */
const WORTH_WAITING_FOR_DKK = 0.4;

export function canStartNow(rec: ShiftRecommendation): boolean {
  return rec.potentialSavingDkk < WORTH_WAITING_FOR_DKK;
}

/** The start time to suggest: now, unless there is a real saving in waiting */
export function suggestedStartMs(rec: ShiftRecommendation): number {
  return canStartNow(rec) ? rec.startOptions[0].startUtcMs : rec.cheapestWindowStartUtcMs;
}

export interface ShiftPlan {
  /** Largest saving first */
  planned: ShiftRecommendation[];
  /** Names of devices without enough known prices for a full run */
  unplannable: string[];
}

/** When to start each active device that can wait, within the next 24 hours */
export function planShiftables(devices: Device[], slots: PriceSlot[], nowUtcMs: number): ShiftPlan {
  const plan: ShiftPlan = { planned: [], unplannable: [] };
  for (const device of devices) {
    if (!device.enabled || device.category !== 'shiftable') continue;
    const rec = evaluateShiftableDevice(device, slots, nowUtcMs, 24);
    if (rec) plan.planned.push(rec);
    else plan.unplannable.push(device.name);
  }
  plan.planned.sort((a, b) => b.potentialSavingDkk - a.potentialSavingDkk);
  return plan;
}

/** "Start bare nu" or "Vent til 02:00". Says "i morgen" when the clock time alone could be misread. */
export function describeStart(rec: ShiftRecommendation, nowUtcMs: number): string {
  if (canStartNow(rec)) return 'Start bare nu';
  const startMs = rec.cheapestWindowStartUtcMs;
  const start = getCopenhagenParts(startMs);
  const isTomorrow = start.localDate !== getCopenhagenParts(nowUtcMs).localDate;
  // The coming night needs no "i morgen", but the night after it does
  const isComingNight = start.hour < 6 && startMs - nowUtcMs < 18 * HOUR_MS;
  return `Vent til ${isTomorrow && !isComingNight ? 'i morgen ' : ''}${formatLocalTime(startMs)}`;
}

export interface TilePriceTiers {
  now: PriceTier;
  /** Same as now, unless waiting brings the price down to a lower level */
  cheapest: PriceTier;
}

/** Price level of a run, from its average price per kWh, so it can be compared with the price curve */
export function runTier(costDkk: number, cycleKwh: number): PriceTier {
  return tierForPrice(cycleKwh > 0 ? costDkk / cycleKwh : 0);
}

/**
 * The price levels behind a device's tile. A shiftable device goes from starting now to its
 * cheapest time. Other devices only have a level while they are normally in use.
 */
export function tilePriceTiers(
  device: Device,
  rec: ShiftRecommendation | undefined,
  priceNow: number | null,
  nowUtcMs: number,
): TilePriceTiers | null {
  if (priceNow === null) return null;
  if (device.category === 'shiftable') {
    if (!rec) return null;
    return {
      now: runTier(rec.runNowCostDkk, rec.cycleKwh),
      cheapest: runTier(rec.cheapestWindowCostDkk, rec.cycleKwh),
    };
  }
  if (!estimatePowerNow(device, nowUtcMs).isOn) return null;
  const now = tierForPrice(priceNow);
  return { now, cheapest: now };
}

export interface TileInput {
  id: string;
  cost: number;
}

export interface Tile {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BentoLayout {
  height: number;
  tiles: Tile[];
}

/** Tiles never get smaller than this share, so cheap devices can still be read and tapped */
const MIN_TILE_SHARE = 0.08;
const MIN_ROW_HEIGHT = 100;
const MIN_TILE_WIDTH = 104;
const IDEAL_TILE_RATIO = 1.35;
const MAX_GROWTH = 1.7;

/**
 * Divides a bento grid into rows and tiles, where a tile's area follows the device's cost.
 * Tiles keep the order they come in: left to right, top row first.
 */
export function layoutBento(inputs: TileInput[], width: number, baseHeight: number): BentoLayout {
  const n = inputs.length;
  if (n === 0 || width <= 0) return { height: baseHeight, tiles: [] };

  const costSum = inputs.reduce((sum, r) => sum + Math.max(0, r.cost), 0);
  const weights = inputs.map((r) => (costSum > 0 ? Math.max(r.cost / costSum, MIN_TILE_SHARE) : 1));
  const weightSum = weights.reduce((a, b) => a + b, 0);

  const buildRows = (splits: number) => {
    const rows: { first: number; last: number; weight: number }[] = [];
    let first = 0;
    for (let i = 0; i < n; i++) {
      const endsHere = i === n - 1 || (splits & (1 << i)) !== 0;
      if (!endsHere) continue;
      const weight = weights.slice(first, i + 1).reduce((a, b) => a + b, 0);
      rows.push({ first, last: i, weight });
      first = i + 1;
    }
    return rows;
  };

  // The grid grows taller when its lowest row would otherwise be too low to read
  const heightFor = (rows: { weight: number }[]) => {
    const lowestRow = Math.min(...rows.map((f) => (f.weight / weightSum) * baseHeight));
    return baseHeight * Math.min(MAX_GROWTH, Math.max(1, MIN_ROW_HEIGHT / lowestRow));
  };

  // There are few tiles, so every way of splitting them into rows can be tried
  let best = buildRows(0);
  let bestScore = Infinity;
  for (let splits = 0; splits < 1 << (n - 1); splits++) {
    const rows = buildRows(splits);
    const gridHeight = heightFor(rows);
    let score = (gridHeight / baseHeight - 1) * n;
    for (const row of rows) {
      const rowHeight = (row.weight / weightSum) * gridHeight;
      score += Math.max(0, MIN_ROW_HEIGHT - rowHeight) / 5;
      for (let i = row.first; i <= row.last; i++) {
        const tileWidth = (weights[i] / row.weight) * width;
        score += Math.abs(Math.log(tileWidth / rowHeight / IDEAL_TILE_RATIO));
        score += Math.max(0, MIN_TILE_WIDTH - tileWidth) / 5;
      }
    }
    if (score < bestScore) {
      bestScore = score;
      best = rows;
    }
  }

  const height = heightFor(best);

  const tiles: Tile[] = [];
  let y = 0;
  for (const row of best) {
    const rowHeight = (row.weight / weightSum) * height;
    let x = 0;
    for (let i = row.first; i <= row.last; i++) {
      const tileWidth = (weights[i] / row.weight) * width;
      tiles.push({ id: inputs[i].id, x, y, width: tileWidth, height: rowHeight });
      x += tileWidth;
    }
    y += rowHeight;
  }
  return { height, tiles };
}
