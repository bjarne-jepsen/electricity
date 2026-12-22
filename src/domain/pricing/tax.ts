import type { PriceArea } from '../types';

export const ENERGINET_GLN = '5790000432752';

export interface GridOperatorPreset {
  gln: string;
  name: string;
  area: PriceArea;
  regionHint: string;
  defaultChargeTypeCode: string;
}

export const GRID_OPERATOR_PRESETS: GridOperatorPreset[] = [
  {
    gln: '5790000705689',
    name: 'Radius Elnet A/S',
    area: 'DK2',
    regionHint: 'Storkøbenhavn, Nordsjælland & dele af Midtsjælland',
    defaultChargeTypeCode: 'DT_C_01',
  },
  {
    gln: '5790000705184',
    name: 'Cerius A/S',
    area: 'DK2',
    regionHint: 'Vestsjælland, Sydsjælland, Lolland-Falster & Møn',
    defaultChargeTypeCode: 'DT_C_01',
  },
  {
    gln: '5790001089030',
    name: 'Trefor El-Net Øst A/S',
    area: 'DK2',
    regionHint: 'Bornholm',
    defaultChargeTypeCode: 'DT_C_01',
  },
  {
    gln: '5790000610976',
    name: 'N1 A/S',
    area: 'DK1',
    regionHint: 'Vest- og Nordjylland samt dele af Østjylland',
    defaultChargeTypeCode: 'CD',
  },
  {
    gln: '5790000392261',
    name: 'Konstant Net A/S',
    area: 'DK1',
    regionHint: 'Aarhus-området, Djursland & Midtjylland',
    defaultChargeTypeCode: 'Nettarif C',
  },
  {
    gln: '5790001089016',
    name: 'Trefor El-Net A/S',
    area: 'DK1',
    regionHint: 'Trekantområdet (Kolding, Vejle, Fredericia)',
    defaultChargeTypeCode: 'DT_C_01',
  },
  {
    gln: '5790000705207',
    name: 'Vores Elnet A/S',
    area: 'DK1',
    regionHint: 'Fyn & Langeland',
    defaultChargeTypeCode: 'DT_C_01',
  },
];

interface ElectricityTaxPeriod {
  /** Inclusive YYYY-MM-DD in Europe/Copenhagen */
  validFrom: string;
  /** Exclusive YYYY-MM-DD in Europe/Copenhagen (null = open-ended) */
  validTo: string | null;
  standardDkkPerKwhExclVat: number;
  reducedHeatingDkkPerKwhExclVat: number;
}

/**
 * Officielle danske elafgiftssatser (Skatteministeriet / skat.dk), ekskl. moms.
 * Bemærk: 2026 og 2027 er midlertidigt nedsat til 0,8 øre/kWh (0,008 DKK/kWh) ekskl. moms.
 */
export const ELECTRICITY_TAX_SCHEDULE: ElectricityTaxPeriod[] = [
  {
    validFrom: '2024-01-01',
    validTo: '2025-01-01',
    standardDkkPerKwhExclVat: 0.761,
    reducedHeatingDkkPerKwhExclVat: 0.008,
  },
  {
    validFrom: '2025-01-01',
    validTo: '2026-01-01',
    standardDkkPerKwhExclVat: 0.72,
    reducedHeatingDkkPerKwhExclVat: 0.008,
  },
  {
    validFrom: '2026-01-01',
    validTo: '2028-01-01',
    standardDkkPerKwhExclVat: 0.008,
    reducedHeatingDkkPerKwhExclVat: 0.008,
  },
  {
    validFrom: '2028-01-01',
    validTo: null,
    standardDkkPerKwhExclVat: 0.72,
    reducedHeatingDkkPerKwhExclVat: 0.008,
  },
];

export function getElectricityTaxDkkPerKwh(
  localDate: string,
  hasReducedElectricHeatingTax: boolean,
  override?: number | null,
): number {
  if (override !== undefined && override !== null && Number.isFinite(override)) {
    return override;
  }

  for (const period of ELECTRICITY_TAX_SCHEDULE) {
    const afterStart = localDate >= period.validFrom;
    const beforeEnd = period.validTo === null || localDate < period.validTo;
    if (afterStart && beforeEnd) {
      return hasReducedElectricHeatingTax
        ? period.reducedHeatingDkkPerKwhExclVat
        : period.standardDkkPerKwhExclVat;
    }
  }

  return 0.008;
}
