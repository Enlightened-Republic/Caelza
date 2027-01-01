// The looks (vision M8) with nothing React in it: the catalog's shape
// (looks/catalog.json, copied beside this file by runtime/build.sh), the
// renderer's maths (the key palette, the colour ramps, the outline), the
// default every agent wears before it is dressed (the same deal as
// looks/parts.py, so the Python previews and the dashboard agree), the
// wardrobe, and what a saved look must look like. `node
// --experimental-strip-types --test looks.logic.test.ts` runs the tests, so
// this file stays plain TypeScript with no path aliases.

export type Layer = "backdrop" | "body" | "outfit" | "hair" | "hat" | "neck" | "face" | "accessory";
export type Stage = "backdrop" | "silhouette" | "detail";
export type Slot = "skin" | "hair" | "outfit" | "accent" | "eyes";
export type Frame = "closed" | "open" | "blink";

/** Draw order; the silhouette layers get one outline around their union. The neck (a choker, a
 *  scarf) is the first detail: over the collar and any hair past the chin, under the face and the
 *  accessory, so it is worn with shades or glasses. */
export const LAYERS: readonly Layer[] = ["backdrop", "body", "outfit", "hair", "hat", "neck", "face", "accessory"];
/** The layers a default is dealt over, in the order the deal was first made (parts.py `DEALT`): the
 *  neck came later and is bare in every default, so adding it changed no agent's face. */
export const DEALT: readonly Layer[] = ["backdrop", "body", "outfit", "hair", "hat", "face", "accessory"];
/** What a look saved before the neck layer wears there. */
export const NECK_NONE = "neck.none";
export const STAGES: Record<Layer, Stage> = {
  backdrop: "backdrop",
  body: "silhouette",
  outfit: "silhouette",
  hair: "silhouette",
  hat: "silhouette",
  neck: "detail",
  face: "detail",
  accessory: "detail",
};
export const SLOTS: readonly Slot[] = ["skin", "hair", "outfit", "accent", "eyes"];
export const FRAMES: readonly Frame[] = ["closed", "open", "blink"];
export const GRID = { width: 40, height: 44 } as const;

/** The key colours the exported PNGs hold, per slot and tone (looks/parts.py KEYS). */
export const KEYS: Record<Slot, Partial<Record<"d" | "m" | "l", [number, number, number]>>> = {
  skin: { d: [200, 1, 1], m: [250, 1, 1], l: [255, 120, 120] },
  hair: { d: [1, 200, 1], m: [1, 250, 1], l: [120, 255, 120] },
  outfit: { d: [1, 1, 200], m: [1, 1, 250], l: [120, 120, 255] },
  accent: { d: [200, 1, 200], m: [250, 1, 250], l: [255, 120, 255] },
  eyes: { m: [1, 250, 250] },
};
/** The outline: near-black tinted to the palette. */
export const OUTLINE: [number, number, number] = [13, 8, 32];

