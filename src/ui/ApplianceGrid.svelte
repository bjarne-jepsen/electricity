<script lang="ts">
  import { Tween, prefersReducedMotion } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import type { Device, DevicePeriodEstimate, PeriodCostSummary, ShiftRecommendation } from '../domain/types';
  import { inferApplianceKind, type ApplianceKind } from '../domain/devices/kind';
  import { getCycleTotalKwh } from '../domain/devices/profiles';
  import { canStartNow, estimatePowerNow, layoutBento } from '../domain/appliances';
  import type { PriceTier } from '../domain/horizon';
  import { formatLocalTime } from '../domain/pricing/time';
  import ApplianceArt from './ApplianceArt.svelte';
  import { restWhenHidden } from './inView';
  import { fmtDkk, fmtDkkPerKwh, fmtDkkShort, fmtKwh, fmtPercent, fmtWatts } from './format';

  interface Props {
    devices: Device[];
    summary: PeriodCostSummary;
    days: number;
    basisText: string;
    /** Null when there is no price for right now */
    priceNow: number | null;
    tier: PriceTier;
    recommendations: Map<string, ShiftRecommendation>;
    nowUtcMs: number;
    onDaysChange: (days: number) => void;
    onFindTime: (deviceId: string) => void;
    onEditDevice: (deviceId: string | null) => void;
  }

  let {
    devices,
    summary,
    days,
    basisText,
    priceNow,
    tier,
    recommendations,
    nowUtcMs,
    onDaysChange,
    onFindTime,
    onEditDevice,
  }: Props = $props();

  const PERIODS = [
    { days: 1, label: '1 dag' },
    { days: 7, label: '7 dage' },
    { days: 30, label: '30 dage' },
    { days: 365, label: '1 år' },
  ];
  const MAX_TILES = 8;
  const REST_ID = 'rest';
  const GAP = 8;
  const BASE_HEIGHT = 384;

  interface TileView {
    id: string;
    name: string;
    kind: ApplianceKind;
    cost: number;
    saving: number;
    kwh: number;
    isOn: boolean;
    /** Shiftable, and no real saving in waiting */
    canStart: boolean;
    note: string;
  }

  let width = $state(358);
  let selectedId = $state<string | null>(null);

  let deviceById = $derived(new Map(devices.map((d) => [d.id, d])));
  let rows = $derived(summary.byDevice);
  let power = $derived(new Map(devices.map((d) => [d.id, estimatePowerNow(d, nowUtcMs)])));

  // The dearest devices get a tile each. When there are many, the cheapest share one.
  let mainRows = $derived(rows.length > MAX_TILES ? rows.slice(0, MAX_TILES - 1) : rows);
  let restRows = $derived(rows.slice(mainRows.length));

  const sum = (list: DevicePeriodEstimate[], key: 'estimatedCostInclVatDkk' | 'smartSavingDkk' | 'estimatedKwh') =>
    list.reduce((total, row) => total + row[key], 0);

  function canStart(deviceId: string): boolean {
    const rec = recommendations.get(deviceId);
    return rec !== undefined && canStartNow(rec);
  }

  function noteFor(row: DevicePeriodEstimate): string {
    const rec = recommendations.get(row.deviceId);
    if (!rec) return fmtKwh(row.estimatedKwh);
    if (canStartNow(rec)) return 'Start bare nu';
    return `Billigst ${formatLocalTime(rec.cheapestWindowStartUtcMs)}`;
  }

  let views = $derived.by(() => {
    const list: TileView[] = mainRows.map((row) => ({
      id: row.deviceId,
      name: row.deviceName,
      kind: inferApplianceKind(row.deviceName),
      cost: row.estimatedCostInclVatDkk,
      saving: row.smartSavingDkk,
      kwh: row.estimatedKwh,
      isOn: power.get(row.deviceId)?.isOn ?? false,
      canStart: canStart(row.deviceId),
      note: noteFor(row),
    }));
    if (restRows.length > 0) {
      list.push({
        id: REST_ID,
        name: `${restRows.length} andre`,
        kind: 'generic',
        cost: sum(restRows, 'estimatedCostInclVatDkk'),
        saving: sum(restRows, 'smartSavingDkk'),
        kwh: sum(restRows, 'estimatedKwh'),
        isOn: restRows.some((row) => power.get(row.deviceId)?.isOn),
        canStart: false,
        note: fmtKwh(sum(restRows, 'estimatedKwh')),
      });
    }
    return list;
  });

  let layout = $derived(
    layoutBento(views.map((v) => ({ id: v.id, cost: v.cost })), width + GAP, BASE_HEIGHT),
  );
  let tileById = $derived(new Map(layout.tiles.map((r) => [r.id, r])));

  let selected = $derived(views.find((v) => v.id === selectedId) ?? views[0] ?? null);
  let selectedDevice = $derived(selected ? deviceById.get(selected.id) : undefined);
  let selectedRec = $derived(selected ? recommendations.get(selected.id) : undefined);

  let enabledDevices = $derived(devices.filter((d) => d.enabled));
  let wattsNow = $derived(enabledDevices.reduce((total, d) => total + (power.get(d.id)?.watts ?? 0), 0));

  let shareOf = (cost: number) =>
    summary.totalCostInclVatDkk > 0 ? cost / summary.totalCostInclVatDkk : 0;

  // What one use costs, which is easier to act on than a monthly sum
  let useFact = $derived.by(() => {
    if (!selected || !selectedDevice) return null;
    if (selectedDevice.category === 'baseload') {
      return { label: 'Pr. døgn', value: fmtDkk(selected.cost / days) };
    }
    if (priceNow === null) return null;
    if (selectedDevice.category === 'behavioral') {
      return { label: 'Én time nu', value: fmtDkk((selectedDevice.activeWatts / 1000) * priceNow) };
    }
    const cycleCost = selectedRec?.runNowCostDkk ?? getCycleTotalKwh(selectedDevice.profileKwhPer15Min) * priceNow;
    return { label: 'Én kørsel nu', value: fmtDkk(cycleCost) };
  });

  // Starts at the first known total, so the page does not open with a count-up
  const total = Tween.of(() => summary.totalCostInclVatDkk, {
    duration: () => (prefersReducedMotion.current ? 0 : 500),
    easing: cubicOut,
  });

  const ARIA_PERIOD: Record<number, string> = { 1: 'på et døgn', 7: 'på 7 dage', 30: 'på 30 dage', 365: 'på et år' };
