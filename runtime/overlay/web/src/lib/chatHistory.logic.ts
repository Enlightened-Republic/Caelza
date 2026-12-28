// The chat's history as the owner sees it, with nothing React in it.
// `node --experimental-strip-types --test src/lib/chatHistory.logic.test.ts`.
//
// Why this exists. After every turn the Runtime replaces the conversation it
// keeps with what the model still holds in its context, and that is capped (20
// messages on a phone's profile, tool calls included). The dashboard used to
// show exactly that, so after leaving the chat and coming back only the last
// exchange was there. The same rewrite stamps every kept row with the time of
// the rewrite, and the dashboard then made up times counting back from "now",
// so a message sent at 4:42 read 5:28.
//
// The rules here:
// - the device keeps its own copy of the conversation (KEEP_MESSAGES bubbles),
//   and what the Runtime still has is laid over the end of it (mergeHistory),
//   so the earlier messages are still there to scroll;
// - a message shows the time it was sent: the device's own record of it, or
//   the `[CURRENT DATE & TIME: ...]` stamp the Runtime keeps on the owner's
//   turns. Where neither exists it shows no time rather than a wrong one;
// - a conversation the Runtime has no messages for is empty (a cleared chat
//   stays cleared), and a device copy that does not line up with the Runtime's
//   is not used, unless the Runtime says it trimmed the chat;
// - an owner's message only the device has is never dropped.

export interface HistoryBubble {
  id: string;
  role: "user" | "agent";
  content: string;
  thinking?: string;
  markdown?: boolean;
  local?: boolean;
  toolCall?: { name: string; args?: unknown; output?: string };
  /** ISO time. With `timeUnknown` it only keeps the order and is never shown. */
  timestamp: string;
  /** No record of when this was sent: the bubble shows no time. */
  timeUnknown?: boolean;
}

export interface HistoryRow {
  role: string;
  content: string;
  created_at?: string | null;
}

/** How many bubbles of one conversation the device keeps. */
export const KEEP_MESSAGES = 400;
/** The most text of one conversation the device keeps (characters of JSON). */
export const KEEP_CHARS = 1_500_000;
/** How many messages the chat shows when it opens, and how many each "Show earlier messages" adds. */
export const PAGE = 40;
/** The placeholder kept where a stored time cannot be read (never shown: the bubble is `timeUnknown`). */
export const NO_TIME = "1970-01-01T00:00:00.000Z";
/** How many of the device's bubbles may sit between two rows the Runtime also has. */
export const MAX_SKIP = 40;
/** The same words sent further apart than this are two messages, not one (ten minutes). */
export const SAME_SEND_MS = 10 * 60_000;
/** The version written with the device's copy; copies without it carry made-up times. */
export const STORE_VERSION = 2;

const MODEL_STAMP = /^\s*\[CURRENT DATE & TIME: ([^\]]*)\]\s*/;
const SERVER_STAMP = /^\s*\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [^\]]+\]\s*/;
const STAMP_PARTS = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\s+(\S+))?$/;

/** The message without the Runtime's leading time stamps (they are the model's, not the owner's words). */
export function stripStamps(content: string): string {
  return content.replace(MODEL_STAMP, "").replace(SERVER_STAMP, "");
}

/**
 * When the owner sent a turn, from the Runtime's `[CURRENT DATE & TIME: 2026-12-26 16:42:10 -07:00]`
 * stamp on it. The zone is an offset or UTC; a zone name the browser cannot place is read as this
 * device's own time (the Runtime and the dashboard are on the same phone). Null without a stamp.
 */
