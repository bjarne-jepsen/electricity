<script lang="ts">
  import type { ShiftRecommendation, ShiftStartOption } from '../domain/types';
  import { inferApplianceKind } from '../domain/devices/kind';
  import { canStartNow } from '../domain/appliances';
  import { TIER_LIMITS, tierForPrice, type PriceTier } from '../domain/horizon';
  import { FIFTEEN_MIN_MS, HOUR_MS, formatLocalTime, formatRelativeDay, getCopenhagenParts } from '../domain/pricing/time';
  import ApplianceArt from './ApplianceArt.svelte';
  import { fmtDkk, fmtDuration, fmtKwh } from './format';

  interface Props {
    rec: ShiftRecommendation;
    start: ShiftStartOption;
    /** Shared by all planners, so the same hour sits at the same place in each */
    domainStartMs: number;
    domainEndMs: number;
    nowUtcMs: number;
    onStartChange: (startUtcMs: number) => void;
  }

  let { rec, start, domainStartMs, domainEndMs, nowUtcMs, onStartChange }: Props = $props();

  const HEIGHT = 156;
  const CURVE_TOP = 66;
  const CURVE_BOTTOM = HEIGHT - 30;
  const ART_SIZE = 44;
  const DRAG_THRESHOLD_PX = 6;
  const TURN_SECONDS: Record<PriceTier, number> = { cheap: 1.8, normal: 4, expensive: 8, peak: 16 };

  let width = $state(340);
  const uid = $props.id();

  let options = $derived(rec.startOptions);
  let index = $derived(Math.max(0, options.findIndex((o) => o.startUtcMs === start.startUtcMs)));
  let kind = $derived(inferApplianceKind(rec.deviceName));
  let endMs = $derived(start.startUtcMs + rec.durationMinutes * 60_000);

  // Cost per kWh of the whole run, so a run has the same colours as the price curve
  let tier = $derived(tierForPrice(rec.cycleKwh > 0 ? start.totalCostDkk / rec.cycleKwh : 0));
  let isNow = $derived(start.startUtcMs === rec.evaluatedAtUtcMs);
  let isCheapest = $derived(start.startUtcMs === rec.cheapestWindowStartUtcMs);

  let comparison = $derived.by(() => {
    if (isNow) {
      if (rec.potentialSavingDkk < 0.01) return 'Det er det billigste tidspunkt';
      if (canStartNow(rec)) return `Du sparer kun ${fmtDkk(rec.potentialSavingDkk)} ved at vente`;
      return `Vent til ${formatLocalTime(rec.cheapestWindowStartUtcMs)}, og spar ${fmtDkk(rec.potentialSavingDkk)}`;
    }
    const diff = start.totalCostDkk - rec.runNowCostDkk;
    if (Math.abs(diff) < 0.005) return 'Samme pris som at starte nu';
    return `${fmtDkk(Math.abs(diff))} ${diff < 0 ? 'billigere' : 'dyrere'} end nu`;
  });

  let geo = $derived.by(() => {
    const costs = options.map((o) => o.totalCostDkk);
    const min = Math.min(0, ...costs);
    const max = Math.max(0.01, ...costs);
    const xFor = (utcMs: number) => ((utcMs - domainStartMs) / Math.max(1, domainEndMs - domainStartMs)) * width;
    const yFor = (cost: number) => CURVE_BOTTOM - ((cost - min) / (max - min)) * (CURVE_BOTTOM - CURVE_TOP);
    const line = options
      .map((o, i) => `${i === 0 ? 'M' : 'L'} ${xFor(o.startUtcMs).toFixed(1)} ${yFor(o.totalCostDkk).toFixed(1)}`)
      .join(' ');
    const firstX = xFor(options[0].startUtcMs);
    const lastX = xFor(options[options.length - 1].startUtcMs);
    const top = yFor(max);
    const stop = (limit: number) =>
      Math.min(1, Math.max(0, (yFor(limit * rec.cycleKwh) - top) / Math.max(1, CURVE_BOTTOM - top)));
    return {
      xFor,
      yFor,
      top,
      line,
      area: `${line} L ${lastX} ${CURVE_BOTTOM} L ${firstX} ${CURVE_BOTTOM} Z`,
      stops: { expensive: stop(TIER_LIMITS.expensive), normal: stop(TIER_LIMITS.normal), cheap: stop(TIER_LIMITS.cheap) },
    };
  });

  let x = $derived(geo.xFor(start.startUtcMs));
  let y = $derived(geo.yFor(start.totalCostDkk));
  let artX = $derived(Math.max(2, Math.min(width - ART_SIZE - 2, x - ART_SIZE / 2)));

  let ticks = $derived.by(() => {
    const list: { x: number; label: string }[] = [];
    for (let t = Math.ceil(domainStartMs / HOUR_MS) * HOUR_MS; t < domainEndMs; t += HOUR_MS) {
      const { hour } = getCopenhagenParts(t);
      const tickX = geo.xFor(t);
      if (hour % 6 === 0 && tickX > 34 && tickX < width - 12) {
        list.push({ x: tickX, label: String(hour).padStart(2, '0') });
      }
    }
    return list;
  });

  function moveTo(nextIndex: number) {
    const option = options[Math.max(0, Math.min(options.length - 1, nextIndex))];
    onStartChange(option.startUtcMs);
  }

  function moveToPointer(e: PointerEvent) {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const utcMs = domainStartMs + ((e.clientX - rect.left) / rect.width) * (domainEndMs - domainStartMs);
    moveTo(Math.round((utcMs - options[0].startUtcMs) / FIFTEEN_MIN_MS));
  }

  let pointerStartX: number | null = null;
  let dragging = $state(false);

  function handlePointerDown(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0) return;
    pointerStartX = e.clientX;
  }

  function handlePointerMove(e: PointerEvent) {
    if (pointerStartX === null) return;
    // Wait for a clear sideways movement, so scrolling past does not move the device
    if (!dragging && Math.abs(e.clientX - pointerStartX) < DRAG_THRESHOLD_PX) return;
    if (!dragging) {
      dragging = true;
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    }
    moveToPointer(e);
  }

  function handlePointerUp(e: PointerEvent) {
    if (pointerStartX !== null) moveToPointer(e);
    endDrag();
  }

  function endDrag() {
    pointerStartX = null;
    dragging = false;
  }

  function handleKeydown(e: KeyboardEvent) {
    const targets: Record<string, number> = {
      ArrowRight: index + 1,
      ArrowUp: index + 1,
      ArrowLeft: index - 1,
      ArrowDown: index - 1,
      PageUp: index + 4,
      PageDown: index - 4,
      Home: 0,
      End: options.length - 1,
    };
    if (e.key in targets) {
      e.preventDefault();
      moveTo(targets[e.key]);
    }
  }
