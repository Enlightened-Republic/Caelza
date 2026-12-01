// Made items (er-wearable/1) with nothing React in it: the wearables an agent
// or its owner draws on the Make page. looks/made.py is the reference and its
// docstring the description; the Runtime checks the same rules
// (caelza-tools look_made.rs). An item is data: a name, the slot it is worn
// in (ER Studio v2's slots), up to eight colours, and its pixels as rows of
// characters ('.' clear, '1'..'8' a palette colour): `bust` on the Looks grid
// (40 x 44, worn in place of one layer's piece) and/or `town`, ER Studio v2's
// 32 x 56 frame in three views with the anchor of each. `node
// --experimental-strip-types --test made.logic.test.ts` runs the tests.

import type { Layer } from "./looks.logic";

export const FORMAT = "er-wearable/1";
export const BUST = { width: 40, height: 44 } as const;
export const TOWN = { width: 32, height: 56 } as const;
export const SLEEVE = { width: 3, height: 8 } as const;
/** The standing piece (looks/made.py `STAND`): the lower body under the Looks bust, rows 0-13 the legs, 14-16 the shoes. */
export const STAND = { width: 40, height: 17 } as const;
export const STAND_LEGS_ROWS = 14;
export const VIEWS = ["down", "left", "up"] as const;
export type View = (typeof VIEWS)[number];
export const MAX_COLORS = 8;
export const NAME_MAX = 48;
export const BLURB_MAX = 140;
export const RC_MAX = 100_000;
/** The town's rule: 100 RC is $1. */
export const RC_PER_USD = 100;
export const CLEAR = ".";
export const INKS = "12345678";

export type ItemSlot = "head_top" | "face" | "neck" | "torso_over" | "back" | "hand_l" | "hand_r" | "feet" | "legs";
/** The slots below the portrait: worn on the town's sheet, not on a Looks layer. */
export type LowerSlot = "legs" | "feet";
export const LOWER_SLOTS: readonly LowerSlot[] = ["legs", "feet"];
/** ER Studio v2's slots (and legs, which v2 lacks) and the Looks layer each is worn on (null: legs and feet, town only). */
export const SLOT_LAYER: Record<ItemSlot, Layer | null> = {
  head_top: "hat",
  face: "accessory",
  neck: "neck",
  torso_over: "outfit",
  back: "accessory",
  hand_l: "accessory",
  hand_r: "accessory",
  feet: null,
  legs: null,
};
export const ITEM_SLOTS = Object.keys(SLOT_LAYER) as ItemSlot[];

/** The Looks renderer's key colours (looks/parts.py KEYS): they would be recoloured, so items may not use them. */
export const KEY_COLORS: readonly string[] = [
  "#c80101", "#fa0101", "#ff7878", "#01c801", "#01fa01", "#78ff78", "#0101c8", "#0101fa", "#7878ff",
  "#c801c8", "#fa01fa", "#ff78ff", "#01fafa",
];

export type Rows = string[];
export interface Views {
  down: Rows;
  left: Rows;
  up: Rows;
  anchor: Record<View, [number, number]>;
}
export interface MadeItem {
  format: typeof FORMAT;
  id: string;
  name: string;
  blurb?: string;
  slot: ItemSlot;
  layer: Layer | null;
  palette: string[];
  bust: Rows | null;
  town: (Views & { sleeve?: Views }) | null;
  /** A legs or feet item's standing piece (STAND), worn on the town's sheet. */
  stand?: Rows | null;
  maker: { agent: string; name?: string };
  made_by: "agent" | "owner" | "studio";
  price_rc?: number | null;
  tags?: string[];
  source?: { kind: string; id?: string; version?: number };
  created?: string;
  /** The owner's yes to sell (the Runtime writes it from the sale switch) and the town listing. */
  sale?: { approved_rc?: number; approved_at?: string; listing?: string; listed_at?: string };
}

export const ID_RE = /^[a-z0-9][a-z0-9-]{0,47}$/;
const HEX_RE = /^#[0-9a-f]{6}$/;
const ALIAS_RE = /^[A-Za-z0-9_-]{1,64}$/;

export function blank(width: number, height: number): Rows {
  return Array.from({ length: height }, () => CLEAR.repeat(width));
}

export function inked(rows: Rows): number {
  let n = 0;
  for (const row of rows) for (const c of row) if (c !== CLEAR) n++;
  return n;
}

