import type { Device, ShiftRecommendation } from './types';
import { getCopenhagenParts } from './pricing/time';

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

export interface RoomInput {
  id: string;
  cost: number;
}

export interface Room {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HouseLayout {
  height: number;
  rooms: Room[];
}

/** Rooms never get smaller than this share, so cheap devices can still be read and tapped */
const MIN_ROOM_SHARE = 0.08;
const MIN_FLOOR_HEIGHT = 92;
const MIN_ROOM_WIDTH = 104;
const IDEAL_ROOM_RATIO = 1.35;
const MAX_GROWTH = 1.7;

/**
 * Divides a house into floors and rooms, where a room's area follows the device's cost.
 * Rooms keep the order they come in: left to right, top floor first.
 */
export function layoutHouse(inputs: RoomInput[], width: number, baseHeight: number): HouseLayout {
  const n = inputs.length;
  if (n === 0 || width <= 0) return { height: baseHeight, rooms: [] };

  const costSum = inputs.reduce((sum, r) => sum + Math.max(0, r.cost), 0);
  const weights = inputs.map((r) => (costSum > 0 ? Math.max(r.cost / costSum, MIN_ROOM_SHARE) : 1));
  const weightSum = weights.reduce((a, b) => a + b, 0);

  const buildFloors = (splits: number) => {
    const floors: { first: number; last: number; weight: number }[] = [];
    let first = 0;
    for (let i = 0; i < n; i++) {
      const endsHere = i === n - 1 || (splits & (1 << i)) !== 0;
      if (!endsHere) continue;
      const weight = weights.slice(first, i + 1).reduce((a, b) => a + b, 0);
      floors.push({ first, last: i, weight });
      first = i + 1;
    }
    return floors;
  };

  // The house grows taller when its lowest floor would otherwise be too low to read
  const heightFor = (floors: { weight: number }[]) => {
    const lowestFloor = Math.min(...floors.map((f) => (f.weight / weightSum) * baseHeight));
    return baseHeight * Math.min(MAX_GROWTH, Math.max(1, MIN_FLOOR_HEIGHT / lowestFloor));
  };

  // A house has few rooms, so every way of splitting them into floors can be tried
  let best = buildFloors(0);
  let bestScore = Infinity;
  for (let splits = 0; splits < 1 << (n - 1); splits++) {
    const floors = buildFloors(splits);
    const houseHeight = heightFor(floors);
    let score = (houseHeight / baseHeight - 1) * n;
    for (const floor of floors) {
      const floorHeight = (floor.weight / weightSum) * houseHeight;
      score += Math.max(0, MIN_FLOOR_HEIGHT - floorHeight) / 5;
      for (let i = floor.first; i <= floor.last; i++) {
        const roomWidth = (weights[i] / floor.weight) * width;
        score += Math.abs(Math.log(roomWidth / floorHeight / IDEAL_ROOM_RATIO));
        score += Math.max(0, MIN_ROOM_WIDTH - roomWidth) / 5;
      }
    }
    if (score < bestScore) {
      bestScore = score;
      best = floors;
    }
  }

  const height = heightFor(best);

  const rooms: Room[] = [];
  let y = 0;
  for (const floor of best) {
    const floorHeight = (floor.weight / weightSum) * height;
    let x = 0;
    for (let i = floor.first; i <= floor.last; i++) {
      const roomWidth = (weights[i] / floor.weight) * width;
      rooms.push({ id: inputs[i].id, x, y, width: roomWidth, height: floorHeight });
      x += roomWidth;
    }
    y += floorHeight;
  }
  return { height, rooms };
}
