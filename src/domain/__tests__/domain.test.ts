import { describe, expect, test } from 'bun:test';
import {
  buildPriceSlots,
  expandLegacyElspotTo15Min,
  splitEnerginetTariffRecords,
} from '../pricing/tariffEngine';
import { ENERGINET_GLN } from '../pricing/tax';
import { FIFTEEN_MIN_MS, getCopenhagenParts } from '../pricing/time';
import { calculatePeriodCost, evaluateShiftableDevice } from '../convolution/scheduler';
import { parseEloverblikCsv, reconcileMeterData } from '../calibration/eloverblik';
import type {
  DatahubPricelistRecord,
  DayAheadPriceRecord,
  Device,
  HouseholdTariffConfig,
  ShiftableCycleDevice,
} from '../types';

const DK2_RADIUS_EWII_CONFIG: HouseholdTariffConfig = {
  priceArea: 'DK2',
  gridOperatorGln: '5790000705689',
  gridOperatorName: 'Radius Elnet A/S',
  tariffChargeTypeCode: 'DT_C_01',
  supplierName: 'EWII',
  supplierMarkupDkkPerKwh: 0.04, // 4 øre/kWh ekskl. moms
  hasReducedElectricHeatingTax: false,
};

function makeTariffRecord(
  overrides: Partial<DatahubPricelistRecord> & {
    ValidFrom: string;
    ValidTo: string | null;
    hourlyPrices: number[];
  },
): DatahubPricelistRecord {
  const rec: Record<string, unknown> = {
    ChargeOwner: 'Radius Elnet A/S',
    GLN_Number: '5790000705689',
    ChargeType: 'D03',
    ChargeTypeCode: 'DT_C_01',
    Note: 'Nettarif C',
    ValidFrom: overrides.ValidFrom,
    ValidTo: overrides.ValidTo,
    Price1: overrides.hourlyPrices[0] ?? 0,
  };
  for (let i = 0; i < 24; i++) {
    rec[`Price${i + 1}`] = overrides.hourlyPrices[i] ?? overrides.hourlyPrices[0] ?? 0;
  }
  return { ...(rec as unknown as DatahubPricelistRecord), ...overrides };
}

// Tarifmodel 3.0 example: lavlast 00-06 (0.15), højlast 06-17 & 21-24 (0.45), spidslast 17-21 (1.35)
const WINTER_TARIFF_24H = [
  0.15, 0.15, 0.15, 0.15, 0.15, 0.15, // 00-06
  0.45, 0.45, 0.45, 0.45, 0.45, 0.45, 0.45, 0.45, 0.45, 0.45, 0.45, // 06-17
  1.35, 1.35, 1.35, 1.35, // 17-21
  0.45, 0.45, 0.45, // 21-24
];

const SUMMER_TARIFF_24H = [
  0.15, 0.15, 0.15, 0.15, 0.15, 0.15,
  0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22, 0.22,
  0.58, 0.58, 0.58, 0.58,
  0.22, 0.22, 0.22,
];

const RADIUS_TARIFFS: DatahubPricelistRecord[] = [
  makeTariffRecord({
    ValidFrom: '2025-10-01T00:00:00',
    ValidTo: '2026-04-01T00:00:00',
    hourlyPrices: WINTER_TARIFF_24H,
  }),
  makeTariffRecord({
    ValidFrom: '2026-04-01T00:00:00',
    ValidTo: '2026-10-01T00:00:00',
    hourlyPrices: SUMMER_TARIFF_24H,
  }),
  makeTariffRecord({
    ValidFrom: '2026-10-01T00:00:00',
    ValidTo: null,
    hourlyPrices: WINTER_TARIFF_24H,
  }),
];

const ENERGINET_TARIFFS: DatahubPricelistRecord[] = [
  {
    ChargeOwner: 'Energinet',
    GLN_Number: ENERGINET_GLN,
    ChargeType: 'D03',
    ChargeTypeCode: '40000',
    Note: 'Systemtarif',
    ValidFrom: '2025-01-01T00:00:00',
    ValidTo: null,
    Price1: 0.054,
  },
  {
    ChargeOwner: 'Energinet',
    GLN_Number: ENERGINET_GLN,
    ChargeType: 'D03',
    ChargeTypeCode: '41000',
    Note: 'Transmissions nettarif',
    ValidFrom: '2025-01-01T00:00:00',
    ValidTo: null,
    Price1: 0.061,
  },
];