</script>

<section id="apparat-omkostninger" use:restWhenHidden>
  <div class="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
    <h2 class="text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">Hvad koster dine apparater?</h2>

    <div role="group" aria-label="Vælg tidsperiode" class="periods">
      {#each PERIODS as p (p.days)}
        <button type="button" aria-pressed={days === p.days} onclick={() => onDaysChange(p.days)}>{p.label}</button>
      {/each}
    </div>
  </div>

  {#if views.length === 0}
    <div class="card mt-5 flex flex-col items-start gap-4 p-5">
      <p class="text-sm" style="color: var(--color-ink-muted);">
        Du har ingen aktive apparater. Tilføj et, eller slå et til, så kan du se her, hvad det koster.
      </p>
      <button type="button" class="btn-primary px-4 py-2 text-sm" onclick={() => onEditDevice(null)}>Tilføj apparat</button>
    </div>
  {:else}
    <div class="layout">
      <div class="overview" style="--tier: var(--color-{tier}-bar);">
        <div class="total">
          <p class="display-num total-cost">{fmtDkkShort(total.current)}</p>
          <p class="text-sm leading-snug" style="color: var(--color-ink-muted);">
            i alt {ARIA_PERIOD[days]}
            {#if summary.smartTimingSavingDkk >= 0.05}
              <strong class="total-saving">{fmtDkkShort(summary.smartTimingSavingDkk)} kan spares</strong>
            {/if}
          </p>
        </div>

        <div class="tiles" bind:clientWidth={width} style="height: {layout.height - GAP}px;">
          {#each views as view (view.id)}
            {@const tile = tileById.get(view.id)}
            {#if tile}
              {@const isSelected = selected?.id === view.id}
              {@const isLive = view.isOn || view.canStart}
              {@const spacious = tile.height >= 136}
              {@const savingShare = view.cost > 0 ? Math.min(1, view.saving / view.cost) : 0}
              {@const oneLine = tile.height < 114}
              <!-- In narrow tiles the drawing sits below the text, not beside it -->
              {@const textHeight = tile.width >= 200 ? 24 : spacious ? 86 : oneLine ? 42 : 58}
              {@const artSize = Math.min(tile.height - GAP - 20 - textHeight, tile.width * 0.4, 96)}
              {@const bestTime = spacious ? undefined : recommendations.get(view.id)?.cheapestWindowStartUtcMs}
              <button
                type="button"
                class="tile"
                class:selected={isSelected}
                aria-pressed={isSelected}
                aria-label="{view.name}: {fmtDkk(view.cost)} {ARIA_PERIOD[days]}{view.isOn ? ', bruger strøm nu' : ''}"
                style="left: {tile.x}px; top: {tile.y}px; width: {tile.width - GAP}px; height: {tile.height - GAP}px;"
                onclick={() => (selectedId = view.id)}
              >
                {#if savingShare > 0.01}
                  <span class="saving" style="height: {(savingShare * 100).toFixed(1)}%;"></span>
                {/if}
                {#if isLive}
                  <span class="live"></span>
                {/if}
                <span class="tile-name" class:one-line={oneLine} class:beside-live={isLive}>{view.name}</span>
                <span class="display-num tile-cost" class:large={spacious && tile.width >= 150}>{fmtDkkShort(view.cost)}</span>
                {#if spacious}
                  <span class="tile-note" class:good={recommendations.has(view.id)}>{view.note}</span>
                {/if}
                {#if bestTime !== undefined}
                  <span class="tile-best">{#if view.canStart}Start<br />bare nu{:else}Billigst<br />{formatLocalTime(bestTime)}{/if}</span>
                {/if}
                <span class="tile-art">
                  <ApplianceArt
                    kind={view.kind}
                    size={artSize}
                    running={isLive || isSelected}
                    glow={isLive ? 'var(--tier)' : undefined}
                  />
                </span>
              </button>
            {/if}
          {/each}
        </div>

        <ul class="legend">
          <li><span class="live-key" aria-hidden="true"></span>Kører nu efter dine vaner, eller kan bare startes nu</li>
          <li><span class="saving-key" aria-hidden="true"></span>Kan spares med timing</li>
        </ul>
      </div>

      <div class="beside">
        {#if selected}
          <div class="card detail" aria-live="polite">
            <div class="flex items-start justify-between gap-3">
              <h3 class="text-lg font-semibold leading-snug tracking-tight">{selected.name}</h3>
              <span class="display-num shrink-0 whitespace-nowrap text-2xl font-bold leading-tight">{fmtDkkShort(selected.cost)}</span>
            </div>

            <dl class="facts">
              <div>
                <dt>Andel</dt>
                <dd>{fmtPercent(shareOf(selected.cost))}</dd>
              </div>
              <div>
                <dt>Forbrug</dt>
                <dd>{fmtKwh(selected.kwh)}</dd>
              </div>
              {#if useFact}
                <div>
                  <dt>{useFact.label}</dt>
                  <dd>{useFact.value}</dd>
                </div>
              {/if}
            </dl>

            {#if selected.id === REST_ID}
              <ul class="rest">
                {#each restRows as row (row.deviceId)}
                  <li>
                    <button type="button" onclick={() => onEditDevice(row.deviceId)}>{row.deviceName}</button>
                    <span>{fmtDkk(row.estimatedCostInclVatDkk)}</span>
                  </li>
                {/each}
              </ul>
            {:else}
              {#if selected.saving >= 0.05}
                <p class="mt-4 text-sm" style="color: var(--color-ink-muted);">
                  <strong style="color: var(--color-cheap);">{fmtDkk(selected.saving)}</strong> kan spares, hvis du altid starter på dagens billigste tidspunkt.
                </p>
              {/if}
              <div class="mt-4 flex flex-wrap gap-2">
                {#if selectedRec}
                  <button type="button" class="btn-primary px-4 py-2 text-sm" onclick={() => onFindTime(selected.id)}>Find tidspunkt</button>
                {/if}
                <button type="button" class="btn-secondary px-4 py-2 text-sm" onclick={() => onEditDevice(selected.id)}>Redigér</button>
              </div>
            {/if}
          </div>
        {/if}

        <p class="text-xs" style="color: var(--color-ink-muted);">
          Lige nu bruger dine apparater ca. {fmtWatts(wattsNow)}{#if priceNow !== null}{' '}eller {fmtDkk((wattsNow / 1000) * priceNow)} i timen{/if}. Jo større felt, jo højere udgift. De mindste felter er tegnet lidt for store, så de kan læses. Beregnet ud fra {basisText}, i snit
          <span class="num">{fmtDkkPerKwh(summary.averagePriceInclVatDkkPerKwh)}</span>.
        </p>
      </div>
    </div>
  {/if}
</section>

<style>
  .periods {
    display: flex;
    width: 100%;
    padding: 4px;
    border-radius: var(--radius-control);
    background-color: var(--color-surface-inset);
  }

  .periods button {
    flex: 1;
    min-height: 44px;
    padding-inline: 0.75rem;
    border-radius: var(--radius-control);
    font-size: 0.875rem;
    font-weight: 500;
    white-space: nowrap;
    color: var(--color-ink-muted);
    cursor: pointer;
    transition: background-color 180ms ease, color 180ms ease;
  }

  .periods button[aria-pressed='true'] {
    background-color: var(--color-surface);
    color: var(--color-ink);
    font-weight: 600;
    box-shadow: var(--shadow-card);
  }

  .layout {
    display: grid;
    gap: 1.25rem;
    margin-top: 1.25rem;
  }

  .overview {
    min-width: 0;
  }

  .total {
    display: flex;
    align-items: center;
    gap: 0.875rem;
    margin-bottom: 1rem;
    font-variant-numeric: tabular-nums;
  }

  .total-cost {
    font-size: 2.75rem;
    font-weight: 700;
    line-height: 1;
    white-space: nowrap;
    color: var(--color-ink);
  }

  .total-saving {
    display: block;
    font-weight: 600;
    color: var(--color-cheap);
  }

  .tiles {
    position: relative;
  }

  .tile {
    position: absolute;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 10px 12px;
    overflow: hidden;
    border: 1px solid var(--border-hairline);
    border-radius: 16px;
    text-align: left;
    background-color: var(--color-surface);
    color: var(--color-ink);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition:
      left 500ms var(--ease-primary),
      top 500ms var(--ease-primary),
      width 500ms var(--ease-primary),
      height 500ms var(--ease-primary),
      border-color 180ms ease;
  }

  .tile.selected {
    border-color: var(--color-ink);
    box-shadow: inset 0 0 0 1px var(--color-ink);
  }

  /* The device is in use, or may as well start. The colour is the price level right now */
  .live,
  .live-key {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background-color: var(--tier);
  }

  .live {
    position: absolute;
    top: 13px;
    right: 12px;
  }

  .live::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background-color: var(--tier);
    animation: pulseBeacon 2.8s ease-out infinite;
  }

  .saving {
    position: absolute;
    inset: auto 0 0;
    border-top: 1px solid var(--color-cheap-border);
    background-color: var(--color-cheap-bg);
    transition: height 500ms var(--ease-primary);
  }

  .tile-name,
  .tile-cost,
  .tile-note {
    position: relative;
  }

  .tile-best {
    position: absolute;
    left: 12px;
    bottom: 9px;
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
    color: var(--color-cheap);
  }

  .tile-name.beside-live {
    padding-right: 14px;
  }

  .tile-name {
    font-size: 0.8125rem;
    font-weight: 500;
    line-height: 1.2;
    hyphens: auto;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
  }

  .tile-name.one-line {
    -webkit-line-clamp: 1;
    line-clamp: 1;
  }

  .tile-cost {
    margin-top: 2px;
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1.15;
    white-space: nowrap;
  }

  .tile-cost.large {
    font-size: 1.75rem;
  }

  .tile-note {
    margin-top: 3px;
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    color: var(--color-ink-muted);
  }

  .tile-note.good {
    font-weight: 600;
    color: var(--color-cheap);
  }

  .tile-art {
    position: absolute;
    right: 12px;
    bottom: 10px;
  }

  .beside {
    display: grid;
    align-content: start;
    gap: 1rem;
  }

  .legend {
    display: grid;
    gap: 0.375rem;
    margin-top: 0.875rem;
    font-size: 0.8125rem;
    color: var(--color-ink-muted);
  }

  .legend li {
    display: grid;
    grid-template-columns: 12px 1fr;
    align-items: center;
    gap: 0.5rem;
  }

  .saving-key {
    width: 12px;
    height: 12px;
    border: 1px solid var(--color-cheap-border);
    border-radius: 3px;
    background-color: var(--color-cheap-bg);
  }

  .detail {
    padding: 1.125rem;
  }

  .facts {
    display: grid;
    grid-template-columns: repeat(3, auto);
    justify-content: space-between;
    gap: 0.75rem;
    margin-top: 1rem;
  }

  .facts dt {
    font-size: 0.75rem;
    color: var(--color-ink-muted);
  }

  .facts dd {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .rest {
    margin-top: 0.75rem;
  }

  .rest li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    border-top: 1px solid var(--border-hairline);
    font-size: 0.875rem;
    font-variant-numeric: tabular-nums;
  }

  .rest button {
    min-height: 44px;
    text-align: left;
    text-decoration: underline;
    text-decoration-color: var(--border-strong);
    text-underline-offset: 3px;
    cursor: pointer;
  }

  @media (min-width: 640px) {
    .periods {
      width: auto;
    }

    .periods button {
      min-height: 36px;
    }
  }

  @media (min-width: 860px) {
    .layout {
      grid-template-columns: minmax(0, 1.45fr) minmax(280px, 1fr);
      gap: 2.5rem;
    }

    .beside {
      padding-top: 60px;
    }
  }
</style>
