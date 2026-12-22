import { describe, expect, test } from 'bun:test';
import type { Device, ShiftRecommendation } from '../types';
import { inferApplianceKind } from '../devices/kind';
import { estimatePowerNow, layoutHouse, suggestedStartMs } from '../house';
import { copenhagenWallClockToUtcMs } from '../pricing/time';

const at = (hour: number, minute = 0) => copenhagenWallClockToUtcMs(2026, 12, 22, hour, minute);

function behavioral(startHour: number | undefined, hours: number): Device {
  return {
    id: 'tv',
    name: 'TV',
    category: 'behavioral',
    enabled: true,
    activeWatts: 100,
    standbyWatts: 2,
    typicalHoursPerDay: hours,
    typicalStartHourLocal: startHour,
  };
}

describe('estimatePowerNow', () => {
  test('follows the usual hours, in Danish time', () => {
    const tv = behavioral(19, 2.5);
    expect(estimatePowerNow(tv, at(18, 59))).toEqual({ watts: 2, isOn: false });
    expect(estimatePowerNow(tv, at(19))).toEqual({ watts: 100, isOn: true });
    expect(estimatePowerNow(tv, at(21, 29)).isOn).toBe(true);
    expect(estimatePowerNow(tv, at(21, 30)).isOn).toBe(false);
  });

  test('handles hours that cross midnight', () => {
    const tv = behavioral(23, 3);
    expect(estimatePowerNow(tv, at(1, 45)).isOn).toBe(true);
    expect(estimatePowerNow(tv, at(2)).isOn).toBe(false);
  });

  test('counts a device without a usual start time as standby', () => {
    expect(estimatePowerNow(behavioral(undefined, 3), at(20))).toEqual({ watts: 2, isOn: false });
  });

  test('never claims that a shiftable device is running', () => {
    const washer: Device = {
      id: 'w',
      name: 'Vask',
      category: 'shiftable',
      enabled: true,
      profileKwhPer15Min: [1],
      cyclesPerWeek: 7,
      standbyWatts: 1,
    };
    expect(estimatePowerNow(washer, at(12))).toEqual({ watts: 1, isOn: false });
  });
});

describe('layoutHouse', () => {
  test('gives each room an area that matches its cost, and fills the house', () => {
    const inputs = [70, 50, 41, 32, 29, 20].map((cost, i) => ({ id: `r${i}`, cost }));
    const { rooms, height } = layoutHouse(inputs, 350, 360);
    const houseArea = 350 * height;
    const totalCost = 242;
    rooms.forEach((room, i) => {
      expect((room.width * room.height) / houseArea).toBeCloseTo(
        Math.max(0.08, inputs[i].cost / totalCost),
        1,
      );
    });
    const filled = rooms.reduce((sum, r) => sum + r.width * r.height, 0);
    expect(filled).toBeCloseTo(houseArea, 3);
  });

  test('keeps small rooms readable next to an electric car', () => {
    const inputs = [570, 70, 50, 41, 32, 29, 20, 5].map((cost, i) => ({ id: `r${i}`, cost }));
    const { rooms } = layoutHouse(inputs, 350, 360);
    for (const room of rooms) {
      expect(room.width).toBeGreaterThan(80);
      expect(room.height).toBeGreaterThan(70);
    }
  });

  test('copes with no rooms, and with zero or negative costs', () => {
    expect(layoutHouse([], 350, 360).rooms).toEqual([]);
    const { rooms } = layoutHouse([{ id: 'a', cost: -2 }, { id: 'b', cost: 0 }], 350, 360);
    for (const room of rooms) expect(room.width * room.height).toBeGreaterThan(0);
  });
});

describe('inferApplianceKind', () => {
  test.each([
    ['Opvaskemaskine (Eco)', 'dishwasher'],
    ['Vaskemaskine (40°C)', 'washer'],
    ['Tørretumbler (varmepumpe)', 'dryer'],
    ['Elbil', 'ev'],
    ['Kogeplade', 'oven'],
    ['Fjernsyn (stue)', 'tv'],
    ['Køleskab & fryser', 'fridge'],
    ['Router, Wi-Fi & standby', 'router'],
    ['Elevator', 'generic'],
  ] as const)('%s is %s', (name, kind) => {
    expect(inferApplianceKind(name)).toBe(kind);
  });
});

describe('suggestedStartMs', () => {
  const rec = (potentialSavingDkk: number) =>
    ({
      potentialSavingDkk,
      cheapestWindowStartUtcMs: 900,
      startOptions: [
        { startUtcMs: 0, totalCostDkk: 1 + potentialSavingDkk },
        { startUtcMs: 900, totalCostDkk: 1 },
      ],
    }) as ShiftRecommendation;

  test('waits for a real saving, but not for a few øre', () => {
    expect(suggestedStartMs(rec(1.2))).toBe(900);
    expect(suggestedStartMs(rec(0.02))).toBe(0);
  });
});
