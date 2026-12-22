<script lang="ts">
  import type { Device, HouseholdTariffConfig, PriceSlot, ShiftableCycleDevice } from '../domain/types';
  import { calculatePeriodCost, evaluateShiftableDevice } from '../domain/convolution/scheduler';
  import {
    HOUR_MS,
    floorTo15MinUtc,
    formatLocalDate,
    formatLocalTime,
    getCopenhagenParts,
  } from '../domain/pricing/time';
  import { getCycleTotalKwh } from '../domain/devices/profiles';
  import { fmtDkk, fmtDkkPerKwh, fmtKwh, fmtNumber2, fmtOrePerKwh } from './format';
  import CheckInHorizon, { type PriceTier } from './CheckInHorizon.svelte';
  import PriceChart from './PriceChart.svelte';

  interface Props {
    slots: PriceSlot[];
    historicalSlots: PriceSlot[];
    devices: Device[];
    config: HouseholdTariffConfig;
    nowUtcMs: number;
  }

  let { slots, historicalSlots, devices, config, nowUtcMs }: Props = $props();

  let selectedDays = $state(30);
  let selectedDeviceId = $state<string | null>(null);
  let breakdownOpen = $state(false);

  let localNow = $derived(getCopenhagenParts(nowUtcMs));
  let checkInTimeLabel = $derived(
    `${String(localNow.hour).padStart(2, '0')}:${String(localNow.minute).padStart(2, '0')}`,
  );
  let midHorizonTimeLabel = $derived(
    `kl. ${String(getCopenhagenParts(nowUtcMs + 12 * HOUR_MS).hour).padStart(2, '0')}:00`,
  );

  let currentSlot = $derived.by(() => {
    const anchor = floorTo15MinUtc(nowUtcMs);
    return slots.find((s) => s.slotStartUtcMs === anchor) ?? slots[0] ?? null;
  });

  let next24hStats = $derived.by(() => {
    const start = floorTo15MinUtc(nowUtcMs);
    const end = start + 24 * HOUR_MS;
    const upcoming = slots.filter((s) => s.slotStartUtcMs >= start && s.slotStartUtcMs < end);
    if (upcoming.length === 0) return null;

    const byHour = new Map<number, PriceSlot[]>();
    for (const s of upcoming) {
      const hKey = Math.floor(s.slotStartUtcMs / HOUR_MS) * HOUR_MS;
      const arr = byHour.get(hKey) ?? [];
      arr.push(s);
      byHour.set(hKey, arr);
    }

    let cheapest: { hourUtcMs: number; price: number } | null = null;
    let priciest: { hourUtcMs: number; price: number } | null = null;

    for (const [hourUtcMs, list] of byHour.entries()) {
      const avg = list.reduce((a, b) => a + b.totalInclVatDkkPerKwh, 0) / list.length;
      if (!cheapest || avg < cheapest.price) cheapest = { hourUtcMs, price: avg };
      if (!priciest || avg > priciest.price) priciest = { hourUtcMs, price: avg };
    }

    return { cheapest, priciest };
  });

  let priceMood = $derived.by(() => {
    if (!currentSlot) return null;
    const p = currentSlot.totalInclVatDkkPerKwh;
    const oreText = p < 1 ? `${Math.round(p * 100)} øre/kWh` : `${fmtNumber2(p)} kr./kWh`;

    if (p < 1.2) {
      return {
        tier: 'cheap' as PriceTier,
        verdict: '“Grøn medvind på nettet — sæt bare både opvask og tøjvask over.”',
        turbineCaption: `Fuld fart · ${oreText}`,
        color: 'var(--color-cheap)',
        bg: 'var(--color-cheap-bg)',
        glow: 'var(--color-cheap-glow)',
      };
    }
    if (p < 2.2) {
      return {
        tier: 'normal' as PriceTier,
        verdict: 'Rolig hverdagspris. Brug strømmen som du plejer, eller gem det tungeste til et billigere tidspunkt',
        turbineCaption: `Jævn brise · ${oreText}`,
        color: 'var(--color-normal)',
        bg: 'var(--color-normal-bg)',
        glow: 'var(--color-normal-glow)',
      };
    }
    if (p < 3.2) {
      return {
        tier: 'expensive' as PriceTier,
        verdict: '“Strømmen er i den dyre ende — kan vasken vente til senere, er der pæne penge at spare.”',
        turbineCaption: `Svag vind · ${oreText}`,
        color: 'var(--color-expensive)',
        bg: 'var(--color-expensive-bg)',
        glow: 'var(--color-expensive-glow)',
      };
    }
    return {
      tier: 'peak' as PriceTier,
      verdict: '“Rødglødende spidsbelastning — lad opvaskemaskinen tage en velfortjent lur til i nat.”',
      turbineCaption: `Vindstille spids · ${oreText}`,
      color: 'var(--color-peak)',
      bg: 'var(--color-peak-bg)',
      glow: 'var(--color-peak-glow)',
    };
  });

  type ComparisonKind = 'kettle' | 'dishwasher' | 'ev' | 'ratio';

  // Playful everyday tangible comparisons for the check-in moment
  let checkInComparisons = $derived.by(() => {
    if (!currentSlot) return [];
    const p = currentSlot.totalInclVatDkkPerKwh;
    const kettleOre = Math.round(p * 0.12 * 100);
    const dishDevice = devices.find(
      (d): d is ShiftableCycleDevice =>
        d.category === 'shiftable' && d.name.toLowerCase().includes('opvask'),
    );
    const dishKwh = dishDevice ? getCycleTotalKwh(dishDevice.profileKwhPer15Min) : 0.95;
    const dishCost = p * dishKwh;
    const ev100 = Math.round(p * 17);

    const items: { kind: ComparisonKind; label: string; value: string }[] = [
      { kind: 'kettle', label: 'Kande te', value: `${kettleOre} øre` },
      { kind: 'dishwasher', label: '1 opvask', value: fmtDkk(dishCost) },
    ];

    if (p >= 2.2 && next24hStats?.cheapest && next24hStats.cheapest.price > 0.1) {
      const ratio = (p / next24hStats.cheapest.price).toFixed(1).replace('.', ',');
      items.push({
        kind: 'ratio',
        label: `Vs. kl. ${formatLocalTime(next24hStats.cheapest.hourUtcMs)}`,
        value: `${ratio}× dyrere`,
      });
    } else {
      items.push({ kind: 'ev', label: '100 km elbil', value: `${ev100} kr.` });
    }
    return items;
  });

  // Range position & ratio for "Dagens prisspænd"
  let priceSpanMeta = $derived.by(() => {
    if (!currentSlot || !next24hStats?.cheapest || !next24hStats?.priciest) return null;
    const min = next24hStats.cheapest.price;
    const max = next24hStats.priciest.price;
    const cur = currentSlot.totalInclVatDkkPerKwh;
    const diff = Math.max(0.01, max - min);
    const pct = Math.min(96, Math.max(4, ((cur - min) / diff) * 100));
    const label =
      min > 0.15
        ? `${(max / min).toFixed(1).replace('.', ',')}× forskel`
        : `+${fmtDkk(max - min)} spænd`;
    return { pct, label };
  });

  // Breakdown segments for proportional stacked bar
  let breakdownItems = $derived.by(() => {
    if (!currentSlot) return [];
    const spotColor =
      priceMood?.tier === 'cheap'
        ? '#10b981'
        : priceMood?.tier === 'normal'
          ? '#0ea5e9'
          : priceMood?.tier === 'expensive'
            ? '#f59e0b'
            : '#ef4444';

    const raw = [
      { name: 'Ren strøm', val: currentSlot.spotDkkPerKwh, color: spotColor },
      {
        name: `Transport (${config.gridOperatorName.split(' ')[0]})`,
        val: currentSlot.gridTariffDkkPerKwh,
        color: '#0284c7',
      },
      {
        name: 'Energinet',
        val: currentSlot.systemTariffDkkPerKwh + currentSlot.transmissionTariffDkkPerKwh,
        color: '#6366f1',
      },
      { name: 'Elafgift', val: currentSlot.electricityTaxDkkPerKwh, color: '#8b5cf6' },
      { name: `${config.supplierName}-tillæg`, val: currentSlot.supplierMarkupDkkPerKwh, color: '#64748b' },
      {
        name: 'Moms (25 %)',
        val: currentSlot.totalExclVatDkkPerKwh * currentSlot.vatRate,
        color: '#94a3b8',
      },
    ];
    const positiveSum = Math.max(
      0.01,
      raw.reduce((acc, item) => acc + Math.max(0, item.val), 0),
    );
    return raw.map((item) => ({
      ...item,
      pct: Math.max(item.val > 0 ? 2 : 0, (Math.max(0, item.val) / positiveSum) * 100),
    }));
  });

  let shiftableEntries = $derived.by(() => {
    const shiftables = devices.filter(
      (d): d is ShiftableCycleDevice => d.enabled && d.category === 'shiftable',
    );
    return shiftables
      .map((device) => ({
        device,
        rec: evaluateShiftableDevice(device, slots, nowUtcMs, 24),
      }))
      .sort((a, b) => (b.rec?.potentialSavingDkk ?? -1) - (a.rec?.potentialSavingDkk ?? -1));
  });

  let highlightedWindow = $derived.by(() => {
    if (!selectedDeviceId) return null;
    const match = shiftableEntries.find((e) => e.device.id === selectedDeviceId);
    if (!match?.rec) return null;
    return {
      label: match.rec.deviceName,
      startUtcMs: match.rec.cheapestWindowStartUtcMs,
      endUtcMs: match.rec.cheapestWindowStartUtcMs + match.rec.durationMinutes * 60_000,
    };
  });

  function toggleDeviceHighlight(deviceId: string) {
    selectedDeviceId = selectedDeviceId === deviceId ? null : deviceId;
  }

  let periodSlots = $derived.by(() => {
    if (selectedDays === 1) {
      const start = floorTo15MinUtc(nowUtcMs);
      const end = start + 24 * HOUR_MS;
      const next24 = slots.filter((s) => s.slotStartUtcMs >= start && s.slotStartUtcMs < end);
      return next24.length > 0 ? next24 : slots;
    }
    if (selectedDays === 7) {
      const cutoff = nowUtcMs - 7 * 24 * HOUR_MS;
      const last7 = historicalSlots.filter((s) => s.slotStartUtcMs >= cutoff && s.slotStartUtcMs <= nowUtcMs);
      return last7.length > 0 ? last7 : slots;
    }
    const past30 = historicalSlots.filter((s) => s.slotStartUtcMs <= nowUtcMs);
    return past30.length > 0 ? past30 : slots;
  });

  let periodSummary = $derived(calculatePeriodCost(devices, periodSlots, selectedDays));

  let sortedDeviceCosts = $derived(
    [...periodSummary.byDevice].sort((a, b) => b.estimatedCostInclVatDkk - a.estimatedCostInclVatDkk),
  );

  let maxDeviceCost = $derived(
    Math.max(0.01, ...sortedDeviceCosts.map((r) => r.estimatedCostInclVatDkk)),
  );

  let periodBasisText = $derived.by(() => {
    const n = periodSummary.basisDaysObserved;
    if (selectedDays === 1) return `priserne de næste 24 timer`;
    if (selectedDays === 7) return `priserne de seneste ${n} dage`;
    if (selectedDays === 30) return `priserne de seneste ${n} dage`;
    return `priserne de seneste ${n} dage ganget op til et år`;
  });

  function categoryLabel(cat: Device['category']): string {
    if (cat === 'shiftable') return 'Kan udskydes';
    if (cat === 'baseload') return 'Kører hele tiden';
    return 'Efter behov';
  }

  function formatDuration(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return `${m} min`;
    if (m === 0) return `${h} ${h === 1 ? 'time' : 'timer'}`;
    return `${h} t ${m} min`;
  }

  function inferApplianceKind(name: string): 'dishwasher' | 'washer' | 'dryer' | 'ev' | 'generic' {
    const lower = name.toLowerCase();
    if (lower.includes('opvask')) return 'dishwasher';
    if (lower.includes('vask')) return 'washer';
    if (lower.includes('tørre') || lower.includes('tumbl')) return 'dryer';
    if (lower.includes('bil') || lower.includes('lad') || lower.includes('ev')) return 'ev';
    return 'generic';
  }

  function formatHoursUntil(targetHourUtcMs: number): string {
    const currentHourUtcMs = Math.floor(nowUtcMs / HOUR_MS) * HOUR_MS;
    const diffHours = Math.round((targetHourUtcMs - currentHourUtcMs) / HOUR_MS);
    if (diffHours <= 0) return 'lige nu';
    return `om ${diffHours} t`;
  }

  function timelineGeometry(startUtcMs: number, durationMinutes: number) {
    const horizonMs = 24 * HOUR_MS;
    const offset = Math.max(0, startUtcMs - nowUtcMs);
    const leftPct = Math.min(92, (offset / horizonMs) * 100);
    const widthPct = Math.max(8, Math.min(100 - leftPct, ((durationMinutes * 60_000) / horizonMs) * 100));
    return { leftPct, widthPct };
  }
