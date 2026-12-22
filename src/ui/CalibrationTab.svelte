<script lang="ts">
  import type {
    DatahubPricelistRecord,
    Device,
    HouseholdTariffConfig,
    MeterReading,
    ReconciliationReport,
  } from '../domain/types';
  import { parseEloverblikCsv, reconcileMeterData } from '../domain/calibration/eloverblik';
  import { buildPriceSlots } from '../domain/pricing/tariffEngine';
  import { formatLocalDateTime } from '../domain/pricing/time';
  import { fetchSpotPrices } from '../data/energiDataService';
  import { db } from '../data/db';
  import { fmtDkk, fmtKwh, fmtWatts } from './format';

  interface Props {
    config: HouseholdTariffConfig;
    devices: Device[];
    gridTariffRecords: DatahubPricelistRecord[];
    energinetTariffRecords: DatahubPricelistRecord[];
  }

  let { config, devices, gridTariffRecords, energinetTariffRecords }: Props = $props();

  let loading = $state(false);
  let errorMsg = $state<string | null>(null);
  let fileName = $state<string | null>(null);
  let readings = $state<MeterReading[]>([]);
  let report = $state<ReconciliationReport | null>(null);

  async function runReconciliation(parsed: MeterReading[], sourceLabel: string) {
    if (parsed.length === 0) {
      errorMsg = 'Kunne ikke finde gyldige målinger i CSV-filen. Tjek at formatet er fra Eloverblik.dk.';
      return;
    }

    loading = true;
    errorMsg = null;
    try {
      const startMs = parsed[0].intervalStartUtcMs - 3600_000;
      const last = parsed[parsed.length - 1];
      const endMs = last.intervalStartUtcMs + last.durationMinutes * 60_000 + 3600_000;

      const spotRes = await fetchSpotPrices(config.priceArea, startMs, endMs);
      const slots = buildPriceSlots({
        spotRecords: spotRes.records,
        gridTariffRecords,
        energinetTariffRecords,
        config,
      });

      readings = parsed;
      fileName = sourceLabel;
      report = reconcileMeterData(parsed, slots, devices);

      await db.meterDatasets.put({
        id: 'eloverblik',
        importedAtMs: Date.now(),
        fileName: sourceLabel,
        readings: parsed,
      });
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Fejl ved beregning af afstemning.';
    } finally {
      loading = false;
    }
  }

  async function handleFileChange(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const text = await file.text();
    const parsed = parseEloverblikCsv(text);
    await runReconciliation(parsed, file.name);
  }
</script>

