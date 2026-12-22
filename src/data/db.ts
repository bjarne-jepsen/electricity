import Dexie, { type Table } from 'dexie';
import type {
  DatahubPricelistRecord,
  DayAheadPriceRecord,
  Device,
  HouseholdTariffConfig,
  MeterReading,
} from '../domain/types';
import { DEFAULT_DEVICES } from '../domain/devices/profiles';

export interface StoredConfig {
  id: 'household';
  config: HouseholdTariffConfig;
}

export interface SpotCacheEntry {
  key: string; // `${priceArea}:${startIso}:${endIso}`
  priceArea: 'DK1' | 'DK2';
  fetchedAtMs: number;
  records: DayAheadPriceRecord[];
}

export interface TariffCacheEntry {
  gln: string;
  fetchedAtMs: number;
  records: DatahubPricelistRecord[];
}

export interface StoredMeterDataset {
  id: 'eloverblik';
  importedAtMs: number;
  fileName: string;
  readings: MeterReading[];
}

export const DEFAULT_HOUSEHOLD_CONFIG: HouseholdTariffConfig = {
  priceArea: 'DK2',
  gridOperatorGln: '5790000705689',
  gridOperatorName: 'Radius Elnet A/S',
  tariffChargeTypeCode: 'DT_C_01',
  supplierName: 'EWII',
  supplierMarkupDkkPerKwh: 0.04,
  hasReducedElectricHeatingTax: false,
  customElectricityTaxOverride: null,
};

class ElectricityDb extends Dexie {
  configs!: Table<StoredConfig, string>;
  devices!: Table<Device, string>;
  spotCache!: Table<SpotCacheEntry, string>;
  tariffCache!: Table<TariffCacheEntry, string>;
  meterDatasets!: Table<StoredMeterDataset, string>;

  constructor() {
    super('stromoverblik_db');
    this.version(1).stores({
      configs: 'id',
      devices: 'id, category',
      spotCache: 'key, priceArea, fetchedAtMs',
      tariffCache: 'gln, fetchedAtMs',
      meterDatasets: 'id',
    });
  }
}

export const db = new ElectricityDb();

export async function loadHouseholdConfig(): Promise<HouseholdTariffConfig> {
  const row = await db.configs.get('household');
  return row ? row.config : { ...DEFAULT_HOUSEHOLD_CONFIG };
}

export async function saveHouseholdConfig(config: HouseholdTariffConfig): Promise<void> {
  await db.configs.put({ id: 'household', config });
}

export async function loadDevices(): Promise<Device[]> {
  const existing = await db.devices.toArray();
  if (existing.length > 0) return existing;
  await db.devices.bulkPut(DEFAULT_DEVICES);
  return [...DEFAULT_DEVICES];
}

export async function saveDevice(device: Device): Promise<void> {
  await db.devices.put(device);
}

export async function deleteDevice(id: string): Promise<void> {
  await db.devices.delete(id);
}

export async function exportBackupJson(): Promise<string> {
  const config = await loadHouseholdConfig();
  const devices = await loadDevices();
  return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), config, devices }, null, 2);
}

export async function importBackupJson(jsonText: string): Promise<{
  config: HouseholdTariffConfig;
  devices: Device[];
}> {
  const parsed = JSON.parse(jsonText);
  if (!parsed || typeof parsed !== 'object' || !parsed.config || !Array.isArray(parsed.devices)) {
    throw new Error('Ugyldig backup-fil (mangler config eller devices).');
  }
  await saveHouseholdConfig(parsed.config);
  await db.devices.clear();
  await db.devices.bulkPut(parsed.devices);
  return { config: parsed.config, devices: parsed.devices };
}