export function stampTime(content: string): string | null {
  const m = MODEL_STAMP.exec(content);
  if (!m) return null;
  const p = STAMP_PARTS.exec((m[1] ?? "").trim());
  if (!p) return null;
  const [, y, mo, d, h, mi, s, zone] = p;
  const nums = [y, mo, d, h, mi, s].map((x) => Number(x));
  const z = (zone ?? "").toUpperCase();
  let ms: number;
  const off = /^([+-])(\d{2}):?(\d{2})$/.exec(z);
  if (z === "UTC" || z === "Z" || z === "GMT") {
    ms = Date.UTC(nums[0]!, nums[1]! - 1, nums[2]!, nums[3]!, nums[4]!, nums[5]!);
  } else if (off) {
    const minutes = (Number(off[2]) * 60 + Number(off[3])) * (off[1] === "-" ? -1 : 1);
    ms = Date.UTC(nums[0]!, nums[1]! - 1, nums[2]!, nums[3]!, nums[4]!, nums[5]!) - minutes * 60_000;
  } else {
    ms = new Date(nums[0]!, nums[1]! - 1, nums[2]!, nums[3]!, nums[4]!, nums[5]!).getTime();
  }
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/**
 * The time each stored row was sent, or null where the Runtime has no record. An owner's turn
 * carries its stamp. A row's `created_at` counts only when no other row shares it: the Runtime
 * rewrites the whole conversation after a turn and gives every row the time of that rewrite.
 */
export function sentTimes(rows: ReadonlyArray<HistoryRow>): Array<string | null> {
  const seen = new Map<string, number>();
  for (const r of rows) {
    if (r.created_at) seen.set(r.created_at, (seen.get(r.created_at) ?? 0) + 1);
  }
  return rows.map((r) => {
    if (r.role === "user") {
      const stamped = stampTime(r.content);
      if (stamped) return stamped;
    }
    const at = r.created_at;
    if (!at || (seen.get(at) ?? 0) > 1) return null;
    const ms = Date.parse(at);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  });
}

function keyOf(b: HistoryBubble): string {
  return `${b.role}\n${stripStamps(b.content).trim()}`;
}

/**
 * Whether the Runtime's `theirs` cannot be the device's `mine` although the words are the same:
 * an owner's turn whose send time both sides know, and the times are far apart ("yes" typed on
 * the PC today, "yes" typed on the phone last week).
 */
function sentApart(mine: HistoryBubble, theirs: HistoryBubble): boolean {
  if (theirs.role !== "user" || theirs.timeUnknown || mine.timeUnknown) return false;
  const gap = Math.abs(Date.parse(theirs.timestamp) - Date.parse(mine.timestamp));
  return Number.isFinite(gap) && gap > SAME_SEND_MS;
}

/**
 * The device's bubbles between two rows both sides have, when they must stay: an owner's message
 * the Runtime has no row for (it is still being answered, its turn failed, or the Runtime trimmed
 * it), with the replies around it. Tool activity and error lines alone are not kept, and neither is
 * a message the Runtime has in its own wording, so nothing shows twice.
 */
function unseen(gap: ReadonlyArray<HistoryBubble>, rows: ReadonlyArray<HistoryBubble>): HistoryBubble[] {
  const users = (list: ReadonlyArray<HistoryBubble>) => list.filter((b) => b.role === "user").length;
  return users(gap) > users(rows) ? gap.slice() : [];
}

/**
 * What the chat shows when it opens: the device's copy with what the Runtime still has laid over
 * its end. `server` is the Runtime's conversation (it may have lost its beginning to a trim, and
 * may start with a note or a summary the device never saw); `local` is the device's copy.
 * `trimmed` says the Runtime left its note that earlier turns were dropped.
 *
 * - The Runtime has nothing: nothing shows (a cleared chat stays cleared).
 * - The two do not line up anywhere: the Runtime's is shown as it is, unless it was trimmed.
 *   Then the rows both had are gone (another device carried the chat on), and the Runtime's go
 *   after the device's.
 * - Otherwise: the device's earlier messages, then the Runtime's rows. A row the device also has
 *   keeps the device's time (and its id, so the screen does not jump); the Runtime's wording wins
 *   for the agent's replies, the owner's own typing for theirs. An owner's message that only the
 *   device has stays where it was said.
 */
export function mergeHistory(local: ReadonlyArray<HistoryBubble>, server: ReadonlyArray<HistoryBubble>, trimmed = false): HistoryBubble[] {
  if (server.length === 0) return [];
  if (local.length === 0) return server.slice();
  const localKeys = local.map(keyOf);
  // Built from the newest end; `rows` are the Runtime's since the last pair, not on the device.
  let out: HistoryBubble[] = [];
  let rows: HistoryBubble[] = [];
  let j = local.length - 1;
  let paired = 0;
  for (let i = server.length - 1; i >= 0; i--) {
    const key = keyOf(server[i]!);
    let at = -1;
    let passedOwner = false;
    // Only a little way back: between two rows both sides have there can be a few bubbles the
    // Runtime does not keep (a tool's activity, an error line), never a whole conversation.
    for (let k = j; k >= 0 && k >= j - MAX_SKIP; k--) {
      if (localKeys[k] === key && !(passedOwner && sentApart(local[k]!, server[i]!))) {
        at = k;
        break;
      }
      if (local[k]!.role === "user") passedOwner = true;
    }
    if (at < 0) {
      // A row the device never had (a trim note, a summary, a message from another device).
      rows = [server[i]!, ...rows];
      continue;
    }
    out = [pair(local[at]!, server[i]!), ...unseen(local.slice(at + 1, j + 1), rows), ...rows, ...out];
    rows = [];
    paired += 1;
    j = at - 1;
  }
  if (paired === 0) return trimmed ? [...local, ...server] : server.slice();
  // Rows of the Runtime's left over at the top were never on this device: they go after the
  // device's earlier messages, where a summary of them belongs.
  return [...local.slice(0, j + 1), ...rows, ...out];
}

function pair(mine: HistoryBubble, theirs: HistoryBubble): HistoryBubble {
  // The owner's stamped turn is the firmest record of when it was sent.
  const stamped = theirs.role === "user" && !theirs.timeUnknown;
  const useMine = !stamped && !mine.timeUnknown;
  const merged: HistoryBubble = {
    ...theirs,
    id: mine.id,
    timestamp: useMine ? mine.timestamp : theirs.timestamp,
  };
  if (useMine || stamped) delete merged.timeUnknown;
  else merged.timeUnknown = true;
  if (mine.thinking && !merged.thinking) merged.thinking = mine.thinking;
  if (mine.role === "user" && mine.local) {
    merged.content = mine.content;
    merged.local = true;
  }
  return merged;
}

/**
 * A device copy written before this change carries made-up times: rows read back from the
 * Runtime were given "now minus a second each". Those runs (neighbours exactly 1000 ms apart)
 * lose their times; anything else is the device's own record and stays.
 */
export function dropMadeUpTimes(bubbles: ReadonlyArray<HistoryBubble>): HistoryBubble[] {
  const ms = bubbles.map((b) => Date.parse(b.timestamp));
  const made = bubbles.map(() => false);
  for (let i = 1; i < bubbles.length; i++) {
    if (Number.isFinite(ms[i]) && Number.isFinite(ms[i - 1]) && ms[i]! - ms[i - 1]! === 1000) {
      made[i] = true;
      made[i - 1] = true;
    }
  }
  return bubbles.map((b, i) => {
    // A time that cannot be read is replaced, so nothing later trips over it.
    if (!Number.isFinite(ms[i])) return { ...b, timestamp: NO_TIME, timeUnknown: true };
    return made[i] ? { ...b, timeUnknown: true } : b;
  });
}

/** The device's copy as it is written: the newest KEEP_MESSAGES, fewer when the text is very long. */
export function forStorage<T>(messages: ReadonlyArray<T>, maxChars: number = KEEP_CHARS): T[] {
  let kept = messages.slice(-KEEP_MESSAGES);
  while (kept.length > 1 && JSON.stringify(kept).length > maxChars) {
    kept = kept.slice(Math.ceil(kept.length / 4));
  }
  return kept;
}

/** How many of `total` messages show, given how many times "Show earlier messages" was tapped. */
export function shownCount(total: number, pages: number): number {
  return Math.min(total, PAGE * (Math.max(0, pages) + 1));
}

/** How many earlier messages are still folded away above the ones on screen. */
export function earlierCount(total: number, pages: number): number {
  return total - shownCount(total, pages);
}

/** The words on the control above the first message shown. */
export function earlierLabel(hidden: number): string {
  if (hidden <= 0) return "";
  const next = Math.min(hidden, PAGE);
  return hidden === 1 ? "Show 1 earlier message" : `Show ${next} earlier messages (${hidden} more)`;
}

/**
 * The time under a bubble: the time alone for today ("4:42 PM"), with the day for anything
 * older ("Dec 25, 4:42 PM"), and nothing when the time is not known.
 */
export function timeCaption(iso: string | Date, now: Date, timeUnknown?: boolean, locale?: string): string {
  if (timeUnknown) return "";
  const at = iso instanceof Date ? iso : new Date(iso);
  if (!Number.isFinite(at.getTime())) return "";
  const time = at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  const sameDay = at.getFullYear() === now.getFullYear() && at.getMonth() === now.getMonth() && at.getDate() === now.getDate();
  if (sameDay) return time;
  const sameYear = at.getFullYear() === now.getFullYear();
  const day = at.toLocaleDateString(locale, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
  return `${day}, ${time}`;
}
