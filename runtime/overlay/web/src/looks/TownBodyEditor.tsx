// The agent's body in Ether Hollow, picked from the town's own choices (townMenu.logic.ts): tabs of
// small pictures, each the agent with that one thing changed, and rows of colours.
import { useState } from "react";
import { Shuffle } from "lucide-react";

import { Button } from "@/components/ui";
import { Look } from "./Look";
import type { Look as LookData } from "./looks.logic";
import { readlook, wildlook } from "./town/features.js";
import { TABS, isColor, isMany, isOn, optionsOf, pick, tileShot, title } from "./townMenu.logic";

const MUTED = { color: "var(--pc-text-muted)" } as const;

export default function TownBodyEditor({ look, line, living, onLine }: { look: LookData; line: string; living: boolean; onLine: (line: string) => void }) {
  const [tab, setTab] = useState(0);
  const keys = TABS[tab]![1];
  const dressed = (town: string): LookData => ({ version: 1, parts: look.parts, colors: look.colors, town });
  return (
    <div className="space-y-4" data-town-body>
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs" style={MUTED}>
          The same body it has in Ether Hollow.
        </p>
        <Button variant="ghost" size="sm" onClick={() => onLine(wildlook())} data-town-surprise>
          <Shuffle className="h-4 w-4" />
          Surprise me
        </Button>
      </div>
      <div className="cz-chip-row cz-chip-scroll" role="tablist" aria-label="Parts of the body">
        {TABS.map(([name], i) => (
          <button key={name} type="button" role="tab" aria-selected={tab === i} className={`cz-chip cz-chip-auto${tab === i ? " is-on" : ""}`} onClick={() => setTab(i)}>
            {name}
          </button>
        ))}
      </div>
      {keys.map((key) => (
        <section key={key} className="space-y-2" data-town-feature={key}>
          <div className="cz-kicker">{title(key)}</div>
          {isColor(key) ? (
            <div className="flex flex-wrap gap-2 items-center">
              {optionsOf(key).map((o, i) =>
                o.color ? (
                  <button key={o.name} type="button" className={`cz-swatch${isOn(line, key, i) ? " is-on" : ""}`} style={{ background: o.color }} title={o.name} aria-label={`${title(key)}: ${o.name}`} aria-pressed={isOn(line, key, i)} onClick={() => onLine(pick(line, key, i))} />
                ) : (
                  <button key={o.name} type="button" className={`cz-chip cz-chip-auto${isOn(line, key, i) ? " is-on" : ""}`} aria-pressed={isOn(line, key, i)} onClick={() => onLine(pick(line, key, i))}>
                    {o.name}
                  </button>
                ),
              )}
              <label className="cz-swatch cz-swatch-custom" title="Any color">
                <input type="color" value={shownColor(line, key)} aria-label={`${title(key)}: any color`} onChange={(e) => onLine(pick(line, key, e.target.value.toLowerCase()))} />
              </label>
            </div>
          ) : (
            <div className="cz-look-grid" role="listbox" aria-multiselectable={isMany(key)} aria-label={title(key)}>
              {optionsOf(key).map((o, i) => {
                const on = isOn(line, key, i);
                const shut = o.price > 0 && !living && !on;
                return (
                  <button key={o.name} type="button" role="option" aria-selected={on} disabled={shut} className={`cz-look-cell${on ? " is-selected" : ""}${shut ? " is-locked" : ""}`} title={o.price ? `${o.name}: ${o.price} RC in Ether Hollow` : o.name} onClick={() => onLine(pick(line, key, i))}>
                    <Look look={dressed(isMany(key) && on ? line : pick(line, key, i))} size={72} frame="closed" shot={tileShot(key)} decorative />
                    <span className="cz-look-cell-name">{o.name}</span>
                    {o.price ? <span className="text-xs" style={MUTED}>{o.price} RC</span> : null}
                  </button>
                );
              })}
            </div>
          )}
          {optionsOf(key).some((o) => o.price > 0) ? (
            <p className="text-xs" style={MUTED}>
              {living ? "What shows a price is bought in town first, with the agent's own RC." : "What shows a price is bought in Ether Hollow, once the agent lives there."}
            </p>
          ) : null}
        </section>
      ))}
    </div>
  );
}

function shownColor(line: string, key: string): string {
  const v = readlook(line)?.[key];
  return (typeof v === "string" ? v : optionsOf(key)[v ?? 0]?.color) || "#888888";
}
