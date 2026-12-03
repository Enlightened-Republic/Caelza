// The help pages Cael reads are not anybody's memories.
//
// scripts/cael_corpus.py (and the app's CaelCorpus on a phone) loads the
// bundled docs into the guide's memory at first run: category `core`, keys
// `docs/<page>#<n>` (KEY_PREFIX there). They stay in the Runtime, where Cael
// recalls them when he answers, but they are the book on his shelf, not
// something that happened. The dashboard's memory list, its counts and its
// Delete buttons only ever see lived memories: getMemory (lib/api.ts) drops
// these rows as it reads, which also fixes installs seeded before this.
//
// `node --experimental-strip-types --test` runs guideDocs.logic.test.ts, so
// this file stays plain TypeScript with no imports.

/** The corpus's key prefix (scripts/cael_corpus.py KEY_PREFIX). */
export const GUIDE_DOC_PREFIX = "docs/";

/** The corpus's category (scripts/cael_corpus.py CATEGORY). */
export const GUIDE_DOC_CATEGORY = "core";

export interface MemoryRowSlice {
  key: string;
  category?: string | null;
}

/** A bundled help page chunk, not something the agent lived. */
export function isGuideDoc(row: MemoryRowSlice): boolean {
  const category = (row.category ?? "").trim().toLowerCase();
  return category === GUIDE_DOC_CATEGORY && typeof row.key === "string" && row.key.startsWith(GUIDE_DOC_PREFIX);
}

/** Only what the agents lived: the rows the memory list, the counts and Delete see. */
export function livedMemories<T extends MemoryRowSlice>(rows: ReadonlyArray<T>): T[] {
  return rows.filter((r) => !isGuideDoc(r));
}
