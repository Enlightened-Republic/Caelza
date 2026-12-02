// Simple or Advanced (lib/simple.logic.ts): the switch, in the gear's
// Appearance tab and on the Dashboard, with Cael's line about what changes.
import { t } from "@/lib/i18n";
import { setLayoutMode, useLayoutMode, type LayoutMode } from "@/lib/simple";

const CHOICES: ReadonlyArray<{ mode: LayoutMode; label: string; line: string }> = [
  { mode: "simple", label: "Simple", line: "Seven places in plain words. Start here." },
  { mode: "advanced", label: "Advanced", line: "Every page and setting, for people who like the details." },
];

export function LayoutSwitch({ compact = false }: { compact?: boolean }) {
  const mode = useLayoutMode();
  return (
    <section className={compact ? "space-y-2" : "cz-bubble space-y-3"} aria-label="Layout" data-layout-switch>
      {!compact && <div className="cz-kicker cz-kicker-violet">{t("setup.cael_says")}</div>}
      <p className={compact ? "text-xs text-pc-text-secondary" : "cz-bubble-text"}>
        {mode === "simple"
          ? "You're on the Simple layout: just the places you need. Like the details? Switch to Advanced any time, and back."
          : "You're on the Advanced layout: every page there is. Simple shows just seven places, in plain words."}
      </p>
      <div role="radiogroup" aria-label="Layout" className="grid grid-cols-2 gap-2">
        {CHOICES.map((c) => {
          const on = c.mode === mode;
          return (
            <button
              key={c.mode}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setLayoutMode(c.mode)}
              data-layout={c.mode}
              className={[
                "rounded-[var(--radius-md)] border p-3 text-left text-sm transition-colors",
                on ? "border-pc-accent bg-pc-accent/10 text-pc-text" : "border-pc-border text-pc-text-secondary hover:border-pc-accent/50",
              ].join(" ")}
            >
              <span className="block font-medium">{c.label}</span>
              <span className="block text-xs text-pc-text-faint">{c.line}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export default LayoutSwitch;