</script>

<article id="plan-{rec.deviceId}" class="card planner">
  <div class="flex items-start justify-between gap-3 px-4 pt-4">
    <div class="min-w-0">
      <h3 class="text-base font-semibold leading-snug tracking-tight">{rec.deviceName}</h3>
      <p class="mt-0.5 text-xs" style="color: var(--color-ink-muted);">{fmtKwh(rec.cycleKwh)} på {fmtDuration(rec.durationMinutes)}</p>
    </div>
    <span class="display-num shrink-0 text-3xl font-bold leading-none" style="color: var(--color-{tier});">
      {fmtDkk(start.totalCostDkk)}
    </span>
  </div>

  <div
    class="track"
    class:dragging
    role="slider"
    tabindex="0"
    aria-label="Starttidspunkt for {rec.deviceName}"
    aria-valuemin={0}
    aria-valuemax={options.length - 1}
    aria-valuenow={index}
    aria-valuetext="{formatRelativeDay(start.startUtcMs, nowUtcMs)} kl. {formatLocalTime(start.startUtcMs)}: {fmtDkk(start.totalCostDkk)}"
    bind:clientWidth={width}
    onpointerdown={handlePointerDown}
    onpointermove={handlePointerMove}
    onpointerup={handlePointerUp}
    onpointercancel={endDrag}
    onkeydown={handleKeydown}
  >
    <svg viewBox="0 0 {width} {HEIGHT}" {width} height={HEIGHT} aria-hidden="true">
      <defs>
        <linearGradient id="{uid}-run" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={geo.top} y2={CURVE_BOTTOM}>
          <stop offset={geo.stops.expensive} stop-color="var(--color-peak-bar)" />
          <stop offset={geo.stops.expensive + 0.04} stop-color="var(--color-expensive-bar)" />
          <stop offset={geo.stops.normal} stop-color="var(--color-expensive-bar)" />
          <stop offset={geo.stops.normal + 0.04} stop-color="var(--color-normal-bar)" />
          <stop offset={geo.stops.cheap} stop-color="var(--color-normal-bar)" />
          <stop offset={geo.stops.cheap + 0.04} stop-color="var(--color-cheap-bar)" />
        </linearGradient>
        <clipPath id="{uid}-clip"><rect {width} height={HEIGHT} /></clipPath>
      </defs>
      <path d={geo.area} fill="url(#{uid}-run)" opacity="0.18" />
      <path d={geo.line} fill="none" stroke="url(#{uid}-run)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />

      <line x1="0" x2={width} y1={CURVE_BOTTOM} y2={CURVE_BOTTOM} stroke="var(--border-strong)" />
      <text x="16" y={HEIGHT - 9} class="tick">Nu</text>
      {#each ticks as tick (tick.x)}
        <text x={tick.x} y={HEIGHT - 9} text-anchor="middle" class="tick">{tick.label}</text>
      {/each}

      <!-- How long the run lasts -->
      <g clip-path="url(#{uid}-clip)">
        <rect
          x={x}
          y={CURVE_BOTTOM - 3}
          width={Math.max(6, geo.xFor(endMs) - x)}
          height="6"
          rx="3"
          fill="var(--color-ink)"
        />
      </g>
      <line x1={x} x2={x} y1={y} y2={CURVE_BOTTOM} stroke="var(--color-ink)" stroke-width="1.5" />
      <circle cx={x} cy={y} r="5.5" fill="var(--color-{tier}-bar)" stroke="var(--color-surface)" stroke-width="2.5" />
    </svg>
    <span class="rider" style="transform: translate({artX.toFixed(1)}px, {(y - ART_SIZE - 9).toFixed(1)}px);">
      <ApplianceArt {kind} size={ART_SIZE} running turnSeconds={TURN_SECONDS[tier]} glow="var(--color-{tier}-bar)" />
    </span>
  </div>

  <div class="flex items-center justify-between gap-3 px-4 pb-4 pt-2">
    <div class="min-w-0">
      <p class="text-sm font-semibold" style="font-variant-numeric: tabular-nums;">
        {formatRelativeDay(start.startUtcMs, nowUtcMs)} {formatLocalTime(start.startUtcMs)}–{formatLocalTime(endMs)}
      </p>
      <p class="text-xs" style="color: var(--color-ink-muted); font-variant-numeric: tabular-nums;">{comparison}</p>
    </div>
    <div class="flex shrink-0 gap-1.5">
      <button type="button" class="jump" aria-pressed={isNow} onclick={() => onStartChange(rec.evaluatedAtUtcMs)}>Nu</button>
      <button type="button" class="jump" aria-pressed={isCheapest} onclick={() => onStartChange(rec.cheapestWindowStartUtcMs)}>Billigst</button>
    </div>
  </div>
</article>

<style>
  .planner {
    overflow: hidden;
    scroll-margin-top: 1rem;
  }

  .track {
    position: relative;
    touch-action: pan-y;
    cursor: grab;
    user-select: none;
    -webkit-user-select: none;
    -webkit-tap-highlight-color: transparent;
  }

  .track.dragging {
    cursor: grabbing;
  }

  .track:focus-visible {
    outline-offset: -3px;
  }

  .track svg {
    display: block;
  }

  .tick {
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    fill: var(--color-ink-muted);
  }

  .rider {
    position: absolute;
    top: 0;
    left: 0;
    pointer-events: none;
    transition: transform 320ms var(--ease-primary);
  }

  .dragging .rider {
    transition: none;
  }

  .jump {
    min-height: 44px;
    padding-inline: 0.875rem;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-control);
    font-size: 0.8125rem;
    font-weight: 600;
    cursor: pointer;
    transition: background-color 150ms ease, color 150ms ease;
  }

  .jump[aria-pressed='true'] {
    background-color: var(--color-action);
    border-color: var(--color-action);
    color: var(--color-action-ink);
  }
</style>
