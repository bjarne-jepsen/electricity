export type ApplianceKind =
  | 'dishwasher'
  | 'washer'
  | 'dryer'
  | 'ev'
  | 'fridge'
  | 'router'
  | 'tv'
  | 'oven'
  | 'heatpump'
  | 'light'
  | 'generic';

/** First match wins, so "opvask" comes before "vask" and "tørretumbler (varmepumpe)" is a dryer */
const PATTERNS: [ApplianceKind, RegExp][] = [
  ['dishwasher', /opvask/],
  ['dryer', /tørre|tumbl/],
  ['washer', /vask/],
  ['ev', /elbil|\bbil(en)?\b|oplad|ladning|ladeboks|lader\b|\bev\b/],
  ['fridge', /køle|frys/],
  ['tv', /fjernsyn|\btv\b|skærm/],
  ['oven', /ovn|madlavning|komfur|kogeplade|\bmikro/],
  ['heatpump', /varmepumpe|aircondition|ventilat|udsugning|emhætte|affugter/],
  ['light', /lampe|\blys|belysning/],
  ['router', /router|wi-?fi|netværk|standby/],
];

export function inferApplianceKind(name: string): ApplianceKind {
  const lower = name.toLowerCase();
  return PATTERNS.find(([, pattern]) => pattern.test(lower))?.[0] ?? 'generic';
}
