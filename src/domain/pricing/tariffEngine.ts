import type {
  DatahubPricelistRecord,
  DayAheadPriceRecord,
  HouseholdTariffConfig,
  LegacyElspotRecord,
  PriceSlot,
} from '../types';
import { getElectricityTaxDkkPerKwh } from './tax';
import { FIFTEEN_MIN_MS, getCopenhagenParts, parseUtcTimestamp } from './time';

export const DANISH_VAT_RATE = 0.25;

function normalizeDateKey(isoOrDate: string): string {
  return isoOrDate.slice(0, 10);
}

/**
 * Looks up the hourly price (DKK/kWh excl. VAT) from a DatahubPricelist record for a given local hour (0..23).
 * Price1 corresponds to 00:00–01:00, Price24 to 23:00–24:00.
 * If only Price1 is populated (flat tariff), falls back to Price1.
 */
export function getHourlyPriceFromRecord(record: DatahubPricelistRecord, localHour: number): number {
  const key = `Price${localHour + 1}` as keyof DatahubPricelistRecord;
  const hourlyValue = record[key];
  if (typeof hourlyValue === 'number' && Number.isFinite(hourlyValue)) {
    return hourlyValue;
  }
  if (typeof record.Price1 === 'number' && Number.isFinite(record.Price1)) {
    return record.Price1;
  }
  return 0;
}

/**
 * Selects the record valid on `localDate` (YYYY-MM-DD in Europe/Copenhagen).
 * If multiple records match, prefers the one with the latest `ValidFrom`.
 */
export function findActiveRecord(
  records: DatahubPricelistRecord[],
  localDate: string,
): DatahubPricelistRecord | null {
  let best: DatahubPricelistRecord | null = null;
  let bestFrom = '';

  for (const r of records) {
    const validFrom = normalizeDateKey(r.ValidFrom);
    const validTo = r.ValidTo ? normalizeDateKey(r.ValidTo) : null;
    if (localDate >= validFrom && (validTo === null || localDate < validTo)) {
      if (!best || validFrom >= bestFrom) {
        best = r;
        bestFrom = validFrom;
      }
    }
  }
  return best;
}

/**
 * Filters grid operator D03 records down to the residential C-customer nettarif.
 */
export function filterGridCustomerTariffRecords(
  records: DatahubPricelistRecord[],
  preferredChargeTypeCode?: string,
): DatahubPricelistRecord[] {
  const tariffs = records.filter((r) => r.ChargeType === 'D03');
  if (tariffs.length === 0) return [];

  if (preferredChargeTypeCode && preferredChargeTypeCode.trim() !== '') {
    const exact = tariffs.filter(
      (r) =>
        r.ChargeTypeCode.toLowerCase() === preferredChargeTypeCode.trim().toLowerCase() ||
        r.Note.toLowerCase() === preferredChargeTypeCode.trim().toLowerCase(),
    );
    if (exact.length > 0) return exact;
  }

  // Fallback heuristics for standard Danish C-customer nettarif
  const byCode = tariffs.filter((r) =>
    /^(DT_C_01|C_01|CD|NETTARIF_C|TARIF_C)$/i.test(r.ChargeTypeCode.trim()),
  );
  if (byCode.length > 0) return byCode;

  const byNote = tariffs.filter((r) => /nettarif\s*c\b/i.test(r.Note));
  if (byNote.length > 0) return byNote;

  const byPrivate = tariffs.filter(
    (r) => /\bc\b/i.test(r.Note) && !/egenproducent|produktion|rådighed|b-lav|b-høj|a-lav|a-høj/i.test(r.Note),
  );
  return byPrivate.length > 0 ? byPrivate : tariffs;
}

export function splitEnerginetTariffRecords(records: DatahubPricelistRecord[]): {
  systemRecords: DatahubPricelistRecord[];
  transmissionRecords: DatahubPricelistRecord[];
} {
  const d03 = records.filter((r) => r.ChargeType === 'D03');
  const systemRecords = d03.filter(
    (r) =>
      (/systemtarif/i.test(r.Note) || /system/i.test(r.ChargeTypeCode)) &&
      !/storforbruger/i.test(r.Note),
  );
  const transmissionRecords = d03.filter(
    (r) =>
      (/transmission/i.test(r.Note) || /trans/i.test(r.ChargeTypeCode)) &&
      !/elafgift|begrænset|132|150|produktion/i.test(r.Note),
  );
  return { systemRecords, transmissionRecords };
}

