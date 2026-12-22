<script lang="ts">
  import { onMount } from 'svelte';
  import type {
    DatahubPricelistRecord,
    DayAheadPriceRecord,
    Device,
    HouseholdTariffConfig,
  } from './domain/types';
  import { buildPriceSlots } from './domain/pricing/tariffEngine';
  import { HOUR_MS } from './domain/pricing/time';
  import {
    DEFAULT_HOUSEHOLD_CONFIG,
    deleteDevice,
    loadDevices,
    loadHouseholdConfig,
    saveDevice,
    saveHouseholdConfig,
  } from './data/db';
  import { fetchAllTariffs, fetchSpotPrices } from './data/energiDataService';
  import OverviewTab from './ui/OverviewTab.svelte';
  import DevicesTab from './ui/DevicesTab.svelte';
  import CalibrationTab from './ui/CalibrationTab.svelte';
  import SettingsTab from './ui/SettingsTab.svelte';

  type TabId = 'overview' | 'devices' | 'calibration' | 'settings';
  type ThemeMode = 'light' | 'dark';

  let activeTab = $state<TabId>('overview');
  let theme = $state<ThemeMode>('light');
  let config = $state<HouseholdTariffConfig>({ ...DEFAULT_HOUSEHOLD_CONFIG });
  let devices = $state<Device[]>([]);
  let spotRecords = $state<DayAheadPriceRecord[]>([]);
  let gridTariffRecords = $state<DatahubPricelistRecord[]>([]);
  let energinetTariffRecords = $state<DatahubPricelistRecord[]>([]);
  let loading = $state(true);
  let errorMsg = $state<string | null>(null);
  let lastUpdatedMs = $state<number | null>(null);
  let nowUtcMs = $state(Date.now());

  let allPriceSlots = $derived(
    buildPriceSlots({
      spotRecords,
      gridTariffRecords,
      energinetTariffRecords,
      config,
    }),
  );

  // Live window (seneste 24t + fremadrettet i dag/i morgen) til "Lige nu", graf og 24t flytning
  let livePriceSlots = $derived(
    allPriceSlots.filter((s) => s.slotStartUtcMs >= nowUtcMs - 24 * HOUR_MS),
  );

  let enabledDeviceCount = $derived(devices.filter((d) => d.enabled).length);

  async function refreshMarketData(forceRefresh = false) {
    loading = true;
    errorMsg = null;
    try {
      const now = Date.now();
      nowUtcMs = now;
      // Enkelt samlet kald (30 dages historik + 48t frem) afrundet til hele timer for stabil cache
      const DAY_MS = 24 * HOUR_MS;
      const startMs = Math.floor((now - 30 * DAY_MS) / DAY_MS) * DAY_MS;
      const endMs = Math.ceil((now + 48 * HOUR_MS) / HOUR_MS) * HOUR_MS;

      const [spotsResult, tariffsResult] = await Promise.allSettled([
        fetchSpotPrices(config.priceArea, startMs, endMs, forceRefresh),
        fetchAllTariffs(config.gridOperatorGln, false),
      ]);

      const warnings: string[] = [];

      if (spotsResult.status === 'fulfilled') {
        spotRecords = spotsResult.value.records;
        lastUpdatedMs = spotsResult.value.fetchedAtMs;
        if (spotsResult.value.warning) warnings.push(spotsResult.value.warning);
      } else {
        const err = spotsResult.reason;
        warnings.push(
          err instanceof Error ? err.message : 'Kunne ikke hente spotpriser fra Energi Data Service.',
        );
      }

      if (tariffsResult.status === 'fulfilled') {
        gridTariffRecords = tariffsResult.value.gridRecords;
        energinetTariffRecords = tariffsResult.value.energinetRecords;
        if (tariffsResult.value.warning) warnings.push(tariffsResult.value.warning);
      } else {
        const err = tariffsResult.reason;
        warnings.push(
          err instanceof Error ? err.message : 'Kunne ikke hente nettariffer fra Energi Data Service.',
        );
      }

      if (warnings.length > 0) {
        errorMsg = warnings.join(' ');
      }
    } finally {
      loading = false;
    }
  }

  async function init() {
    config = await loadHouseholdConfig();
    devices = await loadDevices();
    await refreshMarketData(false);
  }

  function applyTheme(next: ThemeMode) {
    theme = next;
    document.documentElement.dataset.theme = next;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', next === 'dark' ? '#0D0F12' : '#F6F4EF');
    }
    try {
      localStorage.setItem('stromoverblik_theme', next);
    } catch {
      // ignore storage errors
    }
  }

  function toggleTheme() {
    applyTheme(theme === 'light' ? 'dark' : 'light');
  }

  onMount(() => {
    try {
      const saved = localStorage.getItem('stromoverblik_theme');
      if (saved === 'dark' || saved === 'light') {
        applyTheme(saved);
      } else {
        applyTheme('light');
      }
    } catch {
      applyTheme('light');
    }
    void init();
    const timer = setInterval(() => {
      nowUtcMs = Date.now();
    }, 60_000);
    return () => clearInterval(timer);
  });

  async function handleSaveConfig(next: HouseholdTariffConfig) {
    const needsFetch =
      next.priceArea !== config.priceArea || next.gridOperatorGln !== config.gridOperatorGln;
    config = next;
    await saveHouseholdConfig(next);
    if (needsFetch) {
      await refreshMarketData(false);
    }
  }

  async function handleSaveDevice(device: Device) {
    await saveDevice(device);
    devices = await loadDevices();
  }

  async function handleDeleteDevice(id: string) {
    await deleteDevice(id);
    devices = await loadDevices();
  }
