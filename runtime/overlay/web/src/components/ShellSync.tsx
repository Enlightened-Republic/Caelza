// Tells the Android app's status strip the layout, the owner's agent's name
// and its pronoun, so in Simple it can say "🟢 Lio is awake · ... [Let them]"
// instead of Runtime / port / Shizuku. Renders nothing; outside the app
// (a browser on a PC) there is no window.caelzaShell and it does nothing.
import { useEffect, useState } from "react";

import { getMapKeys } from "@/lib/api";
import { useAgentName } from "@/lib/agentName";
import { getIdentity } from "@/lib/identity";
import { objectPronoun } from "@/lib/simple.logic";
import { tellShell, useLayoutMode } from "@/lib/simple";
import { existingAgent } from "@/pages/setup/meet.logic";

export function ShellSync() {
  const mode = useLayoutMode();
  const [mine, setMine] = useState<string | null>(null);
  const [pronoun, setPronoun] = useState<"him" | "her" | "them">("them");
  const hasShell = typeof window !== "undefined" && !!(window as unknown as { caelzaShell?: unknown }).caelzaShell;

  useEffect(() => {
    if (!hasShell) return;
    let cancelled = false;
    getMapKeys("agents")
      .then(({ keys }) => {
        if (!cancelled) setMine(existingAgent(keys));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [hasShell]);

  // Until the agent has a name, useAgentName answers with its alias ("main"); the
  // strip then says "Your agent" (SimpleStrip.line on an empty name), never the alias.
  const named = useAgentName(mine ?? "");
  const name = named && named !== mine ? named : "";

  useEffect(() => {
    if (!mine) return;
    let cancelled = false;
    getIdentity(mine)
      .then((f) => {
        if (!cancelled) setPronoun(objectPronoun(f.content));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [mine, name]);

  useEffect(() => {
    if (!hasShell) return;
    tellShell(mode, name, pronoun);
  }, [hasShell, mode, name, pronoun]);

  return null;
}

export default ShellSync;
