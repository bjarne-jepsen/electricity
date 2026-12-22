<script lang="ts">
  import type { ShiftRecommendation } from '../domain/types';
  import { suggestedStartMs } from '../domain/appliances';
  import { HOUR_MS } from '../domain/pricing/time';
  import RunPlanner from './RunPlanner.svelte';
  import { restWhenHidden } from './inView';
  import { fmtDkk } from './format';

  interface Props {
    recommendations: ShiftRecommendation[];
    /** Devices without enough known prices for a full run */
    unplannable: string[];
    advice: string | null;
    nowUtcMs: number;
    onAddDevice: () => void;
  }

  let { recommendations, unplannable, advice, nowUtcMs, onAddDevice }: Props = $props();

  // Only holds times picked by hand. Everything else follows the suggested time as prices change.
  let picked = $state<Record<string, number>>({});

  let plan = $derived(
    recommendations.map((rec) => {
      const wanted = picked[rec.deviceId] ?? suggestedStartMs(rec);
      const start =
        rec.startOptions.find((o) => o.startUtcMs === wanted) ??
        rec.startOptions.find((o) => o.startUtcMs === suggestedStartMs(rec)) ??
        rec.startOptions[0];
      return { rec, start };
    }),
  );

  let planCost = $derived(plan.reduce((sum, p) => sum + p.start.totalCostDkk, 0));
  let nowCost = $derived(plan.reduce((sum, p) => sum + p.rec.runNowCostDkk, 0));
  let scaleMax = $derived(Math.max(0.01, planCost, nowCost));
  let difference = $derived(nowCost - planCost);

  let domainStartMs = $derived(Math.min(...recommendations.map((r) => r.evaluatedAtUtcMs)));
  let domainEndMs = $derived(
    Math.max(
      domainStartMs + HOUR_MS,
      ...recommendations.map((r) => r.startOptions[r.startOptions.length - 1].startUtcMs),
    ),
  );
</script>

<section id="kan-udskydes" use:restWhenHidden>
  <h2 class="text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">Hvornår bør du tænde?</h2>
  {#if advice}
    <p class="mt-1 text-sm" style="color: var(--color-ink-muted); max-width: var(--measure-prose);">
      {advice}{#if recommendations.length > 0}{' '}Træk et apparat hen over døgnet, og se, hvad en kørsel koster.{/if}
    </p>
  {/if}

  {#if recommendations.length === 0 && unplannable.length === 0}
    <div class="card mt-5 flex flex-col items-start gap-4 p-5">
      <p class="text-sm" style="color: var(--color-ink-muted);">
        Du har ingen aktive apparater, der kan udskydes. Det er fx vaskemaskine, opvaskemaskine og elbil.
      </p>
      <button type="button" class="btn-primary px-4 py-2 text-sm" onclick={onAddDevice}>Tilføj apparat</button>
    </div>
  {/if}

  {#if plan.length > 1}
    <div class="totals mt-5">
      {#each [{ label: 'Alt nu', cost: nowCost, own: false }, { label: 'Din plan', cost: planCost, own: true }] as bar (bar.label)}
        <span>{bar.label}</span>
        <span class="bar-space" aria-hidden="true">
          <span class="bar" class:own={bar.own} style="transform: scaleX({Math.max(0.01, bar.cost / scaleMax).toFixed(3)});"></span>
        </span>
        <strong>{fmtDkk(bar.cost)}</strong>
      {/each}
      <p class="col-span-3 font-semibold" style="color: {difference >= 0.005 ? 'var(--color-cheap)' : 'var(--color-ink)'};">
        {#if Math.abs(difference) < 0.005}
          Din plan koster det samme som at starte alt nu.
        {:else}
          Din plan er {fmtDkk(Math.abs(difference))} {difference > 0 ? 'billigere' : 'dyrere'} end at starte alt nu.
        {/if}
      </p>
    </div>
  {/if}

  <div class="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
    {#each plan as { rec, start } (rec.deviceId)}
      <RunPlanner
        {rec}
        {start}
        {domainStartMs}
        {domainEndMs}
        {nowUtcMs}
        onStartChange={(utcMs) => (picked[rec.deviceId] = utcMs)}
      />
    {/each}
  </div>

  {#if unplannable.length > 0}
    <p class="mt-4 text-sm" style="color: var(--color-ink-muted);">
      Der er ikke nok kendte priser til en hel kørsel for {unplannable.join(', ')}. Morgendagens priser kommer normalt ved 13-tiden.
    </p>
  {/if}
</section>

<style>
  .totals {
    display: grid;
    grid-template-columns: auto 1fr auto;
    align-items: center;
    gap: 0.5rem 0.75rem;
    max-width: 34rem;
    font-size: 0.875rem;
    font-variant-numeric: tabular-nums;
  }

  .bar-space {
    height: 14px;
  }

  .bar {
    display: block;
    height: 100%;
    border-radius: 0 4px 4px 0;
    background-color: var(--color-turbine-mid);
    transform-origin: left;
    transition: transform 320ms var(--ease-primary);
  }

  .bar.own {
    background-color: var(--color-cheap-bar);
  }
</style>
