// One place the dashboard asks what an agent is called: a small cache over the
// identity file, a hook for pages, and a text component for lists. The rules
// (a known name stays while it is asked for again; a failed read changes
// nothing; never the raw alias `main`) are lib/agentName.logic.ts.
import { useEffect, useState } from "react";

import { getIdentity } from "./identity";
import { parseName } from "./identity.logic";
import { createNameCache } from "./agentName.logic";

const cache = createNameCache((alias) => getIdentity(alias).then((f) => parseName(f.content) ?? null));

// When Cael, the guide, replies, a name may have just changed (he gives the
// owner's agent its name when they meet): ask the files again. The names on
// screen stay until the files answer; forgetting them first relabelled the
// other chat tab "main" while Cael was answering. Only on a real window: a
// node test renders the chat with a stub that has no listeners.
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("caelza-agent-reply", (e: Event) => {
    const detail = (e as CustomEvent<{ alias?: string }>).detail;
    if (detail?.alias !== "cael") return;
    void cache.refreshAll();
  });
}

/** After a rename: every page shows the new name at once. */
export function rememberAgentName(alias: string, name: string): void {
  cache.remember(alias, name);
}

export function forgetAgentName(alias: string): void {
  cache.forget(alias);
}

export function loadAgentName(alias: string): Promise<string> {
  return cache.load(alias);
}

/** The agent's name; until the file has answered, "Your agent" (or the alias of one the owner added); "" for no agent (""). */
export function useAgentName(alias: string): string {
  const [, tick] = useState(0);
  useEffect(() => {
    const ask = () => {
      if (alias && !cache.has(alias)) void cache.load(alias);
    };
    const stop = cache.subscribe(() => {
      tick((n) => n + 1);
      // A name that was dropped (an agent removed and added again) is asked for again.
      ask();
    });
    ask();
    return stop;
  }, [alias]);
  if (!alias) return "";
  return cache.get(alias);
}

/** Every alias's name at once, for a <select> whose options must be plain text. */
export function useAgentNames(aliases: ReadonlyArray<string>): Record<string, string> {
  const [, tick] = useState(0);
  const key = aliases.join("\n");
  useEffect(() => {
    const ask = () => {
      for (const a of aliases) if (a && !cache.has(a)) void cache.load(a);
    };
    const stop = cache.subscribe(() => {
      tick((n) => n + 1);
      ask();
    });
    ask();
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const out: Record<string, string> = {};
  for (const a of aliases) out[a] = cache.get(a);
  return out;
}

/** For lists, where a hook cannot go in the map. */
export function AgentNameText({ alias }: { alias: string }) {
  return <>{useAgentName(alias)}</>;
}
