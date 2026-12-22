<script lang="ts">
  import type { HouseholdTariffConfig, PriceArea } from '../domain/types';
  import { GRID_OPERATOR_PRESETS } from '../domain/pricing/tax';
  import { DEFAULT_HOUSEHOLD_CONFIG, exportBackupJson, importBackupJson } from '../data/db';

  interface Props {
    config: HouseholdTariffConfig;
    onSaveConfig: (config: HouseholdTariffConfig) => Promise<void>;
    onBackupImported: () => Promise<void>;
  }

  let { config, onSaveConfig, onBackupImported }: Props = $props();

  let draft = $state<HouseholdTariffConfig>({ ...DEFAULT_HOUSEHOLD_CONFIG });
  let savedFeedback = $state<string | null>(null);

  $effect(() => {
    draft = { ...config };
  });

  function handlePresetChange(gln: string) {
    const preset = GRID_OPERATOR_PRESETS.find((p) => p.gln === gln);
    if (preset) {
      draft = {
        ...draft,
        gridOperatorGln: preset.gln,
        gridOperatorName: preset.name,
        priceArea: preset.area,
        tariffChargeTypeCode: preset.defaultChargeTypeCode,
      };
    }
  }

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    await onSaveConfig({ ...draft });
    savedFeedback = 'Opsætning gemt og priser genberegnet.';
    setTimeout(() => (savedFeedback = null), 3000);
  }

  async function handleExport() {
    const json = await exportBackupJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stromoverblik-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImport(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const text = await file.text();
    await importBackupJson(text);
    await onBackupImported();
    savedFeedback = 'Backup gendannet!';
  }
</script>

<div class="space-y-8">
  <section class="card p-5 sm:p-7">
    <p class="eyebrow">Opsætning</p>
    <h2 class="mt-1 text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">El-aftale &amp; netselskab</h2>
    <p class="mt-2 text-sm leading-relaxed" style="color: var(--color-ink-muted); max-width: var(--measure-prose);">
      <strong>Vigtig skelnen:</strong> Dit <em>elselskab</em> (f.eks. EWII) leverer strømmen og opkræver tillæg.
      Dit <em>netselskab</em> ejer kablerne i jorden i dit område (i DK2 typisk <strong>Radius</strong> omkring Hovedstaden/Nordsjælland eller <strong>Cerius</strong> på det øvrige Sjælland) og bestemmer transportprisen.
    </p>

    <form class="mt-4 space-y-4" onsubmit={handleSubmit}>
      <div class="grid gap-4 sm:grid-cols-2">
        <div>
          <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="cfg-area">Landsdel / prisområde</label>
          <select
            id="cfg-area"
            value={draft.priceArea}
            onchange={(e) => (draft.priceArea = (e.currentTarget as HTMLSelectElement).value as PriceArea)}
            class="input-field"
          >
            <option value="DK2">DK2: Danmark Øst (Sjælland, Lolland-Falster, Bornholm)</option>
            <option value="DK1">DK1: Danmark Vest (Jylland &amp; Fyn)</option>
          </select>
        </div>

        <div>
          <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="cfg-dso">Netselskab (ejer kablerne hvor du bor)</label>
          <select
            id="cfg-dso"
            value={draft.gridOperatorGln}
            onchange={(e) => handlePresetChange((e.currentTarget as HTMLSelectElement).value)}
            class="input-field"
          >
            {#each GRID_OPERATOR_PRESETS as p}
              <option value={p.gln}>{p.name} ({p.area}: {p.regionHint})</option>
            {/each}
          </select>
        </div>

        <div>
          <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="cfg-supplier">Elselskab</label>
          <input
            id="cfg-supplier"
            type="text"
            bind:value={draft.supplierName}
            class="input-field"
          />
        </div>

        <div>
          <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="cfg-markup">
            Elselskabets tillæg i kr./kWh ekskl. moms (f.eks. 0.04 = 4 øre)
          </label>
          <input
            id="cfg-markup"
            type="number"
            step="0.001"
            bind:value={draft.supplierMarkupDkkPerKwh}
            class="input-field num"
          />
        </div>
      </div>

      <details class="stat-cell">
        <summary class="text-link cursor-pointer select-none text-xs">
          Avancerede indstillinger (netselskabets GLN-nummer og tarifkode)
        </summary>
        <div class="mt-3 grid gap-4 sm:grid-cols-2">
          <div>
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="cfg-gln">Netselskab GLN</label>
            <input
              id="cfg-gln"
              type="text"
              bind:value={draft.gridOperatorGln}
              class="input-field num"
            />
          </div>

          <div>
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="cfg-code">Tarifkode (tom = find automatisk)</label>
            <input
              id="cfg-code"
              type="text"
              bind:value={draft.tariffChargeTypeCode}
              placeholder="F.eks. DT_C_01"
              class="input-field num"
            />
          </div>
        </div>
      </details>

      <label class="flex items-center gap-2 text-xs" style="color: var(--color-ink);">
        <input
          type="checkbox"
          bind:checked={draft.hasReducedElectricHeatingTax}
        />
        Reduceret elafgift (elvarme / varmepumpe over 4.000 kWh/år)
      </label>

      <div class="flex items-center gap-3">
        <button
          type="submit"
          class="btn-primary px-4 py-2 text-sm"
        >
          Gem indstillinger
        </button>
        {#if savedFeedback}
          <span class="text-xs" style="color: var(--color-cheap);">{savedFeedback}</span>
        {/if}
      </div>
    </form>
  </section>

  <section class="card p-5 sm:p-7">
    <p class="eyebrow">Privatliv &amp; eksport</p>
    <h2 class="mt-1 text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">Sikkerhedskopi (ingen brugerkonto)</h2>
    <p class="mt-2 text-sm" style="color: var(--color-ink-muted); max-width: var(--measure-prose);">
      Alle dine indstillinger og apparater gemmes kun på din egen enhed. Gem en fil her, hvis du vil flytte din opsætning mellem mobil og computer.
    </p>
    <div class="mt-4 flex flex-wrap gap-3">
      <button
        type="button"
        onclick={handleExport}
        class="btn-secondary px-4 py-2 text-xs"
      >
        Gem sikkerhedskopi
      </button>
      <label class="btn-secondary cursor-pointer px-4 py-2 text-xs">
        Indlæs sikkerhedskopi
        <input type="file" accept="application/json,.json" class="sr-only" onchange={handleImport} />
      </label>
    </div>
  </section>
</div>
