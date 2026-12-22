<script lang="ts">
  import type { ApplianceKind } from '../domain/devices/kind';

  interface Props {
    kind: ApplianceKind;
    /** Moves while running, stands still otherwise */
    running?: boolean;
    size?: number;
    /** Seconds per turn of drums, fans and spray arms */
    turnSeconds?: number;
    /** Colour of light, water and heat. Defaults to grey when the device is off */
    glow?: string;
  }

  let { kind, running = false, size = 64, turnSeconds = 5, glow = 'var(--color-turbine-far)' }: Props = $props();
</script>

<!-- Drawn as the same dark silhouettes as the turbines. Every device stands on the bottom edge. -->
<svg
  viewBox="0 0 64 64"
  width={size}
  height={size}
  class="art"
  class:running
  style="--glow: {glow}; --turn: {turnSeconds}s;"
  aria-hidden="true"
>
  {#if kind === 'washer' || kind === 'dryer'}
    <rect x="9" y="6" width="46" height="58" rx="5" class="body" />
    <circle cx="17" cy="14" r="2.4" class="cut" />
    <rect x="36" y="11.5" width="12" height="5" rx="2.5" class="glow" />
    <circle cx="32" cy="40" r="17" class="cut" />
    {#if kind === 'washer'}
      <path class="glow soft" d="M 17.6 43 Q 25 38, 32 43 T 46.4 43 A 15 15 0 0 1 17.6 43 Z" />
    {:else}
      <circle cx="32" cy="40" r="14" class="glow soft" />
    {/if}
    <g class="turn">
      <circle cx="32" cy="40" r="14" fill="none" />
      <path class="mid" d="M 32 40 C 28 34, 33 28, 38 30 C 42 32, 39 38, 32 40 Z" />
      <path class="mid" d="M 32 40 C 39 40, 42 47, 37 50 C 33 52, 30 46, 32 40 Z" />
      <path class="mid" d="M 32 40 C 28 45, 21 44, 21 39 C 21 34, 28 35, 32 40 Z" />
    </g>
  {:else if kind === 'dishwasher'}
    <rect x="8" y="6" width="48" height="58" rx="5" class="body" />
    <rect x="14" y="11.5" width="14" height="4" rx="2" class="cut" />
    <circle cx="48" cy="13.5" r="2.4" class="glow" />
    <rect x="13" y="22" width="38" height="36" rx="3" class="cut" />
    <g class="mid">
      <rect x="18" y="27" width="3" height="13" rx="1.5" />
      <rect x="25" y="25" width="3" height="15" rx="1.5" />
      <rect x="32" y="25" width="3" height="15" rx="1.5" />
      <rect x="39" y="27" width="3" height="13" rx="1.5" />
    </g>
    <g class="spray">
      <path d="M 22 51 L 20 44 M 32 51 L 32 43 M 42 51 L 44 44" class="glow-line" />
    </g>
    <rect x="18" y="51.5" width="28" height="3" rx="1.5" class="body sweep" />
  {:else if kind === 'fridge'}
    <rect x="15" y="0" width="34" height="64" rx="5" class="body" />
    <rect x="15" y="22" width="34" height="2" class="cut" />
    <rect x="20" y="10" width="2.6" height="8" rx="1.3" class="cut" />
    <rect x="20" y="29" width="2.6" height="13" rx="1.3" class="cut" />
    <g class="breathe">
      <path class="glow-line" d="M 37 5.5 V 16.5 M 32.2 8.2 L 41.8 13.8 M 41.8 8.2 L 32.2 13.8" />
    </g>
  {:else if kind === 'router'}
    <path class="ink-line" d="M 16 48 V 30 M 48 48 V 30" />
    <rect x="7" y="47" width="50" height="17" rx="5" class="body" />
    <circle cx="17" cy="55.5" r="2.4" class="glow blink" />
    <circle cx="25" cy="55.5" r="2.4" class="glow blink" style="animation-delay: -0.7s;" />
    <circle cx="33" cy="55.5" r="2.4" class="glow blink" style="animation-delay: -1.1s;" />
    <path class="glow-line wave" d="M 27 38 Q 32 33.5, 37 38" />
    <path class="glow-line wave" style="animation-delay: 0.25s;" d="M 22.5 32 Q 32 23.5, 41.5 32" />
    <path class="glow-line wave" style="animation-delay: 0.5s;" d="M 18 26 Q 32 13.5, 46 26" />
  {:else if kind === 'tv'}
    <rect x="2" y="16" width="60" height="38" rx="4" class="body" />
    <rect x="6" y="20" width="52" height="30" rx="1.5" class="glow screen" />
    <path class="body" d="M 28 54 H 36 L 38 61 H 46 V 64 H 18 V 61 H 26 Z" />
  {:else if kind === 'oven'}
    <rect x="8" y="16" width="48" height="48" rx="4" class="body" />
    <circle cx="17" cy="23.5" r="2.4" class="cut" />
    <circle cx="25" cy="23.5" r="2.4" class="cut" />
    <rect x="38" y="21.5" width="12" height="4" rx="2" class="glow" />
    <rect x="14" y="31" width="36" height="25" rx="3" class="cut" />
    <rect x="14" y="31" width="36" height="25" rx="3" class="glow ember" />
    <path class="body" d="M 21 47 H 43 L 41 52 H 23 Z" />
    <path class="glow-line steam" d="M 24 11 q -3 -3 0 -5.5 t 0 -5" />
    <path class="glow-line steam" style="animation-delay: -0.9s;" d="M 40 11 q -3 -3 0 -5.5 t 0 -5" />
  {:else if kind === 'ev'}
    <path class="body" d="M 3 56 V 43 Q 3 39, 8 38 L 13 37 L 20 26 Q 21.5 24, 24 24 H 41 Q 43.5 24, 45 26 L 52 37 L 57 38.5 Q 61 39.5, 61 43 V 56 Z" />
    <path class="cut" d="M 19 37 L 24.5 28.5 H 31 V 37 Z M 34 28.5 H 41 L 46.5 37 H 34 Z" />
    <circle cx="16" cy="56" r="8" class="body" /><circle cx="16" cy="56" r="3.4" class="cut" />
    <circle cx="48" cy="56" r="8" class="body" /><circle cx="48" cy="56" r="3.4" class="cut" />
    <g class="charge">
      <rect x="24" y="43" width="3.4" height="7" rx="1.2" class="glow cell" />
      <rect x="29" y="43" width="3.4" height="7" rx="1.2" class="glow cell" style="animation-delay: 0.3s;" />
      <rect x="34" y="43" width="3.4" height="7" rx="1.2" class="glow cell" style="animation-delay: 0.6s;" />
      <rect x="39" y="43" width="3.4" height="7" rx="1.2" class="glow cell" style="animation-delay: 0.9s;" />
    </g>
  {:else if kind === 'heatpump'}
    <rect x="4" y="18" width="56" height="42" rx="5" class="body" />
    <rect x="11" y="60" width="8" height="4" class="body" /><rect x="45" y="60" width="8" height="4" class="body" />
    <circle cx="25" cy="39" r="16" class="cut" />
    <g class="turn">
      <circle cx="25" cy="39" r="14" fill="none" />
      {#each [0, 120, 240] as angle}
        <path class="mid" transform="rotate({angle} 25 39)" d="M 25 39 C 19 34, 20 26, 26 25.5 C 31 26, 29 33, 25 39 Z" />
      {/each}
    </g>
    <path class="glow-line" d="M 47 29 H 54 M 47 36 H 54 M 47 43 H 54" />
  {:else if kind === 'light'}
    <path class="glow soft breathe" d="M 22 24 H 42 L 56 64 H 8 Z" />
    <path class="ink-line" d="M 32 22 V 62 M 22 62.5 H 42" />
    <path class="body" d="M 24 4 H 40 L 47 24 H 17 Z" />
  {:else}
    <path class="ink-line" d="M 24 14 V 26 M 40 14 V 26 M 32 50 V 64" />
    <path class="body" d="M 16 25 H 48 V 34 A 16 16 0 0 1 16 34 Z" />
    <path class="glow breathe" d="M 34 27 L 26 38 H 31.5 L 30 47 L 38.5 35.5 H 33 Z" />
  {/if}
</svg>

<style>
  .art {
    display: block;
    overflow: visible;
    flex-shrink: 0;
  }

  .body {
    fill: var(--color-turbine);
  }

  .mid {
    fill: var(--color-turbine-mid);
  }

  .cut {
    fill: var(--color-surface);
  }

  .glow {
    fill: var(--glow);
    transition: fill 400ms ease;
  }

  .soft {
    opacity: 0.45;
  }

  .ink-line {
    fill: none;
    stroke: var(--color-turbine);
    stroke-width: 3;
    stroke-linecap: round;
  }

  .glow-line {
    fill: none;
    stroke: var(--glow);
    stroke-width: 2.4;
    stroke-linecap: round;
    transition: stroke 400ms ease;
  }

  .turn,
  .sweep,
  .breathe,
  .spray {
    transform-box: fill-box;
    transform-origin: center;
  }

  /* Heat, water and signal only show while the device runs */
  .steam,
  .spray,
  .wave,
  .ember {
    opacity: 0;
  }

  .running .ember {
    opacity: 0.55;
  }

  .turn { animation: turn var(--turn) linear infinite paused; }
  .sweep { animation: sweep calc(var(--turn) * 0.6) ease-in-out infinite paused; }
  .running .turn,
  .running .sweep { animation-play-state: running; }
  .running .spray { animation: spray 1.1s ease-in-out infinite; }
  .running .breathe { animation: breathe 3.2s ease-in-out infinite; }
  .running .blink { animation: blink 1.6s steps(1, end) infinite; }
  .running .wave { animation: wave 2.4s ease-out infinite; }
  .running .screen { animation: flicker 5s linear infinite; }
  .running .ember { animation: ember 2.6s ease-in-out infinite; }
  .running .steam { animation: steam 2.4s ease-in-out infinite; }
  .running .cell { animation: cell 1.8s ease-in-out infinite; }

  @keyframes turn { to { transform: rotate(360deg); } }
  @keyframes sweep { 50% { transform: scaleX(0.3); } }
  @keyframes spray { 0%, 100% { opacity: 0.35; } 50% { opacity: 1; } }
  @keyframes breathe { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
  @keyframes blink { 0%, 60% { opacity: 1; } 61%, 100% { opacity: 0.25; } }
  @keyframes wave { 0%, 100% { opacity: 0; } 30%, 60% { opacity: 1; } }
  @keyframes flicker { 0%, 100% { opacity: 0.95; } 18% { opacity: 0.7; } 30% { opacity: 1; } 55% { opacity: 0.6; } 72% { opacity: 0.9; } }
  @keyframes ember { 0%, 100% { opacity: 0.45; } 50% { opacity: 0.8; } }
  @keyframes steam { 0% { opacity: 0; transform: translateY(3px); } 50% { opacity: 0.9; } 100% { opacity: 0; transform: translateY(-3px); } }
  @keyframes cell { 0%, 100% { opacity: 0.25; } 45% { opacity: 1; } }

  /* The global reduced-motion rule ends animations at once, so show their lit state here */
  @media (prefers-reduced-motion: reduce) {
    .running .steam,
    .running .spray,
    .running .wave { animation: none; opacity: 0.9; }
  }
</style>
