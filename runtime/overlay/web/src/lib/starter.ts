// The starter-set upgrade through the gateway's personality API: each of the agent's files that
// is still word for word an older starter text becomes Caelza's own (lib/starter.logic.ts).
import { getPersonality, putPersonality } from "./identity";
import { STARTER_FILES, upgradedText } from "./starter.logic";

/** The files it rewrote; nothing an owner or an agent wrote is touched, and a file it cannot read is skipped. */
export async function upgradeStarterFiles(alias: string): Promise<string[]> {
  const written: string[] = [];
  for (const file of STARTER_FILES) {
    const current = await getPersonality(alias, file).catch(() => null);
    if (!current?.exists) continue;
    const next = upgradedText(file, current.content, alias);
    if (next === null) continue;
    try {
      await putPersonality(alias, file, next);
      written.push(file);
    } catch {
      // The next visit tries again.
    }
  }
  return written;
}

const SESSION_KEY = "caelza.starter-upgraded.";

/** Once per visit per agent (Home polls every 15 s). */
export function upgradeStarterFilesOnce(alias: string): void {
  try {
    if (window.sessionStorage.getItem(SESSION_KEY + alias) === "1") return;
    window.sessionStorage.setItem(SESSION_KEY + alias, "1");
  } catch {
    /* private mode: at most once per Home mount anyway */
  }
  void upgradeStarterFiles(alias).catch(() => undefined);
}
