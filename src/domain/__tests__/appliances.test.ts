import { describe, expect, test } from 'bun:test';
import type { Device, PriceSlot, ShiftRecommendation } from '../types';
import { inferApplianceKind } from '../devices/kind';
import { describeStart, estimatePowerNow, layoutBento, planShiftables, suggestedStartMs, tilePriceTiers } from '../appliances';
import { FIFTEEN_MIN_MS, copenhagenWallClockToUtcMs } from '../pricing/time';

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

describe('layoutBento', () => {
  test('gives each tile an area that matches its cost, and fills the grid', () => {
    const inputs = [70, 50, 41, 32, 29, 20].map((cost, i) => ({ id: `r${i}`, cost }));
    const { tiles, height } = layoutBento(inputs, 350, 360);
    const gridArea = 350 * height;
    const totalCost = 242;
    tiles.forEach((tile, i) => {
      expect((tile.width * tile.height) / gridArea).toBeCloseTo(
        Math.max(0.08, inputs[i].cost / totalCost),
        1,
      );
    });
    const filled = tiles.reduce((sum, r) => sum + r.width * r.height, 0);
    expect(filled).toBeCloseTo(gridArea, 3);
  });

  test('keeps small tiles readable next to an electric car', () => {
    const inputs = [570, 70, 50, 41, 32, 29, 20, 5].map((cost, i) => ({ id: `r${i}`, cost }));
    const { tiles } = layoutBento(inputs, 350, 360);
    for (const tile of tiles) {
      expect(tile.width).toBeGreaterThan(80);
      expect(tile.height).toBeGreaterThan(70);
    }
  });

  test('copes with no tiles, and with zero or negative costs', () => {
    expect(layoutBento([], 350, 360).tiles).toEqual([]);
    const { tiles } = layoutBento([{ id: 'a', cost: -2 }, { id: 'b', cost: 0 }], 350, 360);
    for (const tile of tiles) expect(tile.width * tile.height).toBeGreaterThan(0);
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

describe('tilePriceTiers', () => {
  const tv = behavioral(19, 3);
  const dishwasher: Device = {
    id: 'o',
    name: 'Opvask',
    category: 'shiftable',
    enabled: true,
    profileKwhPer15Min: [1.5, 0.5],
    cyclesPerWeek: 5,
  };
  /** A 2 kWh run, given by its average price per kWh now and at the cheapest time */
  const run = (nowPrice: number, cheapestPrice: number) =>
    ({ cycleKwh: 2, runNowCostDkk: 2 * nowPrice, cheapestWindowCostDkk: 2 * cheapestPrice }) as ShiftRecommendation;

  test('goes from the level now to the level at the cheapest time', () => {
    expect(tilePriceTiers(dishwasher, run(3.5, 1), 3.5, at(18))).toEqual({ now: 'peak', cheapest: 'cheap' });
  });

  test('does not call the cheapest time cheap on a dear day', () => {
    expect(tilePriceTiers(dishwasher, run(4, 2.5), 4, at(18))).toEqual({ now: 'peak', cheapest: 'expensive' });
    expect(tilePriceTiers(dishwasher, run(4, 3.3), 4, at(18))).toEqual({ now: 'peak', cheapest: 'peak' });
  });

  test('uses the average price of the whole run, not the price right now', () => {
    expect(tilePriceTiers(dishwasher, run(2.1, 1), 3.5, at(18))?.now).toBe('normal');
  });

  test('gives a device in use the level right now', () => {
    expect(tilePriceTiers(tv, undefined, 2.5, at(20))).toEqual({ now: 'expensive', cheapest: 'expensive' });
  });

  test('is empty when the device is not in use, or the price is unknown', () => {
    expect(tilePriceTiers(tv, undefined, 2.5, at(12))).toBeNull();
    expect(tilePriceTiers(tv, undefined, null, at(20))).toBeNull();
    expect(tilePriceTiers(dishwasher, undefined, 2.5, at(20))).toBeNull();
    expect(tilePriceTiers(dishwasher, run(2, 1), null, at(20))).toBeNull();
  });
});

describe('describeStart', () => {
  const rec = (startMs: number, potentialSavingDkk = 2) =>
    ({ cheapestWindowStartUtcMs: startMs, potentialSavingDkk }) as ShiftRecommendation;
  const tomorrow = (hour: number, minute = 0) => copenhagenWallClockToUtcMs(2026, 12, 23, hour, minute);

  test('says to start now when waiting saves only a few øre', () => {
    expect(describeStart(rec(at(23), 0.1), at(12))).toBe('Start bare nu');
  });

  test('gives just the time for later today and the coming night', () => {
    expect(describeStart(rec(at(23)), at(12))).toBe('Vent til 23:00');
    expect(describeStart(rec(tomorrow(2)), at(12))).toBe('Vent til 02:00');
  });

  test('says i morgen when the time alone could be misread', () => {
    expect(describeStart(rec(tomorrow(13)), at(14))).toBe('Vent til i morgen 13:00');
    expect(describeStart(rec(tomorrow(0, 45)), at(1))).toBe('Vent til i morgen 00:45');
  });
});

describe('planShiftables', () => {
  const device = (id: string, quarters: number, enabled = true): Device => ({
    id,
    name: id,
    category: 'shiftable',
    enabled,
    profileKwhPer15Min: Array(quarters).fill(1),
    cyclesPerWeek: 1,
  });
  const slots = [3, 3, 1, 1].map(
    (price, i) => ({ slotStartUtcMs: at(12) + i * FIFTEEN_MIN_MS, totalInclVatDkkPerKwh: price }) as PriceSlot,
  );

  test('sorts by saving, and lists devices that need more prices', () => {
    const devices = [device('kort', 1), device('lang', 2), device('for lang', 5), device('slukket', 1, false)];
    const plan = planShiftables([...devices, behavioral(19, 3)], slots, at(12));
    expect(plan.planned.map((r) => r.deviceId)).toEqual(['lang', 'kort']);
    expect(plan.unplannable).toEqual(['for lang']);
  });
});
