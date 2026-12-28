// The agent's diary pages, newest first, from whichever memory it has.
import { getMemory } from "./api";
import { DIARY_CATEGORY, diaryEntries, recalledPages } from "./diary.logic";
import type { MemoryEntry } from "@/types/api";

export async function getDiary(agent: string): Promise<MemoryEntry[]> {
  const listed = diaryEntries(await getMemory(undefined, DIARY_CATEGORY, agent));
  if (listed.length > 0) return listed;
  return diaryEntries(recalledPages(await getMemory(DIARY_CATEGORY, undefined, agent)));
}
