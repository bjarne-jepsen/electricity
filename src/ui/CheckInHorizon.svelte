<script lang="ts">
  import type { PriceSlot } from '../domain/types';
  import { getCopenhagenParts } from '../domain/pricing/time';

  export type PriceTier = 'cheap' | 'normal' | 'expensive' | 'peak';

  interface Props {
    currentPrice: number;
    tier: PriceTier;
    slots: PriceSlot[];
    nowUtcMs: number;
    caption: string;
    checkInTimeLabel: string;
  }

  let { currentPrice, tier, slots, nowUtcMs, caption, checkInTimeLabel }: Props = $props();

  interface TierVisual {
    vividHex: string;
    colorVar: string;
    rotorSpeed: string;
    breezeSpeed: string;
    breezeOpacity: number;
    heatOpacity: number;
    orbTransform: string;
  }

  const TIER_VISUALS: Record<PriceTier, TierVisual> = {
    cheap: {
      vividHex: '#10B981',
      colorVar: 'var(--color-cheap)',
      rotorSpeed: '1.7s',
      breezeSpeed: '2.2s',
      breezeOpacity: 0.85,
      heatOpacity: 0,
      orbTransform: 'translate(0px, 0px) scale(0.85)',
    },
    normal: {
      vividHex: '#0EA5E9',
      colorVar: 'var(--color-normal)',
      rotorSpeed: '4.4s',
      breezeSpeed: '4.8s',
      breezeOpacity: 0.42,
      heatOpacity: 0,
      orbTransform: 'translate(-12px, 8px) scale(1)',
    },
    expensive: {
      vividHex: '#F59E0B',
      colorVar: 'var(--color-expensive)',
      rotorSpeed: '9.5s',
      breezeSpeed: '9s',
      breezeOpacity: 0.12,
      heatOpacity: 0.45,
      orbTransform: 'translate(-24px, 18px) scale(1.2)',
    },
    peak: {
      vividHex: '#EF4444',
      colorVar: 'var(--color-peak)',
      rotorSpeed: '24s',
      breezeSpeed: '14s',
      breezeOpacity: 0,
      heatOpacity: 0.9,
      orbTransform: 'translate(-32px, 26px) scale(1.45)',
    },
  };

  let visual = $derived(TIER_VISUALS[tier]);
  let localNow = $derived(getCopenhagenParts(nowUtcMs));

  // Build today's 24-hour curve (local Copenhagen hours 00..23)
  let curveGeometry = $derived.by(() => {
    const todayDate = localNow.localDate;
    const byHour = new Map<number, number[]>();

    for (const s of slots) {
      const p = getCopenhagenParts(s.slotStartUtcMs);
      if (p.localDate === todayDate) {
        const arr = byHour.get(p.hour) ?? [];
        arr.push(s.totalInclVatDkkPerKwh);
        byHour.set(p.hour, arr);
      }
    }

    // Populate 24 hourly points, interpolating gaps cleanly from nearest known hour or currentPrice
    const rawHours: (number | null)[] = Array.from({ length: 24 }, (_, h) => {
      const list = byHour.get(h);
      if (!list || list.length === 0) return null;
      return list.reduce((a, b) => a + b, 0) / list.length;
    });

    const filled: number[] = rawHours.map((val, idx) => {
      if (val !== null) return val;
      // Search outward for nearest available hour
      for (let d = 1; d < 24; d++) {
        if (idx - d >= 0 && rawHours[idx - d] !== null) return rawHours[idx - d]!;
        if (idx + d < 24 && rawHours[idx + d] !== null) return rawHours[idx + d]!;
      }
      return currentPrice;
    });

    const padX = 16;
    const width = 428;
    const topY = 132;
    const botY = 186;

    const minVal = Math.min(0, ...filled, currentPrice);
    const maxVal = Math.max(2.4, ...filled, currentPrice) * 1.06;
    const span = Math.max(0.5, maxVal - minVal);

    const yFor = (price: number) => botY - ((price - minVal) / span) * (botY - topY);

    const pts = filled.map((price, h) => ({
      x: padX + (h / 23) * width,
      y: yFor(price),
    }));

    let lineD = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const xc = ((pts[i].x + pts[i + 1].x) / 2).toFixed(1);
      const yc = ((pts[i].y + pts[i + 1].y) / 2).toFixed(1);
      lineD += ` Q ${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)}, ${xc} ${yc}`;
    }
    const last = pts[pts.length - 1];
    lineD += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;

    const areaD = `${lineD} L ${last.x.toFixed(1)} ${(botY + 2).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(botY + 2).toFixed(1)} Z`;

    const fractionalHour = Math.min(23, Math.max(0, localNow.hour + localNow.minute / 60));
    const pinX = padX + (fractionalHour / 23) * width;
    const pinY = yFor(currentPrice);
    const clampedPillCenter = Math.max(60, Math.min(400, pinX));
    const pillOffset = clampedPillCenter - pinX;

    return { lineD, areaD, pinX, pinY, pillOffset };
  });
