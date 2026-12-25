import { describe, expect, test } from 'bun:test';
import { curveStops, findCurrentSlot, findHourExtremes, getHorizonTicks, selectHorizonSlots, tierForPrice } from '../horizon';
import { FIFTEEN_MIN_MS, HOUR_MS } from '../pricing/time';
import type { PriceSlot } from '../types';

function makeSlots(startIso: string, endIso: string): PriceSlot[] {
  const out: PriceSlot[] = [];
  for (let t = Date.parse(startIso); t < Date.parse(endIso); t += FIFTEEN_MIN_MS) {
    out.push({
      slotStartUtcMs: t,
      durationMinutes: 15,
      spotDkkPerKwh: 1,
      gridTariffDkkPerKwh: 0,
      systemTariffDkkPerKwh: 0,
      transmissionTariffDkkPerKwh: 0,
      electricityTaxDkkPerKwh: 0,
      supplierMarkupDkkPerKwh: 0,
      vatRate: 0.25,
      totalExclVatDkkPerKwh: 1,
      totalInclVatDkkPerKwh: 1.25,
    });
  }
  return out;
}

describe('Prislandskab (horizon)', () => {
  test('prisniveauer skifter præcist ved grænserne', () => {
    expect([-0.1, 1.19, 1.2, 2.19, 2.2, 3.19, 3.2].map(tierForPrice)).toEqual([
      'cheap', 'cheap', 'normal', 'normal', 'expensive', 'expensive', 'peak',
    ]);
  });

  test('kurven får kun farve efter de niveauer, prisen når', () => {
    const tiers = (expensive: number, normal: number, cheap: number) =>
      curveStops({ expensive, normal, cheap }).map((s) => s.tier);
    expect(tiers(0.2, 0.5, 0.8)).toEqual(['peak', 'expensive', 'expensive', 'normal', 'normal', 'cheap']);
    expect(tiers(0, 0.3, 0.7)).toEqual(['expensive', 'normal', 'normal', 'cheap']);
    expect(tiers(0, 0, 0)).toEqual(['cheap']);
  });

  test('viser 3 timer tilbage og 24 timer frem, når morgendagens priser er kendt', () => {
    const now = Date.parse('2026-12-22T15:20:00Z');
    const window = selectHorizonSlots(makeSlots('2026-12-21T15:30:00Z', '2026-12-23T23:00:00Z'), now);
    expect(window[0].slotStartUtcMs).toBe(Date.parse('2026-12-22T12:15:00Z'));
    expect(window[window.length - 1].slotStartUtcMs).toBe(Date.parse('2026-12-23T15:00:00Z'));
  });

  test('stopper ved midnat, når morgendagens priser mangler, men viser mindst 12 timer', () => {
    const slots = makeSlots('2026-12-21T15:30:00Z', '2026-12-22T23:00:00Z');
    const late = selectHorizonSlots(slots, Date.parse('2026-12-22T21:00:00Z'));
    expect(late[late.length - 1].slotStartUtcMs).toBe(Date.parse('2026-12-22T22:45:00Z'));
    expect(late.length * FIFTEEN_MIN_MS).toBe(12 * HOUR_MS);
  });

  test('markerer seneste kendte pris som ikke-aktuel, når priserne er løbet ud', () => {
    const slots = makeSlots('2026-12-22T00:00:00Z', '2026-12-22T10:00:00Z');
    const live = findCurrentSlot(slots, Date.parse('2026-12-22T09:20:00Z'));
    expect(live?.isLive).toBe(true);
    expect(live?.slot.slotStartUtcMs).toBe(Date.parse('2026-12-22T09:15:00Z'));
    const stale = findCurrentSlot(slots, Date.parse('2026-12-22T12:00:00Z'));
    expect(stale?.isLive).toBe(false);
    expect(stale?.slot.slotStartUtcMs).toBe(Date.parse('2026-12-22T09:45:00Z'));
    expect(findCurrentSlot([], 0)).toBeNull();
  });

  test('tidsmærker følger dansk tid og rummer midnat', () => {
    const slots = makeSlots('2026-12-22T12:15:00Z', '2026-12-23T15:15:00Z');
    expect(getHorizonTicks(slots).map((t) => t.localHour)).toEqual([18, 0, 6, 12]);
  });
});

describe('findHourExtremes', () => {
  const now = Date.parse('2026-12-22T12:00:00Z');
  const slotsWith = (hourPrices: number[], fromHour = 0) =>
    hourPrices.flatMap((price, h) =>
      [0, 1, 2, 3].map(
        (q) =>
          ({
            slotStartUtcMs: now + (fromHour + h) * HOUR_MS + q * FIFTEEN_MIN_MS,
            totalInclVatDkkPerKwh: price,
          }) as PriceSlot,
      ),
    );

  test('ignores hours that have passed or are more than a day away', () => {
    const prices = [0.1, 2, 1, 3, ...Array(21).fill(2), 9];
    const extremes = findHourExtremes(slotsWith(prices, -1), now);
    expect(extremes?.cheapest).toEqual({ hourUtcMs: now + HOUR_MS, price: 1 });
    expect(extremes?.priciest).toEqual({ hourUtcMs: now + 2 * HOUR_MS, price: 3 });
  });

  test('is null without known prices ahead', () => {
    expect(findHourExtremes(slotsWith([1], -2), now)).toBeNull();
  });
});
