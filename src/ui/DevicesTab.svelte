<script lang="ts">
  import { untrack } from 'svelte';
  import type { Device, DeviceCategory } from '../domain/types';
  import {
    CYCLE_PROFILE_TEMPLATES,
    getCycleTotalKwh,
    scaleProfileToKwh,
  } from '../domain/devices/profiles';
  import { fmtKwh, fmtWatts } from './format';

  interface Props {
    devices: Device[];
    /** Opens the form each time a new object arrives: a device id to edit it, null for a new device */
    formRequest?: { deviceId: string | null } | null;
    onSave: (device: Device) => Promise<void>;
    onDelete: (id: string) => Promise<void>;
  }

  let { devices, formRequest = null, onSave, onDelete }: Props = $props();

  let formSection = $state<HTMLElement | null>(null);
  let editingId = $state<string | null>(null);
  let editingEnabled = $state(true);
  let editingOriginalProfile = $state<number[] | null>(null);

  let category = $state<DeviceCategory>('shiftable');
  let name = $state('');
  let sourceNote = $state('');

  // Baseload fields (W <-> kWh/year synced)
  let averageWatts = $state(25);
  let annualKwh = $state(219);

  // Shiftable fields
  let templateId = $state(CYCLE_PROFILE_TEMPLATES[0].id);
  let templateChangedManually = $state(false);
  let cycleKwh = $state(CYCLE_PROFILE_TEMPLATES[0].defaultKwh);
  let durationHours = $state(2.5);
  let cyclesPerWeek = $state(CYCLE_PROFILE_TEMPLATES[0].defaultCyclesPerWeek);
  let customProfileCsv = $state('');

  // Behavioral fields
  let activeWatts = $state(100);
  let standbyWatts = $state(1.5);
  let typicalHoursPerDay = $state(3);
  let typicalStartHourLocal = $state(19);

  function syncFromWatts(val: number) {
    averageWatts = val;
    annualKwh = Math.round(val * 8.76 * 10) / 10;
  }

  function syncFromAnnualKwh(val: number) {
    annualKwh = val;
    averageWatts = Math.round((val / 8.76) * 10) / 10;
  }

  function applyTemplate(id: string) {
    templateId = id;
    templateChangedManually = true;
    const tpl = CYCLE_PROFILE_TEMPLATES.find((t) => t.id === id);
    if (!tpl) return;
    if (!editingId) {
      cycleKwh = tpl.defaultKwh;
      durationHours = (tpl.relativeWeights.length * 15) / 60;
      cyclesPerWeek = tpl.defaultCyclesPerWeek;
    }
  }

  function resetForm() {
    editingId = null;
    editingEnabled = true;
    editingOriginalProfile = null;
    templateChangedManually = false;
    category = 'shiftable';
    name = '';
    sourceNote = '';
    syncFromWatts(25);
    templateId = CYCLE_PROFILE_TEMPLATES[0].id;
    cycleKwh = CYCLE_PROFILE_TEMPLATES[0].defaultKwh;
    durationHours = 2.5;
    cyclesPerWeek = CYCLE_PROFILE_TEMPLATES[0].defaultCyclesPerWeek;
    customProfileCsv = '';
    activeWatts = 100;
    standbyWatts = 1.5;
    typicalHoursPerDay = 3;
    typicalStartHourLocal = 19;
  }

  function startEdit(d: Device) {
    editingId = d.id;
    editingEnabled = d.enabled;
    category = d.category;
    name = d.name;
    sourceNote = d.sourceNote ?? '';
    customProfileCsv = '';
    templateChangedManually = false;
    editingOriginalProfile = null;

    if (d.category === 'baseload') {
      syncFromWatts(d.averageWatts);
    } else if (d.category === 'shiftable') {
      editingOriginalProfile = [...d.profileKwhPer15Min];
      cycleKwh = Math.round(getCycleTotalKwh(d.profileKwhPer15Min) * 1000) / 1000;
      durationHours = Math.round(((d.profileKwhPer15Min.length * 15) / 60) * 100) / 100;
      cyclesPerWeek = d.cyclesPerWeek;
      standbyWatts = d.standbyWatts ?? 1;
    } else {
      activeWatts = d.activeWatts;
      standbyWatts = d.standbyWatts;
      typicalHoursPerDay = d.typicalHoursPerDay;
      typicalStartHourLocal = d.typicalStartHourLocal ?? 19;
    }

    formSection?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  $effect(() => {
    if (!formRequest) return;
    const { deviceId } = formRequest;
    untrack(() => {
      const device = devices.find((d) => d.id === deviceId);
      if (device) startEdit(device);
      else resetForm();
      formSection?.scrollIntoView({ behavior: 'instant', block: 'start' });
    });
  });

  async function handleSubmit(e: SubmitEvent) {
    e.preventDefault();
    if (!name.trim()) return;

    const id = editingId ?? `dev-${Date.now()}`;
    const enabled = editingId ? editingEnabled : true;
    let device: Device;

    if (category === 'baseload') {
      device = {
        id,
        name: name.trim(),
        category: 'baseload',
        enabled,
        averageWatts: Number(averageWatts) || 10,
        sourceNote: sourceNote.trim() || undefined,
      };
    } else if (category === 'shiftable') {
      let profile: number[];
      if (customProfileCsv.trim()) {
        profile = customProfileCsv
          .split(/[;,\s]+/)
          .map((s) => Number(s.replace(',', '.')))
          .filter((n) => Number.isFinite(n) && n >= 0);
      } else {
        const slotsCount = Math.max(1, Math.round(Number(durationHours) * 4));
        const baseWeights =
          editingOriginalProfile && !templateChangedManually
            ? editingOriginalProfile
            : (CYCLE_PROFILE_TEMPLATES.find((t) => t.id === templateId) ?? CYCLE_PROFILE_TEMPLATES[0])
                .relativeWeights;
        profile = scaleProfileToKwh(baseWeights, Number(cycleKwh) || 1, slotsCount);
      }
      device = {
        id,
        name: name.trim(),
        category: 'shiftable',
        enabled,
        profileKwhPer15Min: profile,
        cyclesPerWeek: Number(cyclesPerWeek) || 1,
        standbyWatts: Number(standbyWatts) || 1,
        sourceNote: sourceNote.trim() || undefined,
      };
    } else {
      device = {
        id,
        name: name.trim(),
        category: 'behavioral',
        enabled,
        activeWatts: Number(activeWatts) || 50,
        standbyWatts: Number(standbyWatts) || 0,
        typicalHoursPerDay: Number(typicalHoursPerDay) || 1,
        typicalStartHourLocal: Number(typicalStartHourLocal),
        sourceNote: sourceNote.trim() || undefined,
      };
    }

    await onSave(device);
    resetForm();
  }

  async function toggleEnabled(d: Device) {
    await onSave({ ...d, enabled: !d.enabled });
  }

  async function handleDelete(id: string) {
    if (editingId === id) resetForm();
    await onDelete(id);
  }
</script>

<div class="space-y-8">
  <!-- Existing devices -->
  <section class="space-y-4">
    <div>
      <p class="eyebrow">Apparatprofil</p>
      <h2 class="mt-1 text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">
        Dine apparater (<span class="num">{devices.length}</span>)
      </h2>
    </div>
    <div class="grid gap-4 md:grid-cols-2">
      {#each devices as d}
        <article
          class="card p-4 transition sm:p-5 {d.enabled ? '' : 'opacity-60'}"
          style={editingId === d.id
            ? 'border-color: var(--color-action); box-shadow: 0 0 0 2px var(--border-strong), var(--shadow-elevated);'
            : ''}
        >
          <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-2">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <h3 class="font-semibold tracking-tight" style="color: var(--color-ink);">{d.name}</h3>
                <span
                  class="rounded-full px-2.5 py-0.5 text-xs font-medium"
                  style="background-color: var(--color-surface-inset); color: var(--color-ink-muted);"
                >
                  {d.category === 'shiftable' ? 'Kan udskydes' : d.category === 'baseload' ? 'Kører hele tiden' : 'Efter behov'}
                </span>
              </div>
              {#if d.sourceNote}
                <p class="mt-1 text-xs" style="color: var(--color-ink-subtle);">{d.sourceNote}</p>
              {/if}
            </div>
            <div class="flex items-center gap-2 sm:order-none sm:flex-wrap sm:justify-end sm:gap-1.5">
              <button
                type="button"
                class="btn-secondary px-2.5 py-1 text-xs"
                onclick={() => startEdit(d)}
              >
                Redigér
              </button>
              <button
                type="button"
                class="btn-secondary px-2.5 py-1 text-xs"
                onclick={() => toggleEnabled(d)}
              >
                {d.enabled ? 'Aktiv' : 'Slået fra'}
              </button>
              <button
                type="button"
                class="btn-danger px-2.5 py-1 text-xs"
                onclick={() => handleDelete(d.id)}
              >
                Slet
              </button>
            </div>
          </div>

          <div class="mt-3.5 text-xs" style="color: var(--color-ink-muted);">
            {#if d.category === 'baseload'}
              Gennemsnitseffekt: <strong class="num" style="color: var(--color-ink);">{fmtWatts(d.averageWatts)}</strong> (<span class="num">~{fmtKwh((d.averageWatts / 1000) * 24 * 365)}</span>/år)
            {:else if d.category === 'shiftable'}
              <div>
                Én kørsel: <strong class="num" style="color: var(--color-ink);">{fmtKwh(getCycleTotalKwh(d.profileKwhPer15Min))}</strong> over
                <strong class="num" style="color: var(--color-ink);">{d.profileKwhPer15Min.length * 15} min</strong> (<span class="num">{d.cyclesPerWeek}</span>×/uge)
              </div>
              {@const maxSlot = Math.max(0.01, ...d.profileKwhPer15Min)}
              <div class="mt-2.5 flex h-8 items-end gap-1" aria-hidden="true">
                {#each d.profileKwhPer15Min as v}
                  <div
                    class="flex-1 rounded-full"
                    style="height: {Math.max(14, (v / maxSlot) * 100)}%; background-color: var(--color-cheap-bar); opacity: 0.8;"
                    title="{v.toFixed(3)} kWh / 15 min"
                  ></div>
                {/each}
              </div>
            {:else}
              Aktiv: <strong class="num" style="color: var(--color-ink);">{fmtWatts(d.activeWatts)}</strong> i <span class="num">{d.typicalHoursPerDay}</span> t/dag
              {#if d.typicalStartHourLocal !== undefined}
                (typisk fra kl. <span class="num">{String(d.typicalStartHourLocal).padStart(2, '0')}:00</span>)
              {/if}, standby <span class="num">{fmtWatts(d.standbyWatts)}</span>
            {/if}
          </div>
        </article>
      {/each}
    </div>
  </section>

  <!-- Add / Edit device form -->
  <section
    bind:this={formSection}
    class="card p-4 sm:p-7"
    style={editingId ? 'border-color: var(--color-action);' : ''}
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div>
        <p class="eyebrow">{editingId ? 'Redigering' : 'Nyt apparat'}</p>
        <h2 class="mt-1 text-2xl font-semibold tracking-tight" style="color: var(--color-ink);">
          {editingId ? `Redigér: ${name || '...'}` : 'Tilføj nyt apparat'}
        </h2>
      </div>
      {#if editingId}
        <button
          type="button"
          onclick={resetForm}
          class="btn-secondary px-3 py-1.5 text-xs"
        >
          Annullér redigering
        </button>
      {/if}
    </div>

    <form class="mt-4 space-y-4" onsubmit={handleSubmit}>
      <div class="grid gap-3 sm:grid-cols-3">
        <div>
          <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-cat">Kategori</label>
          <select id="dev-cat" bind:value={category} class="input-field">
            <option value="shiftable">Kan udskydes (vaskemaskine, opvaskemaskine, elbil)</option>
            <option value="baseload">Kører hele tiden (køleskab, fryser, router)</option>
            <option value="behavioral">Bruges efter behov (ovn, kogeplade, TV)</option>
          </select>
        </div>
        <div>
          <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-name">Navn</label>
          <input
            id="dev-name"
            type="text"
            required
            placeholder="F.eks. Tørretumbler"
            bind:value={name}
            class="input-field"
          />
        </div>
        <div>
          <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-note">Kilde / note (valgfri)</label>
          <input
            id="dev-note"
            type="text"
            placeholder="F.eks. EU energimærke"
            bind:value={sourceNote}
            class="input-field"
          />
        </div>
      </div>

      {#if category === 'baseload'}
        <div class="grid max-w-lg gap-3 sm:grid-cols-2">
          <div>
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-annual">
              Årsforbrug i kWh/år (EU-energimærke)
            </label>
            <input
              id="dev-annual"
              type="number"
              min="1"
              step="1"
              value={annualKwh}
              oninput={(e) => syncFromAnnualKwh(Number((e.currentTarget as HTMLInputElement).value) || 0)}
              class="input-field num"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-avgw">
              Gennemsnitseffekt (W) — beregnes automatisk
            </label>
            <input
              id="dev-avgw"
              type="number"
              min="0.5"
              step="0.1"
              value={averageWatts}
              oninput={(e) => syncFromWatts(Number((e.currentTarget as HTMLInputElement).value) || 0)}
              class="input-field num"
            />
          </div>
        </div>
      {:else if category === 'shiftable'}
        <div class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div class="sm:col-span-2">
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-tpl">Forbrugstype (hvordan strømmen fordeler sig)</label>
            <select
              id="dev-tpl"
              value={templateId}
              onchange={(e) => applyTemplate((e.currentTarget as HTMLSelectElement).value)}
              class="input-field"
            >
              {#each CYCLE_PROFILE_TEMPLATES as tpl}
                <option value={tpl.id}>{tpl.label}</option>
              {/each}
            </select>
          </div>
          <div>
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-kwh">Strøm pr. kørsel (kWh)</label>
            <input
              id="dev-kwh"
              type="number"
              min="0.1"
              step="0.01"
              bind:value={cycleKwh}
              class="input-field num"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-dur">Varighed (timer)</label>
            <input
              id="dev-dur"
              type="number"
              min="0.25"
              step="0.25"
              bind:value={durationHours}
              class="input-field num"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-cpw">Gange pr. uge</label>
            <input
              id="dev-cpw"
              type="number"
              min="0.5"
              step="0.5"
              bind:value={cyclesPerWeek}
              class="input-field num"
            />
          </div>
          <details class="sm:col-span-3">
            <summary class="text-link cursor-pointer select-none text-xs">
              Avanceret: indtast din egen kvarter-for-kvarter måling
            </summary>
            <div class="mt-2">
              <input
                id="dev-custom"
                type="text"
                placeholder="F.eks. 0.45, 0.35, 0.05, 0.05, 0.05, 0.10 (kWh pr. kvarter)"
                bind:value={customProfileCsv}
                class="input-field num"
              />
            </div>
          </details>
        </div>
      {:else}
        <div class="grid gap-3 sm:grid-cols-4">
          <div>
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-aw">Aktiv effekt (W)</label>
            <input
              id="dev-aw"
              type="number"
              min="1"
              bind:value={activeWatts}
              class="input-field num"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-sw">Standby (W)</label>
            <input
              id="dev-sw"
              type="number"
              min="0"
              step="0.5"
              bind:value={standbyWatts}
              class="input-field num"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-hpd">Timer pr. dag</label>
            <input
              id="dev-hpd"
              type="number"
              min="0.1"
              max="24"
              step="0.1"
              bind:value={typicalHoursPerDay}
              class="input-field num"
            />
          </div>
          <div>
            <label class="mb-1 block text-xs" style="color: var(--color-ink-muted);" for="dev-sh">Typisk startklokkeslæt</label>
            <input
              id="dev-sh"
              type="number"
              min="0"
              max="23"
              bind:value={typicalStartHourLocal}
              class="input-field num"
            />
          </div>
        </div>
      {/if}

      <div class="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          class="btn-primary px-4 py-2 text-sm"
        >
          {editingId ? 'Gem ændringer' : 'Tilføj apparat'}
        </button>
        {#if editingId}
          <button
            type="button"
            onclick={resetForm}
            class="btn-secondary px-4 py-2 text-sm"
          >
            Annullér
          </button>
        {/if}
      </div>
    </form>
  </section>
</div>