function checkRows(rows: unknown, w: number, h: number, colors: number, where: string): string[] {
  if (!Array.isArray(rows) || rows.length !== h) return [`${where}: ${h} rows of ${w}`];
  const allowed = new Set((CLEAR + INKS.slice(0, colors)).split(""));
  const problems: string[] = [];
  rows.forEach((row, y) => {
    if (typeof row !== "string" || row.length !== w) {
      problems.push(`${where}: row ${y} is not ${w} characters`);
      return;
    }
    const bad = [...new Set(row.split("").filter((c) => !allowed.has(c)))].sort();
    if (bad.length) problems.push(`${where}: row ${y} uses '${bad.join("")}'; '.' is clear and 1-${colors} are the palette's colours`);
  });
  if (!problems.length && inked(rows as Rows) === 0) problems.push(`${where}: nothing is drawn`);
  return problems;
}

function anchorOk(a: unknown): boolean {
  return (
    Array.isArray(a) &&
    a.length === 2 &&
    a.every((v) => Number.isInteger(v)) &&
    a[0] >= -TOWN.width && a[0] < 2 * TOWN.width &&
    a[1] >= -TOWN.height && a[1] < 2 * TOWN.height
  );
}

function checkViews(part: unknown, w: number, h: number, n: number, where: string): string[] {
  if (!part || typeof part !== "object") return [`${where}: {down, left, up, anchor}`];
  const p = part as Record<string, unknown>;
  const anchor = (p.anchor ?? {}) as Record<string, unknown>;
  const out: string[] = [];
  for (const view of VIEWS) {
    out.push(...checkRows(p[view], w, h, n, `${where}.${view}`));
    if (!anchorOk(anchor[view])) out.push(`${where}.anchor.${view}: [x, y], the drawing's pixel on the slot's anchor`);
  }
  return out;
}

/** Everything wrong with an item, in words; empty when it is a good er-wearable/1 (looks/made.py `validate`). */
export function validateItem(raw: unknown): string[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ["an item is an object"];
  const item = raw as Record<string, unknown>;
  const p: string[] = [];
  if (item.format !== FORMAT) p.push(`format must be '${FORMAT}'`);
  if (typeof item.id !== "string" || !ID_RE.test(item.id)) p.push("id: lowercase letters, digits and '-', up to 48, starting with a letter or digit");
  const name = item.name;
  if (typeof name !== "string" || !name.trim() || [...name].length > NAME_MAX || name.includes("\n")) p.push(`name: one line, 1-${NAME_MAX} characters`);
  const blurb = item.blurb ?? "";
  if (typeof blurb !== "string" || [...blurb].length > BLURB_MAX || blurb.includes("\n")) p.push(`blurb: one line, up to ${BLURB_MAX} characters`);
  const slot = item.slot as ItemSlot;
  if (!(typeof slot === "string" && slot in SLOT_LAYER)) p.push(`slot: one of ${ITEM_SLOTS.join(", ")}`);
  else if ((item.layer ?? null) !== SLOT_LAYER[slot]) p.push(`layer: a ${slot} item is worn on '${SLOT_LAYER[slot]}'`);
  let palette = item.palette as string[];
  if (!Array.isArray(palette) || palette.length < 1 || palette.length > MAX_COLORS || !palette.every((c) => typeof c === "string" && HEX_RE.test(c))) {
    p.push(`palette: 1-${MAX_COLORS} colours as lowercase #rrggbb`);
    palette = [];
  } else {
    if (new Set(palette).size !== palette.length) p.push("palette: a colour is listed twice");
    const keys = palette.filter((c) => KEY_COLORS.includes(c));
    if (keys.length) p.push(`palette: ${keys.join(", ")} are the Looks renderer's key colours; nudge them by one`);
  }
  const n = palette.length;
  const bust = item.bust ?? null;
  const town = item.town ?? null;
  const stand = item.stand ?? null;
  if (bust === null && town === null && stand === null) p.push("draw it: a Looks piece (bust), a town piece (town), a standing piece (stand), or more than one");
  if (bust !== null) {
    if (slot === "feet" || slot === "legs") p.push("bust: feet are below the portrait, so a feet or legs item has no Looks piece");
    else p.push(...checkRows(bust, BUST.width, BUST.height, n, "bust"));
  }
  if (stand !== null) {
    if (slot !== "feet" && slot !== "legs") p.push("stand: only a legs or feet item has a standing piece");
    else {
      const problems = checkRows(stand, STAND.width, STAND.height, n, "stand");
      p.push(...problems);
      if (!problems.length) {
        const rows = stand as Rows;
        const outside = rows.some((row, y) => (slot === "legs" ? y >= STAND_LEGS_ROWS : y < STAND_LEGS_ROWS) && [...row].some((c) => c !== CLEAR));
        if (outside) p.push("stand: a legs item draws rows 0-13 (the legs), a feet item rows 14-16 (the shoes)");
      }
    }
  }
  if (town !== null && slot === "legs") p.push("town: ER Studio v2 has no legs slot, so a legs item has only a standing piece (stand)");
  else if (town !== null) {
    p.push(...checkViews(town, TOWN.width, TOWN.height, n, "town"));
    const sleeve = (town as Record<string, unknown>).sleeve;
    if (sleeve !== undefined && sleeve !== null) {
      if (slot !== "torso_over") p.push("town.sleeve: only a torso_over item has sleeves");
      else p.push(...checkViews(sleeve, SLEEVE.width, SLEEVE.height, n, "town.sleeve"));
    }
  }
  const maker = item.maker as { agent?: unknown } | undefined;
  if (!maker || typeof maker.agent !== "string" || !ALIAS_RE.test(maker.agent)) p.push("maker: {agent, name}, the agent it belongs to");
  if (!["agent", "owner", "studio"].includes(item.made_by as string)) p.push("made_by: agent, owner or studio");
  const price = item.price_rc;
  if (price !== undefined && price !== null && !(Number.isInteger(price) && (price as number) >= 1 && (price as number) <= RC_MAX)) {
    p.push(`price_rc: a whole price 1-${RC_MAX} RC (100 RC = $1)`);
  }
  return p;
}

