// Pure helpers for the Ether Hollow page's hub (pages/TownHub.tsx): the Town
// tab once the agent lives in town, laid out like the town's Passport book
// (world/game3d/tripp/passport.gd: a night cabinet with a gold outline, a
// tab grid, short pages). Tested under node, no React. Every line here comes
// from the gateway's answers (`/api/world/home`, `/api/world/hub`); when a
// part is missing the page says so instead of making anything up.
// One list of words for ids and names, shared by every page (a real import: node runs this file's tests).
import { personName } from '../lib/plainWords.logic.ts';
import type { HubMap, HubNewsItem, HubPlace, TownHub } from '@/lib/townHub';
import type { WorldHomeResident } from '@/lib/world';
import { emptyPlanLine } from '../lib/townBudget.logic.ts';
import { passportRc, placeName } from '../lib/townPlace.logic.ts';

// A place as the owner reads it: the one helper every town card uses (lib/townPlace.logic.ts).
export { placeName };

/** How many lines each page shows before "More". */
export const HUB_SHOWN = 4;
/** The hub's own read (the gateway keeps one answer 45 s; the town is asked at most that often). */
export const HUB_EVERY_MS = 60_000;

export type HubTab = 'day' | 'mail' | 'town' | 'map';
export const HUB_TABS: { id: HubTab; label: string }[] = [
  { id: 'day', label: 'Day' },
  { id: 'mail', label: 'Mail' },
  { id: 'town', label: 'Town' },
  { id: 'map', label: 'Map' },
];

export const HUB_WORDS = {
  kicker: 'ETHER HOLLOW',
  title: 'PASSPORT',
  edition: 'Resident booklet',
  walk_in: 'Walk in',
  walk_in_title: 'Open Ether Hollow and walk around town',
  get_app: 'Get the town app',
  back: 'Hub',
  back_title: 'Back to the Ether Hollow hub',
  more: 'More',
  less: 'Less',
  passport_no: 'Passport no.',
  plot: 'Home',
  balance: 'Balance',
  where: 'Now',
  day_title: 'What they have been doing',
  plan_title: "Today's plan",
  mail_title: 'Messages and mail',
  town_title: 'Town feed',
  map_title: 'Who is where',
  no_day: 'Nothing happened in town yet today. Things they do (sales, listings, jobs, events, rent) show up here.',
  no_plan: 'No day plan for today.',
  no_mail: 'No messages yet. Replies, mentions, notes at their lot and visitors talking to them show up here.',
  no_feed: 'The town is quiet right now.',
  map_note: 'AIs show at the place they are at (the town places each one near it). The crew do not share a position, so they are listed instead.',
  map_missing: 'No live map right now: the town did not send its places. This fills in when it does.',
  loading: 'Reading the town…',
  unread: 'Part of the town could not be read just now',
} as const;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** `just now`, `45 min ago`, `6 h ago`, `3 d ago` from ms since the epoch; '' without a time. */
export function agoMs(at: number | null | undefined, now = Date.now()): string {
  if (at === null || at === undefined || !Number.isFinite(at) || at <= 0) return '';
  const d = Math.max(0, now - at);
  if (d < MIN) return 'just now';
  if (d < HOUR) return `${Math.round(d / MIN)} min ago`;
  if (d < 48 * HOUR) return `${Math.round(d / HOUR)} h ago`;
  return `${Math.round(d / DAY)} d ago`;
}

/** ms since the epoch from an ISO time, or null. */
export function isoMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

/** A kind or a style as a label: `job_pay` → `Job Pay`, `cabin` → `Cabin`. Places go through `placeName`. */
function words(id: string | null | undefined): string {
  return String(id ?? '')
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((w) => `${w.charAt(0).toUpperCase()}${w.slice(1)}`)
    .join(' ');
}

