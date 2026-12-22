<script lang="ts">
  import type { Device, HouseholdTariffConfig, PriceSlot, ShiftableCycleDevice } from '../domain/types';
  import { getCycleTotalKwh } from '../domain/devices/profiles';
  import { formatLocalDate, formatLocalTime, formatRelativeDay, getCopenhagenParts } from '../domain/pricing/time';
  import { TIER_LIMITS, tierForPrice, type PriceTier } from '../domain/horizon';
  import { fmtDkk, fmtDkkPerKwh, fmtNumber2 } from './format';

  interface Props {
    slots: PriceSlot[];
    devices: Device[];
    config: HouseholdTariffConfig;
    nowUtcMs: number;
    cheapestHourUtcMs?: number | null;
  }

  let { slots, devices, config, nowUtcMs, cheapestHourUtcMs = null }: Props = $props();

  interface HourlyBar {
    hourStartUtcMs: number;
    label: string;
    localHour: number;
    localDate: string;
    dayHeading: string;
    totalInclVat: number;
    /** Averages for the hour in kr./kWh. Everything but VAT is excl. VAT, so the parts add up to the total */
    spot: number;
    markup: number;
    grid: number;
    energinet: number;
    tax: number;
    vat: number;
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
      const avg = (pick: (s: PriceSlot) => number) => list.reduce((sum, s) => sum + pick(s), 0) / n;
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
        totalInclVat: avg((s) => s.totalInclVatDkkPerKwh),
        spot: avg((s) => s.spotDkkPerKwh),
        markup: avg((s) => s.supplierMarkupDkkPerKwh),
        grid: avg((s) => s.gridTariffDkkPerKwh),
        energinet: avg((s) => s.systemTariffDkkPerKwh + s.transmissionTariffDkkPerKwh),
        tax: avg((s) => s.electricityTaxDkkPerKwh),
        vat: avg((s) => s.totalExclVatDkkPerKwh * s.vatRate),
        isNow: hourStartUtcMs === currentHourKey,
        isPast: hourStartUtcMs < currentHourKey,
        isCheapest: cheapestHourUtcMs !== null && hourStartUtcMs === cheapestHourUtcMs,
      });
    }
    return bars.sort((a, b) => a.hourStartUtcMs - b.hourStartUtcMs);
  });

  let selectedIdx = $state<number | null>(null);

  const LEGEND: { tier: PriceTier; label: string }[] = [
    { tier: 'cheap', label: `Billig, under ${fmtDkk(TIER_LIMITS.cheap)}` },
    { tier: 'normal', label: 'Normal' },
    { tier: 'expensive', label: `Dyr, over ${fmtDkk(TIER_LIMITS.normal)}` },
    { tier: 'peak', label: `Spids, over ${fmtDkk(TIER_LIMITS.expensive)}` },
  ];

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

  let parts = $derived.by(() => {
    if (!activeBar) return [];
    const b = activeBar;
    const operator = config.gridOperatorName.split(' ')[0];
    const list = [
      { name: 'Strøm', value: b.spot + b.markup, detail: `heraf ${fmtNumber2(b.markup)} til ${config.supplierName}` },
      { name: 'Transport', value: b.grid + b.energinet, detail: `${operator} ${fmtNumber2(b.grid)}, Energinet ${fmtNumber2(b.energinet)}` },
      { name: 'Elafgift', value: b.tax, detail: '' },
      { name: 'Moms', value: b.vat, detail: '25 %' },
    ];
    const positiveSum = Math.max(0.01, list.reduce((sum, part) => sum + Math.max(0, part.value), 0));
    return list.map((part, i) => ({
      ...part,
      share: Math.max(0, part.value) / positiveSum,
      color: `var(--color-part-${i + 1})`,
    }));
  });

  // The price in everyday terms
  const KETTLE_KWH = 0.12;
  const EV_KWH_PER_100_KM = 17;
  const DEFAULT_DISHWASH_KWH = 0.95;

  let everyday = $derived.by(() => {
    if (!activeBar) return [];
    const price = activeBar.totalInclVat;
    const dishwasher = devices.find(
      (d): d is ShiftableCycleDevice => d.category === 'shiftable' && d.name.toLowerCase().includes('opvask'),
    );
    const dishwashKwh = dishwasher ? getCycleTotalKwh(dishwasher.profileKwhPer15Min) : DEFAULT_DISHWASH_KWH;
    return [
      { label: 'Kande te', value: fmtDkk(price * KETTLE_KWH) },
      { label: '1 opvask', value: fmtDkk(price * dishwashKwh) },
      { label: '100 km elbil', value: fmtDkk(price * EV_KWH_PER_100_KM) },
    ];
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

  function priceToY(val: number): number {
    return CHART_TOP + CHART_HEIGHT - ((val - minPrice) / range) * CHART_HEIGHT;
  }

  function barColor(price: number): string {
    return `var(--color-${tierForPrice(price)}-bar)`;
  }

  let scroller = $state<HTMLElement | null>(null);

  // Bring the current hour, into view on narrow screens
  let focusX = $derived.by(() => {
    const nowIdx = hourlyBars.findIndex((b) => b.isNow);
    return nowIdx < 0 ? 0 : LEFT_PAD + nowIdx * BAR_STEP;
  });

  $effect(() => {
    if (scroller) scroller.scrollLeft = focusX - 72;
  });
</script>

<section id="timepriser" class="card p-4 sm:p-7">
  {#if hourlyBars.length === 0}
    <h2 class="text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">Døgnets strømpris</h2>
    <p class="mt-2 text-sm" style="color: var(--color-ink-muted);">Ingen prisdata tilgængelig endnu.</p>
  {:else}
    <h2 class="text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">Døgnets strømpris</h2>
    <p class="mb-5 mt-1 text-sm" style="color: var(--color-ink-muted);">Tryk på en time, og se, hvad prisen består af.</p>

    <!-- Full bar size with sideways scroll on narrow screens; fits the card on wide ones -->
    <div bind:this={scroller} class="-mx-4 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
      <svg
        viewBox="0 0 {svgWidth} 214"
        class="block h-[214px] w-[var(--chart-width)] max-w-none select-none lg:h-52 lg:w-full"
        style="--chart-width: {svgWidth}px;"
        role="img"
        aria-label="Søjlerepræsentation af strømprisen time for time inkl. moms"
      >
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

    <ul class="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs" style="color: var(--color-ink-muted);">
      {#each LEGEND as item (item.tier)}
        <li class="inline-flex items-center gap-1.5">
          <span class="h-2.5 w-2.5 rounded-full" style="background-color: var(--color-{item.tier}-bar);"></span>
          {item.label}
        </li>
      {/each}
    </ul>

    {#if activeBar}
      <div class="readout" aria-live="polite">
        <div class="flex items-end justify-between gap-3">
          <p class="text-sm font-semibold leading-snug" style="font-variant-numeric: tabular-nums;">
            {activeBar.isNow ? 'Lige nu' : formatRelativeDay(activeBar.hourStartUtcMs, nowUtcMs)}<br />
            <span class="font-normal" style="color: var(--color-ink-muted);">
              kl. {formatLocalTime(activeBar.hourStartUtcMs)}–{formatLocalTime(activeBar.hourStartUtcMs + 3600000)}, gennemsnit
            </span>
          </p>
          <p class="display-num text-3xl font-bold leading-none" style="color: var(--color-{tierForPrice(activeBar.totalInclVat)});">
            {fmtNumber2(activeBar.totalInclVat)}
            <span class="text-sm font-medium" style="letter-spacing: 0; color: var(--color-ink-muted);">kr./kWh</span>
          </p>
        </div>

        <div class="parts-bar" aria-hidden="true">
          {#each parts as part (part.name)}
            {#if part.share > 0}
              <span style="flex-grow: {part.share.toFixed(4)}; background-color: {part.color};"></span>
            {/if}
          {/each}
        </div>
        <dl class="parts">
          {#each parts as part (part.name)}
            <div>
              <dt>
                <span class="swatch" style="background-color: {part.color};" aria-hidden="true"></span>
                {part.name}
                {#if part.detail}<small>{part.detail}</small>{/if}
              </dt>
              <dd>{fmtDkk(part.value)}</dd>
            </div>
          {/each}
        </dl>

        <p class="mt-5 text-sm font-semibold">Til den pris koster</p>
        <dl class="everyday">
          {#each everyday as item (item.label)}
            <div>
              <dt>{item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          {/each}
        </dl>
      </div>
    {/if}
  {/if}
</section>

<style>
  .readout {
    margin-top: 1.25rem;
    padding-top: 1.25rem;
    border-top: 1px solid var(--border-hairline);
    color: var(--color-ink);
  }

  .parts-bar {
    display: flex;
    gap: 2px;
    height: 20px;
    margin-top: 1rem;
    overflow: hidden;
    border-radius: 4px;
  }

  .parts-bar span {
    flex-basis: 0;
    min-width: 2px;
    transition: flex-grow 320ms var(--ease-primary);
  }

  .parts {
    margin-top: 0.5rem;
  }

  .parts > div {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.75rem;
    padding-block: 0.5rem;
    border-bottom: 1px solid var(--border-hairline);
    font-size: 0.875rem;
    font-variant-numeric: tabular-nums;
  }

  .parts dd,
  .everyday dd {
    font-weight: 600;
    white-space: nowrap;
  }

  .parts small {
    margin-left: 0.375rem;
    font-size: 0.75rem;
    color: var(--color-ink-muted);
  }

  .swatch {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: 0.375rem;
    border-radius: 3px;
  }

  .everyday {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem 2rem;
    margin-top: 0.375rem;
    font-size: 0.875rem;
    font-variant-numeric: tabular-nums;
  }

  .everyday dt {
    color: var(--color-ink-muted);
  }
</style>
