<script lang="ts">
  import { Tween, prefersReducedMotion } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import type { Device, DevicePeriodEstimate, PeriodCostSummary, ShiftRecommendation } from '../domain/types';
  import { inferApplianceKind, type ApplianceKind } from '../domain/devices/kind';
  import { getCycleTotalKwh } from '../domain/devices/profiles';
  import { canStartNow, estimatePowerNow, layoutBento, tilePriceTiers, type TilePriceTiers } from '../domain/appliances';
  import { TIER_LIMITS, tierForPrice, type PriceTier } from '../domain/horizon';
  import { formatLocalTime } from '../domain/pricing/time';
  import ApplianceArt from './ApplianceArt.svelte';
  import { restWhenHidden } from './inView';
  import { fmtDkk, fmtDkkPerKwh, fmtDkkShort, fmtKwh, fmtNumber2, fmtPercent, fmtWatts } from './format';

  interface Props {
    devices: Device[];
    summary: PeriodCostSummary;
    days: number;
    basisText: string;
    /** Null when there is no price for right now */
    priceNow: number | null;
    recommendations: Map<string, ShiftRecommendation>;
    nowUtcMs: number;
    selectedId: string | null;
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
    recommendations,
    nowUtcMs,
    selectedId = $bindable(),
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
    /** Null for a neutral tile */
    tiers: TilePriceTiers | null;
    note: string;
    /** When to start a shiftable device, on two lines in narrow tiles */
    timing: [string, string] | null;
  }

  let width = $state(358);

  let deviceById = $derived(new Map(devices.map((d) => [d.id, d])));
  let rows = $derived(summary.byDevice);
  let power = $derived(new Map(devices.map((d) => [d.id, estimatePowerNow(d, nowUtcMs)])));

  // The dearest devices get a tile each. When there are many, the cheapest share one.
  let mainRows = $derived(rows.length > MAX_TILES ? rows.slice(0, MAX_TILES - 1) : rows);
  let restRows = $derived(rows.slice(mainRows.length));

  const sum = (list: DevicePeriodEstimate[], key: 'estimatedCostInclVatDkk' | 'smartSavingDkk' | 'estimatedKwh') =>
    list.reduce((total, row) => total + row[key], 0);

  const TIER_NAMES: Record<PriceTier, string> = { cheap: 'billig', normal: 'normal', expensive: 'dyr', peak: 'i spids' };

  // Each limit is written where its level starts
  const SCALE: { tier: PriceTier; label: string }[] = [
    { tier: 'cheap', label: 'kr./kWh' },
    { tier: 'normal', label: fmtNumber2(TIER_LIMITS.cheap) },
    { tier: 'expensive', label: fmtNumber2(TIER_LIMITS.normal) },
    { tier: 'peak', label: fmtNumber2(TIER_LIMITS.expensive) },
  ];
  const SCALE_TEXT =
    `Strømmen er billig under ${fmtDkkPerKwh(TIER_LIMITS.cheap)}, normal under ${fmtNumber2(TIER_LIMITS.normal)}, ` +
    `dyr under ${fmtNumber2(TIER_LIMITS.expensive)} og ellers i spids`;

  function tiersFor(deviceId: string): TilePriceTiers | null {
    const device = deviceById.get(deviceId);
    return device ? tilePriceTiers(device, recommendations.get(deviceId), priceNow, nowUtcMs) : null;
  }

  function timingFor(deviceId: string, tiers: TilePriceTiers | null): [string, string] | null {
    const rec = recommendations.get(deviceId);
    if (!rec) return null;
    // A tile that changes colour always says when, even if the saving is only a few øre
    if (canStartNow(rec) && tiers?.now === tiers?.cheapest) return ['Start', 'bare nu'];
    return ['Nu →', formatLocalTime(rec.cheapestWindowStartUtcMs)];
  }

  function describe(view: TileView): string {
    const parts = [`${view.name}: ${fmtDkk(view.cost)} ${ARIA_PERIOD[days]}`];
    if (view.isOn) parts.push('bruger strøm nu');
    if (view.tiers) parts.push(`strømmen er ${TIER_NAMES[view.tiers.now]} nu`);
    const rec = recommendations.get(view.id);
    if (rec && view.tiers && view.timing?.[0] !== 'Start') {
      parts.push(`${TIER_NAMES[view.tiers.cheapest]} på det billigste tidspunkt kl. ${formatLocalTime(rec.cheapestWindowStartUtcMs)}`);
    }
    return parts.join(', ');
  }

  let views = $derived.by(() => {
    const list: TileView[] = mainRows.map((row) => {
      const tiers = tiersFor(row.deviceId);
      return {
        id: row.deviceId,
        name: row.deviceName,
        kind: inferApplianceKind(row.deviceName),
        cost: row.estimatedCostInclVatDkk,
        saving: row.smartSavingDkk,
        kwh: row.estimatedKwh,
        isOn: power.get(row.deviceId)?.isOn ?? false,
        tiers,
        note: fmtKwh(row.estimatedKwh),
        timing: timingFor(row.deviceId, tiers),
      };
    });
    if (restRows.length > 0) {
      const isOn = restRows.some((row) => power.get(row.deviceId)?.isOn);
      const now = priceNow === null ? null : tierForPrice(priceNow);
      list.push({
        id: REST_ID,
        name: `${restRows.length} andre`,
        kind: 'generic',
        cost: sum(restRows, 'estimatedCostInclVatDkk'),
        saving: sum(restRows, 'smartSavingDkk'),
        kwh: sum(restRows, 'estimatedKwh'),
        isOn,
        tiers: isOn && now ? { now, cheapest: now } : null,
        note: fmtKwh(sum(restRows, 'estimatedKwh')),
        timing: null,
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
      <div class="overview">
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
              {@const spacious = tile.height >= 136}
              {@const oneLine = tile.height < 114}
              <!-- In narrow tiles the drawing sits below the text, not beside it -->
              {@const textHeight = tile.width >= (spacious ? 260 : 200) ? 24 : spacious ? 86 : oneLine ? 42 : 58}
              {@const artSize = Math.min(tile.height - GAP - 20 - textHeight, tile.width * 0.4, 96)}
              <button
                type="button"
                class="tile"
                class:selected={isSelected}
                class:priced={view.tiers !== null}
                style:--now={view.tiers && `var(--color-${view.tiers.now}-bar)`}
                style:--cheapest={view.tiers && `var(--color-${view.tiers.cheapest}-bar)`}
                aria-pressed={isSelected}
                aria-label={describe(view)}
                style="left: {tile.x}px; top: {tile.y}px; width: {tile.width - GAP}px; height: {tile.height - GAP}px;"
                onclick={() => (selectedId = view.id)}
              >
                <span class="tile-name" class:one-line={oneLine}>{view.name}</span>
                <span class="display-num tile-cost" class:large={spacious && tile.width >= 150}>{fmtDkkShort(view.cost)}</span>
                {#if spacious}
                  <span class="tile-note" class:timing={view.timing}>{view.timing?.join(' ') ?? view.note}</span>
                {:else if view.timing}
                  <span class="tile-best">{view.timing[0]}{#if tile.width >= 170}{' '}{:else}<br />{/if}{view.timing[1]}</span>
                {/if}
                <span class="tile-art">
                  <ApplianceArt
                    kind={view.kind}
                    size={artSize}
                    running={view.isOn || isSelected}
                    glow={view.tiers ? 'var(--now)' : undefined}
                  />
                </span>
              </button>
            {/if}
          {/each}
        </div>

        {#if priceNow !== null}
          <div class="legend">
            <div class="scale" role="img" aria-label={SCALE_TEXT}>
              {#each SCALE as level (level.tier)}
                <span style="--level: var(--color-{level.tier}-bar);">{level.label}</span>
              {/each}
            </div>
            <p>Farven er strømprisen lige nu. Skifter den, er det til prisen på det billigste tidspunkt. Felter uden farve kører normalt ikke nu.</p>
          </div>
        {/if}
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
                  <strong style="color: var(--color-ink);">{fmtDkk(selected.saving)}</strong> kan spares, hvis du altid starter på dagens billigste tidspunkt.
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
          Lige nu bruger dine apparater ca. {fmtWatts(wattsNow)}{#if priceNow !== null}{' '}eller {fmtDkk((wattsNow / 1000) * priceNow)} i timen{/if}. Beregnet ud fra {basisText}, i snit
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
    color: var(--color-ink);
  }

  .tiles {
    --tint: 24%;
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

  /* Text sits on the tile, so the colour is mixed into the surface and stays pale */
  .tile.priced {
    --now-bg: color-mix(in srgb, var(--now) var(--tint), var(--color-surface));
    --cheapest-bg: color-mix(in srgb, var(--cheapest) var(--tint), var(--color-surface));
    background-image: linear-gradient(100deg, var(--now-bg) 25%, var(--cheapest-bg) 75%);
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

  .tile-note.timing {
    font-weight: 600;
    color: var(--color-ink);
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
    margin-top: 1rem;
    font-size: 0.8125rem;
    color: var(--color-ink-muted);
  }

  .scale {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    margin-bottom: 0.5rem;
    font-variant-numeric: tabular-nums;
  }

  .scale span {
    position: relative;
    padding-top: 14px;
  }

  .scale span::before {
    content: '';
    position: absolute;
    inset: 0 1px auto;
    height: 8px;
    background-color: var(--level);
  }

  .scale span:first-child::before {
    border-radius: 4px 0 0 4px;
  }

  .scale span:last-child::before {
    border-radius: 0 4px 4px 0;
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
