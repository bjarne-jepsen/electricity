<script lang="ts">
  import type { Device, PriceSlot, ShiftRecommendation } from '../domain/types';
  import { calculatePeriodCost } from '../domain/convolution/scheduler';
  import { HOUR_MS, floorTo15MinUtc } from '../domain/pricing/time';
  import ApplianceGrid from './ApplianceGrid.svelte';

  interface Props {
    slots: PriceSlot[];
    historicalSlots: PriceSlot[];
    devices: Device[];
    /** Null when there is no price for right now */
    priceNow: number | null;
    recommendations: ShiftRecommendation[];
    nowUtcMs: number;
    /** Both are kept by the parent, so they survive a visit to another page */
    selectedDays: number;
    selectedId: string | null;
    onFindTime: (deviceId: string) => void;
    /** Opens the device form, empty when no id is given */
    onEditDevice: (deviceId: string | null) => void;
  }

  let {
    slots,
    historicalSlots,
    devices,
    priceNow,
    recommendations,
    nowUtcMs,
    selectedDays = $bindable(),
    selectedId = $bindable(),
    onFindTime,
    onEditDevice,
  }: Props = $props();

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

  let summary = $derived(calculatePeriodCost(devices, periodSlots, selectedDays));

  let basisText = $derived.by(() => {
    const n = summary.basisDaysObserved;
    if (selectedDays === 1) return `priserne de næste 24 timer`;
    if (selectedDays === 365) return `priserne de seneste ${n} dage ganget op til et år`;
    return `priserne de seneste ${n} dage`;
  });

  let recommendationById = $derived(new Map(recommendations.map((rec) => [rec.deviceId, rec])));
</script>

<ApplianceGrid
  {devices}
  {summary}
  days={selectedDays}
  {basisText}
  {priceNow}
  recommendations={recommendationById}
  {nowUtcMs}
  bind:selectedId
  onDaysChange={(days) => (selectedDays = days)}
  {onFindTime}
  {onEditDevice}
/>