function generateSpotSeries(
  startUtcIso: string,
  slotCount: number,
  priceDkkPerMwh: number | ((idx: number) => number),
): DayAheadPriceRecord[] {
  const startMs = Date.parse(startUtcIso);
  const out: DayAheadPriceRecord[] = [];
  for (let i = 0; i < slotCount; i++) {
    out.push({
      TimeUTC: new Date(startMs + i * FIFTEEN_MIN_MS).toISOString(),
      PriceArea: 'DK2',
      DayAheadPriceDKK: typeof priceDkkPerMwh === 'function' ? priceDkkPerMwh(i) : priceDkkPerMwh,
    });
  }
  return out;
}

describe('Dansk tarifmotor (buildPriceSlots)', () => {
  test('beregner fuld prisstak præcist for DK2 + Radius + Energinet + 2026 elafgift + EWII + moms', () => {
    // 2026-12-04 17:00 UTC = 18:00 CET (spidslast kl. 17-21)
    const spots = generateSpotSeries('2026-12-04T17:00:00Z', 1, 1000); // 1.00 DKK/kWh spot
    const slots = buildPriceSlots({
      spotRecords: spots,
      gridTariffRecords: RADIUS_TARIFFS,
      energinetTariffRecords: ENERGINET_TARIFFS,
      config: DK2_RADIUS_EWII_CONFIG,
    });

    expect(slots).toHaveLength(1);
    const s = slots[0];
    expect(s.spotDkkPerKwh).toBeCloseTo(1.0, 6);
    expect(s.gridTariffDkkPerKwh).toBeCloseTo(1.35, 6);
    expect(s.systemTariffDkkPerKwh).toBeCloseTo(0.054, 6);
    expect(s.transmissionTariffDkkPerKwh).toBeCloseTo(0.061, 6);
    expect(s.electricityTaxDkkPerKwh).toBeCloseTo(0.008, 6); // 2026-sats
    expect(s.supplierMarkupDkkPerKwh).toBeCloseTo(0.04, 6);

    const expectedExcl = 1.0 + 1.35 + 0.054 + 0.061 + 0.008 + 0.04;
    expect(s.totalExclVatDkkPerKwh).toBeCloseTo(expectedExcl, 6);
    expect(s.totalInclVatDkkPerKwh).toBeCloseTo(expectedExcl * 1.25, 6);
  });

  test('håndterer sommertidsskift (2026-03-29: 23 timer = 92 slots)', () => {
    // 2026-03-29 00:00 CET = 2026-03-28T23:00:00Z -> 2026-03-30 00:00 CEST = 2026-03-29T22:00:00Z
    const spots = generateSpotSeries('2026-03-28T23:00:00Z', 92, 500);
    const uniqueTariff = makeTariffRecord({
      ValidFrom: '2025-10-01T00:00:00',
      ValidTo: '2026-04-01T00:00:00',
      hourlyPrices: Array.from({ length: 24 }, (_, h) => (h + 1) / 100), // Price1=0.01 .. Price24=0.24
    });

    const slots = buildPriceSlots({
      spotRecords: spots,
      gridTariffRecords: [uniqueTariff],
      energinetTariffRecords: ENERGINET_TARIFFS,
      config: DK2_RADIUS_EWII_CONFIG,
    });

    expect(slots).toHaveLength(92);
    // Slot 7 = 01:45 CET (hour 1 -> Price2 = 0.02)
    expect(getCopenhagenParts(slots[7].slotStartUtcMs).hour).toBe(1);
    expect(slots[7].gridTariffDkkPerKwh).toBeCloseTo(0.02, 6);
    // Slot 8 = 03:00 CEST (hour 3 -> Price4 = 0.04; hour 2 skipped!)
    expect(getCopenhagenParts(slots[8].slotStartUtcMs).hour).toBe(3);
    expect(slots[8].gridTariffDkkPerKwh).toBeCloseTo(0.04, 6);
  });

  test('håndterer vintertidsskift (2026-10-25: 25 timer = 100 slots)', () => {
    // 2026-10-25 00:00 CEST = 2026-10-24T22:00:00Z -> 2026-10-26 00:00 CET = 2026-10-25T23:00:00Z
    const spots = generateSpotSeries('2026-10-24T22:00:00Z', 100, 500);
    const uniqueTariff = makeTariffRecord({
      ValidFrom: '2026-10-01T00:00:00',
      ValidTo: null,
      hourlyPrices: Array.from({ length: 24 }, (_, h) => (h + 1) / 100),
    });

    const slots = buildPriceSlots({
      spotRecords: spots,
      gridTariffRecords: [uniqueTariff],
      energinetTariffRecords: ENERGINET_TARIFFS,
      config: DK2_RADIUS_EWII_CONFIG,
    });

    expect(slots).toHaveLength(100);
    // First 02:00 (CEST, slot 8) and second 02:00 (CET, slot 12) both map to Price3 = 0.03
    expect(getCopenhagenParts(slots[8].slotStartUtcMs).hour).toBe(2);
    expect(slots[8].gridTariffDkkPerKwh).toBeCloseTo(0.03, 6);
    expect(getCopenhagenParts(slots[12].slotStartUtcMs).hour).toBe(2);
    expect(slots[12].gridTariffDkkPerKwh).toBeCloseTo(0.03, 6);
    // Slot 16 = 03:00 CET -> Price4 = 0.04
    expect(getCopenhagenParts(slots[16].slotStartUtcMs).hour).toBe(3);
    expect(slots[16].gridTariffDkkPerKwh).toBeCloseTo(0.04, 6);
  });

  test('håndterer sæsonskift (31. marts -> 1. april) og årsskifte for elafgift (2025 -> 2026)', () => {
    // Season switch: 2026-03-31 18:00 CEST (16:00Z) vs 2026-04-01 18:00 CEST (16:00Z)
    const seasonSlots = buildPriceSlots({
      spotRecords: [
        { TimeUTC: '2026-03-31T16:00:00Z', PriceArea: 'DK2', DayAheadPriceDKK: 500 },
        { TimeUTC: '2026-04-01T16:00:00Z', PriceArea: 'DK2', DayAheadPriceDKK: 500 },
      ],
      gridTariffRecords: RADIUS_TARIFFS,
      energinetTariffRecords: ENERGINET_TARIFFS,
      config: DK2_RADIUS_EWII_CONFIG,
    });
    expect(seasonSlots[0].gridTariffDkkPerKwh).toBeCloseTo(1.35, 6); // Vinter spidslast
    expect(seasonSlots[1].gridTariffDkkPerKwh).toBeCloseTo(0.58, 6); // Sommer spidslast

    // Tax year switch: 2025-12-31 23:45 CET (22:45Z) vs 2026-01-01 00:00 CET (23:00Z)
    const taxSlots = buildPriceSlots({
      spotRecords: [
        { TimeUTC: '2025-12-31T22:45:00Z', PriceArea: 'DK2', DayAheadPriceDKK: 500 },
        { TimeUTC: '2025-12-31T23:00:00Z', PriceArea: 'DK2', DayAheadPriceDKK: 500 },
      ],
      gridTariffRecords: RADIUS_TARIFFS,
      energinetTariffRecords: ENERGINET_TARIFFS,
      config: DK2_RADIUS_EWII_CONFIG,
    });
    expect(taxSlots[0].electricityTaxDkkPerKwh).toBeCloseTo(0.72, 6);
    expect(taxSlots[1].electricityTaxDkkPerKwh).toBeCloseTo(0.008, 6);
  });

  test('håndterer negative spotpriser uden fejlagtig clamping til 0', () => {
    const spots: DayAheadPriceRecord[] = [
      // 2026-06-15 03:00 CEST (01:00Z): lavlast 0.15 + energinet 0.115 + elafgift 0.008 + ewii 0.04 = 0.313
      { TimeUTC: '2026-06-15T01:00:00Z', PriceArea: 'DK2', DayAheadPriceDKK: -200 }, // -0.20 -> netto positiv
      { TimeUTC: '2026-06-15T01:15:00Z', PriceArea: 'DK2', DayAheadPriceDKK: -1200 }, // -1.20 -> netto negativ
    ];
    const slots = buildPriceSlots({
      spotRecords: spots,
      gridTariffRecords: RADIUS_TARIFFS,
      energinetTariffRecords: ENERGINET_TARIFFS,
      config: DK2_RADIUS_EWII_CONFIG,
    });

    expect(slots[0].totalExclVatDkkPerKwh).toBeGreaterThan(0);
    expect(slots[1].totalExclVatDkkPerKwh).toBeLessThan(0);
    expect(slots[1].totalInclVatDkkPerKwh).toBeCloseTo(slots[1].totalExclVatDkkPerKwh * 1.25, 6);
  });

  test('udvider historiske Elspotprices (før 1. okt 2025) til 4 kvartersslots', () => {
    const expanded = expandLegacyElspotTo15Min([
      { HourUTC: '2025-09-15T10:00:00', PriceArea: 'DK2', SpotPriceDKK: 800 },
    ]);
    expect(expanded).toHaveLength(4);
    expect(expanded[3].TimeUTC).toBe('2025-09-15T10:45:00.000Z');
  });

  test('vælger standard Energinet system- (41000) og transmissionstarif (40000) frem for sær-tariffer', () => {
    const mixedEnerginet: DatahubPricelistRecord[] = [
      makeTariffRecord({
        ChargeOwner: 'Energinet',
        GLN_Number: ENERGINET_GLN,
        ChargeTypeCode: '41003',
        Note: 'Systemtarif - storforbruger 100 GWh',
        ValidFrom: '2026-01-01T00:00:00',
        ValidTo: '2027-01-01T00:00:00',
        hourlyPrices: [0.0072],
      }),
      makeTariffRecord({
        ChargeOwner: 'Energinet',
        GLN_Number: ENERGINET_GLN,
        ChargeTypeCode: '41000',
        Note: 'Systemtarif',
        ValidFrom: '2026-01-01T00:00:00',
        ValidTo: '2027-01-01T00:00:00',
        hourlyPrices: [0.072],
      }),
      makeTariffRecord({
        ChargeOwner: 'Energinet',
        GLN_Number: ENERGINET_GLN,
        ChargeTypeCode: '40000',
        Note: 'Transmissions nettarif',
        ValidFrom: '2026-01-01T00:00:00',
        ValidTo: '2027-01-01T00:00:00',
        hourlyPrices: [0.043],
      }),
      makeTariffRecord({
        ChargeOwner: 'Energinet',
        GLN_Number: ENERGINET_GLN,
        ChargeTypeCode: '40030',
        Note: 'Transmissions-nettarif begrænset netadgang',
        ValidFrom: '2026-01-01T00:00:00',
        ValidTo: '2027-01-01T00:00:00',
        hourlyPrices: [0.0],
      }),
    ];

    const { systemRecords, transmissionRecords } = splitEnerginetTariffRecords(mixedEnerginet);
    expect(systemRecords).toHaveLength(1);
    expect(systemRecords[0].ChargeTypeCode).toBe('41000');
    expect(transmissionRecords).toHaveLength(1);
    expect(transmissionRecords[0].ChargeTypeCode).toBe('40000');
  });
});