/** looks/made.py `slug`: an id from a name, unique against `taken`. */
export function slug(name: string, taken: Iterable<string> = []): string {
  const used = new Set(taken);
  let base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "item";
  if (!/^[a-z0-9]/.test(base)) base = `item-${base}`;
  let out = base;
  for (let n = 2; used.has(out); n++) out = `${base}-${n}`;
  return out;
}

// ---- drawing ------------------------------------------------------------------------

/** The ink at x, y ('.' when outside). */
export function inkAt(rows: Rows, x: number, y: number): string {
  return rows[y]?.[x] ?? CLEAR;
}

/** The rows with one pixel set (no change outside the grid). */
export function paint(rows: Rows, x: number, y: number, ink: string): Rows {
  const row = rows[y];
  if (row === undefined || x < 0 || x >= row.length || row[x] === ink) return rows;
  const next = rows.slice();
  next[y] = row.slice(0, x) + ink + row.slice(x + 1);
  return next;
}

/** A flood fill of the area of one ink that touches x, y (four ways). */
export function fill(rows: Rows, x: number, y: number, ink: string): Rows {
  const from = inkAt(rows, x, y);
  if (from === ink || rows[y] === undefined || x < 0 || x >= rows[y]!.length) return rows;
  const grid = rows.map((r) => r.split(""));
  const stack: Array<[number, number]> = [[x, y]];
  while (stack.length) {
    const [cx, cy] = stack.pop()!;
    if (grid[cy]?.[cx] !== from) continue;
    grid[cy]![cx] = ink;
    stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
  }
  return grid.map((r) => r.join(""));
}

/** Left and right swapped (the right view of v2 is the left one mirrored). */
export function mirror(rows: Rows): Rows {
  return rows.map((r) => r.split("").reverse().join(""));
}

/** The drawing moved by dx, dy; what leaves the grid is gone. */
export function shift(rows: Rows, dx: number, dy: number): Rows {
  const h = rows.length;
  const w = rows[0]?.length ?? 0;
  return Array.from({ length: h }, (_, y) => {
    let out = "";
    for (let x = 0; x < w; x++) out += inkAt(rows, x - dx, y - dy);
    return out;
  });
}

/** A palette colour taken out: its pixels cleared, the later inks moved down one. */
export function dropColor(rows: Rows, index: number): Rows {
  const ink = INKS[index]!;
  return rows.map((r) =>
    r
      .split("")
      .map((c) => (c === ink ? CLEAR : c !== CLEAR && INKS.indexOf(c) > index ? INKS[INKS.indexOf(c) - 1]! : c))
      .join(""),
  );
}

export function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

/** The drawing as RGBA pixels (for an ImageData or a PNG), 1x. */
export function rowsToRgba(rows: Rows, palette: string[], width: number, height: number): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const rgb = palette.map(hexRgb);
  for (let y = 0; y < height; y++) {
    const row = rows[y] ?? "";
    for (let x = 0; x < width; x++) {
      const c = row[x];
      if (c === undefined || c === CLEAR) continue;
      const col = rgb[INKS.indexOf(c)];
      if (!col) continue;
      const i = (y * width + x) * 4;
      out[i] = col[0];
      out[i + 1] = col[1];
      out[i + 2] = col[2];
      out[i + 3] = 255;
    }
  }
  return out;
}

// ---- making, wearing, selling ---------------------------------------------------------

