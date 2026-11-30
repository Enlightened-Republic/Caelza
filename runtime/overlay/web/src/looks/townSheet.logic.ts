// One look everywhere, with nothing React or DOM in it: what the town's copy of
// a look is (a sheet of the look's frames side by side, closed, open, blink,
// each at most FRAME_MAX pixels a side, no backdrop), how big a character's
// frames are drawn on it, and when a resident's copy needs sending again. The
// gateway (api_world_look.rs) and the town (api/agent.js `appearance`) check
// the same limits. `node --experimental-strip-types --test
// townSheet.logic.test.ts` runs the tests.
import type { Frame, Look } from "./looks.logic";

/** How the sheet is drawn: part of the gateway's look fingerprint (api_world_look.rs
 *  `SHEET_VERSION`), so a new way of drawing sends every look again. 2: the whole
 *  figure standing (the Looks bust with a lower body under it), not the bust. */
export const SHEET_VERSION = "town-sheet/2";
/** Rows `standUp` adds under the bust: the rest of the torso and the hands (8),
 *  the legs (14), the shoes (3), the outline under them (1). */
export const STAND_ROWS = 26;
/** The worn legs and shoes a made item draws over the plain ones (made.logic.ts `STAND`): RGBA, 40 wide
 *  and 17 tall, rows 0-13 the legs, 14-16 the shoes, starting where the legs do. */
export const LOWER_WIDTH = 40;
export const LOWER_ROWS = 17;
export interface Lower {
  legs?: Uint8ClampedArray;
  feet?: Uint8ClampedArray;
}

/** The frames on a sheet, in this order: the town wears the first and blinks with the last of three. */
export const SHEET_FRAMES: readonly Frame[] = ["closed", "open", "blink"];
/** A frame's sides on the sheet, pixels (the town's FACE.side). */
export const FRAME_MIN = 8;
export const FRAME_MAX = 128;
/** The town keeps a sheet of at most this many bytes (the gateway's SHEET_MAX_BYTES). */
export const SHEET_MAX_BYTES = 48 * 1024;
/** How often an open dashboard looks for a look the town has not got yet (the agent dressing itself). */
export const SYNC_EVERY_MS = 120_000;
/** The event that asks for a sync now: a Looks save (`caelza-look-changed`), a registration, the switch. */
export const SYNC_EVENT = "caelza-town-look-sync";
export const LOOK_CHANGED_EVENT = "caelza-look-changed";

/** The look as the town wears it: the same parts and colours with no backdrop behind it. */
export function townLook(look: Look): Look {
  return { ...look, parts: { ...look.parts, backdrop: "backdrop.none" } };
}

/** A frame of `w` x `h` fitted inside FRAME_MAX: as it is when it fits, else
 *  scaled down by the smallest whole divisor that fits (crisp pixel art),
 *  else proportionally; never under FRAME_MIN. */
export function fitFrame(w: number, h: number, max = FRAME_MAX): { width: number; height: number } {
  if (w <= 0 || h <= 0) return { width: FRAME_MIN, height: FRAME_MIN };
  if (w <= max && h <= max) return { width: Math.max(FRAME_MIN, w), height: Math.max(FRAME_MIN, h) };
  for (let d = 2; d <= 8; d++) {
    if (w % d === 0 && h % d === 0 && w / d <= max && h / d <= max) return { width: w / d, height: h / d };
  }
  const s = max / Math.max(w, h);
  return { width: Math.max(FRAME_MIN, Math.floor(w * s)), height: Math.max(FRAME_MIN, Math.floor(h * s)) };
}

type Rgb = [number, number, number];
const OUTLINE_RGB: Rgb = [13, 8, 32];
const DENIM: Rgb = [56, 70, 108];
const SHOE: Rgb = [72, 54, 48];
const BUCKLE: Rgb = [214, 180, 90];
const SKIN_FALLBACK = "#e8b896";

