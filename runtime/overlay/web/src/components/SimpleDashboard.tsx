// The Dashboard in the Simple layout: the agent's brain in plain words (the
// three kinds of brain, the one it has lit up, a way to change it), a few
// plain numbers, and the layout switch. Uptime, the gateway's port and RAM
// stay in Advanced (the tabs below are still one tap away there).
import { Link } from "react-router-dom";
import { Brain } from "lucide-react";

import { Card } from "@/components/ui";
import { LayoutSwitch } from "@/components/LayoutSwitch";
import { BRAIN_CHOICES, brainKind, brainName } from "@/lib/simple.logic";

export interface SimpleDashboardProps {
  provider?: string | null;
  model?: string | null;
  /** This month's spend in dollars, when it is tracked. */
  spendUsd?: number | null;
}

export function SimpleDashboard({ provider, model, spendUsd }: SimpleDashboardProps) {
  const kind = brainKind(provider);
  const name = brainName(model);
  return (
    <div className="space-y-4" data-simple-dashboard>
      <Card>
        <div className="mb-2 flex items-center gap-2">
          <Brain size={18} className="text-pc-accent" aria-hidden="true" />
          <div className="cz-eyebrow">Brain</div>
        </div>
        <p className="mb-3 text-sm text-pc-text">
          {kind === null
            ? "No brain yet. Pick one below so your agent can think."
            : kind === "local"
              ? `Thinking on this device${name ? ` with ${name}` : ""}. Free and private.`
              : `Thinking in the cloud${name ? ` with ${name}` : ""}, with your own key.`}
        </p>
        <div className="grid gap-2 sm:grid-cols-3" role="list" aria-label="Brains">
          {BRAIN_CHOICES.map((b) => {
            const on = b.kind === kind;
            return (
              <div
                key={b.kind}
                role="listitem"
                data-brain={b.kind}
                aria-current={on ? "true" : undefined}
                className={[
                  "rounded-[var(--radius-md)] border p-3 text-sm",
                  on ? "border-pc-accent bg-pc-accent/10" : "border-pc-border",
                  b.soon ? "opacity-70" : "",
                ].join(" ")}
              >
                <span className="flex items-center justify-between gap-2 font-medium text-pc-text">
                  {b.title}
                  {on ? <span className="text-xs text-pc-accent">yours</span> : b.soon ? <span className="text-xs text-pc-text-faint">soon</span> : null}
                </span>
                <span className="block text-xs text-pc-text-faint">{b.line}</span>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-pc-text-secondary">
          <Link to="/setup" className="text-pc-accent hover:underline">
            Change the brain
          </Link>{" "}
          in Set up. On the phone app, Set up with Cael asks which one you want.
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
