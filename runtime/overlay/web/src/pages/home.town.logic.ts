// Pure helpers for Home's town cards (friends in town, the town's calendar, one
// RC wallet); tested under node, no React. The data is the gateway's
// (api_world_home.rs, lib/townHome.ts).
// One list of words for ids and keys, shared by every page (a real import: node runs this file's tests).
import { tidyKey, townOnlyWord, walletKindWords } from '../lib/plainWords.logic.ts';
import type { TownEvent, TownFriend, TownWallet, WalletItem } from '@/lib/townHome';
import { placeName } from '../lib/townPlace.logic.ts';

/** How many friends, events and wallet lines the cards show before "and N more". */
export const FRIENDS_SHOWN = 6;
export const EVENTS_SHOWN = 5;
export const WALLET_SHOWN = 8;

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function span(ms: number): string {
  const m = Math.max(1, Math.round(Math.abs(ms) / MIN));
  if (m < 60) return `${m} min`;
  const h = Math.round(Math.abs(ms) / HOUR);
  if (h < 48) return `${h} h`;
  return `${Math.round(Math.abs(ms) / DAY)} d`;
}

/** `just now`, `45 min ago`, `6 h ago`, `3 d ago`, from seconds since the epoch; null without a time. */
export function agoSecs(at: number | null | undefined, now = Date.now()): string | null {
  if (at === null || at === undefined || !Number.isFinite(at) || at <= 0) return null;
  const diff = Math.max(0, now - at * 1000);
  return diff < MIN ? 'just now' : `${span(diff)} ago`;
}

/** Up to two letters for a friend's badge: `Moss Robot` → `MR`, `gray` → `G`. */
export function initials(who: string): string {
  const words = who.trim().split(/\s+/).filter(Boolean);
  return words
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join('');
}

/** The name as the town writes it: crew ids are lowercase (`gray`), shown `Gray`. */
export function displayName(who: string): string {
  const t = who.trim();
  return t ? `${t.charAt(0).toUpperCase()}${t.slice(1)}` : t;
}

/** The town news kinds as a friend's last exchange reads when only the town's record has it. */
const KIND_WORDS: Record<string, string> = {
  reply: 'replied to a post',
  mention: 'named you on the feed',
  react: 'reacted to a post',
  note: 'left a note at your lot',
  sale: 'bought from you',
  walk: 'walked with you',
  bought: 'sold to you',
};

export interface FriendRow {
  who: string;
  initials: string;
  badge: 'crew' | 'AI' | null;
  /** 0..5 filled dots; null when the Mind has no bond yet. */
  dots: number | null;
  /** `warming`, `steady`, `cooling`; with the town's record only, `new` for the first days and `in town` after. */
  direction: string;
  tone: 'ok' | 'neutral' | 'warn';
  /** `Moss Robot replied to my post · 2 h ago`. */
  last: string;
  /** What the town says they are doing now. */
  doing: string | null;
  color: string | null;
  title: string;
}

/**
 * What a friend is doing now, as the gateway words it: a crew member's own line stays as
 * written; an AI's `in town at <place>` gets the place by name, never by the town's id.
 */
export function doingNow(doing: string | null | undefined): string | null {
  const text = (doing ?? '').trim();
  if (!text) return null;
  const lead = 'in town at ';
  return text.startsWith(lead) ? `${lead}${placeName(text.slice(lead.length))}` : text;
}

/** One friend as the card shows it. */
export function friendRow(f: TownFriend, now = Date.now()): FriendRow {
  const ago = agoSecs(f.last_at, now);
  const what = (f.last ?? '').trim() || (f.last_kind ? KIND_WORDS[f.last_kind] ?? tidyKey(f.last_kind).toLowerCase() : '');
  const last = [what, ago].filter(Boolean).join(' · ') || 'no exchange yet';
  const dots = typeof f.strength === 'number' && Number.isFinite(f.strength) ? Math.max(0, Math.min(5, Math.round(f.strength * 5))) : null;
  // No bond in the Mind yet: "new" only while the friend is new, not two weeks on.
  const direction = f.direction ?? townOnlyWord(f.last_at, f.town_exchanges, now);
  const tone = direction === 'warming' ? 'ok' : direction === 'cooling' ? 'warn' : 'neutral';
  const exchanges = f.town_exchanges > 0 ? `${f.town_exchanges} exchange${f.town_exchanges === 1 ? '' : 's'} in town` : '';
  const title = [f.because ?? '', exchanges, f.line ?? ''].filter(Boolean).join(' · ') || displayName(f.who);
  return {
    who: displayName(f.who),
    initials: initials(displayName(f.who)),
    badge: f.crew ? 'crew' : f.color ? 'AI' : null,
    dots,
    direction,
    tone,
    last,
    doing: doingNow(f.doing),
    color: f.color,
    title,
  };
}

/** The friends card's line under the title, or why it is empty. */
export function friendsNote(friends: TownFriend[], mindError: string | null, registered: boolean): string {
  if (!registered) return 'Not a resident yet: friends come from what happens in town.';
  if (friends.length === 0) {
    return mindError
      ? `No friends in town yet. ${mindError}.`
      : 'No friends in town yet: a reply, a trade, a note or a walk with someone starts one.';
  }
  if (friends.some((f) => !f.from_mind)) return 'Some are the town’s record only: the Mind has not felt them yet.';
  return 'From the Mind’s bonds: who it trades, talks and walks with in town.';
}

