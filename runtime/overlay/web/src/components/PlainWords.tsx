// Small pieces that say an id in words in the Simple layout and leave it as
// it is in Advanced (lib/plainWords.logic.ts has the rules):
//
//   <BrainLine>     under an agent in the list: "Anthropic" or "On this
//                   device", not `anthropic.default`.
//   <ContextMeter>  under the message box: nothing while the chat has room, a
//                   plain line once it is getting long, not the monospace
//                   "Context: 44,847 / 200,000 [bar] 22%".
import type { ReactNode } from "react";

import { brainWords, contextWords, type NameCatalog } from "@/lib/plainWords.logic";
import { useSimple } from "@/lib/simple";
import catalogJson from "@/pages/setup/models.json";

const catalog = catalogJson as unknown as NameCatalog;

/** Where an agent thinks, under its name. `empty` is what to say when it has no brain yet. */
export function BrainLine({ provider, empty }: { provider: string | null | undefined; empty: string }) {
  const simple = useSimple();
  if (!simple) {
    return <span className="block text-xs truncate font-mono text-pc-text-muted">{provider || empty}</span>;
  }
  return (
    <span className="block text-xs truncate text-pc-text-secondary" data-brain-line>
      {brainWords(provider, catalog) || empty}
    </span>
  );
}

/**
 * The chat's context meter. Advanced shows the meter it was given; Simple says
 * it in words, and only once the chat is getting long.
 */
export function ContextMeter({ used, max, children }: { used: number; max: number; children: ReactNode }) {
  const simple = useSimple();
  if (!simple) return <>{children}</>;
  const words = contextWords(used, max);
  if (!words) return null;
  return (
    <div className="px-4 py-1.5 border-b border-pc-border bg-pc-surface text-xs text-pc-text-secondary" role="status" data-context-words>
      {words}
    </div>
  );
}
