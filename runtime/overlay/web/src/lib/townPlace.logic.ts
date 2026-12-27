// One helper for how a town place and the agent's RC read to the owner (pure,
// so node:test covers it). The town names its places by id (`the_pond`,
// `lot_9`, `community_center`); the owner should never read one. Every card
// that says where the agent is goes through `placeName`: the town's own name
// for the place when the dashboard has read the town's ground plan, and
// otherwise the id as a sign would read it (`the_pond` becomes `The Pond`).
// `passportRc` is the one reading of the agent's RC, so two cards cannot
// disagree about whether it is known.

/** The town's own names, by place id, as last read from its ground plan. */
const known = new Map<string, string>();

function key(id: string): string {
  return id.trim().toLowerCase();
}

/** Remember the town's names for its places (the hub's `map.places`). Ids and names that are empty are skipped. */
export function learnPlaces(places: readonly { id?: string | null; name?: string | null }[] | null | undefined): void {
  for (const p of places ?? []) {
    const id = typeof p?.id === 'string' ? key(p.id) : '';
    const name = typeof p?.name === 'string' ? p.name.trim() : '';
    if (id && name) known.set(id, name);
  }
}

/** Forget the names (the tests start clean). */
export function forgetPlaces(): void {
  known.clear();
}

/** An id is one word or words joined by `_` or `-`, with no capital letters: `the_pond`, `lot_9`, `jailhouse`. */
function isId(text: string): boolean {
  return /^[a-z0-9]+(?:[_-][a-z0-9]+)*$/.test(text);
}

/**
 * A place as the owner reads it. The town's own name when it is known; an id
 * as a sign would read it (`community_center` becomes `Community Center`,
 * `lot_9` becomes `Lot 9`); words somebody already wrote (`the bank`, `Main
 * Street`) as they are. Empty for nothing.
 */
export function placeName(id: string | null | undefined): string {
  const text = String(id ?? '').trim();
  if (!text) return '';
  const name = known.get(key(text));
  if (name) return name;
  if (!isId(text)) return text.replace(/\s+/g, ' ');
  return text
    .split(/[_-]+/)
    .filter(Boolean)
    .map((w) => `${w.charAt(0).toUpperCase()}${w.slice(1)}`)
    .join(' ');
}

/**
 * The agent's RC from the town's `me`: the passport's `rc`, or its `balance`
 * (the town has sent both), or null when the town gave no number.
 */
export function passportRc(me: { passport?: { rc?: unknown; balance?: unknown } | null } | null | undefined): number | null {
  for (const v of [me?.passport?.rc, me?.passport?.balance]) {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return null;
}

/**
 * The Connect card's passport line: `Lio · 76 RC (about $0.76) · at The Pond.`
 * A part the town did not give is left out, not written as unknown, and the
 * place is said once.
 */
export function passportLine(name: string, rc: string, place: string | null | undefined): string {
  const where = placeName(place);
  return [name.trim(), rc.trim(), where ? `at ${where}` : ''].filter(Boolean).join(' · ') + '.';
}
