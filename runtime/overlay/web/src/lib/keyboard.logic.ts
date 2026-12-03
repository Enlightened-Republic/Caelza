// Caelza: the pure parts of lib/keyboard.ts and of the key box's echo (tested in keyboard.logic.test.ts).

const TYPED_INPUTS = new Set(['', 'text', 'password', 'email', 'url', 'search', 'tel', 'number']);

/** A box the keyboard types into: a textarea, or an input that takes text. */
export function isTextEntry(tagName: string, type: string): boolean {
  const tag = tagName.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  return tag === 'INPUT' && TYPED_INPUTS.has(type.toLowerCase());
}

/**
 * What the key box holds, said without showing it: a pasted key is hidden as
 * dots, so the owner sees that it went in, how long it is and its last four
 * characters (what a provider's own key page shows), never the rest.
 */
export function keyEcho(key: string): string | null {
  const k = key.trim();
  if (k === '') return null;
  const tail = k.length >= 12 ? `, ending in ${k.slice(-4)}` : '';
  return `Key in: ${k.length} characters${tail}.`;
}

/**
 * The key box's label: the daemon's own label when it is words, else the
 * plain one (a field name such as `api_key` showed as "API_KEY").
 */
export function keyLabel(label: string | null | undefined, fallback: string): string {
  const l = (label ?? '').trim();
  const fieldName = /^[a-z0-9]+(?:[_-][a-z0-9]+)+$/i.test(l);
  if (l === '' || fieldName) return fallback;
  return l;
}