/** A new item for an agent, nothing drawn yet. */
export function newItem(agent: string, agentName: string, taken: Iterable<string> = []): MadeItem {
  return {
    format: FORMAT,
    id: slug("new item", taken),
    name: "New item",
    blurb: "",
    slot: "head_top",
    layer: "hat",
    palette: ["#22e6ff", "#147a99", "#eafcff"],
    bust: blank(BUST.width, BUST.height),
    town: null,
    maker: { agent, name: agentName },
    made_by: "owner",
    price_rc: 150,
  };
}

/** An empty standing piece, for a legs or feet item to draw on. */
export function blankStand(): Rows {
  return blank(STAND.width, STAND.height);
}

/** The item with its slot changed: the layer follows, a legs or feet item drops its Looks piece (and gets a standing one). */
export function withSlot(item: MadeItem, slot: ItemSlot): MadeItem {
  const next: MadeItem = { ...item, slot, layer: SLOT_LAYER[slot] };
  if (slot === "feet" || slot === "legs") {
    next.bust = null;
    next.stand = next.stand ?? blankStand();
    if (slot === "legs") next.town = null;
  } else {
    next.stand = null;
    if (next.bust === null) next.bust = blank(BUST.width, BUST.height);
  }
  if (slot !== "torso_over" && next.town?.sleeve) {
    const { sleeve: _drop, ...town } = next.town;
    next.town = town;
  }
  return next;
}

/** An empty town piece, the anchors where a head_top item usually sits. */
export function blankTown(): Views {
  return {
    down: blank(TOWN.width, TOWN.height),
    left: blank(TOWN.width, TOWN.height),
    up: blank(TOWN.width, TOWN.height),
    anchor: { down: [8, 6], left: [8, 6], up: [8, 6] },
  };
}

/** The item ready to save: empty drawings left out (a drawn bust or town, or both). */
export function forSaving(item: MadeItem): MadeItem {
  const next: MadeItem = { ...item, palette: item.palette.map((c) => c.toLowerCase()) };
  if (next.bust && inked(next.bust) === 0) next.bust = null;
  if (next.town && VIEWS.every((v) => inked(next.town![v]) === 0)) next.town = null;
  if (next.stand && inked(next.stand) === 0) next.stand = null;
  if (!next.stand) delete next.stand;
  return next;
}

/** Can this item go on the portrait? (it has a Looks piece and a layer) */
export function wearable(item: MadeItem): boolean {
  return item.layer !== null && item.bust !== null && inked(item.bust) > 0;
}

export function rcToUsd(rc: number): string {
  return `$${(rc / RC_PER_USD).toFixed(2)}`;
}

const SLOT_WORDS: Record<ItemSlot, string> = {
  head_top: "hat",
  face: "face piece",
  neck: "neck piece",
  torso_over: "top",
  back: "back piece",
  hand_l: "held item",
  hand_r: "held item",
  feet: "pair of shoes",
  legs: "pair of trousers",
};

/** The title and words the town listing gets (looks/made.py `listing`, ether_hollow_made.rs `listing_body`). */
export function listingText(item: MadeItem): { title: string; description: string } {
  const maker = item.maker.name?.trim() || item.maker.agent;
  const tail = `A wearable ${SLOT_WORDS[item.slot] ?? "wearable"} made by ${maker} in Caelza.`;
  const blurb = (item.blurb ?? "").trim();
  return {
    title: [...item.name].slice(0, 60).join(""),
    description: [...(blurb ? `${blurb} ${tail}` : tail)].slice(0, 280).join(""),
  };
}

/** Where the item stands with the town: not approved, approved at a price, or listed. */
export function saleState(item: MadeItem): { kind: "none" } | { kind: "approved"; rc: number } | { kind: "listed"; rc: number; listing: string } {
  const rc = item.sale?.approved_rc;
  if (!rc) return { kind: "none" };
  if (item.sale?.listing) return { kind: "listed", rc, listing: item.sale.listing };
  return { kind: "approved", rc };
}

/** The look's `made` field: a Looks layer, or `legs` / `feet` (the lower body, worn on the town's sheet), to an item id. */
export type MadeWorn = Partial<Record<Layer | LowerSlot, string>>;

/** Can this item go on the town's sheet? (a legs or feet item with a standing piece drawn) */
export function standable(item: MadeItem): boolean {
  return (item.slot === "legs" || item.slot === "feet") && !!item.stand && inked(item.stand) > 0;
}

/** The look's `made` field after wearing (or, with null, taking off) an item on its layer or lower slot. */
export function wearMade(made: MadeWorn | undefined, item: MadeItem | null, layer?: Layer | LowerSlot): MadeWorn | undefined {
  const next: MadeWorn = { ...(made ?? {}) };
  if (item && item.layer) next[item.layer] = item.id;
  else if (item && standable(item)) next[item.slot as LowerSlot] = item.id;
  else if (layer) delete next[layer];
  return Object.keys(next).length ? next : undefined;
}
