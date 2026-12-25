<script lang="ts">
  import type { Snippet } from 'svelte';

  interface Props {
    /** Name of the page the button leads back to */
    backLabel: string;
    onBack: () => void;
    children: Snippet;
  }

  let { backLabel, onBack, children }: Props = $props();

  // The button that opened this page is gone, so keyboard focus moves here
  function takeFocus(node: HTMLElement) {
    node.focus({ preventScroll: true });
  }
</script>

<button type="button" class="back" aria-label="Tilbage til {backLabel}" onclick={onBack} use:takeFocus>
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="m15 5-7 7 7 7" />
  </svg>
  {backLabel}
</button>
{@render children()}

<style>
  .back {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-height: 44px;
    margin: -0.75rem 0 0.5rem -0.25rem;
    padding-right: 0.75rem;
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--color-ink);
    cursor: pointer;
  }
</style>