/**
 * Expands legacy hourly Elspotprices (before 2025-10-01) into 15-minute DayAheadPriceRecords.
 */
export function expandLegacyElspotTo15Min(records: LegacyElspotRecord[]): DayAheadPriceRecord[] {
  const out: DayAheadPriceRecord[] = [];
  for (const r of records) {
    const baseMs = parseUtcTimestamp(r.HourUTC);
    for (let q = 0; q < 4; q++) {
      out.push({
        TimeUTC: new Date(baseMs + q * FIFTEEN_MIN_MS).toISOString(),
        PriceArea: r.PriceArea,
        DayAheadPriceDKK: r.SpotPriceDKK,
      });
    }
  }
  return out;
}

export interface BuildPriceSlotsInput {
  spotRecords: DayAheadPriceRecord[];
  gridTariffRecords: DatahubPricelistRecord[];
  energinetTariffRecords: DatahubPricelistRecord[];
  config: HouseholdTariffConfig;
}

/**
 * Core deterministic Danish tariff engine.
 * Combines 15-min spot prices with local-time grid tariffs, Energinet tariffs,
 * date-versioned electricity tax, supplier markup, and 25% VAT.
 * Does NOT clamp negative prices to zero.
 */
export function buildPriceSlots(input: BuildPriceSlotsInput): PriceSlot[] {
  const { spotRecords, gridTariffRecords, energinetTariffRecords, config } = input;

  const filteredGrid = filterGridCustomerTariffRecords(
    gridTariffRecords,
    config.tariffChargeTypeCode,
  );
  const { systemRecords, transmissionRecords } =
    splitEnerginetTariffRecords(energinetTariffRecords);

  const slots: PriceSlot[] = [];

  for (const spot of spotRecords) {
    if (spot.PriceArea !== config.priceArea) continue;
    if (!Number.isFinite(spot.DayAheadPriceDKK)) continue;

    const slotStartUtcMs = parseUtcTimestamp(spot.TimeUTC);
    if (!Number.isFinite(slotStartUtcMs)) continue;

    const local = getCopenhagenParts(slotStartUtcMs);

    const spotDkkPerKwh = spot.DayAheadPriceDKK / 1000;

    const activeGrid = findActiveRecord(filteredGrid, local.localDate);
    const gridTariffDkkPerKwh = activeGrid ? getHourlyPriceFromRecord(activeGrid, local.hour) : 0;

    const activeSystem = findActiveRecord(systemRecords, local.localDate);
    const systemTariffDkkPerKwh = activeSystem
      ? getHourlyPriceFromRecord(activeSystem, local.hour)
      : 0;

    const activeTransmission = findActiveRecord(transmissionRecords, local.localDate);
    const transmissionTariffDkkPerKwh = activeTransmission
      ? getHourlyPriceFromRecord(activeTransmission, local.hour)
      : 0;

    const electricityTaxDkkPerKwh = getElectricityTaxDkkPerKwh(
      local.localDate,
      config.hasReducedElectricHeatingTax,
      config.customElectricityTaxOverride,
    );

    const supplierMarkupDkkPerKwh = config.supplierMarkupDkkPerKwh;

    const totalExclVatDkkPerKwh =
      spotDkkPerKwh +
      gridTariffDkkPerKwh +
      systemTariffDkkPerKwh +
      transmissionTariffDkkPerKwh +
      electricityTaxDkkPerKwh +
      supplierMarkupDkkPerKwh;

    const totalInclVatDkkPerKwh = totalExclVatDkkPerKwh * (1 + DANISH_VAT_RATE);

    slots.push({
      slotStartUtcMs,
      durationMinutes: 15,
      spotDkkPerKwh,
      gridTariffDkkPerKwh,
      systemTariffDkkPerKwh,
      transmissionTariffDkkPerKwh,
      electricityTaxDkkPerKwh,
      supplierMarkupDkkPerKwh,
      vatRate: DANISH_VAT_RATE,
      totalExclVatDkkPerKwh,
      totalInclVatDkkPerKwh,
    });
  }

  // Deduplicate and sort strictly by UTC timestamp
  const byUtc = new Map<number, PriceSlot>();
  for (const s of slots) {
    byUtc.set(s.slotStartUtcMs, s);
  }
  return Array.from(byUtc.values()).sort((a, b) => a.slotStartUtcMs - b.slotStartUtcMs);
}