describe('Tidsserie-konvolution (evaluateShiftableDevice)', () => {
  test('fanger asymmetrisk opvarmningsspids op til spidslast kl. 17:00', () => {
    // 2026-12-04 15:00Z = 16:00 CET (højlast) -> 16:00Z = 17:00 CET (spidslast) -> ... -> 23:00Z = 00:00 CET (lavlast)
    const spots = generateSpotSeries('2026-12-04T15:00:00Z', 64, 600); // 16 timer frem
    const slots = buildPriceSlots({
      spotRecords: spots,
      gridTariffRecords: RADIUS_TARIFFS,
      energinetTariffRecords: ENERGINET_TARIFFS,
      config: DK2_RADIUS_EWII_CONFIG,
    });

    const dishwasher: ShiftableCycleDevice = {
      id: 'dw',
      name: 'Opvaskemaskine',
      category: 'shiftable',
      enabled: true,
      // 80% af forbruget i første 30 min (2 slots), 20% i sidste 90 min (6 slots)
      profileKwhPer15Min: [0.4, 0.4, 0.04, 0.04, 0.03, 0.03, 0.03, 0.03],
      cyclesPerWeek: 5,
    };

    const at1600 = evaluateShiftableDevice(dishwasher, slots, Date.parse('2026-12-04T15:00:00Z'), 12);
    const at1700 = evaluateShiftableDevice(dishwasher, slots, Date.parse('2026-12-04T16:00:00Z'), 12);

    expect(at1600).not.toBeNull();
    expect(at1700).not.toBeNull();

    // At starte kl. 16:00 lægger hele opvarmningen (0.8 kWh) i højlast før 17:00,
    // mens start kl. 17:00 lægger opvarmningen i dyr spidslast (+0.90 kr/kWh ekskl. moms).
    expect(at1700!.runNowCostDkk - at1600!.runNowCostDkk).toBeGreaterThan(0.85);
    // Billigste vindue ligger efter kl. 00:00 CET (lavlast)
    expect(getCopenhagenParts(at1700!.cheapestWindowStartUtcMs).hour).toBe(0);
    expect(at1700!.potentialSavingDkk).toBeGreaterThan(1.4);
  });

  test('beregner smart timing-besparelse i periodeoverblikket uden at påvirke baseload', () => {
    // 2 fulde døgn med Radius vinter-tarif (lavlast 0.15, højlast 0.45, spidslast 1.35)
    const spots = generateSpotSeries('2026-12-03T23:00:00Z', 192, 600);
    const slots = buildPriceSlots({
      spotRecords: spots,
      gridTariffRecords: RADIUS_TARIFFS,
      energinetTariffRecords: ENERGINET_TARIFFS,
      config: DK2_RADIUS_EWII_CONFIG,
    });

    const devices: Device[] = [
      { id: 'fridge', name: 'Fryser', category: 'baseload', enabled: true, averageWatts: 26.1 },
      {
        id: 'dw',
        name: 'Siemens opvasker',
        category: 'shiftable',
        enabled: true,
        profileKwhPer15Min: [0.25, 0.2, 0.05, 0.05, 0.05, 0.05],
        cyclesPerWeek: 7,
      },
    ];

    const summary = calculatePeriodCost(devices, slots, 30);
    expect(summary.basisDaysObserved).toBe(2);
    expect(summary.smartTimingSavingDkk).toBeGreaterThan(5);
    expect(summary.optimizedTotalCostInclVatDkk).toBeLessThan(summary.totalCostInclVatDkk);

    const fridgeRow = summary.byDevice.find((r) => r.deviceId === 'fridge')!;
    const dwRow = summary.byDevice.find((r) => r.deviceId === 'dw')!;
    expect(fridgeRow.smartSavingDkk).toBe(0);
    expect(dwRow.smartSavingDkk).toBeCloseTo(summary.smartTimingSavingDkk, 6);
  });

  test('1-dags rullende 24t-vindue over midnat matcher præcis billigste kørselspris', () => {
    // 24 timer fra kl. 13:00 CET til kl. 13:00 næste dag (96 slots fordelt på 2 kalenderdøgn)
    const startUtc = '2026-12-04T12:00:00Z';
    const spots = generateSpotSeries(startUtc, 96, 600);
    const slots = buildPriceSlots({
      spotRecords: spots,
      gridTariffRecords: RADIUS_TARIFFS,
      energinetTariffRecords: ENERGINET_TARIFFS,
      config: DK2_RADIUS_EWII_CONFIG,
    });

    const washer: ShiftableCycleDevice = {
      id: 'w',
      name: 'Miele vaskemaskine',
      category: 'shiftable',
      enabled: true,
      profileKwhPer15Min: [0.3, 0.25, 0.05, 0.05, 0.05, 0.05],
      cyclesPerWeek: 7, // Præcis 1 vask pr. dag
      standbyWatts: 0,
    };

    const rec = evaluateShiftableDevice(washer, slots, Date.parse(startUtc), 24)!;
    const summary = calculatePeriodCost([washer], slots, 1);

    expect(summary.byDevice[0].optimizedCostInclVatDkk).toBeCloseTo(rec.cheapestWindowCostDkk, 6);
  });

  test('overholder mustFinishByUtcMs-grænse og returnerer null hvis fristen er for kort', () => {
    // 2026-12-04 15:00Z = 16:00 CET -> 24 timer frem
    const startUtc = '2026-12-04T15:00:00Z';
    const spots = generateSpotSeries(startUtc, 96, 600);
    const slots = buildPriceSlots({
      spotRecords: spots,
      gridTariffRecords: RADIUS_TARIFFS,
      energinetTariffRecords: ENERGINET_TARIFFS,
      config: DK2_RADIUS_EWII_CONFIG,
    });

    const washer: ShiftableCycleDevice = {
      id: 'w',
      name: 'Vaskemaskine',
      category: 'shiftable',
      enabled: true,
      // 2 timer (8 slots)
      profileKwhPer15Min: [0.3, 0.25, 0.05, 0.05, 0.05, 0.05, 0.05, 0.05],
      cyclesPerWeek: 4,
    };

    // Færdig senest kl. 22:00 CET (21:00Z) -> seneste lovlige start er kl. 20:00 CET (19:00Z)
    const finishBy22 = Date.parse('2026-12-04T21:00:00Z');
    const limited = evaluateShiftableDevice(washer, slots, Date.parse(startUtc), 24, finishBy22);
    expect(limited).not.toBeNull();
    expect(limited!.cheapestWindowStartUtcMs + 8 * FIFTEEN_MIN_MS).toBeLessThanOrEqual(finishBy22);

    // Frist på kun 1 time (for kort til et 2-timers program) -> null
    const tooSoon = Date.parse('2026-12-04T16:00:00Z');
    const impossible = evaluateShiftableDevice(washer, slots, Date.parse(startUtc), 24, tooSoon);
    expect(impossible).toBeNull();
  });
});