export interface CatalogPart {
  id: string;
  layer: Layer;
  name: string;
  pack: string;
  slots: Slot[];
}
export interface CatalogPack {
  id: string;
  name: string;
  blurb: string;
  /** `{rc}`: Ether Hollow's coin, a store item the agent's resident buys in town (never real money here). */
  price: "free" | { usd: number } | { rc: number };
  status: "available" | "soon";
  /** How a priced pack unlocks: `code`, an unlock code from the owner's shop (scripts/unlock_codes.py);
   *  `rc`, bought with the resident's RC in town (a code opens it too, for an owner with no resident). */
  unlock?: string;
  /** Where a code is sold, once the owner has a storefront. */
  buy?: string;
  /** A store's item (looks/store/<store>.json, scripts/looks_store.py): who made it and which store sells it. */
  maker?: string;
  store?: string;
  /** Where the town sells it: the /api/agent bay and the item id (the passport bag holds `<maker>_<item>`). */
  town?: { bay: string; item: string };
  /** A slot a head-and-shoulders look has no place for (shoes, a backpack): owned here, worn in town. */
  town_only?: boolean;
  /** A bundle (the Cat Crew): the packs it holds. Owning it is owning each of them; it has no parts of its own. */
  includes?: string[];
  /** "rare" for a limited-run collection (the Cat Crew): priced above the everyday shelf and labelled Rare in the Shop. */
  rarity?: "rare";
  /** Sold as a whole costume (a Cat Crew cat): the sheet shows it worn together first. */
  together?: boolean;
  /** The colours the pack's sheet is dressed in (the cat's own fur and costume colours). */
  preview?: Partial<Record<Slot, string>>;
}
export interface CatalogStore {
  name: string;
  maker: string;
  rarity?: "rare";
  blurb: string;
  bay: string;
}
export interface Catalog {
  version: number;
  updated: string;
  layers: Layer[];
  frames: Frame[];
  slots: Slot[];
  colors: Record<Slot, string[]>;
  /** The public key the Runtime checks unlock codes against (api_looks.rs carries the same hex). */
  unlock?: { scheme: string; public_key: string };
  packs: CatalogPack[];
  parts: CatalogPart[];
  cael: { parts: Record<Layer, string>; colors: Record<Slot, string> };
  /** The stores whose items the Shop sells one by one (the Ether Hollow clothing store). */
  stores?: Record<string, CatalogStore>;
}

export interface Look {
  version: 1;
  parts: Record<Layer, string>;
  colors: Record<Slot, string>;
  /** A drawn character the owner imported (a PNGtuber's frames), worn over the
   *  parts; the parts stay as what it falls back to. See characters.logic.ts. */
  character?: string;
  /** Made items worn in place of a layer's piece (the Make page, made.logic.ts): layer → item id.
   *  The layer's piece stays as what it falls back to. */
  made?: Partial<Record<Layer | "legs" | "feet", string>>;
  /** Its body in Ether Hollow, in the town's own short line (`me:sk3.hs31`). Without one the body
   *  follows the parts and colours above (townBody.logic.ts). */
  town?: string;
  /** The owner keeps the pixel character: drawn from the parts, not as the town's body. */
  style?: "pixel";
}
export interface Wardrobe {
  version: 1;
  packs: string[];
  /** Pack id → what opened it: a code's id, `rc:<ledger line>` (bought with RC in town) or `town` (the
   *  passport already held it); the Runtime keeps these, only a code, a purchase or the town adds one. */
  unlocks?: Record<string, string>;
}

/** The pack every wardrobe holds. */
export const STARTER = "starter";

const HEX = /^#[0-9a-f]{6}$/i;

export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function mix(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  // floor(x + 0.5) on both sides: Python's round() is banker's and would differ on .5.
  return [Math.floor(a[0] + (b[0] - a[0]) * t + 0.5), Math.floor(a[1] + (b[1] - a[1]) * t + 0.5), Math.floor(a[2] + (b[2] - a[2]) * t + 0.5)];
}

/** The three tones of a chosen colour: the colour, 40 % toward the outline, 38 % toward white (parts.py `ramp`). */
export function ramp(hex: string): { m: [number, number, number]; d: [number, number, number]; l: [number, number, number] } {
  const m = hexToRgb(hex);
  return { m, d: mix(m, OUTLINE, 0.4), l: mix(m, [255, 255, 255], 0.38) };
}

export function packRgb(r: number, g: number, b: number): number {
  return (r << 16) | (g << 8) | b;
}

/** Key colour (packed) → chosen tone, for the colours given. */
export function recolorTable(colors: Partial<Record<Slot, string>>): Map<number, [number, number, number]> {
  const table = new Map<number, [number, number, number]>();
  for (const slot of SLOTS) {
    const chosen = colors[slot];
    if (!chosen || !HEX.test(chosen)) continue;
    const tones = ramp(chosen);
    for (const [tone, key] of Object.entries(KEYS[slot]) as Array<["d" | "m" | "l", [number, number, number]]>) {
      table.set(packRgb(key[0], key[1], key[2]), tones[tone]);
    }
  }
  return table;
}