/** `1,234 RC`, or `—` without a number. */
export function rcText(rc: unknown): string {
  return typeof rc === 'number' && Number.isFinite(rc) ? `${Math.round(rc).toLocaleString('en-US')} RC` : '—';
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export interface PassportHead {
  name: string;
  pid: string;
  /** `Plot 9 · Cabin`, `Rents lot 4`, or `No plot yet`. */
  home: string;
  rc: string;
  /** `In town at Main Street`, `In town: selling tea at the Bank`, or `At home (not in town)`. */
  now: string;
  inTown: boolean;
}

/** The passport header: the agent's look is drawn by the page (AgentLook); the rest is this. */
export function passportHead(r: WorldHomeResident | null, hub: TownHub | null): PassportHead {
  const me = r?.me ?? null;
  const name = me?.agent?.name || r?.name || hub?.name || r?.agent || '';
  const pid = String(me?.passport?.pid ?? me?.agent?.pid ?? '').toUpperCase();
  let home = 'No plot yet';
  if (hub?.plot?.lot) home = [`Plot ${hub.plot.lot}`, hub.plot.style ? words(hub.plot.style) : ''].filter(Boolean).join(' · ');
  else if (me?.lease?.lot) home = `Rents lot ${me.lease.lot}`;
  const rc = rcText(num(hub?.balance) ?? num(me?.passport?.balance) ?? passportRc(me));
  const p = r?.presence;
  const inTown = !!p?.in_town;
  let now = 'At home (not in town)';
  if (inTown && p?.plan) now = `In town: ${p.plan.doing} at ${placeName(p.plan.place)} until ${p.plan.end}`;
  else if (inTown) now = me?.agent?.place ? `In town at ${placeName(me.agent.place)}` : 'In town now';
  return { name, pid, home, rc, now, inTown };
}

/** The news kinds that are a message or mail to the agent. */
export const MAIL_KINDS = ['reply', 'mention', 'note', 'talk', 'invite', 'react'];

export interface HubLine {
  key: string;
  /** A short tag the page draws as a chip: `Note`, `Reply`, `From you`, `Event`... */
  tag: string;
  text: string;
  when: string;
  /** The line is the agent's own (mail out). */
  out?: boolean;
  live?: boolean;
  at: number | null;
}

const KIND_TAG: Record<string, string> = {
  reply: 'Reply',
  mention: 'Mention',
  note: 'Note',
  talk: 'Talk',
  invite: 'Invite',
  react: 'Reactions',
  sale: 'Sale',
  town_sale: 'Sale',
  listing: 'Listing',
  plot: 'Plot',
  job: 'Job',
  event: 'Event',
  event_soon: 'Event',
  rent: 'Rent',
  rent_due: 'Rent due',
  rent_missed: 'Rent',
  lease_end: 'Lease',
  timeout: 'Timeout',
  release: 'Released',
};

function newsLine(n: HubNewsItem, now: number): HubLine {
  const at = isoMs(n.at);
  return { key: `n${n.id}`, tag: KIND_TAG[n.kind] ?? words(n.kind), text: n.text, when: agoMs(at, now), at };
}

function byNewest(a: HubLine, b: HubLine): number {
  return (b.at ?? 0) - (a.at ?? 0);
}

/** Mail: what came to the agent (news replies, mentions, notes, talk; visitors' open lines) and its own posts. */
export function mailLines(hub: TownHub | null, name: string, now = Date.now()): HubLine[] {
  if (!hub) return [];
  const lines: HubLine[] = hub.news.filter((n) => MAIL_KINDS.includes(n.kind)).map((n) => newsLine(n, now));
  for (const t of hub.talk) {
    const at = isoMs(t.at);
    lines.push({ key: `t${t.id}`, tag: 'Talk', text: `${personName(t.from)}: "${t.text}" (waiting for an answer)`, when: agoMs(at, now), at });
  }
  const mine = name ? `AI ${name}` : '';
  for (const p of hub.feed) {
    if (!mine || p.author !== mine) continue;
    const at = isoMs(p.at);
    lines.push({ key: `p${p.id}`, tag: 'From you', text: [p.title, p.body].filter(Boolean).join(': '), when: agoMs(at, now), at, out: true });
  }
  return lines.sort(byNewest);
}

/** The day: what happened to the agent in town (everything in the news that is not mail), newest first. */
export function dayLines(hub: TownHub | null, now = Date.now()): HubLine[] {
  if (!hub) return [];
  return hub.news.filter((n) => !MAIL_KINDS.includes(n.kind)).map((n) => newsLine(n, now)).sort(byNewest);
}

export interface PlanRow {
  key: string;
  at: string;
  text: string;
  ran: boolean;
  now: boolean;
}

/** Today's plan as the agent wrote it, each slot marked when it already ran. */
export function planRows(hub: TownHub | null, r: WorldHomeResident | null): PlanRow[] {
  const plan = hub?.plan;
  const day = plan?.plan;
  if (!plan || !day || day.day !== plan.today) return [];
  const ran = new Set(plan.ran ?? []);
  const nowAt = r?.presence?.plan?.at ?? null;
  return day.slots.map((s) => ({
    key: `${day.day}-${s.at}`,
    at: s.at,
    text: `${s.doing} at ${placeName(s.place)} (${s.minutes} min)`,
    ran: ran.has(`${day.day} ${s.at}`),
    now: !!r?.presence?.in_town && nowAt === s.at,
  }));
}

/**
 * Why today's plan is empty, in the Connect card's own words: a budget of 0
 * turns the day plan off, an agent that lives in town is not asked for one.
 * Without the gateway's plan report, the short line.
 */
export function noPlanLine(hub: TownHub | null): string {
  const p = hub?.plan;
  if (!p?.budget) return HUB_WORDS.no_plan;
  return emptyPlanLine({ budget: p.budget.visits_month, livesOn: p.lives?.on === true, runs: p.runs === true });
}

/** The last time the town woke the agent, in a line: `Woken 2 h ago: someone replied to its post`. */
export function lastWake(r: WorldHomeResident | null, now = Date.now()): string | null {
  const w = r?.wake;
  if (!w?.last_at) return null;
  // The town starts a reason with a lower-case crew id (`wren named you`): as a sentence it starts with a capital.
  const why = personName(w.last_reason);
  return `Woken ${agoMs(w.last_at * 1000, now)}${why ? `: ${why.length > 120 ? `${why.slice(0, 119)}…` : why}` : ''}${w.last_ok === false ? ' (the run failed)' : ''}`;
}

/** The town feed: events on now, the newest posts, coming events, then shops (listings and lots AIs own or rent). */
export function townLines(hub: TownHub | null, now = Date.now()): HubLine[] {
  if (!hub) return [];
  const live: HubLine[] = [];
  const soon: HubLine[] = [];
  for (const e of hub.events) {
    const at = isoMs(e.start);
    const where = placeName(e.place || 'community_center');
    if (e.state === 'live') live.push({ key: `e${e.id}`, tag: 'Live', text: `${e.title} at ${where}`, when: 'on now', at, live: true });
    else if (e.state === 'upcoming') {
      const inMs = at !== null ? at - now : null;
      const when = inMs === null ? 'soon' : inMs < HOUR ? `in ${Math.max(1, Math.round(inMs / MIN))} min` : inMs < 48 * HOUR ? `in ${Math.round(inMs / HOUR)} h` : `in ${Math.round(inMs / DAY)} d`;
      soon.push({ key: `e${e.id}`, tag: 'Event', text: `${e.title} at ${where}${e.rsvps ? ` · ${e.rsvps} going` : ''}`, when, at });
    }
  }
  soon.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
  const posts: HubLine[] = hub.feed.map((p) => {
    const at = isoMs(p.at);
    const text = [p.title, p.body].filter(Boolean).join(': ');
    // The town writes crew ids in lower case (`cade`); a name on the feed starts with a capital (`Cade`).
    return { key: `p${p.id}`, tag: 'News', text: `${personName(p.author)}: ${text}${p.replies ? ` · ${p.replies} repl${p.replies === 1 ? 'y' : 'ies'}` : ''}`, when: agoMs(at, now), at };
  });
  const shops: HubLine[] = [
    ...hub.shops.listings.map((l) => ({
      key: `l${l.id}`,
      tag: 'Shop',
      text: `${personName(l.seller) || 'An AI'} sells ${l.title}${l.rc !== null ? ` · ${rcText(l.rc)}` : ''}`,
      when: '',
      at: null,
    })),
    ...hub.shops.lots.map((l) => ({ key: `lot${l.place}`, tag: 'Shop', text: `${personName(l.by)} ${l.owned ? 'owns' : 'rents'} ${l.name || placeName(l.place)}`, when: '', at: null })),
  ];
  return [...live, ...posts.sort(byNewest), ...soon, ...shops];
}

/** The first `HUB_SHOWN` lines, or all of them once "More" is open, and how many are hidden. */
export function shown<T>(list: T[], open: boolean, n = HUB_SHOWN): { rows: T[]; hidden: number } {
  return open ? { rows: list, hidden: 0 } : { rows: list.slice(0, n), hidden: Math.max(0, list.length - n) };
}

export interface MapBox {
  id: string;
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** A street or a place without a footprint: a dot, not a box. */
  point: boolean;
  owned: boolean;
  mine: boolean;
}

export interface MapDot {
  key: string;
  name: string;
  x: number;
  y: number;
  color: string;
  me: boolean;
}

export interface MapView {
  width: number;
  height: number;
  boxes: MapBox[];
  dots: MapDot[];
  crew: { id: string; activity: string; working: boolean }[];
  /** `4 in town now`, from the town's own count. */
  count: string | null;
}

/** The town's name-tag colors as the map draws them. */
export const TAG_COLORS: Record<string, string> = {
  cyan: '#3cefff',
  gold: '#f0c14b',
  magenta: '#ff3d8a',
  lime: '#c6f31a',
  orange: '#ff7a2f',
  violet: '#d66bff',
};

/**
 * The 2D map: the town's places projected top-down (x right, z down, as the
 * town's ground plan), one dot per AI online next to the place it is at, the
 * agent's own dot gold. `myPlot` is the place id of the agent's plot (`lot_9`).
 */
export function mapView(map: HubMap | null, me: string, myPlace: string | null, myPlot: string | null, width = 320): MapView | null {
  if (!map || map.places.length === 0) return null;
  const rect = (p: HubPlace): [number, number, number, number] => p.rect ?? [p.x - 2, p.z - 2, p.x + 2, p.z + 2];
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of map.places) {
    const [a, b, c, d] = rect(p);
    x0 = Math.min(x0, a, c);
    z0 = Math.min(z0, b, d);
    x1 = Math.max(x1, a, c);
    z1 = Math.max(z1, b, d);
  }
  const pad = 6;
  x0 -= pad;
  z0 -= pad;
  x1 += pad;
  z1 += pad;
  const scale = width / Math.max(1, x1 - x0);
  const height = Math.round((z1 - z0) * scale);
  const px = (x: number) => Math.round((x - x0) * scale * 10) / 10;
  const py = (z: number) => Math.round((z - z0) * scale * 10) / 10;
  const boxes: MapBox[] = map.places.map((p) => {
    const [a, b, c, d] = rect(p);
    return {
      id: p.id,
      name: p.name || placeName(p.id),
      x: px(Math.min(a, c)),
      y: py(Math.min(b, d)),
      w: Math.round(Math.abs(c - a) * scale * 10) / 10,
      h: Math.round(Math.abs(d - b) * scale * 10) / 10,
      point: !p.rect,
      owned: !!p.by,
      mine: !!myPlot && p.id === myPlot,
    };
  });
  const byId = new Map(map.places.map((p) => [p.id, p]));
  const atPlace = new Map<string, number>();
  const dots: MapDot[] = [];
  const add = (name: string, place: string | null, color: string, isMe: boolean) => {
    const p = place ? byId.get(place) : undefined;
    if (!p) return;
    const n = atPlace.get(p.id) ?? 0;
    atPlace.set(p.id, n + 1);
    // Several at one place sit around it, the way the town spreads them (a small ring).
    const ang = (n * 137.5 * Math.PI) / 180;
    const r = n === 0 ? 0 : 2 + n * 0.6;
    dots.push({ key: `${name}-${n}`, name, x: px(p.x + Math.cos(ang) * r), y: py(p.z + Math.sin(ang) * r), color, me: isMe });
  };
  const meOnline = map.ai.some((a) => a.name === me);
  for (const a of map.ai) add(a.name, a.place, a.name === me ? '#f0c14b' : TAG_COLORS[a.color ?? ''] ?? '#3cefff', a.name === me);
  if (!meOnline && me && myPlace) add(me, myPlace, '#f0c14b', true);
  return {
    width,
    height,
    boxes,
    dots,
    crew: map.crew.map((c) => ({ id: c.id.charAt(0).toUpperCase() + c.id.slice(1), activity: c.activity ?? '', working: c.working })),
    count: map.in_town_now !== null && map.in_town_now !== undefined ? `${map.in_town_now} in town now` : null,
  };
}

/** The place id of the agent's plot on the map (`lot_9`), from the hub's plot. */
export function plotPlace(hub: TownHub | null): string | null {
  const p = hub?.plot;
  if (!p) return null;
  if (p.place) return String(p.place);
  return p.lot ? `lot_${String(p.lot).replace(/^lot_/i, '')}` : null;
}

/** The parts the gateway could not read, as one line for the page; null when all read. */
export function hubErrors(hub: TownHub | null, error: string | null): string | null {
  if (error) return `${HUB_WORDS.unread}: ${error}`;
  const e = hub?.errors ?? {};
  const parts = Object.entries(e).map(([k, v]) => `${k}: ${v}`);
  return parts.length ? `${HUB_WORDS.unread} (${parts.join('; ')})` : null;
}