describe('Eloverblik CSV-import og regningsafstemning', () => {
  test('parser dansk semikolon-CSV og afstemmer totalpris + nat-baseload', () => {
    // 24 timer fra 2026-12-04 00:00 CET til 2026-12-05 00:00 CET
    const spots = generateSpotSeries('2026-12-03T23:00:00Z', 96, 800); // 0.80 DKK/kWh spot
    const slots = buildPriceSlots({
      spotRecords: spots,
      gridTariffRecords: RADIUS_TARIFFS,
      energinetTariffRecords: ENERGINET_TARIFFS,
      config: DK2_RADIUS_EWII_CONFIG,
    });

    const csvLines = ['Fra_dato;Til_dato;Mængde'];
    for (let h = 0; h < 24; h++) {
      const hh = String(h).padStart(2, '0');
      const nextH = h + 1;
      const tilDate = nextH === 24 ? '05-12-2026 00:00:00' : `04-12-2026 ${String(nextH).padStart(2, '0')}:00:00`;
      // 0.15 kWh/t om natten (= 150 W), 0.50 kWh/t i dagtimerne
      const kwh = h >= 2 && h < 5 ? '0,150' : '0,500';
      csvLines.push(`04-12-2026 ${hh}:00:00;${tilDate};${kwh}`);
    }

    const readings = parseEloverblikCsv(csvLines.join('\n'));
    expect(readings).toHaveLength(24);
    expect(readings[0].durationMinutes).toBe(60);

    const devices: Device[] = [
      { id: 'f', name: 'Køleskab', category: 'baseload', enabled: true, averageWatts: 100 },
    ];

    const report = reconcileMeterData(readings, slots, devices);
    expect(report.matchedIntervals).toBe(24);
    expect(report.unmatchedIntervals).toBe(0);
    expect(report.actualTotalKwh).toBeCloseTo(3 * 0.15 + 21 * 0.5, 6);
    // Natforbruget var 150 W, men kun 100 W er modelleret -> opdager 50 W uopklaret standby!
    expect(report.nightActualAvgWatts).toBeCloseTo(150, 3);
    expect(report.nightModeledBaseloadWatts).toBeCloseTo(100, 3);
    // Kontrol: moms udgør nøjagtigt 25% af sum ekskl. moms
    const excl =
      report.costBreakdownDkk.spot +
      report.costBreakdownDkk.gridTariff +
      report.costBreakdownDkk.energinetTariffs +
      report.costBreakdownDkk.electricityTax +
      report.costBreakdownDkk.supplierMarkup;
    expect(report.costBreakdownDkk.vat).toBeCloseTo(excl * 0.25, 6);
    expect(report.calculatedVariableCostInclVatDkk).toBeCloseTo(excl * 1.25, 6);
  });

  test('læser 15-minutters CSV som kvarter, ikke som hele timer', () => {
    // Nat 02-05 med 0,050 kWh pr. kvarter = konstant 200 W
    const csvLines = ['Fra_dato;Til_dato;Mængde'];
    const stamp = (min: number) =>
      `04-12-2026 ${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}:00`;
    for (let min = 120; min < 300; min += 15) {
      csvLines.push(`${stamp(min)};${stamp(min + 15)};0,050`);
    }

    const readings = parseEloverblikCsv(csvLines.join('\n'));
    expect(readings).toHaveLength(12);
    expect(readings.every((r) => r.durationMinutes === 15)).toBe(true);
    expect(reconcileMeterData(readings, [], []).nightActualAvgWatts).toBeCloseTo(200, 3);
  });
});
