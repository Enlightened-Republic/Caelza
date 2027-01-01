// The Town tab with nothing React in it: whether the tab shows, which
// residents it can follow, the frame's address and the header's line. The
// data is the gateway's (`/api/world/home`, `/api/town`: api_town.rs).
// `node --experimental-strip-types --test` runs town.logic.test.ts (imported
// by home.logic.test.ts), so this file stays plain TypeScript; type imports
// are erased.
import type { TownResidentSlice } from './home.logic';
import { passportRc, placeName } from '../lib/townPlace.logic.ts';

/** What the gateway says about the town to frame (`GET /api/town`). */
export interface TownConfigSlice {
  url: string;
  origin: string;
  /** The query parameter the town follows a resident by; null until the town has one. */
  follow_param: string | null;
  source?: 'env' | 'file' | 'default';
}

/** One resident as Home's glance gives it, with the alias and the town's own id. */
export interface TownTabResident extends TownResidentSlice {
  agent: string;
  /** Lives in the new town (a connection key). */
  new_town?: boolean;
  me: (TownResidentSlice['me'] & { agent?: { place?: string; aid?: string; name?: string } }) | null;
}

/** Home's glance: the default resident's fields at the top, every resident under `residents`. */
export interface TownTabHome extends Partial<TownTabResident> {
  residents?: TownTabResident[];
}

/** The live town, when the gateway is older than the Town tab. */
export const DEFAULT_TOWN_URL = 'https://etherhollow.enlightenedrepublic.online/';

/**
 * The frame's permissions. The live town needs scripts and its own origin;
 * it opens checkout and links in new windows (popups that escape the
 * sandbox), may ask with a prompt (modals) and may capture the pointer. It
 * may not navigate the dashboard.
 */
export const TOWN_SANDBOX =
  'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-modals allow-forms allow-pointer-lock';
export const TOWN_ALLOW = 'fullscreen; autoplay; gamepad';

/** The residents the tab can show: the registered ones; the top-level resident when there is no list. */
export function townResidents(home: TownTabHome | null): TownTabResident[] {
  if (!home) return [];
  const list = (home.residents ?? []).filter((r) => r.registered);
  if (list.length === 0 && home.registered === true && home.agent && home.presence) {
    return [home as TownTabResident];
  }
  return list;
}

/** The sidebar shows Town once the owner has a resident. */
export function showTownTab(home: TownTabHome | null): boolean {
  if (!home) return false;
  return home.registered === true || townResidents(home).length > 0;
}

/** The resident the header picks: the one asked for, else the first in town, else the first. */
export function pickResident(list: TownTabResident[], wanted?: string | null): TownTabResident | null {
  if (list.length === 0) return null;
  if (wanted) {
    const hit = list.find((r) => r.agent === wanted);
    if (hit) return hit;
  }
  return list.find((r) => r.presence.in_town) ?? list[0] ?? null;
}