</script>

<div
  class="relative overflow-hidden rounded-3xl p-4 sm:p-5"
  style="background-color: var(--color-surface-soft); border: 1px solid var(--border-hairline);"
>
  <div class="mb-2 flex items-center justify-between gap-2">
    <span class="text-xs font-medium" style="color: var(--color-ink-muted);">Energi-horisonten i dag</span>
    <span class="num text-xs font-medium" style="color: {visual.colorVar};">{caption}</span>
  </div>

  <svg
    viewBox="0 0 460 210"
    class="block h-auto w-full select-none"
    style="--rotor-speed: {visual.rotorSpeed}; --breeze-speed: {visual.breezeSpeed};"
    role="img"
    aria-label="Visuel fremstilling af strømprisen ved dit check-in klokken {checkInTimeLabel}"
  >
    <defs>
      <linearGradient id="skyWashGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color={visual.vividHex} stop-opacity="0.16" />
        <stop offset="100%" stop-color={visual.vividHex} stop-opacity="0" />
      </linearGradient>
      <linearGradient id="waveFillGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color={visual.vividHex} stop-opacity="0.28" />
        <stop offset="100%" stop-color={visual.vividHex} stop-opacity="0.02" />
      </linearGradient>
      <radialGradient id="sunGlowGrad" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color={visual.vividHex} stop-opacity="0.45" />
        <stop offset="100%" stop-color={visual.vividHex} stop-opacity="0" />
      </radialGradient>
    </defs>

    <!-- Soft Sky Backdrop -->
    <rect x="0" y="0" width="460" height="130" rx="14" fill="url(#skyWashGrad)" />

    <!-- Ambient Orb -->
    <g style="transform: {visual.orbTransform}; transition: transform 600ms cubic-bezier(0.2, 0.8, 0.2, 1);">
      <circle cx="372" cy="48" r="46" fill="url(#sunGlowGrad)" />
      <circle cx="372" cy="48" r="16" fill={visual.vividHex} opacity="0.22" />
    </g>

    <!-- Animated Wind Breeze Ribbons -->
    <g
      stroke={visual.vividHex}
      stroke-width="1.6"
      fill="none"
      stroke-linecap="round"
      opacity={visual.breezeOpacity}
      style="transition: opacity 400ms ease;"
    >
      <path class="breeze-line" d="M 18 34 Q 95 24, 175 34 T 320 30" />
      <path class="breeze-line" style="animation-delay: -1.1s;" d="M 48 64 Q 140 54, 230 66 T 410 56" />
      <path class="breeze-line" style="animation-delay: -2.0s;" d="M 10 92 Q 80 86, 155 94 T 275 88" />
    </g>

    <!-- Heat Shimmer (expensive / peak) -->
    <g
      stroke={visual.vividHex}
      stroke-width="1.5"
      fill="none"
      stroke-linecap="round"
      opacity={visual.heatOpacity}
      style="transition: opacity 400ms ease;"
    >
      <path class="heat-arc" d="M 118 40 Q 124 34, 130 40 T 142 40" />
      <path class="heat-arc" style="animation-delay: -0.9s;" d="M 285 32 Q 291 26, 297 32 T 309 32" />
      <path class="heat-arc" style="animation-delay: -1.6s;" d="M 355 82 Q 361 76, 367 82 T 379 82" />
    </g>

    <!-- Horizon Hairline -->
    <line x1="12" y1="122" x2="448" y2="122" stroke="var(--color-horizon)" stroke-width="1" />

    <!-- Turbine 3 (Far Right, Background) -->
    <g opacity="0.45">
      <line x1="336" y1="122" x2="336" y2="82" stroke="var(--color-turbine-far)" stroke-width="2" stroke-linecap="round" />
      <g transform="translate(336, 82)">
        <g class="rotor-3">
          <circle cx="0" cy="0" r="24" fill="transparent" />
          <path d="M0 0 L-1.6 -21 Q0 -23 1.6 -21 Z" fill="var(--color-turbine-far)" />
          <path d="M0 0 L18.5 9.5 Q19.5 11.2 17.3 12 Z" fill="var(--color-turbine-far)" />
          <path d="M0 0 L-17.3 12 Q-19.5 11.2 -18.5 9.5 Z" fill="var(--color-turbine-far)" />
          <circle cx="0" cy="0" r="2.2" fill="var(--color-turbine-far)" />
        </g>
      </g>
    </g>

    <!-- Turbine 2 (Mid Left) -->
    <g opacity="0.72">
      <line x1="112" y1="122" x2="112" y2="66" stroke="var(--color-turbine-mid)" stroke-width="2.4" stroke-linecap="round" />
      <g transform="translate(112, 66)">
        <g class="rotor-2">
          <circle cx="0" cy="0" r="30" fill="transparent" />
          <path d="M0 0 L-2.2 -27 Q0 -29.5 2.2 -27 Z" fill="var(--color-turbine-mid)" />
          <path d="M0 0 L24 12.5 Q25.2 14.8 22.5 15.8 Z" fill="var(--color-turbine-mid)" />
          <path d="M0 0 L-22.5 15.8 Q-25.2 14.8 -24 12.5 Z" fill="var(--color-turbine-mid)" />
          <circle cx="0" cy="0" r="2.8" fill="var(--color-turbine-mid)" />
        </g>
      </g>
    </g>

    <!-- Turbine 1 (Hero Foreground) -->
    <g>
      <path d="M220 122 L218.2 52 L221.8 52 L220 122 Z" fill="var(--color-turbine)" />
      <g transform="translate(220, 52)">
        <g class="rotor-1">
          <circle cx="0" cy="0" r="38" fill="transparent" />
          <path d="M0 0 L-2.8 -34 Q0 -37 2.8 -34 Z" fill="var(--color-turbine)" />
          <path d="M0 0 L30.2 15.5 Q31.7 18.3 28.4 19.7 Z" fill="var(--color-turbine)" />
          <path d="M0 0 L-28.4 19.7 Q-31.7 18.3 -30.2 15.5 Z" fill="var(--color-turbine)" />
          <circle cx="0" cy="0" r="3.6" fill="var(--color-turbine)" />
        </g>
      </g>
    </g>

    <!-- 24h Smooth Price Horizon Ribbon -->
    <path d={curveGeometry.areaD} fill="url(#waveFillGrad)" />
    <path
      d={curveGeometry.lineD}
      fill="none"
      stroke={visual.vividHex}
      stroke-width="2.6"
      stroke-linecap="round"
      stroke-linejoin="round"
    />

    <!-- Time Ticks -->
    <text x="16" y="203" font-size="12" fill="var(--color-ink-subtle)" class="num">00</text>
    <text x="122" y="203" font-size="12" fill="var(--color-ink-subtle)" class="num">06</text>
    <text x="228" y="203" font-size="12" fill="var(--color-ink-subtle)" class="num">12</text>
    <text x="334" y="203" font-size="12" fill="var(--color-ink-subtle)" class="num">18</text>
    <text x="424" y="203" font-size="12" fill="var(--color-ink-subtle)" class="num">23</text>

    <!-- Live Check-In Beacon on Curve -->
    <g
      style="transform: translate({curveGeometry.pinX.toFixed(1)}px, {curveGeometry.pinY.toFixed(1)}px); transition: transform 550ms cubic-bezier(0.22, 1, 0.36, 1);"
    >
      <line x1="0" y1="-26" x2="0" y2="0" stroke="var(--color-ink)" stroke-width="1.25" stroke-dasharray="2 2" opacity="0.45" />
      <circle class="beacon-ring" cx="0" cy="0" r="8" fill={visual.vividHex} />
      <circle cx="0" cy="0" r="5.5" fill={visual.vividHex} stroke="var(--color-surface)" stroke-width="2.2" />
      <g class="float-badge" transform="translate({curveGeometry.pillOffset.toFixed(1)}, -40)">
        <rect x="-48" y="-13" width="96" height="24" rx="12" fill="var(--color-action)" />
        <text x="0" y="3" text-anchor="middle" font-size="12" font-weight="600" fill="var(--color-action-ink)" class="num">
          NU · {checkInTimeLabel}
        </text>
      </g>
    </g>
  </svg>
</div>
