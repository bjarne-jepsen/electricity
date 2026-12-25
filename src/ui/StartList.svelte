<script lang="ts">
  import type { ShiftRecommendation } from '../domain/types';
  import { canStartNow, describeStart, runTier } from '../domain/appliances';
  import { inferApplianceKind } from '../domain/devices/kind';
  import ApplianceArt from './ApplianceArt.svelte';
  import { restWhenHidden } from './inView';
  import { fmtDkk } from './format';

  interface Props {
    recommendations: ShiftRecommendation[];
    /** Devices without enough known prices for a full run */
    unplannable: string[];
    nowUtcMs: number;
    onOpenPlan: (deviceId: string) => void;
    onAddDevice: () => void;
  }

  let { recommendations, unplannable, nowUtcMs, onOpenPlan, onAddDevice }: Props = $props();
</script>

<section id="start-nu-eller-vent" use:restWhenHidden>
  <h2 class="text-lg font-semibold tracking-tight" style="color: var(--color-ink);">Tænd nu eller vent?</h2>

  {#if recommendations.length > 0}
    <ul class="rows">
      {#each recommendations as rec (rec.deviceId)}
        {@const startNow = canStartNow(rec)}
        <li>
          <button type="button" class="row" onclick={() => onOpenPlan(rec.deviceId)}>
            <ApplianceArt
              kind={inferApplianceKind(rec.deviceName)}
              size={36}
              running={startNow}
              glow="var(--color-{runTier(rec.runNowCostDkk, rec.cycleKwh)}-bar)"
            />
            <span class="text">
              <span class="name">{rec.deviceName}</span>
              <span class="advice">{describeStart(rec, nowUtcMs)}</span>
            </span>
            {#if !startNow}
              <span class="saving">spar {fmtDkk(rec.potentialSavingDkk)}</span>
            {/if}
            <svg class="chevron" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m9 5 7 7-7 7" />
            </svg>
          </button>
        </li>
      {/each}
    </ul>
  {:else if unplannable.length === 0}
    <p class="mt-1 text-sm" style="color: var(--color-ink-muted);">
      Du har ingen aktive apparater, der kan udskydes. Det er fx vaskemaskine, opvaskemaskine og elbil.
    </p>
    <button type="button" class="btn-primary mt-3 px-4 py-2 text-sm" onclick={onAddDevice}>Tilføj apparat</button>
  {/if}

  {#if unplannable.length > 0}
    <p class="mt-2 text-sm" style="color: var(--color-ink-muted);">
      Der er ikke nok kendte priser til en hel kørsel for {unplannable.join(', ')}. Morgendagens priser kommer normalt ved 13-tiden.
    </p>
  {/if}
</section>

<style>
  .rows {
    margin-top: 0.25rem;
  }

  .rows li + li {
    border-top: 1px solid var(--border-hairline);
  }

  .row {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    min-height: 60px;
    padding-block: 0.5rem;
    text-align: left;
    color: var(--color-ink);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }

  .text {
    flex: 1;
    min-width: 0;
  }

  .name,
  .advice {
    display: block;
    line-height: 1.3;
  }

  .name {
    overflow: hidden;
    font-size: 0.8125rem;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--color-ink-muted);
  }

  .advice {
    font-size: 1.0625rem;
    font-weight: 600;
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
  }

  .saving {
    flex-shrink: 0;
    font-size: 0.875rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--color-cheap);
  }

  .chevron {
    flex-shrink: 0;
    color: var(--color-ink-muted);
  }

  @media (min-width: 768px) {
    .rows {
      display: grid;
      grid-template-columns: 1fr 1fr;
      column-gap: 2.5rem;
    }

    .rows li {
      border-top: 1px solid var(--border-hairline);
    }
  }
</style>