function hex(h: string | undefined, fallback: string): Rgb {
  const s = typeof h === "string" && /^#[0-9a-fA-F]{6}$/.test(h) ? h : fallback;
  return [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [Math.round(a[0] + (b[0] - a[0]) * t), Math.round(a[1] + (b[1] - a[1]) * t), Math.round(a[2] + (b[2] - a[2]) * t)];
}

/**
 * The Looks bust (head and shoulders on a `width` x `height` grid, RGBA) as a
 * whole figure standing: the torso carried on below the bust's bottom row (its
 * own pixels, so a zip or a tie runs on), arms down the sides ending in hands
 * in the skin colour, a belt, two legs in trousers a shade of the outfit, and
 * shoes, outlined like the parts are. A bust whose bottom row is empty or
 * narrow (nothing to stand on) comes back as it is. Pure: the same bust and
 * colours give the same pixels, so the three frames (closed, open, blink)
 * share one body. `lower` is what a made legs and a made feet item draw (the plain trousers
 * and the plain shoes give way to bare skin under the drawing).
 */
export function standUp(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  colors: { skin?: string; outfit?: string } = {},
  lower: Lower = {},
): { data: Uint8ClampedArray; width: number; height: number } {
  const bottom = height - 1;
  let L = -1;
  let R = -1;
  for (let x = 0; x < width; x++) {
    if (rgba[(bottom * width + x) * 4 + 3]! > 0) {
      if (L < 0) L = x;
      R = x;
    }
  }
  if (L < 1 || R > width - 2 || R - L < 11) return { data: rgba, width, height };
  const nh = height + STAND_ROWS;
  const out = new Uint8ClampedArray(width * nh * 4);
  out.set(rgba.subarray(0, width * height * 4));
  const filled = new Uint8Array(width * nh);
  const put = (x: number, y: number, c: Rgb) => {
    const i = (y * width + x) * 4;
    out[i] = c[0];
    out[i + 1] = c[1];
    out[i + 2] = c[2];
    out[i + 3] = 255;
    filled[y * width + x] = 1;
  };
  const copy = (x: number, y: number) => {
    const s = (bottom * width + x) * 4;
    put(x, y, [rgba[s]!, rgba[s + 1]!, rgba[s + 2]!]);
  };
  const arm = Math.max(3, Math.min(5, Math.round((R - L + 1) / 8)));
  const sL = L + arm + 1; // the seam under the left arm
  const sR = R - arm - 1;
  const mid = Math.floor((sL + sR) / 2);
  const skin = hex(colors.skin, SKIN_FALLBACK);
  const skinD = mixRgb(skin, OUTLINE_RGB, 0.3);
  const outfit = hex(colors.outfit, "#3a4a6b");
  const pants = mixRgb(DENIM, outfit, 0.3);
  const pantsD = mixRgb(pants, OUTLINE_RGB, 0.4);
  const pantsL = mixRgb(pants, [255, 255, 255], 0.18);
  const belt = mixRgb(OUTLINE_RGB, [255, 255, 255], 0.12);
  const shoeL = mixRgb(SHOE, [255, 255, 255], 0.25);
  const y0 = height;
  // The torso and the arms: 8 rows of the bust's bottom row, the hands in the last three.
  for (let k = 0; k < 8; k++) {
    const y = y0 + k;
    for (let x = L + 1; x <= R - 1; x++) {
      const inArm = x < sL || x > sR;
      if (inArm && k >= 5) put(x, y, x === L + 1 || x === R - 1 ? skinD : skin);
      else if (x === sL || x === sR) put(x, y, OUTLINE_RGB);
      else if (!inArm && k === 7) put(x, y, x === mid || x === mid + 1 ? BUCKLE : belt);
      else copy(x, y);
    }
  }
  // The legs: two of them, a dark seam between, a shade down the inside. Under a made legs item they
  // are bare, and the item is drawn over them.
  const bareLegs = lower.legs !== undefined;
  for (let k = 8; k < 22; k++) {
    const y = y0 + k;
    for (let x = sL + 1; x <= sR - 1; x++) {
      if (x === mid || x === mid + 1) put(x, y, OUTLINE_RGB);
      else if (x === mid - 1 || x === mid + 2) put(x, y, bareLegs ? skinD : pantsD);
      else if (x === sL + 1 || x === sR - 1) put(x, y, bareLegs ? skinD : pantsL);
      else put(x, y, bareLegs ? skin : pants);
    }
  }
  // The shoes: a toe out to each side. Bare feet under a made feet item.
  const bareFeet = lower.feet !== undefined;
  for (let k = 22; k < 25; k++) {
    const y = y0 + k;
    for (let x = sL; x <= sR; x++) {
      if (x === mid || x === mid + 1) put(x, y, OUTLINE_RGB);
      else put(x, y, bareFeet ? (k === 22 ? skin : skinD) : k === 22 ? shoeL : SHOE);
    }
  }
  // What a made legs item and a made feet item draw: their pixels over the body, the outline below goes round them.
  for (const [piece, from, to] of [[lower.legs, 0, 14], [lower.feet, 14, 17]] as const) {
    if (!piece || piece.length < LOWER_WIDTH * LOWER_ROWS * 4) continue;
    for (let r = from; r < to; r++) {
      for (let x = 0; x < Math.min(width, LOWER_WIDTH); x++) {
        const i = (r * LOWER_WIDTH + x) * 4;
        if (piece[i + 3]! < 128) continue;
        put(x, y0 + 8 + r, [piece[i]!, piece[i + 1]!, piece[i + 2]!]);
      }
    }
  }
  // The outline: every clear pixel next to the new body, as the parts are outlined.
  const ring: number[] = [];
  for (let y = y0; y < nh; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (out[i * 4 + 3]! > 0) continue;
      if ((x > 0 && filled[i - 1]) || (x + 1 < width && filled[i + 1]) || filled[i - width] || (y + 1 < nh && filled[i + width])) ring.push(i);
    }
  }
  for (const i of ring) {
    out[i * 4] = OUTLINE_RGB[0];
    out[i * 4 + 1] = OUTLINE_RGB[1];
    out[i * 4 + 2] = OUTLINE_RGB[2];
    out[i * 4 + 3] = 255;
  }
  return { data: out, width, height: nh };
}

/** The state the gateway reports for one agent (GET /api/world/look). */
export interface TownLookState {
  agent: string;
  share: boolean;
  registered: boolean;
  town_on: boolean;
  look_hash: string;
  rendered_hash: string | null;
  sent_hash: string | null;
  sent_at: number | null;
  stale: boolean;
  has_sheet: boolean;
  frames: number;
  width: number;
  height: number;
  face: string | null;
  last_error: string | null;
}

/** Send now: shared, registered, the town's copy behind the look, and not just tried and refused for this same look. */
export function needsSync(s: TownLookState | null, lastTriedHash?: string | null): boolean {
  if (!s || !s.share || !s.registered || !s.stale) return false;
  return lastTriedHash !== s.look_hash;
}

/** What the card says about the look in town. */
export type TownLookStatus = "off" | "not_registered" | "in_town" | "waiting" | "error";

export function townLookStatus(s: TownLookState | null): TownLookStatus | null {
  if (!s) return null;
  if (!s.share) return "off";
  if (!s.registered) return "not_registered";
  if (s.stale && s.last_error) return "error";
  if (s.stale) return "waiting";
  return "in_town";
}

export function lookQuery(agent: string, extra: Record<string, string | number> = {}): string {
  const p = new URLSearchParams({ agent, ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)])) });
  return `?${p.toString()}`;
}
