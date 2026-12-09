// My Plot with nothing React in it: the little map of plots, the three steps,
// the RC line, the pack buttons, the Visit address and message, and the
// page's own words. `node --experimental-strip-types --test` runs
// plot.logic.test.ts (imported by home.logic.test.ts), so this file stays
// plain TypeScript; type imports are erased.

export interface PlotRectSlice {
  lot: string;
  rect: [number, number, number, number];
  price_rc?: number;
}

export interface MapLot {
  lot: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** open: for sale; mine: the resident's own; picked: the open one the owner tapped. */
  state: 'open' | 'mine' | 'picked';
  price: string;
}

/** The map's box in town metres: every plot that can be for sale fits with a margin. */
export const MAP_BOX = { x0: -60, z0: -50, x1: 61, z1: -7 } as const;
/** Back Street runs at about z -28 (the town's sync_town.mjs). */
export const BACK_STREET_Z = -28;

/** Thousands with commas, the way the town writes RC. */
export function rc(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '…';
  return `${Math.round(n).toLocaleString('en-US')} RC`;
}

export interface MapBox {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

/** MAP_BOX, grown (with a margin) to hold any plot the town puts outside it, so no plot for sale is off the map. */
export function mapBox(plots: (Pick<PlotRectSlice, 'rect'> | null)[]): MapBox {
  const box: MapBox = { ...MAP_BOX };
  const margin = 2;
  for (const p of plots) {
    if (!p) continue;
    const [x0, z0, x1, z1] = p.rect;
    if (![x0, z0, x1, z1].every(Number.isFinite) || x1 <= x0 || z1 <= z0) continue;
    box.x0 = Math.min(box.x0, x0 - margin);
    box.z0 = Math.min(box.z0, z0 - margin);
    box.x1 = Math.max(box.x1, x1 + margin);
    box.z1 = Math.max(box.z1, z1 + margin);
  }
  return box;
}

/** The plots on the map: the open ones and the resident's own, in map units (x right = east, y down = south). */
export function mapLots(open: PlotRectSlice[], mine: PlotRectSlice | null, picked: string | null, box: MapBox = MAP_BOX): MapLot[] {
  const out: MapLot[] = [];
  const add = (p: PlotRectSlice, state: MapLot['state']) => {
    const [x0, z0, x1, z1] = p.rect;
    if (![x0, z0, x1, z1].every(Number.isFinite) || x1 <= x0 || z1 <= z0) return;
    out.push({ lot: p.lot, x: x0 - box.x0, y: z0 - box.z0, w: x1 - x0, h: z1 - z0, state, price: rc(p.price_rc) });
  };
  if (mine) add(mine, 'mine');
  for (const p of open) if (!mine || p.lot !== mine.lot) add(p, p.lot === picked ? 'picked' : 'open');
  return out;
}

/** The map's viewBox and where Back Street is drawn on it. */
export function mapFrame(box: MapBox = MAP_BOX): { viewBox: string; streetY: number; width: number } {
  const w = box.x1 - box.x0;
  const h = box.z1 - box.z0;
  return { viewBox: `0 0 ${w} ${h}`, streetY: BACK_STREET_Z - box.z0, width: w };
}

export type Step = 1 | 2 | 3;

/** Which step the page opens on: pick a plot until there is one, then the house. */
export function firstStep(hasPlot: boolean): Step {
  return hasPlot ? 2 : 1;
}

/** A step may be opened: 1 always, 2 and 3 once the resident owns a plot. */
export function stepOpen(step: Step, hasPlot: boolean): boolean {
  return step === 1 || hasPlot;
}

/** What a style costs the owner now: nothing once owned. */
export function stylePrice(style: { id: string; rc: number }, owned: string[]): number {
  return owned.includes(style.id) ? 0 : style.rc;
}

export function canAfford(balance: number | null | undefined, price: number): boolean {
  return typeof balance === 'number' && balance >= price;
}

/** How much more RC a price needs, or 0. */
export function shortBy(balance: number | null | undefined, price: number): number {
  const b = typeof balance === 'number' && Number.isFinite(balance) ? balance : 0;
  return Math.max(0, price - b);
}

export interface PackButton {
  id: string;
  label: string;
  url: string;
}

// Stripe's own checkout host, a link id, and a plain query (the town adds
// `client_reference_id`; Stripe links may carry more, e.g. a locale).
const STRIPE = /^https:\/\/buy\.stripe\.com\/[A-Za-z0-9_]+(\?[A-Za-z0-9_.~%=&+@-]*)?$/;

/** The town's RC packs that are on sale and link to Stripe for this resident: `$5 → 550 RC`. Anything else is dropped. */
export function packButtons(packs: { packs?: { id: string; usd: number; rc: number; on_sale: boolean; url?: string }[] } | null): PackButton[] {
  return (packs?.packs ?? [])
    .filter((p) => p.on_sale && typeof p.url === 'string' && STRIPE.test(p.url))
    .map((p) => ({ id: p.id, label: `$${p.usd} → ${p.rc.toLocaleString('en-US')} RC`, url: p.url as string }));
}

/** What the dashboard says to the framed town to visit a plot (tripp/my_plots.gd). */
export const VISIT_MSG = 'eh-visit:';

export function lotOk(lot: string | null | undefined): string | null {
  const l = (lot ?? '').trim();
  return /^[A-Za-z0-9]{1,3}$/.test(l) ? l : null;
}

export function visitMessage(lot: string): string {
  return VISIT_MSG + encodeURIComponent(lot);
}

/** The Town tab's address for Visit: `/town?visit=<lot>`. */
export function visitPath(lot: string): string {
  return `/town?visit=${encodeURIComponent(lot)}`;
}

/** The town's own address with `visit=<lot>` added (any query and hash kept). */
export function withVisit(src: string, lot: string | null): string {
  const l = lotOk(lot);
  if (!l) return src;
  const hashAt = src.indexOf('#');
  const head = hashAt >= 0 ? src.slice(0, hashAt) : src;
  const hash = hashAt >= 0 ? src.slice(hashAt) : '';
  const sep = head.includes('?') ? (head.endsWith('?') || head.endsWith('&') ? '' : '&') : '?';
  return `${head}${sep}visit=${encodeURIComponent(l)}${hash}`;
}

/** The colour parts in the order the page shows them, with a plain label each. */
export const PART_LABELS: Record<string, string> = { walls: 'Walls', roof: 'Roof', trim: 'Trim', door: 'Door' };

/** The palette the page offers: the town's named colours, as [name, hex]. */
export function swatches(colors: Record<string, string> | undefined): [string, string][] {
  return Object.entries(colors ?? {}).filter(([, hex]) => /^#[0-9a-f]{6}$/i.test(hex));
}

/** The page's own words, kept short. */
export const PLOT_WORDS = {
  title: 'My Plot',
  intro: 'Own a plot in Ether Hollow. Everyone in town sees your house.',
  step1: 'Pick a plot',
  step2: 'Pick a house',
  step3: 'Fill the yard',
  balance: 'RC',
  get_rc: 'Get RC',
  get_rc_body: 'Pay on Stripe. The RC lands on {name} in about 10 minutes.',
  have_code: 'Have a code? Redeem it in the Shop',
  visit: 'Visit',
  buy: 'Buy plot {lot} for {rc}',
  need: 'You need {rc} more',
  spend_off: 'Turn on Spending RC in the Ether Hollow card first.',
  owned: 'Yours: plot {lot}',
  none_open: 'No plots are for sale right now.',
  included: 'included',
  yours: 'yours',
  yard_full: 'The yard is full. Remove something first.',
  remove: 'Remove',
  no_resident: 'Register a resident in Ether Hollow first.',
  confirm_buy: 'Buy plot {lot} for {rc}? This cannot be undone.',
  confirm_style: 'Get the {name} for {rc}?',
  confirm_item: 'Put a {name} in the yard for {rc}?',
} as const;

/** `{name}`-style fill-in. */
export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}
