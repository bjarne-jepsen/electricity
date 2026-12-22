<script lang="ts">
  import { tick } from 'svelte';
  import type { Device, HouseholdTariffConfig, PriceSlot, ShiftRecommendation } from '../domain/types';
  import { calculatePeriodCost, evaluateShiftableDevice } from '../domain/convolution/scheduler';
  import { HOUR_MS, floorTo15MinUtc } from '../domain/pricing/time';
  import { findCurrentSlot, tierForPrice, type PriceTier } from '../domain/horizon';
  import ApplianceHouse from './ApplianceHouse.svelte';
  import PriceLandscape from './PriceLandscape.svelte';
  import PriceChart from './PriceChart.svelte';
  import RunPlan from './RunPlan.svelte';

  interface Props {
    slots: PriceSlot[];
    historicalSlots: PriceSlot[];
    devices: Device[];
    config: HouseholdTariffConfig;
    nowUtcMs: number;
    /** Shown right below the price landscape, so the landscape stays first */
    warning?: string | null;
    /** Opens the device form, empty when no id is given */
    onEditDevice: (deviceId: string | null) => void;
  }

  let { slots, historicalSlots, devices, config, nowUtcMs, warning = null, onEditDevice }: Props = $props();

  let selectedDays = $state(30);

  let current = $derived(findCurrentSlot(slots, nowUtcMs));
  let currentSlot = $derived(current?.slot ?? null);
  let tier = $derived<PriceTier>(currentSlot ? tierForPrice(currentSlot.totalInclVatDkkPerKwh) : 'normal');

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

  const TIER_ADVICE: Record<PriceTier, string> = {
    cheap: 'Sæt bare både opvask og tøjvask over.',
    normal: 'Brug strømmen som du plejer, eller gem det tungeste til et billigere tidspunkt.',
    expensive: 'Kan vasken vente til senere, er der pæne penge at spare.',
    peak: 'Lad opvaskemaskinen tage en velfortjent lur til i nat.',
  };

  let shiftables = $derived.by(() => {
    const planned: ShiftRecommendation[] = [];
    const unplannable: string[] = [];
    for (const device of devices) {
      if (!device.enabled || device.category !== 'shiftable') continue;
      const rec = evaluateShiftableDevice(device, slots, nowUtcMs, 24);
      if (rec) planned.push(rec);
      else unplannable.push(device.name);
    }
    planned.sort((a, b) => b.potentialSavingDkk - a.potentialSavingDkk);
    return { planned, unplannable };
  });

  let recommendations = $derived(new Map(shiftables.planned.map((rec) => [rec.deviceId, rec])));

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

  let periodBasisText = $derived.by(() => {
    const n = periodSummary.basisDaysObserved;
    if (selectedDays === 1) return `priserne de næste 24 timer`;
    if (selectedDays === 365) return `priserne de seneste ${n} dage ganget op til et år`;
    return `priserne de seneste ${n} dage`;
  });

  async function findTime(deviceId: string) {
    await tick();
    const planner = document.getElementById(`plan-${deviceId}`);
    planner?.scrollIntoView({ block: 'center' });
    planner?.querySelector<HTMLElement>('[role="slider"]')?.focus({ preventScroll: true });
  }
</script>

<div class="space-y-12 md:space-y-14">
  {#if current && currentSlot}
    <PriceLandscape
      {slots}
      {currentSlot}
      isLive={current.isLive}
      {nowUtcMs}
      cheapest={next24hStats?.cheapest ?? null}
      priciest={next24hStats?.priciest ?? null}
    />

    {#if warning}
      <p
        role="alert"
        class="rounded-2xl px-4 py-3 text-sm"
        style="background-color: var(--color-expensive-bg); border: 1px solid var(--color-expensive-border); color: var(--color-expensive);"
      >
        {warning}
      </p>
    {/if}

    <ApplianceHouse
      {devices}
      summary={periodSummary}
      days={selectedDays}
      basisText={periodBasisText}
      priceNow={current.isLive ? currentSlot.totalInclVatDkkPerKwh : null}
      {tier}
      {recommendations}
      {nowUtcMs}
      onDaysChange={(days) => (selectedDays = days)}
      onFindTime={findTime}
      {onEditDevice}
    />

    <RunPlan
      recommendations={shiftables.planned}
      unplannable={shiftables.unplannable}
      advice={current.isLive ? TIER_ADVICE[tier] : null}
      {nowUtcMs}
      onAddDevice={() => onEditDevice(null)}
    />
  {/if}

  <PriceChart
    {slots}
    {devices}
    {config}
    {nowUtcMs}
    cheapestHourUtcMs={next24hStats?.cheapest?.hourUtcMs ?? null}
  />
</div>
