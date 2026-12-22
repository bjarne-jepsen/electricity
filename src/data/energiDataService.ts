import type {
  DatahubPricelistRecord,
  DayAheadPriceRecord,
  LegacyElspotRecord,
  PriceArea,
} from '../domain/types';
import { expandLegacyElspotTo15Min } from '../domain/pricing/tariffEngine';
import { ENERGINET_GLN } from '../domain/pricing/tax';
import { db } from './db';

function buildEdsUrl(
  dataset: 'Elspotprices' | 'DayAheadPrices' | 'DatahubPricelist',
  query: string,
): string {
  return `/api/eds.php?dataset=${dataset}&${query}`;
}
const DAY_AHEAD_CUTOVER_UTC_MS = Date.parse('2025-10-01T00:00:00Z');
const SPOT_CACHE_TTL_MS = 15 * 60 * 1000; // 15 min
const TARIFF_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 timer
const TARIFF_FETCH_LIMIT = 5000;

interface EdsResponse<T> {
  total: number;
  records: T[];
}

export class EdsRateLimitError extends Error {
  retryAfterSeconds: number | null;

  constructor(message: string, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = 'EdsRateLimitError';
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function formatEdsDateParam(utcMs: number): string {
  // Energi Data Service accepts YYYY-MM-DDTHH:mm
  return new Date(utcMs).toISOString().slice(0, 16);
}

function parseRetryAfterSeconds(res: Response): number | null {
  const header = res.headers.get('retry-after');
  if (!header) return null;
  const parsed = Number.parseInt(header, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

async function fetchJsonWithFriendlyError<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error(
      'Kunne ikke kontakte Energi Data Service (netværksfejl eller midlertidig rate-limit). Prøv igen om 1 minut.',
    );
  }
  if (res.status === 429) {
    const retryAfter = parseRetryAfterSeconds(res);
    const waitHint = retryAfter ? `${retryAfter} sekunder` : '1 minut';
    throw new EdsRateLimitError(
      `Energi Data Service har midlertidig rate-limit (HTTP 429). Prøv igen om ${waitHint}.`,
      retryAfter,
    );
  }
  if (!res.ok) {
    throw new Error(`Energi Data Service svarede med HTTP ${res.status}.`);
  }
  return (await res.json()) as T;
}

async function getLatestCachedSpots(priceArea: PriceArea) {
  const entries = await db.spotCache.where('priceArea').equals(priceArea).sortBy('fetchedAtMs');
  return entries.length > 0 ? entries[entries.length - 1] : undefined;
}

/**
 * Fetches 15-min DayAheadPrices (and falls back to legacy Elspotprices for periods before 2025-10-01).
 * Uses IndexedDB cache to stay well within Energi Data Service rate limits (1 call/dataset/window).
 */
export async function fetchSpotPrices(
  priceArea: PriceArea,
  startUtcMs: number,
  endUtcMs: number,
  forceRefresh = false,
): Promise<{
  records: DayAheadPriceRecord[];
  fromCache: boolean;
  stale?: boolean;
  warning?: string;
  fetchedAtMs: number;
}> {
  const startStr = formatEdsDateParam(startUtcMs);
  const endStr = formatEdsDateParam(endUtcMs);
  const cacheKey = `${priceArea}:${startStr}:${endStr}`;

  const cached = await db.spotCache.get(cacheKey);
  const isHistorical = endUtcMs < Date.now() - 24 * 60 * 60 * 1000;
  if (cached && !forceRefresh) {
    if (isHistorical || Date.now() - cached.fetchedAtMs < SPOT_CACHE_TTL_MS) {
      return { records: cached.records, fromCache: true, fetchedAtMs: cached.fetchedAtMs };
    }
  }

  try {
    const allRecords: DayAheadPriceRecord[] = [];
    const filter = encodeURIComponent(JSON.stringify({ PriceArea: [priceArea] }));

    // Historical portion before 2025-10-01 (legacy hourly Elspotprices)
    if (startUtcMs < DAY_AHEAD_CUTOVER_UTC_MS) {
      const legacyEnd = Math.min(endUtcMs, DAY_AHEAD_CUTOVER_UTC_MS);
      const legacyUrl = buildEdsUrl(
        'Elspotprices',
        `start=${formatEdsDateParam(startUtcMs)}&end=${formatEdsDateParam(legacyEnd)}&filter=${filter}&sort=HourUTC%20asc&limit=50000`,
      );
      const legacyData =
        await fetchJsonWithFriendlyError<EdsResponse<LegacyElspotRecord>>(legacyUrl);
      allRecords.push(...expandLegacyElspotTo15Min(legacyData.records));
    }

    // Modern portion from 2025-10-01 onwards (15-min DayAheadPrices)
    if (endUtcMs > DAY_AHEAD_CUTOVER_UTC_MS) {
      const modernStart = Math.max(startUtcMs, DAY_AHEAD_CUTOVER_UTC_MS);
      const modernUrl = buildEdsUrl(
        'DayAheadPrices',
        `start=${formatEdsDateParam(modernStart)}&end=${formatEdsDateParam(endUtcMs)}&filter=${filter}&sort=TimeUTC%20asc&limit=50000`,
      );
      const modernData =
        await fetchJsonWithFriendlyError<EdsResponse<DayAheadPriceRecord>>(modernUrl);
      allRecords.push(...modernData.records);
    }

    const now = Date.now();
    await db.spotCache.put({
      key: cacheKey,
      priceArea,
      fetchedAtMs: now,
      records: allRecords,
    });

    return { records: allRecords, fromCache: false, fetchedAtMs: now };
  } catch (err) {
    // Fall back to exact cache or most recent cached spot data for this price area
    const fallback = cached ?? (!isHistorical ? await getLatestCachedSpots(priceArea) : undefined);
    if (fallback && fallback.records.length > 0) {
      const baseMsg =
        err instanceof Error ? err.message : 'Kunne ikke hente nye spotpriser fra Energi Data Service.';
      return {
        records: fallback.records,
        fromCache: true,
        stale: true,
        warning: `${baseMsg} Lokale data vises indtil da.`,
        fetchedAtMs: fallback.fetchedAtMs,
      };
    }
    throw err;
  }
}

/**
 * Fetches DatahubPricelist tariff records (ChargeType=D03) for one or more GLNs in a SINGLE API request.
 * Energi Data Service enforces a strict 1-call rate limit per dataset window, so grid operator and
 * Energinet tariffs must never be fetched in parallel.
 */
async function fetchTariffsBatch(
  glns: string[],
): Promise<Map<string, DatahubPricelistRecord[]>> {
  const uniqueGlns = Array.from(new Set(glns));
  const filter = encodeURIComponent(
    JSON.stringify({ GLN_Number: uniqueGlns, ChargeType: ['D03'] }),
  );
  const url = buildEdsUrl(
    'DatahubPricelist',
    `filter=${filter}&sort=ValidFrom%20desc&limit=${TARIFF_FETCH_LIMIT}`,
  );
  const data = await fetchJsonWithFriendlyError<EdsResponse<DatahubPricelistRecord>>(url);

  const grouped = new Map<string, DatahubPricelistRecord[]>();
  for (const gln of uniqueGlns) {
    grouped.set(gln, []);
  }
  for (const record of data.records) {
    const list = grouped.get(record.GLN_Number);
    if (list) {
      list.push(record);
    }
  }

  const now = Date.now();
  await Promise.all(
    uniqueGlns.map((gln) =>
      db.tariffCache.put({
        gln,
        fetchedAtMs: now,
        records: grouped.get(gln) ?? [],
      }),
    ),
  );

  return grouped;
}

/**
 * Fetches DatahubPricelist tariff records (ChargeType=D03) for a given GLN number.
 */
export async function fetchTariffsForGln(
  gln: string,
  forceRefresh = false,
): Promise<{ records: DatahubPricelistRecord[]; fromCache: boolean; fetchedAtMs: number }> {
  const cached = await db.tariffCache.get(gln);
  if (cached && !forceRefresh && Date.now() - cached.fetchedAtMs < TARIFF_CACHE_TTL_MS) {
    return { records: cached.records, fromCache: true, fetchedAtMs: cached.fetchedAtMs };
  }

  try {
    const batch = await fetchTariffsBatch([gln]);
    return { records: batch.get(gln) ?? [], fromCache: false, fetchedAtMs: Date.now() };
  } catch (err) {
    if (cached && cached.records.length > 0) {
      return { records: cached.records, fromCache: true, fetchedAtMs: cached.fetchedAtMs };
    }
    throw err;
  }
}

export async function fetchAllTariffs(
  gridOperatorGln: string,
  forceRefresh = false,
): Promise<{
  gridRecords: DatahubPricelistRecord[];
  energinetRecords: DatahubPricelistRecord[];
  fromCache: boolean;
  stale?: boolean;
  warning?: string;
}> {
  const now = Date.now();
  const [cachedGrid, cachedEnerginet] = await Promise.all([
    db.tariffCache.get(gridOperatorGln),
    db.tariffCache.get(ENERGINET_GLN),
  ]);

  const gridFresh =
    cachedGrid && !forceRefresh && now - cachedGrid.fetchedAtMs < TARIFF_CACHE_TTL_MS;
  const energinetFresh =
    cachedEnerginet && !forceRefresh && now - cachedEnerginet.fetchedAtMs < TARIFF_CACHE_TTL_MS;

  if (gridFresh && energinetFresh) {
    return {
      gridRecords: cachedGrid.records,
      energinetRecords: cachedEnerginet.records,
      fromCache: true,
    };
  }

  // Request all needed GLNs in a single DatahubPricelist call to stay within EDS's 1-call rate limit.
  const glnsToFetch: string[] = [];
  if (!gridFresh) glnsToFetch.push(gridOperatorGln);
  if (!energinetFresh) glnsToFetch.push(ENERGINET_GLN);

  try {
    const batch = await fetchTariffsBatch(glnsToFetch);
    return {
      gridRecords: batch.get(gridOperatorGln) ?? cachedGrid?.records ?? [],
      energinetRecords: batch.get(ENERGINET_GLN) ?? cachedEnerginet?.records ?? [],
      fromCache: false,
    };
  } catch (err) {
    if (cachedGrid && cachedEnerginet) {
      const baseMsg =
        err instanceof Error ? err.message : 'Kunne ikke hente nye tariffer fra Energi Data Service.';
      return {
        gridRecords: cachedGrid.records,
        energinetRecords: cachedEnerginet.records,
        fromCache: true,
        stale: true,
        warning: `${baseMsg} Lokale tariffer vises indtil da.`,
      };
    }
    throw err;
  }
}