/**
 * The renderer's pixel pass, in place: the silhouette's outline (one pixel on
 * the silhouette's 4-neighbours outside it, over the backdrop and under the
 * detail layers, as parts.py outlines the silhouette canvas alone and pastes
 * it), then every key colour swapped for its tone. `sil` marks the pixels of
 * the silhouette stage, `det` those of the detail stage (neck, face, accessory);
 * without `det`, any opaque pixel outside the silhouette counts as detail,
 * which is right only when there is no backdrop. `data` is the RGBA of the
 * composed character.
 */
export function finishPixels(
  data: Uint8ClampedArray,
  sil: Uint8Array,
  width: number,
  height: number,
  table: Map<number, [number, number, number]>,
  det?: Uint8Array,
): void {
  const n = width * height;
  const outlinePts: number[] = [];
  for (let i = 0; i < n; i++) {
    if (sil[i]) continue;
    const covered = det ? det[i] !== 0 : data[i * 4 + 3] !== 0;
    if (covered) continue;
    const x = i % width;
    const y = (i - x) / width;
    if (
      (x + 1 < width && sil[i + 1]) ||
      (x > 0 && sil[i - 1]) ||
      (y + 1 < height && sil[i + width]) ||
      (y > 0 && sil[i - width])
    ) {
      outlinePts.push(i);
    }
  }
  for (const i of outlinePts) {
    data[i * 4] = OUTLINE[0];
    data[i * 4 + 1] = OUTLINE[1];
    data[i * 4 + 2] = OUTLINE[2];
    data[i * 4 + 3] = 255;
  }
  for (let i = 0; i < n; i++) {
    if (data[i * 4 + 3] === 0) continue;
    const rgb = table.get(packRgb(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!));
    if (rgb) {
      data[i * 4] = rgb[0];
      data[i * 4 + 1] = rgb[1];
      data[i * 4 + 2] = rgb[2];
    }
  }
}

/** Where a part's PNG is served: `${base}/_app/looks/parts/<layer>/<name>[.<frame>].png`. */
export function partUrl(base: string, id: string, frame: Frame = "closed"): string {
  const [layer, name] = id.split(".", 2) as [Layer, string];
  return `${base}/_app/looks/parts/${layer}/${name}${layer === "face" ? `.${frame}` : ""}.png`;
}

export function sheetUrl(base: string, pack: string): string {
  return `${base}/_app/looks/sheets/${pack}.png`;
}

