import type { PriceSlot } from './types';
import { FIFTEEN_MIN_MS, HOUR_MS, floorTo15MinUtc, getCopenhagenParts } from './pricing/time';

export type PriceTier = 'cheap' | 'normal' | 'expensive' | 'peak';

/** Øvre grænser (kr./kWh inkl. moms) for billig, normal og dyr strøm. Alt derover er spids. */
export const TIER_LIMITS = { cheap: 1.2, normal: 2.2, expensive: 3.2 } as const;

const LOOKBACK_MS = 3 * HOUR_MS;
const LOOKAHEAD_MS = 24 * HOUR_MS;
const MIN_SPAN_MS = 12 * HOUR_MS;

export function tierForPrice(price: number): PriceTier {
  if (price < TIER_LIMITS.cheap) return 'cheap';
  if (price < TIER_LIMITS.normal) return 'normal';
  if (price < TIER_LIMITS.expensive) return 'expensive';
  return 'peak';
}

export interface CurveStop {
  offset: number;
  tier: PriceTier;
}

/**
 * Gradient stops for a price curve, from its top (0) to its bottom (1), given where each limit sits.
 * A limit at 0 is above the curve. It is left out, so the top never shows a level the price does not reach.
 */
export function curveStops(limitOffsets: Record<keyof typeof TIER_LIMITS, number>): CurveStop[] {
  const BLEND = 0.04;
  const limits: [number, PriceTier, PriceTier][] = [
    [limitOffsets.expensive, 'peak', 'expensive'],
    [limitOffsets.normal, 'expensive', 'normal'],
    [limitOffsets.cheap, 'normal', 'cheap'],
  ];
  const stops = limits.flatMap(([offset, above, below]) =>
    offset > 0 ? [{ offset, tier: above }, { offset: offset + BLEND, tier: below }] : [],
  );
  return stops.length > 0 ? stops : [{ offset: 0, tier: 'cheap' }];
}

/**
 * Finds the slot covering `nowUtcMs`. If prices have run out, returns the latest
 * known slot instead, and `isLive` is false so the UI can say so.
 */
export function findCurrentSlot(
  slots: PriceSlot[],
  nowUtcMs: number,
): { slot: PriceSlot; isLive: boolean } | null {
  const anchor = floorTo15MinUtc(nowUtcMs);
  let latest: PriceSlot | null = null;
  for (const slot of slots) {
    if (slot.slotStartUtcMs > anchor) break;
    latest = slot;
  }
  const slot = latest ?? slots[0];
  return slot ? { slot, isLive: slot.slotStartUtcMs === anchor } : null;
}

/**
 * Slots shown in the price landscape: a few hours back, then up to 24 hours ahead.
 * Only published prices are included, so the window is shorter before tomorrow's
 * prices are out (around 13:00). It is then extended backwards to at least 12 hours.
 */
export function selectHorizonSlots(slots: PriceSlot[], nowUtcMs: number): PriceSlot[] {
  const anchor = floorTo15MinUtc(nowUtcMs);
  const known = slots.filter((s) => s.slotStartUtcMs < anchor + LOOKAHEAD_MS);
  if (known.length === 0) return [];
  const lastMs = known[known.length - 1].slotStartUtcMs;
  const startMs = Math.min(anchor - LOOKBACK_MS, lastMs + FIFTEEN_MIN_MS - MIN_SPAN_MS);
  return known.filter((s) => s.slotStartUtcMs >= startMs);
}

export interface HourPrice {
  hourUtcMs: number;
  price: number;
}

export interface HourExtremes {
  cheapest: HourPrice;
  priciest: HourPrice;
}

/** The cheapest and dearest hour in the next 24 hours, by average price. Null when no prices are known. */
export function findHourExtremes(slots: PriceSlot[], nowUtcMs: number): HourExtremes | null {
  const start = floorTo15MinUtc(nowUtcMs);
  const pricesByHour = new Map<number, number[]>();
  for (const s of slots) {
    if (s.slotStartUtcMs < start || s.slotStartUtcMs >= start + LOOKAHEAD_MS) continue;
    const hourUtcMs = Math.floor(s.slotStartUtcMs / HOUR_MS) * HOUR_MS;
    pricesByHour.set(hourUtcMs, [...(pricesByHour.get(hourUtcMs) ?? []), s.totalInclVatDkkPerKwh]);
  }

  let extremes: HourExtremes | null = null;
  for (const [hourUtcMs, prices] of pricesByHour) {
    const hour = { hourUtcMs, price: prices.reduce((a, b) => a + b, 0) / prices.length };
    extremes = {
      cheapest: extremes && extremes.cheapest.price <= hour.price ? extremes.cheapest : hour,
      priciest: extremes && extremes.priciest.price >= hour.price ? extremes.priciest : hour,
    };
  }
  return extremes;
}

export interface HorizonTick {
  utcMs: number;
  localHour: number;
}

/** Local clock hours to label along the landscape. Midnight is always one of them. */
export function getHorizonTicks(slots: PriceSlot[]): HorizonTick[] {
  if (slots.length < 2) return [];
  const spanMs = slots[slots.length - 1].slotStartUtcMs - slots[0].slotStartUtcMs;
  const everyHours = spanMs > 16 * HOUR_MS ? 6 : 3;
  const ticks: HorizonTick[] = [];
  for (const slot of slots) {
    const p = getCopenhagenParts(slot.slotStartUtcMs);
    if (p.minute === 0 && p.hour % everyHours === 0) {
      ticks.push({ utcMs: slot.slotStartUtcMs, localHour: p.hour });
    }
  }
  return ticks;
}
