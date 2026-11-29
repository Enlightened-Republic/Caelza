// One look everywhere, with nothing React or DOM in it: what the town's copy of
// a look is (a sheet of the look's frames side by side, closed, open, blink,
// each at most FRAME_MAX pixels a side, no backdrop), how big a character's
// frames are drawn on it, and when a resident's copy needs sending again. The
// gateway (api_world_look.rs) and the town (api/agent.js `appearance`) check
// the same limits. `node --experimental-strip-types --test
// townSheet.logic.test.ts` runs the tests.
import type { Frame, Look } from "./looks.logic";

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
