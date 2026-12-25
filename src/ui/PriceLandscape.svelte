<script lang="ts">
  import type { PriceSlot } from '../domain/types';
  import {
    TIER_LIMITS,
    curveStops,
    getHorizonTicks,
    selectHorizonSlots,
    tierForPrice,
    type HourPrice,
    type PriceTier,
  } from '../domain/horizon';
  import { FIFTEEN_MIN_MS, HOUR_MS, formatLocalTime, getCopenhagenParts } from '../domain/pricing/time';
  import { fmtDkk, fmtDkkPerKwh, fmtNumber2 } from './format';

  interface Props {
    slots: PriceSlot[];
    currentSlot: PriceSlot;
    /** False when prices have run out and currentSlot is the latest known price */
    isLive: boolean;
    nowUtcMs: number;
    cheapest: HourPrice | null;
    priciest: HourPrice | null;
    /** Opens the hourly prices at the time shown */
    onOpenPrices: (slotStartUtcMs: number) => void;
  }

  let { slots, currentSlot, isLive, nowUtcMs, cheapest, priciest, onOpenPrices }: Props = $props();

  interface TierVisual {
    label: string;
    /** Seconds per rotor revolution and per breeze pass */
    rotorSeconds: number;
    breezeSeconds: number;
    breezeOpacity: number;
    heatOpacity: number;
    orbScale: number;
    orbDrop: number;
  }

  const TIER_VISUALS: Record<PriceTier, TierVisual> = {
    cheap: {
      label: 'Billig',
      rotorSeconds: 1.9,
      breezeSeconds: 2.4,
      breezeOpacity: 0.8,
      heatOpacity: 0,
      orbScale: 0.8,
      orbDrop: 0,
    },
    normal: {
      label: 'Normal',
      rotorSeconds: 4.8,
      breezeSeconds: 4.8,
      breezeOpacity: 0.45,
      heatOpacity: 0,
      orbScale: 1,
      orbDrop: 0.03,
    },
    expensive: {
      label: 'Dyr',
      rotorSeconds: 10,
      breezeSeconds: 9,
      breezeOpacity: 0.15,
      heatOpacity: 0.5,
      orbScale: 1.25,
      orbDrop: 0.07,
    },
    peak: {
      label: 'Spids',
      rotorSeconds: 26,
      breezeSeconds: 14,
      breezeOpacity: 0,
      heatOpacity: 0.9,
      orbScale: 1.5,
      orbDrop: 0.1,
    },
  };

  /** CSS runs one cycle in this time; playbackRate then sets the actual speed. */
  const BASE_CYCLE_SECONDS = 10;
  const PILL_HALF_WIDTH = 42;
  const DRAG_THRESHOLD_PX = 6;

  let width = $state(390);
  let height = $state(560);
  let sceneEl = $state<HTMLElement | null>(null);
  let scrubbedUtcMs = $state<number | null>(null);

  let points = $derived(selectHorizonSlots(slots, nowUtcMs));

  // The scrubbed quarter can fall out of the window when time passes or prices reload
  let scrubbedSlot = $derived(
    scrubbedUtcMs === null ? null : (points.find((s) => s.slotStartUtcMs === scrubbedUtcMs) ?? null),
  );
  let shownSlot = $derived(scrubbedSlot ?? currentSlot);
  let shownPrice = $derived(shownSlot.totalInclVatDkkPerKwh);
  let tier = $derived(tierForPrice(shownPrice));
  let visual = $derived(TIER_VISUALS[tier]);
  let ink = $derived(`var(--color-${tier})`);
  let vivid = $derived(`var(--color-${tier}-bar)`);

  let shownTimeLabel = $derived.by(() => {
    const time = `kl. ${formatLocalTime(shownSlot.slotStartUtcMs)}`;
    if (!scrubbedSlot) return isLive ? 'Strømpris lige nu' : `Seneste kendte pris, ${time}`;
    const date = getCopenhagenParts(shownSlot.slotStartUtcMs).localDate;
    if (date === getCopenhagenParts(nowUtcMs).localDate) return `I dag ${time}`;
    if (date === getCopenhagenParts(nowUtcMs + 24 * HOUR_MS).localDate) return `I morgen ${time}`;
    return `I går ${time}`;
  });

  let comparison = $derived.by(() => {
    if (!scrubbedSlot || !isLive) return null;
    const diff = shownPrice - currentSlot.totalInclVatDkkPerKwh;
    if (Math.abs(diff) < 0.005) return 'Samme pris som nu';
    return `${fmtDkk(Math.abs(diff))} ${diff < 0 ? 'billigere' : 'dyrere'} end nu`;
  });

  // Everything is drawn in real pixels, so text and strokes keep their size on every screen
  let geo = $derived.by(() => {
    const isWide = width >= 640;
    // Never so high that the pin's pill covers the price
    const landTop = Math.max(height * 0.55, isWide ? 0 : 244);
    const landBottom = height - 72;
    const prices = points.map((s) => s.totalInclVatDkkPerKwh);
    const min = Math.min(0, ...prices);
    const max = Math.max(2.4, ...prices);
    const startMs = points[0]?.slotStartUtcMs ?? 0;
    const endMs = points[points.length - 1]?.slotStartUtcMs ?? 1;

    const xFor = (utcMs: number) => ((utcMs - startMs) / Math.max(1, endMs - startMs)) * width;
    const yFor = (price: number) => landBottom - ((price - min) / (max - min)) * (landBottom - landTop);

    const pts = points.map((s) => ({ x: xFor(s.slotStartUtcMs), y: yFor(s.totalInclVatDkkPerKwh) }));
    let line = '';
    if (pts.length > 1) {
      line = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
      for (let i = 0; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        line += ` Q ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)}, ${mx.toFixed(1)} ${my.toFixed(1)}`;
      }
      const last = pts[pts.length - 1];
      line += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
    }

    // Colour follows height, so each hour of the ridge shows its own price level
    const gradientTop = yFor(max);
    const gradientSpan = Math.max(1, landBottom - gradientTop);
    const stopFor = (limit: number) => Math.min(1, Math.max(0, (yFor(limit) - gradientTop) / gradientSpan));

    const heroBlade = Math.min(isWide ? 170 : 130, width * 0.26, height * 0.18);
    return {
      landTop,
      landBottom,
      gradientTop,
      startMs,
      endMs,
      xFor,
      yFor,
      line,
      area: line ? `${line} L ${width} ${height} L 0 ${height} Z` : '',
      stops: {
        expensive: stopFor(TIER_LIMITS.expensive),
        normal: stopFor(TIER_LIMITS.normal),
        cheap: stopFor(TIER_LIMITS.cheap),
      },
      orb: { x: width * 0.84, y: height * 0.2, r: Math.min(130, width * 0.3) },
      turbines: [
        { cls: 'rotor-3', x: width * (isWide ? 0.9 : 0.52), y: height * 0.55, blade: heroBlade * 0.42, color: 'far' },
        { cls: 'rotor-2', x: width * (isWide ? 0.56 : 0.28), y: Math.max(height * 0.5, isWide ? 0 : 226 + heroBlade * 0.5), blade: heroBlade * 0.62, color: 'mid' },
        { cls: 'rotor-1', x: width * 0.76, y: Math.max(height * 0.44, isWide ? 0 : 190 + heroBlade * 0.62), blade: heroBlade, color: 'near' },
      ],
    };
  });

  let ticks = $derived(getHorizonTicks(points));

  function curvePoint(utcMs: number): { x: number; y: number } | null {
    let nearest: PriceSlot | null = null;
    for (const s of points) {
      if (!nearest || Math.abs(s.slotStartUtcMs - utcMs) < Math.abs(nearest.slotStartUtcMs - utcMs)) nearest = s;
    }
    if (!nearest || Math.abs(nearest.slotStartUtcMs - utcMs) >= HOUR_MS) return null;
    return { x: geo.xFor(nearest.slotStartUtcMs), y: geo.yFor(nearest.totalInclVatDkkPerKwh) };
  }

  const clampX = (x: number, halfWidth: number) =>
    Math.max(halfWidth + 8, Math.min(width - halfWidth - 8, x));

  let nowPoint = $derived(isLive ? curvePoint(currentSlot.slotStartUtcMs) : null);
  let scrubPoint = $derived(scrubbedSlot ? curvePoint(scrubbedSlot.slotStartUtcMs) : null);
  let pin = $derived(scrubPoint ?? nowPoint);
  let pinPillX = $derived(pin ? clampX(pin.x, PILL_HALF_WIDTH) : 0);
  let pinLabel = $derived(
    scrubbedSlot ? `kl. ${formatLocalTime(scrubbedSlot.slotStartUtcMs)}` : `Nu ${formatLocalTime(nowUtcMs)}`,
  );

  const EXTREME_HALF_WIDTH = 68;

  let extremes = $derived.by(() => {
    const items = [
      { key: 'cheapest', word: 'Billigst', data: cheapest, above: false },
      { key: 'priciest', word: 'Dyrest', data: priciest, above: true },
    ];
    return items.flatMap((item) => {
      // The hour's average is what is quoted, so mark the middle of the hour
      const at = item.data ? curvePoint(item.data.hourUtcMs + 2 * FIFTEEN_MIN_MS) : null;
      if (!item.data || !at) return [];
      let labelX = clampX(at.x, EXTREME_HALF_WIDTH);
      let labelY = item.above ? at.y - 16 : Math.min(at.y + 26, height - 40);
      const hitsPill =
        item.above &&
        pin !== null &&
        Math.abs(labelX - pinPillX) < EXTREME_HALF_WIDTH + PILL_HALF_WIDTH + 4 &&
        Math.abs(labelY - (pin.y - 36)) < 26;
      // Labels above the ridge step aside for the pin's pill, on the side with room
      if (hitsPill) {
        const offset = PILL_HALF_WIDTH + EXTREME_HALF_WIDTH + 6;
        labelX = pinPillX + (pinPillX < width / 2 ? offset : -offset);
        labelY = pin!.y - 31.5;
      }
      return [{
        ...at,
        key: item.key,
        color: `var(--color-${tierForPrice(item.data.price)})`,
        labelX,
        labelY,
        text: `${item.word} ${formatLocalTime(item.data.hourUtcMs)} · ${fmtNumber2(item.data.price)}`,
      }];
    });
  });

  // Changing playbackRate keeps each blade where it is; changing the duration would make it jump
  $effect(() => {
    const rates: Record<string, number> = {
      spinBlade: BASE_CYCLE_SECONDS / visual.rotorSeconds,
      breezeFlow: BASE_CYCLE_SECONDS / visual.breezeSeconds,
    };
    for (const animation of sceneEl?.getAnimations({ subtree: true }) ?? []) {
      const rate = animation instanceof CSSAnimation ? rates[animation.animationName] : undefined;
      if (rate) animation.updatePlaybackRate(rate);
    }
  });

  // Rest the animation while it is scrolled out of view, to save battery
  let inView = $state(true);
  $effect(() => {
    if (!sceneEl) return;
    const observer = new IntersectionObserver(([entry]) => (inView = entry.isIntersecting));
    observer.observe(sceneEl);
    return () => observer.disconnect();
  });

  function scrubTo(utcMs: number) {
    if (points.length === 0) return;
    const clamped = Math.max(geo.startMs, Math.min(geo.endMs, utcMs));
    const nearest = points.reduce((a, b) =>
      Math.abs(b.slotStartUtcMs - clamped) < Math.abs(a.slotStartUtcMs - clamped) ? b : a,
    );
    scrubbedUtcMs =
      isLive && nearest.slotStartUtcMs === currentSlot.slotStartUtcMs ? null : nearest.slotStartUtcMs;
  }

  function scrubToPointer(e: PointerEvent) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const share = (e.clientX - rect.left) / rect.width;
    scrubTo(geo.startMs + share * (geo.endMs - geo.startMs));
  }

  let pointerStartX: number | null = null;
  let dragging = false;

  function handlePointerDown(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0) return;
    pointerStartX = e.clientX;
    dragging = false;
  }

  function handlePointerMove(e: PointerEvent) {
    if (pointerStartX === null) return;
    // Wait for a clear sideways movement, so scrolling past the curve does not select an hour
    if (!dragging && Math.abs(e.clientX - pointerStartX) < DRAG_THRESHOLD_PX) return;
    if (!dragging) {
      dragging = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    scrubToPointer(e);
  }

  function handlePointerUp(e: PointerEvent) {
    if (pointerStartX !== null) scrubToPointer(e);
    pointerStartX = null;
    dragging = false;
  }

  function handlePointerCancel() {
    pointerStartX = null;
    dragging = false;
  }

  function handleKeydown(e: KeyboardEvent) {
    const from = shownSlot.slotStartUtcMs;
    const targets: Record<string, number> = {
      ArrowRight: from + FIFTEEN_MIN_MS,
      ArrowUp: from + FIFTEEN_MIN_MS,
      ArrowLeft: from - FIFTEEN_MIN_MS,
      ArrowDown: from - FIFTEEN_MIN_MS,
      PageUp: from + HOUR_MS,
      PageDown: from - HOUR_MS,
      Home: geo.startMs,
      End: geo.endMs,
    };
    if (e.key === 'Escape') {
      scrubbedUtcMs = null;
    } else if (e.key in targets) {
      e.preventDefault();
      scrubTo(targets[e.key]);
    }
  }
</script>

{#snippet blade(angle: number, color: string)}
  <path d="M -3.4 0 C -8 -16, -6 -42, -1 -100 L 1.2 -100 C 3 -62, 4.6 -24, 3.4 0 Z" fill={color} transform="rotate({angle})" />
{/snippet}

<section
  id="pris-lige-nu"
  class="landscape"
  class:is-resting={!inView}
  bind:this={sceneEl}
  bind:clientWidth={width}
  bind:clientHeight={height}
>
  <h2 class="sr-only">Strømprisen nu og de næste timer</h2>

  <svg viewBox="0 0 {width} {height}" class="absolute inset-0 block h-full w-full select-none" aria-hidden="true">
    <defs>
      <linearGradient id="landscapeSky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" style="stop-color: {vivid}; stop-opacity: 0;" class="tint" />
        <stop offset="100%" style="stop-color: {vivid}; stop-opacity: 0.3;" class="tint" />
      </linearGradient>
      <radialGradient id="landscapeOrb">
        <stop offset="0%" style="stop-color: {vivid}; stop-opacity: 0.42;" class="tint" />
        <stop offset="100%" style="stop-color: {vivid}; stop-opacity: 0;" class="tint" />
      </radialGradient>
      <linearGradient
        id="landscapePrice"
        gradientUnits="userSpaceOnUse"
        x1="0"
        x2="0"
        y1={geo.gradientTop}
        y2={geo.landBottom}
      >
        {#each curveStops(geo.stops) as stop, i (i)}
          <stop offset={stop.offset} stop-color="var(--color-{stop.tier}-bar)" />
        {/each}
      </linearGradient>
      <linearGradient
        id="landscapeGround"
        gradientUnits="userSpaceOnUse"
        x1="0"
        x2="0"
        y1={geo.gradientTop}
        y2={geo.landBottom}
      >
        <stop offset={geo.stops.expensive} stop-color="var(--color-{geo.stops.expensive > 0 ? 'peak' : 'expensive'}-bar)" />
        <stop offset={(geo.stops.expensive + geo.stops.normal) / 2} stop-color="var(--color-expensive-bar)" />
        <stop offset={(geo.stops.normal + geo.stops.cheap) / 2} stop-color="var(--color-normal-bar)" />
        <stop offset={(geo.stops.cheap + 1) / 2} stop-color="var(--color-cheap-bar)" />
      </linearGradient>
      <linearGradient id="landscapeFade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--color-bg)" stop-opacity="0.55" />
        <stop offset="85%" stop-color="var(--color-bg)" stop-opacity="1" />
      </linearGradient>
    </defs>

    <rect {width} height={geo.landBottom} fill="url(#landscapeSky)" />

    <!-- Sun: larger and lower the dearer the power -->
    <g transform="translate({geo.orb.x} {geo.orb.y})">
      <g class="orb" style="transform: translateY({(visual.orbDrop * height).toFixed(1)}px) scale({visual.orbScale});">
        <circle r={geo.orb.r} fill="url(#landscapeOrb)" />
        <circle r={geo.orb.r * 0.3} style="fill: {vivid};" class="tint" opacity="0.3" />
      </g>
    </g>

    <!-- Breeze: only when power is cheap or normal -->
    <g class="fade tint" style="stroke: {vivid};" stroke-width="2" fill="none" stroke-linecap="round" opacity={visual.breezeOpacity}>
      {#each [0.37, 0.46, 0.55] as level, i}
        {@const y = height * level}
        <path
          class="breeze-line"
          pathLength="180"
          style="animation-delay: {-3.4 * i}s;"
          d="M {width * (0.02 + i * 0.1)} {y} Q {width * 0.25} {y - 16}, {width * 0.5} {y} T {width * (0.86 + i * 0.05)} {y - 6}"
        />
      {/each}
    </g>

    <!-- Heat: only when power is dear -->
    <g class="fade tint" style="stroke: {vivid};" stroke-width="2" fill="none" stroke-linecap="round" opacity={visual.heatOpacity}>
      {#each [[0.1, 0.44], [0.42, 0.4], [0.9, 0.5]] as [hx, hy], i}
        <g transform="translate({width * hx} {height * hy})">
          <path class="heat-arc" style="animation-delay: {-0.8 * i}s;" d="M -18 0 Q -9 -9, 0 0 T 18 0" />
        </g>
      {/each}
    </g>

    <!-- Turbines stand behind the ridge, which hides the foot of each tower -->
    {#each geo.turbines as t (t.cls)}
      {@const color = t.color === 'near' ? 'var(--color-turbine)' : `var(--color-turbine-${t.color})`}
      {@const s = t.blade / 100}
      <path d="M {t.x - 2 * s} {t.y} L {t.x + 2 * s} {t.y} L {t.x + 5 * s} {height} L {t.x - 5 * s} {height} Z" fill={color} />
      <g transform="translate({t.x} {t.y}) scale({s})">
        <g class={t.cls}>
          <circle r="104" fill="transparent" />
          {@render blade(0, color)}
          {@render blade(120, color)}
          {@render blade(240, color)}
          <circle r="7" fill={color} />
        </g>
      </g>
    {/each}

    <!-- The price ridge -->
    {#if geo.line}
      <path d={geo.area} fill="var(--color-bg)" />
      <path d={geo.area} fill="url(#landscapeGround)" opacity="0.6" />
      <path d={geo.area} fill="url(#landscapeFade)" />
      <path d={geo.line} fill="none" stroke="url(#landscapePrice)" stroke-width="3.5" stroke-linejoin="round" />
    {/if}

    {#each ticks as tick (tick.utcMs)}
      {@const x = geo.xFor(tick.utcMs)}
      {#if x > 14 && x < width - 14}
        <text {x} y={height - 14} text-anchor="middle" font-size="12" fill="var(--color-ink-muted)" class="num">
          {String(tick.localHour).padStart(2, '0')}
        </text>
        {#if tick.localHour === 0}
          <line x1={x} x2={x} y1={height - 42} y2={height - 28} stroke="var(--border-strong)" />
        {/if}
      {/if}
    {/each}

    {#each extremes as m (m.key)}
      <circle cx={m.x} cy={m.y} r="5" fill="var(--color-bg)" stroke={m.color} stroke-width="3" />
      <text x={m.labelX} y={m.labelY} text-anchor="middle" font-size="13" font-weight="600" fill={m.color} class="ridge-label">
        {m.text}
      </text>
    {/each}

    {#if scrubPoint && nowPoint}
      <circle cx={nowPoint.x} cy={nowPoint.y} r="4" fill="var(--color-ink)" />
    {/if}

    {#if pin}
      <line x1={pin.x} x2={pin.x} y1={pin.y - 22} y2={pin.y} stroke="var(--color-ink)" stroke-width="1.5" />
      <g transform="translate({pin.x} {pin.y})">
        {#if !scrubPoint}
          <circle class="beacon-ring" r="10" style="fill: {vivid};" />
        {/if}
        <circle r="7" style="fill: {vivid};" stroke="var(--color-surface)" stroke-width="2.5" />
      </g>
      <g transform="translate({pinPillX} {pin.y - 36})">
        <rect x={-PILL_HALF_WIDTH} y="-14" width={PILL_HALF_WIDTH * 2} height="28" rx="14" fill="var(--color-action)" />
        <text y="4.5" text-anchor="middle" font-size="13" font-weight="600" fill="var(--color-action-ink)" class="num-ui">
          {pinLabel}
        </text>
      </g>
    {/if}
  </svg>

  <div class="readout">
    <button type="button" class="price" onclick={() => onOpenPrices(shownSlot.slotStartUtcMs)}>
      <span class="flex items-center gap-2 text-sm font-medium" style="color: var(--color-ink-muted);">
        <span>{shownTimeLabel}</span>
        <span class="rounded-full px-2 py-0.5 text-xs font-semibold" style="background-color: var(--color-{tier}-bg); color: {ink};">
          {visual.label}
        </span>
      </span>
      <span class="mt-1 flex items-end gap-2">
        <span class="display-num text-7xl font-bold leading-none" style="color: {ink};">{fmtNumber2(shownPrice)}</span>
        <span class="pb-1 text-sm leading-snug" style="color: var(--color-ink-muted);">
          kr./kWh inkl. moms
          <span class="more">
            Se timepriser
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m9 5 7 7-7 7" />
            </svg>
          </span>
        </span>
      </span>
    </button>
    {#if scrubbedSlot}
      <div class="flex flex-wrap items-center gap-x-4">
        {#if comparison}
          <p class="text-base font-semibold tracking-tight" style="color: var(--color-ink);">{comparison}</p>
        {/if}
        <button type="button" class="back-to-now" onclick={() => (scrubbedUtcMs = null)}>Tilbage til nu</button>
      </div>
    {/if}
  </div>

  <div
    class="scrubber"
    role="slider"
    tabindex="0"
    aria-label="Vælg et tidspunkt på priskurven"
    aria-valuemin={0}
    aria-valuemax={Math.max(0, points.length - 1)}
    aria-valuenow={Math.max(0, points.findIndex((s) => s.slotStartUtcMs === shownSlot.slotStartUtcMs))}
    aria-valuetext="{shownTimeLabel}: {fmtDkkPerKwh(shownPrice)}"
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={handlePointerCancel}
    onkeydown={handleKeydown}
  ></div>
</section>

<style>
  /* On phones it grows to fill the space that OverviewTab gives it */
  .landscape {
    position: relative;
    overflow: hidden;
    flex: 1 0 430px;
    max-height: 700px;
    margin-inline: -1rem;
  }

  .readout {
    position: absolute;
    top: calc(var(--app-header-height) + 0.5rem);
    left: 1rem;
    right: 1rem;
    pointer-events: none;
  }

  .price {
    display: block;
    pointer-events: auto;
    text-align: left;
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .more {
    display: flex;
    align-items: center;
    gap: 0.125rem;
    font-weight: 600;
    color: var(--color-ink);
  }

  .back-to-now {
    pointer-events: auto;
    min-height: 44px;
    font-size: 0.875rem;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 4px;
    color: var(--color-ink);
    cursor: pointer;
  }

  .scrubber {
    position: absolute;
    inset: 52% 0 0;
    touch-action: pan-y;
    cursor: ew-resize;
    -webkit-tap-highlight-color: transparent;
  }

  .scrubber:focus-visible {
    outline-offset: -3px;
  }

  .orb {
    transition: transform 700ms var(--ease-primary);
  }

  .tint {
    transition: stop-color 400ms ease, fill 400ms ease, stroke 400ms ease, opacity 400ms ease;
  }

  .ridge-label {
    font-variant-numeric: tabular-nums;
    paint-order: stroke;
    stroke: var(--color-bg);
    stroke-width: 4px;
    stroke-linejoin: round;
  }

  .num-ui {
    font-variant-numeric: tabular-nums;
  }

  .is-resting :global(*) {
    animation-play-state: paused;
  }

  @media (min-width: 768px) {
    .landscape {
      flex: none;
      height: clamp(380px, calc(100svh - 300px), 540px);
      margin-inline: 0;
      border: 1px solid var(--border-hairline);
      border-radius: var(--radius-card);
    }

    .readout {
      top: 1.75rem;
      left: 2rem;
      right: 2rem;
    }
  }
</style>
