<script lang="ts">
  import type { PriceSlot } from '../domain/types';
  import { formatLocalDate, formatLocalTime, getCopenhagenParts } from '../domain/pricing/time';
  import { tierForPrice } from '../domain/horizon';
  import { fmtDkkPerKwh, fmtNumber2 } from './format';

  interface HighlightedWindow {
    label: string;
    startUtcMs: number;
    endUtcMs: number;
  }

  interface Props {
    slots: PriceSlot[];
    nowUtcMs: number;
    cheapestHourUtcMs?: number | null;
    highlightedWindow?: HighlightedWindow | null;
    onClearHighlight?: () => void;
  }

  let {
    slots,
    nowUtcMs,
    cheapestHourUtcMs = null,
    highlightedWindow = null,
    onClearHighlight,
  }: Props = $props();

  interface HourlyBar {
    hourStartUtcMs: number;
    label: string;
    localHour: number;
    localDate: string;
    dayHeading: string;
    totalInclVat: number;
    spotInclVat: number;
    gridInclVat: number;
    otherInclVat: number;
    isNow: boolean;
    isPast: boolean;
    isCheapest: boolean;
  }

  let yesterdayDate = $derived(getCopenhagenParts(nowUtcMs - 24 * 3600000).localDate);
  let todayDate = $derived(getCopenhagenParts(nowUtcMs).localDate);
  let tomorrowDate = $derived(getCopenhagenParts(nowUtcMs + 24 * 3600000).localDate);

  let hourlyBars = $derived.by(() => {
    const groups = new Map<number, PriceSlot[]>();
    for (const s of slots) {
      const hourKey = Math.floor(s.slotStartUtcMs / 3600000) * 3600000;
      const arr = groups.get(hourKey) ?? [];
      arr.push(s);
      groups.set(hourKey, arr);
    }

    const currentHourKey = Math.floor(nowUtcMs / 3600000) * 3600000;
    const bars: HourlyBar[] = [];
    for (const [hourStartUtcMs, list] of groups.entries()) {
      const n = list.length;
      const avgTotal = list.reduce((a, b) => a + b.totalInclVatDkkPerKwh, 0) / n;
      const avgSpot = list.reduce((a, b) => a + b.spotDkkPerKwh * (1 + b.vatRate), 0) / n;
      const avgGrid = list.reduce((a, b) => a + b.gridTariffDkkPerKwh * (1 + b.vatRate), 0) / n;
      const avgOther = avgTotal - avgSpot - avgGrid;
      const p = getCopenhagenParts(hourStartUtcMs);
      const dayHeading =
        p.localDate === todayDate
          ? 'I DAG'
          : p.localDate === tomorrowDate
            ? 'I MORGEN'
            : p.localDate === yesterdayDate
              ? 'I GÅR'
              : `${p.localDate.slice(8, 10)}/${p.localDate.slice(5, 7)}`;

      bars.push({
        hourStartUtcMs,
        label: String(p.hour).padStart(2, '0'),
        localHour: p.hour,
        localDate: p.localDate,
        dayHeading,
        totalInclVat: avgTotal,
        spotInclVat: avgSpot,
        gridInclVat: avgGrid,
        otherInclVat: avgOther,
        isNow: hourStartUtcMs === currentHourKey,
        isPast: hourStartUtcMs < currentHourKey,
        isCheapest: cheapestHourUtcMs !== null && hourStartUtcMs === cheapestHourUtcMs,
      });
    }
    return bars.sort((a, b) => a.hourStartUtcMs - b.hourStartUtcMs);
  });

  let selectedIdx = $state<number | null>(null);

  const LEFT_PAD = 42;
  const CHART_TOP = 24;
  const CHART_HEIGHT = 152;
  const BAR_STEP = 20;
  const BAR_W = 13;

  let maxPrice = $derived(
    Math.ceil(Math.max(2.5, ...hourlyBars.map((b) => Math.max(0, b.totalInclVat)))),
  );
  let minPrice = $derived(Math.min(0, ...hourlyBars.map((b) => b.totalInclVat)));
  let range = $derived(Math.max(0.5, maxPrice - minPrice));
  let zeroY = $derived(CHART_TOP + CHART_HEIGHT - ((0 - minPrice) / range) * CHART_HEIGHT);
  let svgWidth = $derived(LEFT_PAD + Math.max(520, hourlyBars.length * BAR_STEP) + 12);

  let yTicks = $derived.by(() => {
    const step = maxPrice > 5 ? 2 : 1;
    const ticks: number[] = [];
    for (let v = 0; v <= maxPrice; v += step) {
      ticks.push(v);
    }
    return ticks;
  });

  let activeBar = $derived(
    selectedIdx !== null && hourlyBars[selectedIdx]
      ? hourlyBars[selectedIdx]
      : hourlyBars.find((b) => b.isNow) ?? hourlyBars[0] ?? null,
  );

  let activeBreakdownPcts = $derived.by(() => {
    if (!activeBar) return { spot: 34, grid: 33, other: 33 };
    const s = Math.max(0, activeBar.spotInclVat);
    const g = Math.max(0, activeBar.gridInclVat);
    const o = Math.max(0, activeBar.otherInclVat);
    const total = Math.max(0.05, s + g + o);
    return {
      spot: (s / total) * 100,
      grid: (g / total) * 100,
      other: (o / total) * 100,
    };
  });

  let contourPath = $derived.by(() => {
    if (hourlyBars.length < 2) return '';
    const pts = hourlyBars.map((b, i) => ({
      x: LEFT_PAD + i * BAR_STEP + BAR_W / 2 + 2,
      y: priceToY(b.totalInclVat),
    }));
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const mx = ((pts[i].x + pts[i + 1].x) / 2).toFixed(1);
      const my = ((pts[i].y + pts[i + 1].y) / 2).toFixed(1);
      d += ` Q ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)}, ${mx} ${my}`;
    }
    const last = pts[pts.length - 1];
    return `${d} L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  });

  let highlightRect = $derived.by(() => {
    if (!highlightedWindow || hourlyBars.length === 0) return null;
    const firstHourMs = hourlyBars[0].hourStartUtcMs;
    const lastHourEndMs = hourlyBars[hourlyBars.length - 1].hourStartUtcMs + 3600000;
    const clampedStart = Math.max(firstHourMs, highlightedWindow.startUtcMs);
    const clampedEnd = Math.min(lastHourEndMs, highlightedWindow.endUtcMs);
    if (clampedEnd <= clampedStart) return null;

    const startOffsetHours = (clampedStart - firstHourMs) / 3600000;
    const durationHours = (clampedEnd - clampedStart) / 3600000;
    const x = LEFT_PAD + startOffsetHours * BAR_STEP;
    const width = Math.max(16, durationHours * BAR_STEP);
    return { x, width };
  });

  function priceToY(val: number): number {
    return CHART_TOP + CHART_HEIGHT - ((val - minPrice) / range) * CHART_HEIGHT;
  }

  function barColor(price: number): string {
    return `var(--color-${tierForPrice(price)}-bar)`;
  }

  function priceInkColor(price: number): string {
    return `var(--color-${tierForPrice(price)})`;
  }

  let scroller = $state<HTMLElement | null>(null);

  // Bring the current hour, or the chosen device window, into view on narrow screens
  let focusX = $derived.by(() => {
    if (highlightRect) return highlightRect.x;
    const nowIdx = hourlyBars.findIndex((b) => b.isNow);
    return nowIdx < 0 ? 0 : LEFT_PAD + nowIdx * BAR_STEP;
  });

  $effect(() => {
    if (scroller) scroller.scrollLeft = focusX - 72;
  });
</script>

<section id="timepriser" class="card p-4 sm:p-7">
  {#if hourlyBars.length === 0}
    <p class="eyebrow">Time for time</p>
    <h2 class="mt-1 text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">Døgnets strømpris</h2>
    <p class="mt-2 text-sm" style="color: var(--color-ink-muted);">Ingen prisdata tilgængelig endnu.</p>
  {:else}
    <div class="mb-5 flex flex-wrap items-start justify-between gap-4">
      <div>
        <p class="eyebrow">Time for time</p>
        <h2 class="mt-1 text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">Døgnets strømpris</h2>
        <p class="mt-1 text-xs" style="color: var(--color-ink-muted);">
          Alt inkl. moms. Tryk på en time for at se opdelingen.
        </p>
      </div>

      {#if activeBar}
        <div
          class="inset-tile w-full px-4 py-3 sm:w-auto sm:min-w-[235px] sm:text-right"
        >
          <div class="flex items-center gap-2 text-xs sm:justify-end">
            <span class="num font-semibold" style="color: var(--color-ink);">
              kl. {formatLocalTime(activeBar.hourStartUtcMs)} – {formatLocalTime(activeBar.hourStartUtcMs + 3600000)} - {formatLocalDate(activeBar.hourStartUtcMs)}
            </span>
            {#if activeBar.isNow}
              <span
                class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                style="background-color: var(--color-action); color: var(--color-action-ink);"
              >
                Check-in
              </span>
            {:else if activeBar.isCheapest}
              <span
                class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                style="background-color: var(--color-cheap-bg); color: var(--color-cheap);"
              >
                Billigst
              </span>
            {/if}
          </div>
          <div class="num mt-0.5 text-xl font-bold" style="color: {priceInkColor(activeBar.totalInclVat)};">
            {fmtDkkPerKwh(activeBar.totalInclVat)}
          </div>
          <!-- Mini proportional stacked breakdown bar -->
          <div class="mt-2 flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full">
            <div style="width: {activeBreakdownPcts.spot.toFixed(1)}%; background-color: {barColor(activeBar.totalInclVat)};" class="h-full rounded-sm"></div>
            <div style="width: {activeBreakdownPcts.grid.toFixed(1)}%; background-color: #6366f1;" class="h-full rounded-sm"></div>
            <div style="width: {activeBreakdownPcts.other.toFixed(1)}%; background-color: #94a3b8;" class="h-full rounded-sm"></div>
          </div>
          <div class="num mt-1.5 flex flex-wrap gap-x-3 text-xs sm:justify-end" style="color: var(--color-ink-muted);">
            <span>Strøm {fmtNumber2(activeBar.spotInclVat)}</span>
            <span>Transport {fmtNumber2(activeBar.gridInclVat)}</span>
            <span>Afgift {fmtNumber2(activeBar.otherInclVat)}</span>
          </div>
        </div>
      {/if}
    </div>

    {#if highlightedWindow}
      <div
        class="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-xs"
        style="background-color: var(--color-cheap-bg); color: var(--color-cheap);"
      >
        <div class="flex items-center gap-2 font-medium">
          <span class="h-2 w-2 rounded-full" style="background-color: var(--color-cheap-bar);"></span>
          <span>
            {highlightedWindow.label}: optimalt vindue kl.
            <span class="num font-semibold">
              {formatLocalTime(highlightedWindow.startUtcMs)} – {formatLocalTime(highlightedWindow.endUtcMs)}
            </span>
          </span>
        </div>
        {#if onClearHighlight}
          <button
            type="button"
            onclick={onClearHighlight}
            class="cursor-pointer font-semibold underline hover:opacity-80"
          >
            Fjern markering
          </button>
        {/if}
      </div>
    {/if}

    <!-- Full bar size with sideways scroll on narrow screens; fits the card on wide ones -->
    <div bind:this={scroller} class="-mx-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
      <svg
        viewBox="0 0 {svgWidth} 214"
        class="block h-[214px] w-[var(--chart-width)] max-w-none select-none lg:h-52 lg:w-full"
        style="--chart-width: {svgWidth}px;"
        role="img"
        aria-label="Søjlerepræsentation af strømprisen time for time inkl. moms"
      >
        <!-- Highlighted device run window band -->
        {#if highlightRect && highlightedWindow}
          <rect
            x={highlightRect.x - 2}
            y={CHART_TOP - 8}
            width={highlightRect.width + 4}
            height={CHART_HEIGHT + 12}
            rx="10"
            fill="var(--color-cheap-bg)"
            stroke="var(--color-cheap-bar)"
            stroke-width="1.5"
            stroke-dasharray="4 3"
          />
        {/if}

        <!-- Y-axis price reference lines -->
        {#each yTicks as tick}
          {@const ty = priceToY(tick)}
          <line
            x1={LEFT_PAD}
            y1={ty}
            x2={svgWidth - 8}
            y2={ty}
            stroke="var(--border-hairline)"
            stroke-width={tick === 0 ? 1.2 : 1}
            stroke-dasharray={tick === 0 ? undefined : '3 4'}
          />
          <text
            x={LEFT_PAD - 8}
            y={ty + 4}
            text-anchor="end"
            fill="var(--color-ink-subtle)"
            font-size="11"
            class="num"
          >
            {tick} kr
          </text>
        {/each}

        <!-- First day heading -->
        {#if hourlyBars.length > 0}
          <text
            x={LEFT_PAD + 2}
            y="13"
            fill="var(--color-ink-muted)"
            font-size="11"
            font-weight="600"
          >
            {hourlyBars[0].dayHeading}
          </text>
        {/if}

        <!-- Delicate connecting contour curve -->
        {#if contourPath}
          <path
            d={contourPath}
            fill="none"
            stroke="var(--color-ink)"
            stroke-opacity="0.14"
            stroke-width="1.5"
          />
        {/if}

        <!-- Bars + midnight day separators -->
        {#each hourlyBars as bar, i}
          {@const x = LEFT_PAD + i * BAR_STEP + 2}
          {@const barH = (Math.abs(bar.totalInclVat) / range) * CHART_HEIGHT}
          {@const y = bar.totalInclVat >= 0 ? zeroY - barH : zeroY}
          {@const isSelected = selectedIdx === i}
          {@const isNewDay = i > 0 && bar.localDate !== hourlyBars[i - 1].localDate}

          {#if isNewDay}
            <line
              x1={x - 3}
              y1={CHART_TOP - 10}
              x2={x - 3}
              y2={CHART_TOP + CHART_HEIGHT + 6}
              stroke="var(--border-strong)"
              stroke-width="1"
              stroke-dasharray="3 3"
            />
            <text
              x={x + 4}
              y="13"
              fill="var(--color-ink-muted)"
              font-size="11"
              font-weight="600"
            >
              {bar.dayHeading}
            </text>
          {/if}

          {#if bar.isNow}
            <line
              x1={x + BAR_W / 2}
              y1={CHART_TOP - 8}
              x2={x + BAR_W / 2}
              y2={CHART_TOP + CHART_HEIGHT + 4}
              stroke="var(--color-ink)"
              stroke-opacity="0.2"
              stroke-width="1"
              stroke-dasharray="2 3"
            />
          {/if}

          <g
            role="button"
            tabindex="0"
            aria-label="Klokken {formatLocalTime(bar.hourStartUtcMs)} den {formatLocalDate(bar.hourStartUtcMs)}: {fmtDkkPerKwh(bar.totalInclVat)}"
            class="cursor-pointer"
            onmouseenter={() => (selectedIdx = i)}
            onfocus={() => (selectedIdx = i)}
            onclick={() => (selectedIdx = i)}
            onkeydown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                selectedIdx = i;
              }
            }}
          >
            <rect x={x - 3} y={CHART_TOP} width={BAR_STEP} height={CHART_HEIGHT + 24} fill="transparent" />
            <rect
              {x}
              {y}
              width={BAR_W}
              height={Math.max(4, barH)}
              rx="4.5"
              fill={barColor(bar.totalInclVat)}
              opacity={bar.isPast
                ? isSelected
                  ? 0.72
                  : 0.25
                : isSelected || bar.isNow || bar.isCheapest
                  ? 1
                  : 0.85}
              stroke={bar.isNow ? 'var(--color-ink)' : isSelected ? 'var(--color-ink)' : 'none'}
              stroke-width={bar.isNow ? 1.8 : isSelected ? 1.3 : 0}
            />
            {#if bar.isCheapest}
              <circle cx={x + BAR_W / 2} cy={Math.max(16, y - 6)} r="3.2" fill="var(--color-cheap-bar)" />
            {/if}
            {#if bar.isNow}
              <circle
                cx={x + BAR_W / 2}
                cy={Math.max(16, y - 6)}
                r="3.2"
                fill="var(--color-surface)"
                stroke="var(--color-ink)"
                stroke-width="1.8"
              />
            {/if}
            {#if bar.localHour % 3 === 0 || bar.isNow}
              <text
                x={x + BAR_W / 2}
                y={CHART_TOP + CHART_HEIGHT + 22}
                text-anchor="middle"
                fill={bar.isNow ? 'var(--color-ink)' : 'var(--color-ink-subtle)'}
                fill-opacity={bar.isPast ? 0.55 : 1}
                font-size="11"
                font-weight={bar.isNow ? '700' : '400'}
                class="num"
              >
                {bar.label}
              </text>
            {/if}
          </g>
        {/each}
      </svg>
    </div>

    <div
      class="mt-4 flex flex-wrap items-center justify-between gap-3 pt-4 text-xs"
      style="border-top: 1px solid var(--border-hairline); color: var(--color-ink-muted);"
    >
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span class="inline-flex items-center gap-1.5">
          <span class="h-2.5 w-2.5 rounded-full" style="background-color: var(--color-cheap-bar);"></span> Billig (&lt; 1,20 kr.)
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="h-2.5 w-2.5 rounded-full" style="background-color: var(--color-normal-bar);"></span> Normal (1,20–2,20 kr.)
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="h-2.5 w-2.5 rounded-full" style="background-color: var(--color-expensive-bar);"></span> Dyr (2,20–3,20 kr.)
        </span>
        <span class="inline-flex items-center gap-1.5">
          <span class="h-2.5 w-2.5 rounded-full" style="background-color: var(--color-peak-bar);"></span> Spids (&gt; 3,20 kr.)
        </span>
      </div>
      <span class="inline-flex items-center gap-1.5">
        <span class="h-2.5 w-2.5 rounded-full" style="border: 2px solid var(--color-ink);"></span> Dit check-in
      </span>
    </div>
  {/if}
</section>