<div class="space-y-8">
  <section class="card p-4 sm:p-7">
    <p class="eyebrow">Afstemning</p>
    <h2 class="mt-1 text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">Tjek appen mod din rigtige elregning</h2>
    <p class="mt-2 text-sm leading-relaxed" style="color: var(--color-ink-muted); max-width: var(--measure-prose);">
      Hent dit faktiske strømforbrug som CSV-fil fra
      <a
        href="https://eloverblik.dk"
        target="_blank"
        rel="noopener noreferrer"
        class="text-link"
      >
        Eloverblik.dk <span aria-hidden="true">↗</span><span class="sr-only"> (åbner i ny fane)</span>
      </a>
      (log ind med MitID → Data → Eksportér). Filen bliver kun læst på din egen enhed, og appen viser både, om prisen passer med din {config.supplierName}-regning, og om du har skjult strømforbrug om natten, som mangler på din apparatliste.
    </p>

    <div class="mt-4 flex flex-wrap items-center gap-3">
      <label class="btn-primary inline-flex cursor-pointer items-center gap-2 px-4 py-2 text-sm">
        <span>Vælg Eloverblik CSV-fil</span>
        <input type="file" accept=".csv,text/csv" class="sr-only" onchange={handleFileChange} />
      </label>
      {#if fileName}
        <span class="text-xs" style="color: var(--color-ink-muted);">
          Indlæst: {fileName} (<span class="num">{readings.length}</span> målinger)
        </span>
      {/if}
    </div>

    {#if loading}
      <p class="mt-3 text-xs" style="color: var(--color-ink-muted);">
        Henter historiske spotpriser fra Energi Data Service og afstemmer…
      </p>
    {/if}
    {#if errorMsg}
      <p
        role="alert"
        class="mt-3 rounded-lg p-3 text-xs"
        style="background-color: var(--color-peak-bg); border: 1px solid var(--color-peak-border); color: var(--color-peak);"
      >
        {errorMsg}
      </p>
    {/if}
  </section>

  {#if report}
    <section class="grid gap-4 md:grid-cols-2">
      <!-- Bill verification -->
      <div class="card p-4 sm:p-7">
        <p class="eyebrow">Variable omkostninger</p>
        <h3 class="mt-1 text-base font-semibold" style="color: var(--color-ink);">
          Regningsafstemning (<span class="num">{formatLocalDateTime(report.fromUtcMs)} til {formatLocalDateTime(report.toUtcMs)}</span>)
        </h3>
        <div class="display-num mt-3 text-3xl font-bold" style="color: var(--color-ink);">
          {fmtDkk(report.calculatedVariableCostInclVatDkk)}
        </div>
        <p class="mt-0.5 text-xs" style="color: var(--color-ink-muted);">
          Samlede variable omkostninger inkl. moms (ekskl. faste abonnementer til {config.supplierName} &amp; netselskab).
          Matchede <span class="num">{report.matchedIntervals}</span> af <span class="num">{report.matchedIntervals + report.unmatchedIntervals}</span> målinger.
        </p>

        <dl class="mt-4 space-y-1.5 text-xs">
          <div class="flex justify-between">
            <dt style="color: var(--color-ink-muted);">Ren strøm ({config.priceArea})</dt>
            <dd class="num font-medium">{fmtDkk(report.costBreakdownDkk.spot)}</dd>
          </div>
          <div class="flex justify-between">
            <dt style="color: var(--color-ink-muted);">Transport ({config.gridOperatorName})</dt>
            <dd class="num font-medium">{fmtDkk(report.costBreakdownDkk.gridTariff)}</dd>
          </div>
          <div class="flex justify-between">
            <dt style="color: var(--color-ink-muted);">Energinet (system + transmission)</dt>
            <dd class="num font-medium">{fmtDkk(report.costBreakdownDkk.energinetTariffs)}</dd>
          </div>
          <div class="flex justify-between">
            <dt style="color: var(--color-ink-muted);">Elafgift</dt>
            <dd class="num font-medium">{fmtDkk(report.costBreakdownDkk.electricityTax)}</dd>
          </div>
          <div class="flex justify-between">
            <dt style="color: var(--color-ink-muted);">{config.supplierName}-tillæg</dt>
            <dd class="num font-medium">{fmtDkk(report.costBreakdownDkk.supplierMarkup)}</dd>
          </div>
          <div class="flex justify-between pt-1.5" style="border-top: 1px solid var(--border-hairline);">
            <dt style="color: var(--color-ink-muted);">Moms (25 %)</dt>
            <dd class="num font-medium" style="color: var(--color-ink);">{fmtDkk(report.costBreakdownDkk.vat)}</dd>
          </div>
        </dl>
      </div>

      <!-- Residual / model calibration -->
      <div class="card p-4 sm:p-7">
        <p class="eyebrow">Modelkalibrering</p>
        <h3 class="mt-1 text-base font-semibold" style="color: var(--color-ink);">
          Passer din apparatliste med virkeligheden?
        </h3>

        <div class="mt-4 grid grid-cols-2 gap-3 text-xs">
          <div class="inset-tile p-3.5">
            <div style="color: var(--color-ink-muted);">Målt på din elmåler</div>
            <div class="num mt-1 text-lg font-bold">{fmtKwh(report.actualTotalKwh)}</div>
          </div>
          <div class="inset-tile p-3.5">
            <div style="color: var(--color-ink-muted);">Dine indtastede apparater</div>
            <div class="num mt-1 text-lg font-bold">{fmtKwh(report.modeledTotalKwh)}</div>
          </div>
        </div>

        <div class="stat-cell mt-3 text-xs">
          <div class="flex items-center justify-between">
            <span style="color: var(--color-ink-muted);">Forskel (mangler på listen)</span>
            <span
              class="num font-bold"
              style="color: {Math.abs(report.residualKwh) / Math.max(1, report.actualTotalKwh) < 0.15
                ? 'var(--color-cheap)'
                : 'var(--color-expensive)'};"
            >
              {report.residualKwh >= 0 ? '+' : ''}{fmtKwh(report.residualKwh)}
            </span>
          </div>
        </div>

        <div class="stat-cell mt-3 text-xs">
          <div class="font-medium" style="color: var(--color-ink);">Fast natforbrug (kl. 02:00 til 05:00)</div>
          <div class="mt-1 flex justify-between" style="color: var(--color-ink-muted);">
            <span>Målt gennemsnit om natten:</span>
            <strong class="num" style="color: var(--color-ink);">{fmtWatts(report.nightActualAvgWatts)}</strong>
          </div>
          <div class="mt-0.5 flex justify-between" style="color: var(--color-ink-muted);">
            <span>Dine faste apparater + standby:</span>
            <strong class="num" style="color: var(--color-ink);">{fmtWatts(report.nightModeledBaseloadWatts)}</strong>
          </div>
          {#if report.nightActualAvgWatts - report.nightModeledBaseloadWatts > 25}
            <p class="mt-2 text-[11px]" style="color: var(--color-expensive);">
              Du bruger ca. <span class="num">{fmtWatts(report.nightActualAvgWatts - report.nightModeledBaseloadWatts)}</span> mere om natten end dine indtastede apparater (f.eks. ventilationsanlæg, cirkulationspumpe eller elektronik på standby).
            </p>
          {/if}
        </div>
      </div>
    </section>
  {/if}
</div>