</script>

<a href="#main-content" class="skip-link">Spring til hovedindhold</a>

<div class="mx-auto flex min-h-screen max-w-5xl flex-col px-4 pb-16 pt-5 sm:px-6 sm:pt-7">
  <header class="mb-7 flex flex-wrap items-center justify-between gap-4 sm:mb-9">
    <!-- Brand Mark & Metadata -->
    <div class="flex items-center gap-3">
      <div
        class="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl"
        style="background-color: var(--color-action); color: var(--color-action-ink);"
        aria-hidden="true"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
          <path d="M13 2L4.5 13.5H12L11 22L19.5 10.5H12L13 2Z" />
        </svg>
      </div>
      <div>
        <div class="flex items-center gap-2">
          <h1 class="text-lg font-semibold tracking-tight" style="color: var(--color-ink);">
            Strømoverblik
          </h1>
          <span
            class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium"
            style="background-color: var(--color-surface); border: 1px solid var(--border-hairline); color: var(--color-ink-muted);"
          >
            <span class="h-1.5 w-1.5 rounded-full" style="background-color: var(--color-cheap-bar);"></span>
            {config.priceArea}
          </span>
        </div>
        <p class="text-xs" style="color: var(--color-ink-muted);">
          {config.gridOperatorName.replace(/ A\/S$/i, '')} · {config.supplierName} · Alt inkl. moms
        </p>
      </div>
    </div>

    <!-- Centered Floating Pill Navigation -->
    <nav aria-label="Hovednavigation" class="order-3 w-full overflow-x-auto sm:order-2 sm:w-auto">
      <div
        class="inline-flex min-w-full items-center gap-1 rounded-full p-1 sm:min-w-0"
        style="background-color: var(--color-surface); border: 1px solid var(--border-hairline); box-shadow: var(--shadow-card);"
      >
        {#each [
          { id: 'overview', label: 'Overblik', count: null },
          { id: 'devices', label: 'Apparater', count: enabledDeviceCount },
          { id: 'calibration', label: 'Elregning', count: null },
          { id: 'settings', label: 'Indstillinger', count: null },
        ] as tab}
          {@const isActive = activeTab === tab.id}
          <button
            type="button"
            aria-current={isActive ? 'page' : undefined}
            class="flex-1 cursor-pointer whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs transition sm:flex-none"
            style={isActive
              ? 'background-color: var(--color-action); color: var(--color-action-ink); font-weight: 600;'
              : 'color: var(--color-ink-muted); font-weight: 500;'}
            onclick={() => (activeTab = tab.id as TabId)}
          >
            {tab.label}{#if tab.count !== null}<span class="num ml-1 opacity-75">{tab.count}</span>{/if}
          </button>
        {/each}
      </div>
    </nav>

    <!-- Quiet Utility Icon Controls -->
    <div class="order-2 flex items-center gap-2 sm:order-3">
      <button
        type="button"
        disabled={loading}
        onclick={() => refreshMarketData(true)}
        aria-label={loading ? 'Henter priser' : 'Opdatér priser'}
        title={loading ? 'Henter priser…' : 'Opdatér priser'}
        class="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
        style="background-color: var(--color-surface); border: 1px solid var(--border-hairline); color: var(--color-ink-muted);"
      >
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class={loading ? 'animate-spin' : ''}
          aria-hidden="true"
        >
          <path d="M21 12a9 9 0 1 1-2.64-6.36" />
          <path d="M21 3v6h-6" />
        </svg>
        <span class="num">
          {#if loading}
            Henter…
          {:else if lastUpdatedMs}
            {new Date(lastUpdatedMs).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' })}
          {:else}
            Opdatér
          {/if}
        </span>
      </button>

      <button
        type="button"
        onclick={toggleTheme}
        aria-label={theme === 'light' ? 'Skift til mørkt tema' : 'Skift til lyst tema'}
        title={theme === 'light' ? 'Skift til mørkt tema' : 'Skift til lyst tema'}
        class="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full transition hover:opacity-80"
        style="background-color: var(--color-surface); border: 1px solid var(--border-hairline); color: var(--color-ink);"
      >
        {#if theme === 'light'}
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
          </svg>
        {:else}
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="5" />
            <line x1="12" y1="1" x2="12" y2="3" />
            <line x1="12" y1="21" x2="12" y2="23" />
            <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
            <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
            <line x1="1" y1="12" x2="3" y2="12" />
            <line x1="21" y1="12" x2="23" y2="12" />
            <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
            <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
          </svg>
        {/if}
      </button>
    </div>
  </header>

  {#if errorMsg}
    <div
      role="alert"
      class="mb-6 rounded-2xl px-4 py-3 text-xs"
      style="background-color: var(--color-expensive-bg); border: 1px solid var(--color-expensive-border); color: var(--color-expensive);"
    >
      {errorMsg}
    </div>
  {/if}

  <main id="main-content" class="flex-1">
    {#if activeTab === 'overview'}
      {#if loading && livePriceSlots.length === 0}
        <div class="card card-elevated p-8 text-center">
          <div class="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-t-transparent" style="border-color: var(--border-strong); border-top-color: var(--color-ink);"></div>
          <p class="text-sm font-medium" style="color: var(--color-ink);">Henter friske elpriser og tariffer…</p>
          <p class="mt-1 text-xs" style="color: var(--color-ink-muted);">Forbinder til Energi Data Service ({config.priceArea})</p>
        </div>
      {:else}
        <OverviewTab slots={livePriceSlots} historicalSlots={allPriceSlots} {devices} {config} {nowUtcMs} />
      {/if}
    {:else if activeTab === 'devices'}
      <DevicesTab {devices} onSave={handleSaveDevice} onDelete={handleDeleteDevice} />
    {:else if activeTab === 'calibration'}
      <CalibrationTab {config} {devices} {gridTariffRecords} {energinetTariffRecords} />
    {:else}
      <SettingsTab {config} onSaveConfig={handleSaveConfig} onBackupImported={init} />
    {/if}
  </main>

  <footer
    class="mt-14 flex flex-wrap items-center justify-between gap-2 pt-5 text-xs"
    style="border-top: 1px solid var(--border-hairline); color: var(--color-ink-subtle);"
  >
    <p>100 % privat · Ingen brugerkonto · Dine data gemmes kun på din egen enhed.</p>
    <p>
      Priser &amp; tariffer fra
      <a
        href="https://www.energidataservice.dk"
        target="_blank"
        rel="noopener noreferrer"
        class="text-link"
      >
        Energi Data Service <span aria-hidden="true">↗</span><span class="sr-only"> (åbner i ny fane)</span>
      </a>
    </p>
  </footer>
</div>