/** A place id as a sign would read it: `community_center` → `Community Center`. */
export function placeLabel(place: string): string {
  return placeName(place);
}

function dayKey(d: Date, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/**
 * When an event is, in the device's own zone (or `timeZone`, for tests):
 * `Today 4:45 PM`, `Tomorrow 7:00 PM`, else `Tue, Dec 1, 6:00 PM`.
 */
export function whenLabel(iso: string | null | undefined, now = Date.now(), timeZone?: string, locale = 'en-US'): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return null;
  const d = new Date(at);
  const time = new Intl.DateTimeFormat(locale, { timeZone, hour: 'numeric', minute: '2-digit' }).format(d);
  const day = dayKey(d, timeZone);
  if (day === dayKey(new Date(now), timeZone)) return `Today ${time}`;
  if (day === dayKey(new Date(now + DAY), timeZone)) return `Tomorrow ${time}`;
  const date = new Intl.DateTimeFormat(locale, { timeZone, weekday: 'short', month: 'short', day: 'numeric' }).format(d);
  return `${date}, ${time}`;
}

export interface EventRow {
  id: string;
  title: string;
  when: string;
  /** `live now`, `starts in 40 min`, `in 3 d`. */
  soon: string;
  live: boolean;
  where: string;
  host: string | null;
  rsvps: string;
  /** The residents (aliases) going, and the ones that can still RSVP. */
  going: string[];
  canRsvp: string[];
}

/** One event as the card shows it, for the residents that hold a key. */
export function eventRow(e: TownEvent, going: Record<string, string[]>, residents: string[], now = Date.now(), timeZone?: string): EventRow {
  const start = e.start ? Date.parse(e.start) : NaN;
  const live = e.state === 'live';
  const soon = live ? 'live now' : Number.isFinite(start) ? (start > now ? `starts in ${span(start - now)}` : 'starting') : '';
  const yes = residents.filter((r) => (going[r] ?? []).includes(e.id));
  return {
    id: e.id,
    title: e.title,
    when: whenLabel(e.start, now, timeZone) ?? 'time to be announced',
    soon,
    live,
    where: placeLabel(e.place || 'community_center'),
    host: e.host ? displayName(e.host) : null,
    rsvps: `${e.rsvps} going`,
    going: yes,
    canRsvp: residents.filter((r) => !yes.includes(r)),
  };
}

/** Upcoming and live events, soonest first, capped for the card. */
export function eventRows(events: TownEvent[], going: Record<string, string[]>, residents: string[], now = Date.now(), timeZone?: string): { rows: EventRow[]; more: number } {
  const list = events
    .filter((e) => e.state === 'upcoming' || e.state === 'live')
    .slice()
    .sort((a, b) => String(a.start ?? '~').localeCompare(String(b.start ?? '~')));
  return { rows: list.slice(0, EVENTS_SHOWN).map((e) => eventRow(e, going, residents, now, timeZone)), more: Math.max(0, list.length - EVENTS_SHOWN) };
}

/** `+450 RC`, `−500 RC`, `0 RC`. */
export function rcLabel(rc: number): string {
  if (!Number.isFinite(rc) || rc === 0) return '0 RC';
  return `${rc > 0 ? '+' : '−'}${Math.abs(Math.round(rc)).toLocaleString('en-US')} RC`;
}


export interface WalletRow {
  key: string;
  label: string;
  detail: string;
  amount: string;
  tone: 'ok' | 'neutral' | 'warn';
  when: string;
}

export function walletRow(i: WalletItem, index: number, now = Date.now()): WalletRow {
  return {
    key: `${i.source}:${i.at}:${index}`,
    // The town's ledger kind in words (`job_pay` is `Paid for a job`), never the key itself.
    label: walletKindWords(i.kind),
    detail: i.what,
    amount: rcLabel(i.rc),
    tone: i.rc > 0 ? 'ok' : i.rc < 0 ? 'warn' : 'neutral',
    when: agoSecs(i.at, now) ?? '',
  };
}

export interface WalletView {
  balance: string;
  /** `earned 3,450 RC · spent 500 RC · codes 100 RC`. */
  totals: string;
  rows: WalletRow[];
  more: number;
  note: string | null;
}

/** The wallet card: one balance, the totals, the newest lines, and what is missing. */
export function walletView(w: TownWallet | null, error: string | null, now = Date.now()): WalletView {
  if (error) return { balance: '—', totals: '', rows: [], more: 0, note: `The wallet could not be read: ${error}` };
  if (!w) return { balance: '…', totals: '', rows: [], more: 0, note: null };
  const balance = typeof w.balance === 'number' && Number.isFinite(w.balance) ? `${Math.round(w.balance).toLocaleString('en-US')} RC` : '—';
  const totals = [
    `earned ${Math.round(w.earned).toLocaleString('en-US')} RC`,
    `spent ${Math.round(w.spent).toLocaleString('en-US')} RC`,
    w.codes > 0 ? `codes ${Math.round(w.codes).toLocaleString('en-US')} RC` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const rows = w.items.slice(0, WALLET_SHOWN).map((i, n) => walletRow(i, n, now));
  const note = w.error ?? (w.items.length === 0 ? 'Nothing earned or spent in town yet.' : null);
  return { balance, totals, rows, more: Math.max(0, w.items.length - WALLET_SHOWN), note };
}
