import type { Device } from '../types';

export interface CycleProfileTemplate {
  id: string;
  label: string;
  description: string;
  /** Relative weights per 15-min slot (scaled to desired kWh) */
  relativeWeights: number[];
  defaultKwh: number;
  defaultCyclesPerWeek: number;
}

export const CYCLE_PROFILE_TEMPLATES: CycleProfileTemplate[] = [
  {
    id: 'dishwasher-eco',
    label: 'Opvaskemaskine (Eco / normal, 2,5 t)',
    description: 'Kraftig opvarmning i starten, lav effekt under vask, kort tørrefase til sidst.',
    relativeWeights: [0.32, 0.28, 0.04, 0.04, 0.04, 0.04, 0.04, 0.14, 0.04, 0.02],
    defaultKwh: 0.95,
    defaultCyclesPerWeek: 5,
  },
  {
    id: 'washing-machine-40',
    label: 'Vaskemaskine (40°C bomuld, 2 t)',
    description: 'Opvarmning i første 30 min, tromledrift og centrifugering mod slutningen.',
    relativeWeights: [0.42, 0.3, 0.05, 0.04, 0.04, 0.04, 0.05, 0.06],
    defaultKwh: 0.85,
    defaultCyclesPerWeek: 4,
  },
  {
    id: 'tumble-dryer-heatpump',
    label: 'Tørretumbler (varmepumpe, 2 t)',
    description: 'Jævnt kompressorforbrug gennem det meste af programmet.',
    relativeWeights: [0.14, 0.15, 0.15, 0.14, 0.13, 0.12, 0.1, 0.07],
    defaultKwh: 1.6,
    defaultCyclesPerWeek: 3,
  },
  {
    id: 'ev-charger-11kw',
    label: 'Elbil-ladning (flad belastning, 3 t)',
    description: 'Konstant effekt gennem hele ladeperioden.',
    relativeWeights: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    defaultKwh: 33,
    defaultCyclesPerWeek: 2,
  },
];

/**
 * Scales a relative load-curve shape to a target kWh and optional number of 15-min slots.
 */
export function scaleProfileToKwh(
  relativeWeights: number[],
  totalKwh: number,
  targetSlots?: number,
): number[] {
  if (totalKwh <= 0 || relativeWeights.length === 0) return [];

  let weights = relativeWeights;
  if (targetSlots && targetSlots > 0 && targetSlots !== relativeWeights.length) {
    weights = [];
    for (let i = 0; i < targetSlots; i++) {
      const srcIdx = Math.min(
        relativeWeights.length - 1,
        Math.floor((i / targetSlots) * relativeWeights.length),
      );
      weights.push(relativeWeights[srcIdx]);
    }
  }

  const sum = weights.reduce((acc, w) => acc + Math.max(0, w), 0);
  if (sum <= 0) {
    const equal = totalKwh / weights.length;
    return weights.map(() => equal);
  }
  return weights.map((w) => (Math.max(0, w) / sum) * totalKwh);
}

export function getCycleTotalKwh(profileKwhPer15Min: number[]): number {
  return profileKwhPer15Min.reduce((acc, v) => acc + v, 0);
}

export const DEFAULT_DEVICES: Device[] = [
  {
    id: 'dev-fridge',
    name: 'Køleskab & fryser',
    category: 'baseload',
    enabled: true,
    averageWatts: 22, // ~193 kWh/år
    sourceNote: 'EU energimærke (~193 kWh/år)',
  },
  {
    id: 'dev-standby',
    name: 'Router, Wi-Fi & standby',
    category: 'baseload',
    enabled: true,
    averageWatts: 35,
    sourceNote: 'Typisk husstands-standby',
  },
  {
    id: 'dev-dishwasher',
    name: 'Opvaskemaskine (Eco)',
    category: 'shiftable',
    enabled: true,
    profileKwhPer15Min: scaleProfileToKwh(CYCLE_PROFILE_TEMPLATES[0].relativeWeights, 0.95),
    cyclesPerWeek: 5,
    standbyWatts: 1,
    sourceNote: 'EU energimærke: 95 kWh / 100 cykler',
  },
  {
    id: 'dev-washer',
    name: 'Vaskemaskine (40°C)',
    category: 'shiftable',
    enabled: true,
    profileKwhPer15Min: scaleProfileToKwh(CYCLE_PROFILE_TEMPLATES[1].relativeWeights, 0.85),
    cyclesPerWeek: 4,
    standbyWatts: 1,
    sourceNote: 'EU energimærke: 85 kWh / 100 cykler',
  },
  {
    id: 'dev-tv',
    name: 'Fjernsyn (stue)',
    category: 'behavioral',
    enabled: true,
    activeWatts: 95,
    standbyWatts: 1.5,
    typicalHoursPerDay: 3,
    typicalStartHourLocal: 19,
    sourceNote: 'Typisk 55–65" OLED/LED',
  },
  {
    id: 'dev-oven',
    name: 'Ovn / madlavning',
    category: 'behavioral',
    enabled: true,
    activeWatts: 1400,
    standbyWatts: 1,
    typicalHoursPerDay: 0.6,
    typicalStartHourLocal: 17,
    sourceNote: 'Gns. under aftensmad kl. 17–19',
  },
];