</script>

<div class="space-y-9 sm:space-y-10">
  <!-- 1. HERO STAGE: PLAYFUL KINETIC CHECK-IN VISUALIZATION -->
  {#if currentSlot && priceMood}
    <section
      id="pris-lige-nu"
      class="card card-elevated relative overflow-hidden p-5 sm:p-8"
    >
      <!-- Price-reactive ambient radial wash -->
      <div
        class="pointer-events-none absolute inset-0 transition-all duration-700"
        style="background: radial-gradient(640px circle at 82% 24%, {priceMood.glow}, transparent 68%), radial-gradient(480px circle at 10% 10%, {priceMood.bg}, transparent 60%);"
        aria-hidden="true"
      ></div>

      <div class="relative z-10 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center">
        <!-- Left: Editorial Check-In Readout -->
        <div class="space-y-4 lg:col-span-6">
          <h2 class="sr-only">Strømpris ved dit check-in</h2>

          <div>
            <div class="flex items-baseline gap-2.5">
              <span
                class="display-num text-6xl font-bold leading-none sm:text-7xl"
                style="color: {priceMood.color};"
              >
                {fmtNumber2(currentSlot.totalInclVatDkkPerKwh)}
              </span>
              <div class="flex flex-col">
                <span class="text-base font-medium sm:text-lg" style="color: var(--color-ink-muted);">kr./kWh</span>
                <span class="text-xs" style="color: var(--color-ink-subtle);">alt inkl. moms</span>
              </div>
            </div>

            <p class="mt-3 text-base leading-relaxed" style="color: var(--color-ink); max-width: var(--measure-prose);">
              {priceMood.verdict}
            </p>
          </div>

          <!-- Playful everyday comparisons -->
          <div class="pt-1">
            <div class="mb-2.5 text-xs font-medium" style="color: var(--color-ink-subtle);">
              Lige nu svarer det til:
            </div>
            <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-4">
              {#each checkInComparisons as item (item.kind)}
                <div class="flex items-center gap-2.5">
                  <span
                    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
                    style="background-color: {priceMood.bg}; color: {priceMood.color};"
                    aria-hidden="true"
                  >
                    {#if item.kind === 'kettle'}
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M5 10h10v4a5 5 0 0 1-10 0v-4Z" />
                        <path d="M15 11h1.5a2 2 0 0 1 0 4H15" />
                        <path d="M4 20h12" />
                        <path d="M8.5 7c0-1 .8-1.5.8-2.5" />
                        <path d="M12 7c0-1 .8-1.5.8-2.5" />
                      </svg>
                    {:else if item.kind === 'dishwasher'}
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                        <rect x="4" y="4" width="16" height="16" rx="3" />
                        <line x1="4" y1="8.5" x2="20" y2="8.5" />
                        <circle cx="7.5" cy="6.25" r="0.6" fill="currentColor" />
                        <circle cx="10" cy="6.25" r="0.6" fill="currentColor" />
                        <path d="M8.5 14.5a3.5 3.5 0 0 0 7 0" />
                        <line x1="12" y1="11.5" x2="12" y2="14.5" />
                      </svg>
                    {:else if item.kind === 'ev'}
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M5 16H3.5a1 1 0 0 1-1-1v-3.5l2-4.2A2 2 0 0 1 6.3 6h9.4a2 2 0 0 1 1.8 1.3l2 4.2V15a1 1 0 0 1-1 1H17" />
                        <circle cx="7.5" cy="16" r="2" />
                        <circle cx="16.5" cy="16" r="2" />
                        <path d="M9.5 16h5" />
                        <path d="M12.3 9L11 11.5h2l-1.3 2.5" />
                      </svg>
                    {:else}
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M13 2L4.5 13.5H12L11 22L19.5 10.5H12L13 2Z" />
                      </svg>
                    {/if}
                  </span>
                  <div class="flex min-w-0 flex-1 items-baseline justify-between gap-2 sm:block">
                    <div class="truncate text-xs" style="color: var(--color-ink-muted);">{item.label}</div>
                    <div class="num shrink-0 text-sm font-semibold" style="color: var(--color-ink);">{item.value}</div>
                  </div>
                </div>
              {/each}
            </div>
          </div>
        </div>

        <!-- Right: Kinetic Nordic Wind & Price-Horizon Scene -->
        <div class="lg:col-span-6">
          <CheckInHorizon
            currentPrice={currentSlot.totalInclVatDkkPerKwh}
            tier={priceMood.tier}
            {slots}
            {nowUtcMs}
            caption={priceMood.turbineCaption}
            {checkInTimeLabel}
          />
        </div>
      </div>

      <!-- Hero Bottom KPI Strip & Expandable Price Composition -->
      <div class="relative z-10 mt-6 pt-5" style="border-top: 1px solid var(--border-hairline);">
        {#if next24hStats?.cheapest && next24hStats?.priciest && priceSpanMeta}
          {@const forecastExtremes = [
            {
              key: 'cheapest',
              label: 'Billigst',
              data: next24hStats.cheapest,
              ink: 'var(--color-cheap)',
              bg: 'var(--color-cheap-bg)',
              glow: 'var(--color-cheap-glow)',
              border: 'var(--color-cheap-border)',
              isPeak: false,
            },
            {
              key: 'priciest',
              label: 'Dyrest',
              data: next24hStats.priciest,
              ink: 'var(--color-peak)',
              bg: 'var(--color-peak-bg)',
              glow: 'var(--color-peak-glow)',
              border: 'var(--color-peak-border)',
              isPeak: true,
            },
          ]}
          <h3 class="eyebrow mb-3">24 timers forecast</h3>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {#each forecastExtremes as item (item.key)}
              <div
                class="relative flex flex-col justify-between overflow-hidden rounded-2xl p-3.5 sm:p-4"
                style="background: radial-gradient(140px circle at 100% 0%, {item.glow}, transparent 72%), {item.bg}; border: 1px solid {item.border};"
              >
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <span
                      class="inline-flex h-6 w-6 items-center justify-center rounded-full"
                      style="background-color: var(--color-surface); color: {item.ink}; border: 1px solid {item.border};"
                      aria-hidden="true"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                        {#if item.isPeak}
                          <path d="M3 17l6-6 4 4 8-8" />
                          <path d="M15 7h6v6" />
                        {:else}
                          <path d="M3 7l6 6 4-4 8 8" />
                          <path d="M15 17h6v-6" />
                        {/if}
                      </svg>
                    </span>
                    <span class="text-xs font-semibold" style="color: {item.ink};">{item.label}</span>
                  </div>
                  <span
                    class="num rounded-full px-2 py-0.5 text-[11px] font-medium"
                    style="background-color: var(--color-surface); color: var(--color-ink-muted); border: 1px solid var(--border-hairline);"
                  >
                    {formatHoursUntil(item.data.hourUtcMs)}
                  </span>
                </div>

                <div class="mt-3 flex flex-wrap items-baseline gap-1.5">
                  <span class="num text-xl font-bold tracking-tight" style="color: {item.ink};">
                    {fmtDkk(item.data.price)}
                  </span>
                  <span class="num text-xs" style="color: var(--color-ink-muted);">
                    - kl. {formatLocalTime(item.data.hourUtcMs)} - {formatLocalDate(item.data.hourUtcMs)}
                  </span>
                </div>
              </div>
            {/each}

            <!-- Prisspænd spot -->
            <div class="inset-tile flex flex-col justify-between p-3.5 sm:p-4">
              <div class="flex items-center justify-between gap-2">
                <span class="text-xs font-semibold" style="color: var(--color-ink-muted);">Prisspænd</span>
                <span class="num text-xs font-semibold" style="color: var(--color-ink);">{priceSpanMeta.label}</span>
              </div>

              <div class="my-3">
                <div
                  class="relative h-2 w-full overflow-hidden rounded-full opacity-90"
                  style="background: linear-gradient(90deg, var(--color-cheap-bar) 0%, var(--color-normal-bar) 35%, var(--color-expensive-bar) 70%, var(--color-peak-bar) 100%);"
                ></div>
                <div class="relative h-3 w-full">
                  <div
                    class="absolute -top-2.5 h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 shadow transition-all duration-500"
                    style="left: {priceSpanMeta.pct.toFixed(1)}%; background-color: var(--color-surface); border-color: var(--color-ink);"
                    title="Din nuværende pris på døgnets skala"
                  ></div>
                </div>
              </div>

              <div class="flex items-center justify-between text-[11px]" style="color: var(--color-ink-subtle);">
                <span class="num">{fmtDkk(next24hStats.cheapest.price)}</span>
                <span>Lige nu</span>
                <span class="num">{fmtDkk(next24hStats.priciest.price)}</span>
              </div>
            </div>
          </div>
        {/if}

        <!-- Price composition toggle -->
        <div class="mt-4">
          <button
            type="button"
            aria-expanded={breakdownOpen}
            onclick={() => (breakdownOpen = !breakdownOpen)}
            class="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium transition hover:opacity-75"
            style="color: var(--color-ink);"
          >
            <span
              class="inline-block transition-transform duration-200"
              style="transform: rotate({breakdownOpen ? 90 : 0}deg);"
              aria-hidden="true"
            >
              ▸
            </span>
            <span>Se hvad prisen lige nu består af (spot, transport, afgift &amp; moms)</span>
          </button>
        </div>

        {#if breakdownOpen}
          <div class="pt-4">
            <!-- Proportional Stacked Bar -->
            <div class="flex h-3.5 w-full gap-0.5 overflow-hidden rounded-full">
              {#each breakdownItems as seg}
                {#if seg.pct > 0}
                  <div
                    class="h-full rounded-sm transition-all duration-500"
                    style="width: {seg.pct.toFixed(1)}%; background-color: {seg.color};"
                    title="{seg.name}: {fmtOrePerKwh(seg.val)}"
                  ></div>
                {/if}
              {/each}
            </div>
            <div class="mt-3 grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-3 lg:grid-cols-6">
              {#each breakdownItems as seg}
                <div class="inset-tile flex flex-col gap-0.5 p-2.5">
                  <div class="flex items-center gap-1.5" style="color: var(--color-ink-muted);">
                    <span class="h-2 w-2 shrink-0 rounded-full" style="background-color: {seg.color};"></span>
                    <span class="truncate">{seg.name}</span>
                  </div>
                  <div class="num text-sm font-semibold" style="color: var(--color-ink);">
                    {fmtOrePerKwh(seg.val)}
                  </div>
                </div>
              {/each}
            </div>
          </div>
        {/if}
      </div>
    </section>
  {/if}

  <!-- 2. SMART START: SHIFTABLE APPLIANCES -->
  <section id="kan-udskydes" class="space-y-4">
    <div>
      <h2 class="text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">
        Hvornår bør du tænde?
      </h2>
      <p class="mt-1 text-sm" style="color: var(--color-ink-muted); max-width: var(--measure-prose);">
        Beregningen ser 24 timer frem og regner med hvert apparats faktiske effektprofil. Klik på et apparat for at markere vinduet i døgnkurven.
      </p>
    </div>

    {#if shiftableEntries.length === 0}
      <div class="card p-5 text-sm" style="color: var(--color-ink-muted);">
        Du har ingen aktive apparater, der kan udskydes. Tilføj dem under Apparater.
      </div>
    {:else}
      <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
        {#each shiftableEntries as { device, rec }}
          {#if rec}
            {@const shouldWait = rec.potentialSavingDkk >= 0.4}
            {@const isSelected = selectedDeviceId === device.id}
            {@const kind = inferApplianceKind(rec.deviceName)}
            {@const tl = timelineGeometry(rec.cheapestWindowStartUtcMs, rec.durationMinutes)}
            <button
              type="button"
              aria-pressed={isSelected}
              class="card card-interactive flex w-full cursor-pointer flex-col justify-between gap-4 p-5 text-left sm:p-6"
              style={isSelected
                ? 'border-color: var(--color-cheap-bar); box-shadow: 0 0 0 2px var(--color-cheap-bg), var(--shadow-elevated);'
                : ''}
              onclick={() => toggleDeviceHighlight(device.id)}
            >
              <div class="flex items-start justify-between gap-3">
                <div class="flex items-center gap-3">
                  <div
                    class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl"
                    style="background-color: var(--color-surface-soft); border: 1px solid var(--border-hairline); color: var(--color-ink);"
                    aria-hidden="true"
                  >
                    {#if kind === 'dishwasher'}
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        <rect x="3" y="3" width="18" height="18" rx="3" />
                        <line x1="3" y1="8" x2="21" y2="8" />
                        <circle cx="7" cy="5.5" r="0.8" fill="currentColor" />
                        <circle cx="10" cy="5.5" r="0.8" fill="currentColor" />
                        <path d="M8 14a4 4 0 0 0 8 0" />
                        <line x1="12" y1="11" x2="12" y2="14" />
                      </svg>
                    {:else if kind === 'washer'}
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        <rect x="3" y="2" width="18" height="20" rx="3" />
                        <line x1="3" y1="7" x2="21" y2="7" />
                        <circle cx="12" cy="14.5" r="4.5" />
                        <path d="M9.5 14.5c1-1 2.5 1 5 0" />
                      </svg>
                    {:else if kind === 'dryer'}
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        <rect x="3" y="2" width="18" height="20" rx="3" />
                        <line x1="3" y1="7" x2="21" y2="7" />
                        <circle cx="12" cy="14.5" r="4.5" />
                        <path d="M12 12v5M9.5 14.5h5" />
                      </svg>
                    {:else if kind === 'ev'}
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M5 17H3a1 1 0 0 1-1-1v-4l2.5-5A2 2 0 0 1 6.3 6h9.4a2 2 0 0 1 1.8 1l2.5 5v4a1 1 0 0 1-1 1h-2" />
                        <circle cx="7" cy="17" r="2" />
                        <circle cx="17" cy="17" r="2" />
                        <path d="M11.5 9.5L10 12.5h2l-1 2.5" />
                      </svg>
                    {:else}
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M12 22v-5" />
                        <path d="M9 8V2M15 8V2" />
                        <path d="M18 8v5a6 6 0 0 1-12 0V8Z" />
                      </svg>
                    {/if}
                  </div>
                  <div>
                    <h3 class="text-base font-semibold tracking-tight" style="color: var(--color-ink);">
                      {rec.deviceName}
                    </h3>
                    <p class="mt-0.5 text-xs" style="color: var(--color-ink-muted);">
                      <span class="num">{fmtKwh(rec.cycleKwh)}</span> · {formatDuration(rec.durationMinutes)}
                    </p>
                  </div>
                </div>

                {#if shouldWait}
                  <span
                    class="num shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold"
                    style="background-color: var(--color-expensive-bg); color: var(--color-expensive);"
                  >
                    Spar {fmtDkk(rec.potentialSavingDkk)}
                  </span>
                {:else}
                  <span
                    class="shrink-0 whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold"
                    style="background-color: var(--color-cheap-bg); color: var(--color-cheap);"
                  >
                    Start bare nu
                  </span>
                {/if}
              </div>

              <!-- Side-by-side price comparison -->
              <div class="inset-tile grid grid-cols-2 gap-4 p-3.5">
                <div>
                  <div class="text-xs" style="color: var(--color-ink-muted);">Start nu</div>
                  <div class="num mt-0.5 text-xl font-bold" style="color: var(--color-ink);">
                    {fmtDkk(rec.runNowCostDkk)}
                  </div>
                </div>
                <div class="pl-4" style="border-left: 1px solid var(--border-hairline);">
                  <div class="text-xs" style="color: var(--color-ink-muted);">
                    Billigst kl. <span class="num font-semibold" style="color: var(--color-ink);">{formatLocalTime(rec.cheapestWindowStartUtcMs)}</span>
                  </div>
                  <div class="mt-0.5 flex items-baseline gap-1.5">
                    <span class="num text-xl font-bold" style="color: var(--color-cheap);">
                      {fmtDkk(rec.cheapestWindowCostDkk)}
                    </span>
                    {#if shouldWait}
                      <span class="num text-xs font-semibold" style="color: var(--color-cheap);">
                        -{Math.round(rec.savingPercent)}%
                      </span>
                    {/if}
                  </div>
                </div>
              </div>

              <!-- Signature Visual 24h Micro-Timeline with real scale labels -->
              <div>
                <div class="mb-1.5 flex items-center justify-between gap-2 text-xs">
                  <span style="color: var(--color-ink-muted);">
                    Bedste vindue:
                    <strong class="num" style="color: var(--color-ink);">
                      kl. {formatLocalTime(rec.cheapestWindowStartUtcMs)} - {formatLocalDate(rec.cheapestWindowStartUtcMs)}
                    </strong>
                  </span>
                  <span
                    class="whitespace-nowrap font-medium"
                    style="color: {isSelected ? 'var(--color-cheap)' : 'var(--color-ink-muted)'};"
                  >
                    {isSelected ? 'Vist i grafen ✓' : 'Vis i grafen →'}
                  </span>
                </div>
                <div
                  class="relative h-2.5 w-full rounded-full"
                  style="background-color: var(--color-surface-inset);"
                  aria-hidden="true"
                >
                  <div
                    class="absolute top-0 h-full rounded-full transition-all duration-500"
                    style="left: {tl.leftPct.toFixed(1)}%; width: {tl.widthPct.toFixed(1)}%; background-color: var(--color-cheap-bar);"
                  ></div>
                  <div
                    class="absolute -top-0.5 left-0 h-3.5 w-1.5 rounded-full"
                    style="background-color: var(--color-ink);"
                    title="Nu"
                  ></div>
                </div>
                <div
                  class="num mt-1.5 flex items-center justify-between text-[11px]"
                  style="color: var(--color-ink-subtle);"
                  aria-hidden="true"
                >
                  <span>Nu</span>
                  <span>{midHorizonTimeLabel}</span>
                  <span>+24 t</span>
                </div>
              </div>
            </button>
          {:else}
            <article class="card p-5 sm:p-6">
              <h3 class="text-base font-semibold" style="color: var(--color-ink);">{device.name}</h3>
              <p class="mt-1 text-xs" style="color: var(--color-ink-muted);">
                Ikke nok prisdata til at beregne en fuld kørsel lige nu (varer {formatDuration(device.profileKwhPer15Min.length * 15)}, <span class="num">{fmtKwh(getCycleTotalKwh(device.profileKwhPer15Min))}</span>).
              </p>
            </article>
          {/if}
        {/each}
      </div>
    {/if}
  </section>

  <!-- 3. HOURLY PRICE CHART -->
  <PriceChart
    {slots}
    {nowUtcMs}
    cheapestHourUtcMs={next24hStats?.cheapest?.hourUtcMs ?? null}
    {highlightedWindow}
    onClearHighlight={() => (selectedDeviceId = null)}
  />

  <!-- 4. VISUAL APPLIANCE COST BREAKDOWN -->
  <section id="apparat-omkostninger" class="card p-5 sm:p-7">
    <div class="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <p class="eyebrow">Økonomi &amp; forbrug</p>
        <h2 class="mt-1 text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">
          Hvad koster dine apparater?
        </h2>
        <p class="mt-1 text-xs" style="color: var(--color-ink-muted);">
          Beregnet ud fra {periodBasisText} (i snit <span class="num font-medium" style="color: var(--color-ink);">{fmtDkkPerKwh(periodSummary.averagePriceInclVatDkkPerKwh)}</span>)
        </p>
      </div>

      <div
        role="group"
        aria-label="Vælg tidsperiode"
        class="inline-flex rounded-full p-1 text-xs"
        style="background-color: var(--color-surface-inset);"
      >
        {#each [1, 7, 30, 365] as d}
          {@const active = selectedDays === d}
          <button
            type="button"
            aria-pressed={active}
            class="cursor-pointer whitespace-nowrap rounded-full px-3 py-1.5 transition"
            style={active
              ? 'background-color: var(--color-surface); color: var(--color-ink); font-weight: 600; box-shadow: var(--shadow-card);'
              : 'color: var(--color-ink-muted); font-weight: 500;'}
            onclick={() => (selectedDays = d)}
          >
            {d === 1 ? '1 dag' : d === 7 ? '7 dage' : d === 30 ? '30 dage' : '1 år'}
          </button>
        {/each}
      </div>
    </div>

    <!-- 4 Summary Stat Tiles -->
    <div class="mb-7 grid grid-cols-2 gap-3 sm:grid-cols-4">
      <div class="inset-tile p-4">
        <div class="text-xs" style="color: var(--color-ink-muted);">Samlet forbrug</div>
        <div class="num mt-1.5 text-xl font-bold sm:text-2xl" style="color: var(--color-ink);">
          {fmtKwh(periodSummary.totalKwh)}
        </div>
      </div>
      <div class="inset-tile p-4">
        <div class="text-xs" style="color: var(--color-ink-muted);">Uden planlægning</div>
        <div class="num mt-1.5 text-xl font-bold sm:text-2xl" style="color: var(--color-ink);">
          {fmtDkk(periodSummary.totalCostInclVatDkk)}
        </div>
      </div>
      <div class="inset-tile p-4">
        <div class="text-xs" style="color: var(--color-ink-muted);">Med smart timing</div>
        <div class="num mt-1.5 text-xl font-bold sm:text-2xl" style="color: var(--color-ink);">
          {fmtDkk(periodSummary.optimizedTotalCostInclVatDkk)}
        </div>
      </div>
      <div
        class="rounded-2xl p-4"
        style="background-color: var(--color-cheap-bg); border: 1px solid var(--color-cheap-border);"
      >
        <div class="text-xs font-medium" style="color: var(--color-cheap);">Mulig besparelse</div>
        <div class="num mt-1.5 text-xl font-bold sm:text-2xl" style="color: var(--color-cheap);">
          {fmtDkk(periodSummary.smartTimingSavingDkk)}
        </div>
      </div>
    </div>

    <!-- Visual Ranked Spend List -->
    <div class="divide-y" style="border-color: var(--border-hairline);">
      {#each sortedDeviceCosts as row}
        {@const isShiftable = row.category === 'shiftable'}
        {@const barTotalPct = Math.max(8, (row.estimatedCostInclVatDkk / maxDeviceCost) * 100)}
        {@const barOptPct = row.estimatedCostInclVatDkk > 0
          ? Math.min(100, (row.optimizedCostInclVatDkk / row.estimatedCostInclVatDkk) * 100)
          : 100}
        <div class="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between">
          <div class="min-w-0 sm:w-56">
            <div class="flex items-center gap-2">
              <span
                class="h-2 w-2 shrink-0 rounded-full"
                style="background-color: {isShiftable ? 'var(--color-cheap-bar)' : 'var(--color-ink-subtle)'};"
              ></span>
              <span class="truncate text-sm font-medium" style="color: var(--color-ink);">{row.deviceName}</span>
            </div>
            <div class="pl-4 text-xs" style="color: var(--color-ink-subtle);">
              {categoryLabel(row.category)} · <span class="num">{fmtKwh(row.estimatedKwh)}</span>
            </div>
          </div>

          <!-- Proportional dual-tone spend bar -->
          <div class="flex-1 sm:px-6" aria-hidden="true">
            <div class="h-2 w-full overflow-hidden rounded-full" style="background-color: var(--color-surface-inset);">
              <div class="flex h-full overflow-hidden rounded-full transition-all duration-500" style="width: {barTotalPct.toFixed(1)}%;">
                <div
                  class="h-full"
                  style="width: {barOptPct.toFixed(1)}%; background-color: {isShiftable ? 'var(--color-cheap-bar)' : 'var(--color-ink-muted)'}; opacity: {isShiftable ? 0.9 : 0.45};"
                ></div>
                {#if isShiftable && row.smartSavingDkk >= 0.05}
                  <div
                    class="h-full flex-1"
                    style="background-color: var(--color-expensive-bar); opacity: 0.5;"
                    title="Mulig besparelse: {fmtDkk(row.smartSavingDkk)}"
                  ></div>
                {/if}
              </div>
            </div>
          </div>

          <div class="flex items-baseline justify-end gap-3 text-right sm:w-48">
            {#if isShiftable && row.smartSavingDkk >= 0.05}
              <span
                class="num text-xs line-through opacity-70"
                style="color: var(--color-ink-muted);"
              >
                {fmtDkk(row.estimatedCostInclVatDkk)}
              </span>
              <span
                class="num min-w-[82px] text-sm font-semibold"
                style="color: var(--color-cheap);"
              >
                {fmtDkk(row.optimizedCostInclVatDkk)}
              </span>
            {:else}
              <span
                class="num min-w-[82px] text-sm font-semibold"
                style="color: var(--color-ink);"
              >
                {fmtDkk(row.estimatedCostInclVatDkk)}
              </span>
            {/if}
          </div>
        </div>
      {/each}
    </div>
  </section>
</div>
