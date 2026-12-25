<script lang="ts">
  import type { PriceSlot } from '../domain/types';
  import type { ShiftPlan } from '../domain/appliances';
  import type { HourExtremes } from '../domain/horizon';
  import PriceLandscape from './PriceLandscape.svelte';
  import StartList from './StartList.svelte';

  interface Props {
    slots: PriceSlot[];
    /** isLive is false when prices have run out and the slot is the latest known one */
    current: { slot: PriceSlot; isLive: boolean };
    extremes: HourExtremes | null;
    plan: ShiftPlan;
    nowUtcMs: number;
    /** Shown right below the price landscape, so the landscape stays first */
    warning?: string | null;
    onOpenPrices: (slotStartUtcMs: number) => void;
    onOpenPlan: (deviceId: string) => void;
    onAddDevice: () => void;
  }

  let { slots, current, extremes, plan, nowUtcMs, warning = null, onOpenPrices, onOpenPlan, onAddDevice }: Props =
    $props();
</script>

<div class="screen">
  <PriceLandscape
    {slots}
    currentSlot={current.slot}
    isLive={current.isLive}
    {nowUtcMs}
    cheapest={extremes?.cheapest ?? null}
    priciest={extremes?.priciest ?? null}
    {onOpenPrices}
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

  <StartList recommendations={plan.planned} unplannable={plan.unplannable} {nowUtcMs} {onOpenPlan} {onAddDevice} />
</div>

<style>
  .screen {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }

  /* On phones, the price and the list share the screen above the tab bar. The landscape takes what the list leaves. */
  @media (max-width: 767px) {
    .screen {
      min-height: calc(100svh - var(--tab-bar-height) - env(safe-area-inset-bottom));
      margin-top: calc(-1 * var(--app-header-height));
    }
  }

  @media (min-width: 768px) {
    .screen {
      gap: 2rem;
    }
  }
</style>
