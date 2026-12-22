<script lang="ts">
  import { Tween, prefersReducedMotion } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';
  import type { Device, DevicePeriodEstimate, PeriodCostSummary, ShiftRecommendation } from '../domain/types';
  import { inferApplianceKind, type ApplianceKind } from '../domain/devices/kind';
  import { getCycleTotalKwh } from '../domain/devices/profiles';
  import { canStartNow, estimatePowerNow, layoutHouse } from '../domain/house';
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
  const MAX_ROOMS = 8;
  const REST_ID = 'rest';
  const WALL = 4;
  const ROOF_HEIGHT = 124;
  const BASE_HEIGHT = 372;

  interface RoomView {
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

  // The dearest devices get a room each. In a full house, the cheapest share one.
  let mainRows = $derived(rows.length > MAX_ROOMS ? rows.slice(0, MAX_ROOMS - 1) : rows);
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
    const list: RoomView[] = mainRows.map((row) => ({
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
    layoutHouse(views.map((v) => ({ id: v.id, cost: v.cost })), width - WALL, BASE_HEIGHT),
  );
  let roomById = $derived(new Map(layout.rooms.map((r) => [r.id, r])));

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
        Huset er tomt. Tilføj et apparat, eller slå et til, så får det sit eget rum her, og du kan se, hvad det koster.
      </p>
      <button type="button" class="btn-primary px-4 py-2 text-sm" onclick={() => onEditDevice(null)}>Tilføj apparat</button>
    </div>
  {:else}
    <div class="layout">
      <div class="house" bind:clientWidth={width} style="--tier: var(--color-{tier}-bar);">
        <!-- The cable from the grid. It has the colour of the price right now -->
        <svg class="cable" width={width + 40} height="60" viewBox="-40 0 {width + 40} 60" aria-hidden="true">
          <path d="M -40 6 Q {width * 0.05} 44, {width * 0.2} 45" class="wire" />
          <path d="M -40 6 Q {width * 0.05} 44, {width * 0.2} 45" class="current" pathLength="100" />
          <path d="M {width * 0.2} 43 V 60" class="mast" />
          <circle cx={width * 0.2} cy="45" r="4" class="insulator" />
        </svg>

        <div class="roof" style="height: {ROOF_HEIGHT}px;">
          <svg width="100%" height={ROOF_HEIGHT} viewBox="0 0 {width} {ROOF_HEIGHT}" preserveAspectRatio="none" aria-hidden="true">
            <path
              d="M 2 {ROOF_HEIGHT} L {width * 0.13} 5 Q {width * 0.14} 0, {width * 0.16} 0 H {width * 0.84} Q {width * 0.86} 0, {width * 0.87} 5 L {width - 2} {ROOF_HEIGHT} Z"
              fill="var(--color-turbine)"
            />
          </svg>
          <div class="roof-text">
            <p class="text-sm">Hele huset {ARIA_PERIOD[days]}</p>
            <p class="display-num roof-total">{fmtDkkShort(total.current)}</p>
            {#if summary.smartTimingSavingDkk >= 0.05}
              <p class="roof-saving">
                <span class="hatch" aria-hidden="true"></span>
                {fmtDkkShort(summary.smartTimingSavingDkk)} kan spares med timing
              </p>
            {/if}
          </div>
        </div>

        <div class="rooms" style="height: {layout.height + WALL}px;">
          {#each views as view (view.id)}
            {@const room = roomById.get(view.id)}
            {#if room}
              {@const isSelected = selected?.id === view.id}
              {@const isLit = view.isOn || view.canStart}
              {@const roomy = room.height >= 128}
              {@const savingShare = view.cost > 0 ? Math.min(1, view.saving / view.cost) : 0}
              {@const artSize = Math.min(room.height - (roomy ? 54 : room.height < 110 ? 48 : 70), room.width * 0.4, 120)}
              {@const bestTime = roomy ? null : recommendations.get(view.id)?.cheapestWindowStartUtcMs}
              <button
                type="button"
                class="room"
                class:lit={isLit}
                class:selected={isSelected}
                aria-pressed={isSelected}
                aria-label="{view.name}: {fmtDkk(view.cost)} {ARIA_PERIOD[days]}{view.isOn ? ', bruger strøm nu' : ''}"
                style="left: {room.x + WALL}px; top: {room.y}px; width: {room.width - WALL}px; height: {room.height - WALL + (room.y + room.height >= layout.height - 0.5 ? WALL : 0)}px;"
                onclick={() => (selectedId = view.id)}
              >
                {#if savingShare > 0.01}
                  <span class="saving" style="height: {(savingShare * 100).toFixed(1)}%;"></span>
                {/if}
                <span class="room-name" class:one-line={room.height < 110}>{view.name}</span>
                <span class="display-num room-cost" class:large={roomy && room.width >= 150}>{fmtDkkShort(view.cost)}</span>
                {#if roomy}
                  <span class="room-note" class:good={view.canStart}>{view.note}</span>
                {/if}
                {#if bestTime !== undefined && bestTime !== null}
                  <span class="room-best">{#if view.canStart}Start<br />bare nu{:else}Billigst<br />{formatLocalTime(bestTime)}{/if}</span>
                {/if}
                <span class="room-art">
                  <ApplianceArt
                    kind={view.kind}
                    size={artSize}
                    running={isLit || isSelected}
                    glow={isLit ? 'var(--tier)' : undefined}
                  />
                </span>
              </button>
            {/if}
          {/each}
        </div>
        <div class="ground" aria-hidden="true"></div>
      </div>

      <div class="beside">
        <p class="legend">
          <span class="lamp" style="--tier: var(--color-{tier}-bar);" aria-hidden="true"></span>
          <span>
            Lys betyder, at apparatet kører efter dine vaner, eller at du bare kan starte det nu. Huset bruger ca.
            <strong>{fmtWatts(wattsNow)}</strong>{#if priceNow !== null}{' '}eller <strong>{fmtDkk((wattsNow / 1000) * priceNow)}</strong> i timen{/if}.
          </span>
        </p>

        {#if selected}
          <div class="card detail" aria-live="polite">
            <div class="flex items-start justify-between gap-3">
              <h3 class="text-lg font-semibold leading-snug tracking-tight">{selected.name}</h3>
              <span class="display-num text-2xl font-bold leading-none">{fmtDkkShort(selected.cost)}</span>
            </div>

            <dl class="facts">
              <div>
                <dt>Del af huset</dt>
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
          Jo større rum, jo højere udgift. De mindste rum er tegnet lidt for store, så de kan læses. Beregnet ud fra {basisText}, i snit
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
  }

  .house {
    position: relative;
    min-width: 0;
    padding-top: 60px;
  }

  .cable {
    position: absolute;
    top: 0;
    left: -40px;
    fill: none;
    pointer-events: none;
  }

  .wire {
    stroke: var(--color-turbine-mid);
    stroke-width: 2;
  }

  .current {
    stroke: var(--tier);
    stroke-width: 4;
    stroke-linecap: round;
    stroke-dasharray: 7 18;
    animation: flow 1.6s linear infinite;
    transition: stroke 400ms ease;
  }

  .mast {
    stroke: var(--color-turbine);
    stroke-width: 4;
  }

  .insulator {
    fill: var(--tier);
  }

  @keyframes flow {
    from { stroke-dashoffset: 25; }
    to { stroke-dashoffset: 0; }
  }

  .roof {
    position: relative;
  }

  .roof svg {
    display: block;
  }

  .roof-text {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    color: var(--color-action-ink);
    text-align: center;
  }

  .roof-total {
    font-size: 2.75rem;
    font-weight: 700;
    line-height: 1.05;
  }

  .roof-saving {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 0.8125rem;
    font-variant-numeric: tabular-nums;
  }

  .hatch,
  .saving {
    background-image: repeating-linear-gradient(
      135deg,
      var(--color-cheap-bar) 0 2px,
      transparent 2px 7px
    );
  }

  .hatch {
    width: 14px;
    height: 14px;
    border: 1.5px solid var(--color-cheap-bar);
    border-radius: 3px;
  }

  .rooms {
    position: relative;
    background-color: var(--color-turbine);
  }

  .room {
    position: absolute;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 9px 10px;
    overflow: hidden;
    text-align: left;
    --room: var(--color-surface-inset);
    background-color: var(--room);
    color: var(--color-ink);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
    transition:
      left 500ms var(--ease-primary),
      top 500ms var(--ease-primary),
      width 500ms var(--ease-primary),
      height 500ms var(--ease-primary),
      background-color 300ms ease;
  }

  /* A lit room: light falls from the ceiling, in the colour of the price right now */
  .room::before {
    content: '';
    position: absolute;
    inset: 0;
    background: radial-gradient(120% 110% at 72% 0%, color-mix(in srgb, var(--tier) 42%, transparent), transparent 78%);
    opacity: 0;
    transition: opacity 400ms ease;
  }

  .room.lit {
    --room: var(--color-surface);
  }

  .room.lit::before {
    opacity: 1;
  }

  .room.selected::after {
    content: '';
    position: absolute;
    inset: 3px;
    border: 2.5px solid var(--color-ink);
    border-radius: 4px;
    pointer-events: none;
  }

  .room:focus-visible {
    z-index: 1;
    outline-offset: -5px;
  }

  .saving {
    position: absolute;
    inset: auto 0 0;
    border-top: 1.5px solid var(--color-cheap-bar);
    opacity: 0.5;
    transition: height 500ms var(--ease-primary);
  }

  .room-name,
  .room-cost,
  .room-note {
    position: relative;
  }

  /* Keeps text clear of the hatching behind it */
  .room-name,
  .room-cost,
  .room-note,
  .room-best {
    text-shadow:
      0 0 3px var(--room), 0 0 3px var(--room), 0 0 3px var(--room),
      0 0 5px var(--room), 0 0 5px var(--room), 0 0 5px var(--room);
  }

  .room-best {
    position: absolute;
    left: 10px;
    bottom: 7px;
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
    color: var(--color-cheap);
  }

  .room-name {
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

  .room-name.one-line {
    -webkit-line-clamp: 1;
    line-clamp: 1;
  }

  .room-cost {
    margin-top: 2px;
    font-size: 1.25rem;
    font-weight: 700;
    line-height: 1.15;
    white-space: nowrap;
  }

  .room-cost.large {
    font-size: 1.75rem;
  }

  .room-note {
    margin-top: 3px;
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
    color: var(--color-ink-muted);
  }

  .room-note.good {
    font-weight: 600;
    color: var(--color-cheap);
  }

  .room-art {
    position: absolute;
    right: 9px;
    bottom: 0;
  }

  .ground {
    height: 4px;
    margin-inline: -1rem;
    background-color: var(--color-turbine);
  }

  .beside {
    display: grid;
    align-content: start;
    gap: 1rem;
  }

  .legend {
    display: flex;
    gap: 10px;
    font-size: 0.875rem;
    color: var(--color-ink-muted);
  }

  .legend strong {
    color: var(--color-ink);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }

  .lamp {
    flex-shrink: 0;
    width: 14px;
    height: 14px;
    margin-top: 4px;
    border: 2px solid var(--color-turbine);
    border-radius: 3px;
    background-color: var(--tier);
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

    .ground {
      margin-inline: 0;
    }
  }
</style>
