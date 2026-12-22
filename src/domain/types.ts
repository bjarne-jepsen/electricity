export type PriceArea = 'DK1' | 'DK2';

export interface DayAheadPriceRecord {
  TimeUTC: string;
  TimeDK?: string;
  PriceArea: PriceArea;
  DayAheadPriceDKK: number; // DKK / MWh
  DayAheadPriceEUR?: number;
}

export interface LegacyElspotRecord {
  HourUTC: string;
  HourDK?: string;
  PriceArea: PriceArea;
  SpotPriceDKK: number; // DKK / MWh
}

export interface DatahubPricelistRecord {
  ChargeOwner: string;
  GLN_Number: string;
  ChargeType: string; // 'D03' = tarif, 'D01' = abonnement, 'D02' = gebyr
  ChargeTypeCode: string;
  Note: string;
  Description?: string;
  ValidFrom: string; // ISO date or datetime
  ValidTo: string | null;
  VATClass?: string;
  Price1: number | null;
  Price2?: number | null;
  Price3?: number | null;
  Price4?: number | null;
  Price5?: number | null;
  Price6?: number | null;
  Price7?: number | null;
  Price8?: number | null;
  Price9?: number | null;
  Price10?: number | null;
  Price11?: number | null;
  Price12?: number | null;
  Price13?: number | null;
  Price14?: number | null;
  Price15?: number | null;
  Price16?: number | null;
  Price17?: number | null;
  Price18?: number | null;
  Price19?: number | null;
  Price20?: number | null;
  Price21?: number | null;
  Price22?: number | null;
  Price23?: number | null;
  Price24?: number | null;
}

export interface PriceSlot {
  slotStartUtcMs: number;
  durationMinutes: 15;
  spotDkkPerKwh: number;
  gridTariffDkkPerKwh: number;
  systemTariffDkkPerKwh: number;
  transmissionTariffDkkPerKwh: number;
  electricityTaxDkkPerKwh: number;
  supplierMarkupDkkPerKwh: number;
  vatRate: number;
  totalExclVatDkkPerKwh: number;
  totalInclVatDkkPerKwh: number;
}

export interface HouseholdTariffConfig {
  priceArea: PriceArea;
  gridOperatorGln: string;
  gridOperatorName: string;
  tariffChargeTypeCode: string; // Empty string = auto-detect C-customer nettarif
  supplierName: string;
  supplierMarkupDkkPerKwh: number; // Ekskl. moms
  hasReducedElectricHeatingTax: boolean;
  customElectricityTaxOverride?: number | null; // Optional manual override (DKK/kWh excl. VAT)
}

export type DeviceCategory = 'baseload' | 'shiftable' | 'behavioral';

interface DeviceBase {
  id: string;
  name: string;
  category: DeviceCategory;
  enabled: boolean;
  sourceNote?: string;
}

export interface BaseloadDevice extends DeviceBase {
  category: 'baseload';
  averageWatts: number;
}

export interface ShiftableCycleDevice extends DeviceBase {
  category: 'shiftable';
  /** kWh consumed in each consecutive 15-minute slot of one full cycle */
  profileKwhPer15Min: number[];
  cyclesPerWeek: number;
  standbyWatts?: number;
}

export interface BehavioralDevice extends DeviceBase {
  category: 'behavioral';
  activeWatts: number;
  standbyWatts: number;
  typicalHoursPerDay: number;
  /** Optional local hour (0-23) when typically started */
  typicalStartHourLocal?: number;
}

export type Device = BaseloadDevice | ShiftableCycleDevice | BehavioralDevice;

export interface ShiftStartOption {
  startUtcMs: number;
  totalCostDkk: number;
}

export interface ShiftRecommendation {
  deviceId: string;
  deviceName: string;
  cycleKwh: number;
  durationMinutes: number;
  evaluatedAtUtcMs: number;
  runNowCostDkk: number;
  cheapestWindowStartUtcMs: number;
  cheapestWindowCostDkk: number;
  potentialSavingDkk: number;
  savingPercent: number;
  startOptions: ShiftStartOption[];
}

export interface DevicePeriodEstimate {
  deviceId: string;
  deviceName: string;
  category: DeviceCategory;
  estimatedKwh: number;
  /** Baseline cost (random/average start time for shiftable devices) */
  estimatedCostInclVatDkk: number;
  /** Cost when shiftable devices are always started in each day's cheapest window */
  optimizedCostInclVatDkk: number;
  smartSavingDkk: number;
}

export interface PeriodCostSummary {
  days: number;
  basisDaysObserved: number;
  totalKwh: number;
  totalCostInclVatDkk: number;
  optimizedTotalCostInclVatDkk: number;
  smartTimingSavingDkk: number;
  averagePriceInclVatDkkPerKwh: number;
  byDevice: DevicePeriodEstimate[];
}

export interface MeterReading {
  intervalStartUtcMs: number;
  durationMinutes: 15 | 60;
  kwh: number;
}

export interface ReconciliationReport {
  fromUtcMs: number;
  toUtcMs: number;
  matchedIntervals: number;
  unmatchedIntervals: number;
  actualTotalKwh: number;
  modeledTotalKwh: number;
  residualKwh: number;
  nightActualAvgWatts: number;
  nightModeledBaseloadWatts: number;
  calculatedVariableCostInclVatDkk: number;
  costBreakdownDkk: {
    spot: number;
    gridTariff: number;
    energinetTariffs: number;
    electricityTax: number;
    supplierMarkup: number;
    vat: number;
  };
}
