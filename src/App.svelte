<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type {
    DatahubPricelistRecord,
    DayAheadPriceRecord,
    Device,
    HouseholdTariffConfig,
  } from './domain/types';
  import { buildPriceSlots } from './domain/pricing/tariffEngine';
  import { HOUR_MS } from './domain/pricing/time';
  import { planShiftables } from './domain/appliances';
  import { findCurrentSlot, findHourExtremes } from './domain/horizon';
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
  import DetailPage from './ui/DetailPage.svelte';
  import DeviceCosts from './ui/DeviceCosts.svelte';
  import PriceChart from './ui/PriceChart.svelte';
  import RunPlan from './ui/RunPlan.svelte';
  import DevicesTab from './ui/DevicesTab.svelte';
  import CalibrationTab from './ui/CalibrationTab.svelte';
  import SettingsTab from './ui/SettingsTab.svelte';

  type TabId = 'overview' | 'devices' | 'calibration' | 'settings';
  /** A page one step below a tab */
  type Detail = { page: 'prices'; slotStartUtcMs: number } | { page: 'plan'; deviceId: string };
  /** Kept in the browser history, so the phone's back gesture closes a detail page */
  interface View {
    tab: TabId;
    detail: Detail | null;
    scrollY: number;
  }
  type ThemeMode = 'light' | 'dark';

  const TABS: { id: TabId; label: string; icon: string }[] = [
    { id: 'overview', label: 'Overblik', icon: 'M13 2 4.5 13.5H12L11 22l8.5-11.5H12L13 2Z' },
    { id: 'devices', label: 'Apparater', icon: 'M12 22v-5M9 8V2M15 8V2M18 8v5a6 6 0 0 1-12 0V8Z' },
    { id: 'calibration', label: 'Elregning', icon: 'M6 2h12v20l-3-2-3 2-3-2-3 2V2ZM9.5 7.5h5M9.5 12h5' },
    { id: 'settings', label: 'Indstillinger', icon: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4' },
  ];

  let view = $state.raw<View>({ tab: 'overview', detail: null, scrollY: 0 });
  let activeTab = $derived(view.tab);
  /** Opens the form on the device tab. A null id opens an empty form */
  let formRequest = $state.raw<{ deviceId: string | null } | null>(null);
  let costDays = $state(30);
  let costDeviceId = $state<string | null>(null);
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

  let current = $derived(findCurrentSlot(livePriceSlots, nowUtcMs));
  let extremes = $derived(findHourExtremes(livePriceSlots, nowUtcMs));
  let plan = $derived(planShiftables(devices, livePriceSlots, nowUtcMs));

  // The landscape comes first on the overview, so it shows warnings below itself
  let showsLandscape = $derived(activeTab === 'overview' && !view.detail && current !== null);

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

  async function showView(next: View) {
    view = next;
    await tick();
    window.scrollTo({ top: next.scrollY, behavior: 'instant' });
  }

  function handlePopState(e: PopStateEvent) {
    formRequest = null;
    void showView((e.state as View | null) ?? { tab: 'overview', detail: null, scrollY: 0 });
  }

  function openDetail(detail: Detail) {
    formRequest = null;
    history.replaceState({ ...view, scrollY: window.scrollY }, '');
    const next: View = { tab: view.tab, detail, scrollY: 0 };
    history.pushState(next, '');
    void showView(next);
  }

  onMount(() => {
    history.scrollRestoration = 'manual';
    history.replaceState(view, '');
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

  function openTab(id: TabId) {
    if (view.detail && view.tab === id) {
      history.back();
      return;
    }
    formRequest = null;
    const next: View = { tab: id, detail: null, scrollY: 0 };
    history.replaceState(next, '');
    void showView(next);
  }

  async function editDevice(deviceId: string | null) {
    if (view.tab !== 'devices') openTab('devices');
    await tick();
    formRequest = { deviceId };
  }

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
    // IndexedDB cannot store Svelte's reactive proxies, such as the load profile of an existing device
    await saveDevice($state.snapshot(device));
    devices = await loadDevices();
  }

  async function handleDeleteDevice(id: string) {
    await deleteDevice(id);
    devices = await loadDevices();
  }
</script>

<svelte:window onpopstate={handlePopState} />

<a href="#main-content" class="skip-link">Spring til hovedindhold</a>

<div class="mx-auto flex min-h-screen max-w-5xl flex-col px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:px-6 md:pb-16 md:pt-7">
  <header class="relative z-10 flex h-[var(--app-header-height)] items-center justify-between gap-3 md:mb-9 md:h-auto md:flex-wrap md:gap-4">
    <!-- Brand Mark & Metadata -->
    <div class="flex items-center gap-3">
      <div
        class="hidden h-10 w-10 shrink-0 items-center justify-center rounded-2xl lg:flex"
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
        <p class="hidden text-xs lg:block" style="color: var(--color-ink-muted);">
          {config.gridOperatorName.replace(/ A\/S$/i, '')} · {config.supplierName} · Alt inkl. moms
        </p>
      </div>
    </div>

    <!-- Pill navigation from tablet size and up; phones get the tab bar at the bottom -->
    <nav aria-label="Hovednavigation" class="order-3 hidden md:order-2 md:block">
      <div
        class="inline-flex items-center gap-1 rounded-full p-1"
        style="background-color: var(--color-surface); border: 1px solid var(--border-hairline); box-shadow: var(--shadow-card);"
      >
        {#each TABS as tab (tab.id)}
          {@const isActive = activeTab === tab.id}
          <button
            type="button"
            aria-current={isActive ? 'page' : undefined}
            class="cursor-pointer whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs transition"
            style={isActive
              ? 'background-color: var(--color-action); color: var(--color-action-ink); font-weight: 600;'
              : 'color: var(--color-ink-muted); font-weight: 500;'}
            onclick={() => openTab(tab.id)}
          >
            {tab.label}{#if tab.id === 'devices'}<span class="num ml-1 opacity-75">{enabledDeviceCount}</span>{/if}
          </button>
        {/each}
      </div>
    </nav>

    <!-- Quiet Utility Icon Controls -->
    <div class="order-2 flex items-center gap-2 md:order-3">
      <button
        type="button"
        disabled={loading}
        onclick={() => refreshMarketData(true)}
        aria-label={loading ? 'Henter priser' : 'Opdatér priser'}
        title={loading ? 'Henter priser…' : 'Opdatér priser'}
        class="inline-flex h-11 cursor-pointer items-center gap-1.5 md:h-9 rounded-full px-3 text-xs font-medium transition hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-50"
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
        <span class="num max-[359px]:hidden">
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
        class="inline-flex h-11 w-11 cursor-pointer md:h-9 md:w-9 items-center justify-center rounded-full transition hover:opacity-80"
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

  {#if errorMsg && !showsLandscape}
    <div
      role="alert"
      class="mb-6 rounded-2xl px-4 py-3 text-xs"
      style="background-color: var(--color-expensive-bg); border: 1px solid var(--color-expensive-border); color: var(--color-expensive);"
    >
      {errorMsg}
    </div>
  {/if}

  <main id="main-content" class="flex-1" class:pt-4={!showsLandscape}>
    {#if view.detail}
      <DetailPage backLabel={TABS.find((t) => t.id === activeTab)?.label ?? ''} onBack={() => history.back()}>
        {#if view.detail.page === 'prices'}
          <PriceChart
            slots={livePriceSlots}
            {devices}
            {config}
            {nowUtcMs}
            cheapestHourUtcMs={extremes?.cheapest.hourUtcMs ?? null}
            initialUtcMs={view.detail.slotStartUtcMs}
          />
        {:else}
          <RunPlan
            recommendations={plan.planned}
            unplannable={plan.unplannable}
            {nowUtcMs}
            focusDeviceId={view.detail.deviceId}
          />
        {/if}
      </DetailPage>
    {:else if activeTab === 'overview'}
      {#if loading && livePriceSlots.length === 0}
        <div class="flex min-h-[60svh] flex-col items-center justify-center p-8 text-center">
          <div class="mx-auto mb-3 h-8 w-8 animate-spin rounded-full border-2 border-t-transparent" style="border-color: var(--border-strong); border-top-color: var(--color-ink);"></div>
          <p class="text-sm font-medium" style="color: var(--color-ink);">Henter friske elpriser og tariffer…</p>
          <p class="mt-1 text-xs" style="color: var(--color-ink-muted);">Forbinder til Energi Data Service ({config.priceArea})</p>
        </div>
      {:else if current}
        <OverviewTab
          slots={livePriceSlots}
          {current}
          {extremes}
          {plan}
          {nowUtcMs}
          warning={errorMsg}
          onOpenPrices={(slotStartUtcMs) => openDetail({ page: 'prices', slotStartUtcMs })}
          onOpenPlan={(deviceId) => openDetail({ page: 'plan', deviceId })}
          onAddDevice={() => editDevice(null)}
        />
      {:else}
        <p class="text-sm" style="color: var(--color-ink-muted);">Ingen prisdata tilgængelig endnu.</p>
      {/if}
    {:else if activeTab === 'devices'}
      <div class="space-y-12 md:space-y-14">
        {#if allPriceSlots.length > 0}
          <DeviceCosts
            slots={livePriceSlots}
            historicalSlots={allPriceSlots}
            {devices}
            priceNow={current?.isLive ? current.slot.totalInclVatDkkPerKwh : null}
            recommendations={plan.planned}
            {nowUtcMs}
            bind:selectedDays={costDays}
            bind:selectedId={costDeviceId}
            onFindTime={(deviceId) => openDetail({ page: 'plan', deviceId })}
            onEditDevice={editDevice}
          />
        {/if}
        <DevicesTab {devices} {formRequest} onSave={handleSaveDevice} onDelete={handleDeleteDevice} />
      </div>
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
    <p class="md:hidden">{config.gridOperatorName.replace(/ A\/S$/i, '')} · {config.supplierName} · Alt inkl. moms</p>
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

<nav aria-label="Hovednavigation" class="tab-bar">
  {#each TABS as tab (tab.id)}
    {@const isActive = activeTab === tab.id}
    <button type="button" aria-current={isActive ? 'page' : undefined} class="tab-bar-item" onclick={() => openTab(tab.id)}>
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={isActive ? 2.2 : 1.8} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d={tab.icon} />
      </svg>
      {tab.label}
    </button>
  {/each}
</nav>
