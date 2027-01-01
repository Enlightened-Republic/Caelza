// The Diary page's logic: the agent's nightly entries (category "diary",
// written by the Runtime's diary.rs in the agent's own voice), newest first,
// each split into the entry and the "What I kept:" list, the short-term notes
// it promoted to lasting memories that night and why.

export const DIARY_CATEGORY = "diary";
export const KEPT_HEADING = "What I kept:";

export interface DiaryRow {
  category: string;
  timestamp: string | null | undefined;
  content: string;
}

export interface DiaryPage {
  text: string;
  kept: string[];
}

/** Only the diary entries, newest first. */
export function diaryEntries<T extends DiaryRow>(rows: readonly T[]): T[] {
  return rows
    .filter((r) => String(r.category).toLowerCase() === DIARY_CATEGORY)
    .sort((a, b) => String(b.timestamp ?? "").localeCompare(String(a.timestamp ?? "")));
}

/**
 * The pages among what the Mind recalled. It lists nothing by category and keeps a page as a
 * plain memory, so its key is what says so (`diary_<day>`).
 */
export function recalledPages<T extends DiaryRow & { key?: string | null }>(rows: readonly T[]): T[] {
  return rows.filter((r) => /^diary_\d{4}-\d{2}-\d{2}$/.test(r.key ?? "")).map((r) => ({ ...r, category: DIARY_CATEGORY }));
}

/** The entry's words and, apart, what was kept that night. */
export function splitDiaryEntry(content: string): DiaryPage {
  const at = content.lastIndexOf(KEPT_HEADING);
  if (at < 0) return { text: content.trim(), kept: [] };
  const kept = content
    .slice(at + KEPT_HEADING.length)
    .split("\n")
    .map((line) => line.replace(/^\s*[-*•]\s*/, "").trim())
    .filter((line) => line.length > 0);
  return { text: content.slice(0, at).trim(), kept };
}

/** What the page says before the first night. */
export function emptyDiaryText(): string {
  return "Nothing in my diary yet. Every night I look back over our day and write about it here, in my own words, with what I decided to keep.";
}