/** FNV-1a over UTF-8, 32 bits (parts.py `fnv1a`). */
export function fnv1a(text: string): number {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(text)) {
    h ^= b;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function partsByLayer(catalog: Catalog, pack?: string): Record<Layer, CatalogPart[]> {
  const out = Object.fromEntries(LAYERS.map((l) => [l, [] as CatalogPart[]])) as Record<Layer, CatalogPart[]>;
  for (const p of catalog.parts) {
    if (pack && p.pack !== pack) continue;
    out[p.layer]?.push(p);
  }
  return out;
}

/** Every agent has a face from day one: Cael's own, or one dealt from its name (parts.py `default_look`). */
export function defaultLook(alias: string, catalog: Catalog): Look {
  if (alias === "cael") {
    return { version: 1, parts: { ...catalog.cael.parts }, colors: { ...catalog.cael.colors } };
  }
  const starter = partsByLayer(catalog, STARTER);
  const h = fnv1a(alias);
  const dealt = {} as Record<Layer, string>;
  DEALT.forEach((layer, i) => {
    const ids = starter[layer];
    dealt[layer] = ids[(h >>> (i * 4)) % ids.length]!.id;
  });
  const parts = {} as Record<Layer, string>;
  for (const layer of LAYERS) parts[layer] = dealt[layer] ?? NECK_NONE;
  const colors = {} as Record<Slot, string>;
  SLOTS.forEach((slot, i) => {
    const palette = catalog.colors[slot];
    colors[slot] = palette[(h >>> (i * 3 + 7)) % palette.length]!;
  });
  return { version: 1, parts, colors };
}

export function partById(catalog: Catalog, id: string): CatalogPart | null {
  return catalog.parts.find((p) => p.id === id) ?? null;
}

export function isPriced(pack: CatalogPack): boolean {
  return pack.price !== "free";
}

/** A code opened this pack before (the Runtime remembers), so it goes back into the wardrobe without one. */
export function unlocked(packId: string, wardrobe: Wardrobe | null): boolean {
  return typeof wardrobe?.unlocks?.[packId] === "string";
}

/** The packs whose pieces the owner can wear: the starter, plus the available
 *  packs in the wardrobe; a priced pack only once a code opened it. */
export function ownedPacks(catalog: Catalog, wardrobe: Wardrobe | null): Set<string> {
  const owned = new Set<string>([STARTER]);
  const inWardrobe = new Set(wardrobe?.packs ?? []);
  for (const pack of catalog.packs) {
    if (pack.status !== "available" || !inWardrobe.has(pack.id)) continue;
    if (isPriced(pack) && !unlocked(pack.id, wardrobe)) continue;
    owned.add(pack.id);
  }
  // A bundle opens every pack it holds (the Cat Crew: the four cats).
  for (const pack of catalog.packs) {
    if (!owned.has(pack.id) || !pack.includes) continue;
    for (const id of pack.includes) owned.add(id);
  }
  return owned;
}

const CODE_ID = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/;
const CODE_SIGNATURE = /^[A-Za-z0-9_-]{86}$/;

/** An unlock code's shape, `<PACK>-<ID>-<signature>`, before the Runtime
 *  checks the signature: which pack it names and its id, or null when it is
 *  not shaped like one. Case and spaces do not matter. */
export function parseUnlockCode(code: string): { pack: string; id: string } | null {
  const text = code.replace(/\s+/g, "");
  const first = text.indexOf("-");
  const second = first < 0 ? -1 : text.indexOf("-", first + 1);
  if (first < 0 || second < 0) return null;
  const pack = text.slice(0, first).toLowerCase();
  const id = text.slice(first + 1, second).toUpperCase();
  const signature = text.slice(second + 1);
  if (!/^[a-z0-9_]{1,64}$/.test(pack) || !CODE_ID.test(id) || !CODE_SIGNATURE.test(signature)) return null;
  return { pack, id };
}

/** What a look must be to be saved: every layer a part of that layer, every slot a colour. */
export function validateLook(look: unknown, catalog: Catalog): string[] {
  const problems: string[] = [];
  if (!look || typeof look !== "object") return ["a look is an object"];
  const l = look as Partial<Look>;
  if (l.version !== 1) problems.push("version must be 1");
  const parts = (l.parts ?? {}) as Record<string, unknown>;
  for (const layer of LAYERS) {
    const id = parts[layer];
    if (typeof id !== "string") {
      problems.push(`${layer}: no part`);
      continue;
    }
    const part = partById(catalog, id);
    if (!part) problems.push(`${layer}: ${id} is not in the catalog`);
    else if (part.layer !== layer) problems.push(`${layer}: ${id} is a ${part.layer} part`);
  }
  const colors = (l.colors ?? {}) as Record<string, unknown>;
  for (const slot of SLOTS) {
    const c = colors[slot];
    if (typeof c !== "string" || !HEX.test(c)) problems.push(`${slot}: not a #rrggbb colour`);
  }
  return problems;
}

/**
 * A look's parts as saved before the neck layer, made current (parts.py `upgrade_look`, look.rs
 * `upgrade_parts`, the same rule): no neck is a bare one, and an accessory that is now a neck piece
 * (`accessory.<x>` gone from the catalog, `neck.<x>` in it: the Ether Hollow choker and scarf) moves
 * to the neck, so a look that wore one wears it still and can add shades.
 */
export function upgradeParts(raw: Record<string, unknown>, catalog: Catalog): Record<string, unknown> {
  const parts = { ...raw };
  let neck = typeof parts.neck === "string" ? parts.neck : NECK_NONE;
  const acc = parts.accessory;
  if (typeof acc === "string" && acc.startsWith("accessory.") && !partById(catalog, acc)) {
    const moved = `neck.${acc.slice("accessory.".length)}`;
    if (partById(catalog, moved) && neck === NECK_NONE) {
      neck = moved;
      parts.accessory = "accessory.none";
    }
  }
  parts.neck = neck;
  return parts;
}

/** A saved look (or anything that was saved as one) made whole: broken fields fall back to the default. */
export function normalizeLook(raw: unknown, alias: string, catalog: Catalog): Look {
  const base = defaultLook(alias, catalog);
  if (!raw || typeof raw !== "object") return base;
  const r = raw as Partial<Look>;
  const saved = r.parts && typeof r.parts === "object" ? upgradeParts(r.parts as Record<string, unknown>, catalog) : undefined;
  const parts = { ...base.parts };
  for (const layer of LAYERS) {
    const id = saved?.[layer];
    if (typeof id === "string" && partById(catalog, id)?.layer === layer) parts[layer] = id;
  }
  const colors = { ...base.colors };
  for (const slot of SLOTS) {
    const c = (r.colors as Record<string, unknown> | undefined)?.[slot];
    if (typeof c === "string" && HEX.test(c)) colors[slot] = c.toLowerCase();
  }
  const out: Look = { version: 1, parts, colors };
  const character = (r as { character?: unknown }).character;
  if (typeof character === "string" && CHARACTER_ID.test(character)) out.character = character;
  const made = cleanMade((r as { made?: unknown }).made);
  if (made) out.made = made;
  const town = (r as { town?: unknown }).town;
  if (typeof town === "string" && TOWN_LINE.test(town)) out.town = town;
  if ((r as { style?: unknown }).style === "pixel") out.style = "pixel";
  return out;
}

/** The shape of the town's line; what each feature may be is the town's list (looks/town/features.js). */
export const TOWN_LINE = /^me:(?=.{1,417}$)[a-z][a-z0-9](?:\d{1,6}|#[0-9a-f]{6})(?:\.[a-z][a-z0-9](?:\d{1,6}|#[0-9a-f]{6}))*$/;

/** A look's `made` field kept to layers and item ids (api_looks.rs keeps the same). */
export function cleanMade(raw: unknown): Partial<Record<Layer | "legs" | "feet", string>> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Partial<Record<Layer | "legs" | "feet", string>> = {};
  for (const [layer, id] of Object.entries(raw as Record<string, unknown>)) {
    if ((layer === "hat" || layer === "outfit" || layer === "accessory" || layer === "legs" || layer === "feet") && typeof id === "string" && CHARACTER_ID.test(id)) out[layer] = id;
  }
  return Object.keys(out).length ? out : undefined;
}

/** A character's id, as the Runtime checks it (api_looks.rs `is_character_id`). */
export const CHARACTER_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

/** The colour rows the customizer shows: the slots the chosen parts recolour, in slot order. */
export function slotsInUse(look: Look, catalog: Catalog): Slot[] {
  const used = new Set<Slot>();
  for (const id of Object.values(look.parts)) for (const s of partById(catalog, id)?.slots ?? []) used.add(s);
  return SLOTS.filter((s) => used.has(s));
}

/** Pieces a look wears from packs that are not in the wardrobe (a pack removed, or a look pasted in). */
export function lockedParts(look: Look, catalog: Catalog, owned: Set<string>): string[] {
  return Object.values(look.parts).filter((id) => {
    const p = partById(catalog, id);
    return p !== null && !owned.has(p.pack);
  });
}

export function lookEquals(a: Look, b: Look): boolean {
  return (
    (a.character ?? null) === (b.character ?? null) &&
    (a.town ?? null) === (b.town ?? null) &&
    (a.style ?? null) === (b.style ?? null) &&
    JSON.stringify(a.made ?? {}) === JSON.stringify(b.made ?? {}) &&
    LAYERS.every((l) => a.parts[l] === b.parts[l]) &&
    SLOTS.every((s) => a.colors[s].toLowerCase() === b.colors[s].toLowerCase())
  );
}

/** The packs the owner added (not the starter every wardrobe holds), in catalog order; a town-only
 *  item has nothing to wear here, so it is not one of them, nor is a bundle (the packs it holds are). */
export function addedPacks(catalog: Catalog, owned: Set<string>): CatalogPack[] {
  return catalog.packs.filter((p) => p.id !== STARTER && p.status === "available" && owned.has(p.id) && !p.town_only && !p.includes);
}

/** The layers a pack has pieces for, in draw order. */
export function packLayers(catalog: Catalog, packId: string): Layer[] {
  const has = new Set(catalog.parts.filter((p) => p.pack === packId).map((p) => p.layer));
  return LAYERS.filter((l) => has.has(l));
}

/**
 * The look in a whole pack: every layer the pack covers takes the pack's first
 * piece for it (the rest of the look and the colours stay), and a worn
 * character comes off so the pieces show. One tap from "I added a pack" to
 * seeing it on the agent.
 */
export function wearPack(look: Look, catalog: Catalog, packId: string): Look {
  const parts = { ...look.parts };
  for (const layer of LAYERS) {
    const first = catalog.parts.find((p) => p.pack === packId && p.layer === layer);
    if (first) parts[layer] = first.id;
  }
  // A made item stays on the layers the pack does not cover.
  const made = Object.fromEntries(Object.entries(look.made ?? {}).filter(([layer]) => !packLayers(catalog, packId).includes(layer as Layer)));
  return Object.keys(made).length ? { version: 1, parts, colors: { ...look.colors }, made } : { version: 1, parts, colors: { ...look.colors } };
}

/** The look wearing a character (or, with null, its parts again). */
export function wearCharacter(look: Look, id: string | null): Look {
  const base: Look = { version: 1, parts: { ...look.parts }, colors: { ...look.colors }, ...(look.made ? { made: { ...look.made } } : {}) };
  return id ? { ...base, character: id } : base;
}

/** The pack price for a sentence. */
export function priceLabel(pack: CatalogPack): string {
  if (pack.price === "free") return "Free";
  if ("rc" in pack.price) return `${pack.price.rc} RC`;
  return `$${pack.price.usd.toFixed(2)}`;
}

// ---- the stores: items bought with RC -----------------------------------------------

/** An item's price in RC, or null when it is not sold for RC. */
export function rcPrice(pack: CatalogPack): number | null {
  return pack.price !== "free" && "rc" in pack.price ? pack.price.rc : null;
}

/** A store's items, in shelf order. */
export function storeItems(catalog: Catalog, store: string): CatalogPack[] {
  return catalog.packs.filter((p) => p.store === store);
}

/** The packs the Shop lists as packs: everything not sold one by one in a store. */
export function shelfPacks(catalog: Catalog): CatalogPack[] {
  return catalog.packs.filter((p) => !p.store);
}

/** What the passport bag calls a store item (api/agent.js `buy`: `<maker>_<item>`, at most 40 characters). */
export function bagId(pack: CatalogPack): string | null {
  return pack.maker && pack.town ? `${pack.maker}_${pack.town.item}`.slice(0, 40) : null;
}

/** What the gateway's store routes take for an item (api_looks.rs `StoreItem`): the pack is `eh_<item>`. */
export function storeRequest(pack: CatalogPack): { pack: string; maker: string; bay: string; item: string } {
  return { pack: pack.id, maker: pack.maker ?? "", bay: pack.town?.bay ?? "", item: pack.town?.item ?? "" };
}

/** The store items a passport bag holds: owning one in town is owning it here. */
export function itemsInBag(catalog: Catalog, bag: readonly unknown[]): CatalogPack[] {
  const held = new Set(bag.filter((x): x is string => typeof x === "string"));
  return catalog.packs.filter((p) => {
    const id = bagId(p);
    return id !== null && held.has(id);
  });
}

/** The resident as the Shop needs it: registered, spending allowed, the balance and the bag. */
export interface Buyer {
  registered: boolean;
  spend: boolean;
  name: string;
  balance: number | null;
  bag: unknown[];
}

/** A passport's balance: the town says `balance`; older glances said `rc`. */
export function passportBalance(passport: { balance?: unknown; rc?: unknown } | null | undefined): number | null {
  const v = passport?.balance ?? passport?.rc;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export type BuyState =
  | "owned" // in the wardrobe, or the passport bag holds it
  | "buy" // the resident can pay: one tap asks, a second confirms
  | "short" // the resident has fewer RC than the price
  | "spend_off" // Spending RC is off for the resident
  | "no_resident"; // no resident: an unlock code is the way in

/** What an RC item's card offers. */
export function buyState(pack: CatalogPack, wardrobe: Wardrobe | null, buyer: Buyer | null, catalog?: Catalog): BuyState {
  if (unlocked(pack.id, wardrobe)) return "owned";
  const id = bagId(pack);
  if (id && buyer?.bag.includes(id)) return "owned";
  // A bundle that holds this pack, opened or in the bag, is owning it.
  for (const bundle of catalog?.packs ?? []) {
    if (!bundle.includes?.includes(pack.id)) continue;
    const bundleBag = bagId(bundle);
    if (unlocked(bundle.id, wardrobe) || (bundleBag && buyer?.bag.includes(bundleBag))) return "owned";
  }
  if (!buyer?.registered) return "no_resident";
  if (!buyer.spend) return "spend_off";
  const price = rcPrice(pack);
  if (price !== null && buyer.balance !== null && buyer.balance < price) return "short";
  return "buy";
}

// ---- the avatar ------------------------------------------------------------------
// The look as a square profile picture (parts.py `avatar`, the same maths):
// the closed frame at the largest whole scale that fits the square, centred,
// the margins filled by clamped sampling so the frame's edge continues (the
// backdrop's bands and lines, the torso) instead of a border.

export const AVATAR_SIZE = 512;

export interface AvatarGeometry {
  size: number;
  scale: number;
  ox: number;
  oy: number;
}

export function avatarGeometry(size: number, width: number = GRID.width, height: number = GRID.height): AvatarGeometry {
  const scale = Math.max(1, Math.floor(size / Math.max(width, height)));
  return { size, scale, ox: Math.floor((size - width * scale) / 2), oy: Math.floor((size - height * scale) / 2) };
}

/** The square's RGBA from the frame's: nearest neighbour at the scale, clamped at the edges. */
export function sampleAvatar(frame: Uint8ClampedArray, width: number, height: number, g: AvatarGeometry): Uint8ClampedArray {
  const out = new Uint8ClampedArray(g.size * g.size * 4);
  for (let Y = 0; Y < g.size; Y++) {
    const y = Math.min(height - 1, Math.max(0, Math.floor((Y - g.oy) / g.scale)));
    for (let X = 0; X < g.size; X++) {
      const x = Math.min(width - 1, Math.max(0, Math.floor((X - g.ox) / g.scale)));
      const s = (y * width + x) * 4;
      const d = (Y * g.size + X) * 4;
      out[d] = frame[s]!;
      out[d + 1] = frame[s + 1]!;
      out[d + 2] = frame[s + 2]!;
      out[d + 3] = frame[s + 3]!;
    }
  }
  return out;
}

/** The look an avatar shows: the same, with Space behind it when it has no backdrop (a profile picture wants one). */
export function avatarLook(look: Look): Look {
  return look.parts.backdrop === "backdrop.none" ? { ...look, parts: { ...look.parts, backdrop: "backdrop.space" } } : look;
}