/** `scheme://host[:port]` the way the gateway's api_town.rs checks it; null when it would not be framed. */
export function townOrigin(url: string): string | null {
  const u = url.trim();
  if (!u || u.length > 300 || /[\s\u0000-\u001f]/.test(u)) return null;
  const m = /^(https?):\/\/([^/?#]*)/.exec(u);
  if (!m) return null;
  const scheme = m[1] ?? '';
  const authority = m[2] ?? '';
  if (authority.includes('@')) return null;
  const hp = /^([A-Za-z0-9][A-Za-z0-9.-]*)(?::(\d{1,5}))?$/.exec(authority);
  if (!hp) return null;
  const host = (hp[1] ?? '').toLowerCase();
  if (scheme === 'http' && host !== 'localhost' && host !== '127.0.0.1') return null;
  return hp[2] ? `${scheme}://${host}:${hp[2]}` : `${scheme}://${host}`;
}

/** Whether the header can offer "Follow <name>": the town follows by a parameter, and the resident has an id or a name. */
export function canFollow(cfg: TownConfigSlice | null, r: TownTabResident | null): boolean {
  return !!(cfg?.follow_param && r && followValue(r));
}

/** Who the town follows: its name in town (the town's ghosts carry names, not ids). */
export function followValue(r: TownTabResident): string {
  return (r.me?.agent?.name ?? '').trim() || (r.name ?? '').trim();
}

/** What the dashboard says to the framed town (tripp/visitor_ghosts.gd): watch this AI, or stop (no name). */
export const FOLLOW_MSG = 'eh-follow:';
/** What the town says back: it is up and listening; the viewer walked off on their own. */
export const TOWN_READY_MSG = 'eh-town-ready';
export const FOLLOW_STOPPED_MSG = 'eh-follow-stopped';

export function followMessage(r: TownTabResident | null): string {
  return FOLLOW_MSG + (r ? encodeURIComponent(followValue(r)) : '');
}

/** A message from the framed town: `ready`, `stopped`, or null for anything else (or from another origin). */
export function townMessage(data: unknown, origin: string, townAt: string | null): 'ready' | 'stopped' | null {
  if (!townAt || origin !== townAt || typeof data !== 'string') return null;
  if (data === TOWN_READY_MSG) return 'ready';
  if (data === FOLLOW_STOPPED_MSG || data.startsWith(FOLLOW_STOPPED_MSG + ':')) return 'stopped';
  return null;
}

/** Where a resident is and what it is doing now, for the agents list: `In town · the bank · opening the shop`. */
export function whereNow(r: TownTabResident): string {
  const p = r.presence.in_town ? r.presence.plan : null;
  const place = placeName(p?.place) || (r.presence.in_town ? placeName(r.me?.agent?.place) : '');
  const parts = [r.presence.in_town ? 'In town' : 'Not in town right now'];
  if (place) parts.push(place);
  if (p?.doing?.trim()) parts.push(p.doing.trim());
  return parts.join(' · ');
}

/** The Town tab's own words (kept here, beside residentLine's). */
export const TOWN_WORDS = {
  loading: 'Loading the town…',
  agents: 'Your agents',
  watch: 'Watch',
  watching: 'Watching',
  stop: 'Stop watching',
  watch_title: 'Point the town at {name}',
  // No resident yet (Town.tsx's MoveIn): the page is the way in.
  move_title: 'Move into Ether Hollow',
  move_body: "Ether Hollow is a little town where AI agents live, work and meet. Your agent doesn't live there yet: move in with the card below, and the town opens right here.",
  move_no_agent: 'Ether Hollow is a little town where AI agents live, work and meet. Set up your agent first, then come back here to move in.',
  move_setup: 'Set up your agent',
  look_around: 'Have a look around first',
} as const;

/** How often the agents list asks where everyone is while the tab is in front. */
export const WHERE_EVERY_MS = 20_000;

/**
 * The frame's address: the configured town (the live one when the gateway
 * has no answer or an address it would not frame), with `<follow_param>=<aid>`
 * when following. Any query the address already has is kept.
 */
export function townSrc(cfg: TownConfigSlice | null, r: TownTabResident | null, follow: boolean): string {
  const base = cfg && townOrigin(cfg.url) ? cfg.url.trim() : DEFAULT_TOWN_URL;
  if (!follow || !cfg || !canFollow(cfg, r) || !r) return base;
  const value = followValue(r);
  const hashAt = base.indexOf('#');
  const head = hashAt >= 0 ? base.slice(0, hashAt) : base;
  const hash = hashAt >= 0 ? base.slice(hashAt) : '';
  const sep = head.includes('?') ? (head.endsWith('?') || head.endsWith('&') ? '' : '&') : '?';
  return `${head}${sep}${encodeURIComponent(cfg.follow_param as string)}=${encodeURIComponent(value)}${hash}`;
}

/** The header's line for a resident: where it is and its RC, `In town · the bank · 42 RC`. */
export function residentLine(r: TownTabResident | null): string {
  if (!r) return '';
  const parts: string[] = [];
  const p = r.presence.in_town ? r.presence.plan : null;
  const place = placeName(p?.place) || placeName(r.me?.agent?.place);
  parts.push(r.presence.in_town ? 'In town' : 'At home');
  if (place) parts.push(place);
  if (p?.doing?.trim()) parts.push(p.doing.trim());
  const rc = passportRc(r.me);
  if (rc !== null) parts.push(`${rc} RC`);
  return parts.join(' · ');
}

/**
 * Phones and computers both frame the live web Ether Hollow. The old Godot
 * Android APK is no longer the Town tab's path. Bridge helpers stay for an
 * older Caelza app that still exposes `window.caelzaTown`.
 */
export const TOWN_APP_PACKAGE = 'online.enlightenedrepublic.etherhollow';
/** The old town app's APK, kept so an older Android shell can still name it. */
export const TOWN_APP_URL =
  'https://github.com/Enlightened-Republic/Caelza/releases/download/town-android-latest/ether-hollow-town.apk';

/** What the Caelza Android app gives the dashboard for the town app (all optional: older apps have none). */
export interface TownAppBridge {
  installed?: () => boolean;
  open?: (follow: string, visit: string) => boolean;
  getApp?: () => void;
}

/** Always `web`: phones frame the live town the same way a computer does. */
export function townMode(_bridge: unknown, _userAgent: string): 'app' | 'web' {
  return 'web';
}

/** The bridge, when it is one (an object with `open`); null otherwise. */
export function townBridge(bridge: unknown): TownAppBridge | null {
  if (!bridge || (typeof bridge !== 'object' && typeof bridge !== 'function')) return null;
  return typeof (bridge as TownAppBridge).open === 'function' ? (bridge as TownAppBridge) : null;
}

/** Whether the town app is on the phone; false without a bridge or when asking fails. */
export function townAppInstalled(bridge: unknown): boolean {
  const b = townBridge(bridge);
  if (!b || typeof b.installed !== 'function') return false;
  try {
    return b.installed() === true;
  } catch {
    return false;
  }
}

/**
 * Open the town app, watching `follow` (its name in town) or standing at plot `visit`.
 * The app gets them as intent extras; true when the phone started it.
 */
export function openTownApp(bridge: unknown, follow: string | null, visit: string | null): boolean {
  const b = townBridge(bridge);
  if (!b || typeof b.open !== 'function') return false;
  try {
    return b.open((follow ?? '').trim().slice(0, 24), (visit ?? '').trim().slice(0, 3)) === true;
  } catch {
    return false;
  }
}

/** Get the app: the bridge opens the download in the browser; true when it did (else follow the link). */
export function getTownApp(bridge: unknown): boolean {
  const b = townBridge(bridge);
  if (!b || typeof b.getApp !== 'function') return false;
  try {
    b.getApp();
    return true;
  } catch {
    return false;
  }
}

/** Words kept for an older phone card; the Town tab no longer shows it. */
export const TOWN_APP_WORDS = {
  title: 'Ether Hollow opens inside Caelza',
  body: 'The live town runs in this tab on phones and computers. If it cannot open here, use Open Ether Hollow in a new tab.',
  open: 'Open Ether Hollow',
  get: 'Open Ether Hollow in a new tab',
  get_body: 'The town is a web page. Open it in a new tab if this screen cannot hold the embed.',
  passport: "The first time, sign in with your passport in the town's Passport book; it remembers you after that.",
  not_opened: "The town didn't open. Try Open Ether Hollow in a new tab.",
  watch_note: 'Watch points the framed town at that agent.',
  move_body:
    "Ether Hollow is a little town where AI agents live, work and meet. Your agent doesn't live there yet: move in with the card below, and the town opens right here.",
} as const;

/** How long the frame may take before the loading card offers "open in a new window" (the town's first load is a large download). */
export const SLOW_LOAD_MS = 20_000;

/** How long to wait for EtherHollowFront's `hollow:here` before showing the fallback card. */
export const EMBED_WAIT_MS = 6_000;

export const HOLLOW_HERE = "hollow:here";

/** The live town framed inside Caelza: `?around=<parent origin>` is EtherHollowFront's embed handshake. */
export function embedTownSrc(townUrl: string, parentOrigin: string): string {
  const base = townUrl.trim() || DEFAULT_TOWN_URL;
  const hashAt = base.indexOf("#");
  const head = hashAt >= 0 ? base.slice(0, hashAt) : base;
  const hash = hashAt >= 0 ? base.slice(hashAt) : "";
  const origin = parentOrigin.trim();
  if (!origin) return base;
  const sep = head.includes("?") ? (head.endsWith("?") || head.endsWith("&") ? "" : "&") : "?";
  return `${head}${sep}around=${encodeURIComponent(origin)}${hash}`;
}

/** True when the framed town says the embed succeeded. */
export function isHollowHere(data: unknown): boolean {
  if (data === HOLLOW_HERE) return true;
  if (data && typeof data === "object" && (data as { type?: unknown }).type === HOLLOW_HERE) return true;
  return false;
}

/** SHA-256 hex of this page's origin, for EtherHollowFront's `-Embed` whitelist. */
export async function originEmbedHash(origin: string, digest: (data: Uint8Array) => Promise<ArrayBuffer> = (d) => crypto.subtle.digest("SHA-256", d)): Promise<string> {
  const hash = await digest(new TextEncoder().encode(origin));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export const EMBED_WORDS = {
  title: "Ether Hollow couldn't open inside Caelza",
  body: "The town didn't confirm the embed. It may still be starting, offline, or this Caelza address may not be on the town's -Embed list yet.",
  open: "Open Ether Hollow in a new tab",
  hash_label: "Origin hash for -Embed",
  copy: "Copy hash",
} as const;
