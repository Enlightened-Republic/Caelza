// A model's thinking never reaches the owner. A small model on the phone can
// still write `<think>...</think>`, or only the closing `</think>` (its chat
// template opened the block for it), before the answer. What the owner reads
// is the answer: a closed block goes, everything before a lone `</think>` goes,
// and an unclosed `<think>` hides the rest until it closes (while a reply
// streams, the thinking is never shown half-written).
//
// Used by Cael's panel (guide/guide.logic.ts) and the agent chat
// (web/src/pages/AgentChat.tsx, patch 0053). `node --experimental-strip-types
// --test` runs think.logic.test.ts, so this file stays plain TypeScript with
// no imports.

const OPEN = /<think\b[^>]*>/i;
const CLOSE = /<\/think\s*>/i;

/** The words the owner should see, without any thinking. */
export function stripThink(text: string | null | undefined): string {
  let s = text ?? "";
  if (!/think/i.test(s)) return s;
  // Everything up to the last lone closing tag (one with no opening tag before it) was thinking.
  for (;;) {
    const close = CLOSE.exec(s);
    if (!close) break;
    const open = OPEN.exec(s);
    if (open && open.index < close.index) {
      // A whole block: drop it, keep what came before and after.
      s = s.slice(0, open.index) + s.slice(close.index + close[0].length);
    } else {
      // A lone `</think>`: what came before it was the thinking.
      s = s.slice(close.index + close[0].length);
    }
  }
  // An opening tag with no close yet: the rest is thinking still being written.
  const open = OPEN.exec(s);
  if (open) s = s.slice(0, open.index);
  return s.replace(/^\s+/, "");
}
