// The Dashboard in the Simple layout: the agent's brain in plain words (the
// three kinds of brain, the one it has lit up, a way to change it), a few
// plain numbers, and the layout switch. Uptime, the gateway's port and RAM
// stay in Advanced (the tabs below are still one tap away there).
import { useNavigate } from "react-router-dom";
import { Brain } from "lucide-react";

import { Card } from "@/components/ui";
import { LayoutSwitch } from "@/components/LayoutSwitch";
import { BRAIN_CHOICES, brainKind } from "@/lib/simple.logic";
import { friendlyModel, type NameCatalog } from "@/lib/plainWords.logic";
import catalogJson from "@/pages/setup/models.json";
import { brainCardAction } from "@/lib/brain.logic";
import { shellCanOpenSetup, shellOpenSetup } from "@/lib/brain";

export interface SimpleDashboardProps {
  provider?: string | null;
  model?: string | null;
  /** This month's spend in dollars, when it is tracked. */
  spendUsd?: number | null;
}

const catalog = catalogJson as unknown as NameCatalog;

export function SimpleDashboard({ provider, model, spendUsd }: SimpleDashboardProps) {
  const navigate = useNavigate();
  const kind = brainKind(provider);
  // The model by its name (`Claude Sonnet 5.5`), never its id or the id with its dashes taken out.
  const name = friendlyModel(model, catalog);
  return (
    <div className="space-y-4" data-simple-dashboard>
      <Card>
        <div className="mb-2 flex items-center gap-2">
          <Brain size={18} className="text-pc-accent" aria-hidden="true" />
          <div className="cz-eyebrow">Brain</div>
        </div>
        <p className="mb-3 text-sm text-pc-text">
          {kind === null
            ? "No brain yet. Tap one below so your agent can think."
            : kind === "local"
              ? `Thinking on this device${name ? ` with ${name}` : ""}. No cost, and private.`
              : kind === "plus"
                ? `Thinking in the cloud${name ? ` with ${name}` : ""}, on Caelza Plus.`
                : `Thinking in the cloud${name ? ` with ${name}` : ""}, with your own key.`}
        </p>
        <div className="grid gap-2 sm:grid-cols-3" role="group" aria-label="Brains">
          {BRAIN_CHOICES.map((b) => {
            const on = b.kind === kind;
            // Every card does something but the one not offered yet: on the phone app, its own Set up
            // with Cael at that door; anywhere else, Set up at that door for the agent that is here.
            const action = brainCardAction(b.kind, !!b.soon, shellCanOpenSetup());
            const disabled = action.kind === "none";
            const choose = () => {
              if (action.kind === "shell") {
                if (!shellOpenSetup(action.door)) navigate(`/setup?brain=${action.door}`);
              } else if (action.kind === "web") {
                navigate(action.to);
              }
            };
            return (
              <button
                key={b.kind}
                type="button"
                data-brain={b.kind}
                aria-current={on ? "true" : undefined}
                aria-disabled={disabled ? "true" : undefined}
                disabled={disabled}
                onClick={choose}
                className={[
                  "rounded-[var(--radius-md)] border p-3 text-left text-sm min-h-[52px] w-full",
                  on ? "border-pc-accent bg-pc-accent/10" : "border-pc-border",
                  disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer hover:border-pc-accent",
                ].join(" ")}
              >
                <span className="flex items-center justify-between gap-2 font-medium text-pc-text">
                  {b.title}
                  {on ? <span className="text-xs text-pc-accent">yours</span> : b.soon ? <span className="text-xs text-pc-text-faint">soon</span> : null}
                </span>
                <span className="block text-xs text-pc-text-faint">{b.line}</span>
                {!disabled ? (
                  <span className="mt-1 block text-xs text-pc-accent">{on ? (b.kind === "key" ? "Change key or model" : b.kind === "plus" ? "See credits" : "Set up again") : "Use this"}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-pc-text-secondary">
          Tap a brain to switch. Your agent keeps its name, its look, its memory and your chats.
        </p>
        {typeof spendUsd === "number" && spendUsd > 0 && (
          <p className="mt-2 text-xs text-pc-text-faint">Spent on cloud thinking this month: ${spendUsd.toFixed(2)}</p>
        )}
      </Card>
      <LayoutSwitch />
    </div>
  );
}

export default SimpleDashboard;
