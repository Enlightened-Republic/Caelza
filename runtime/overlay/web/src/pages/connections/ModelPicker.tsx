// The model picker: ONE list of every model the agent can think with, grouped
// by where it comes from (modelPicker.logic.ts modelGroups): each provider with
// a saved key (its models from the catalog behind Set up), Caelza Free (the
// relay's own list, OpenRouter's free models and NVIDIA NIM, "auto" first) once
// the owner has said yes to it, and the local model on this device. Picking one
// points the agent at that provider and model in one step: a key brain through
// lib/brain.ts giveBrain with no key in the write, Caelza Free through
// lib/freeTier.ts turnOnFree. Nothing is removed by a pick, so every saved key
// stays saved and switching back is one more pick.
import { useEffect, useState } from "react";

import { Button, Card } from "@/components/ui";
import { getCatalogModels } from "@/lib/api";
import { giveBrain } from "@/lib/brain";
import type { ConnectionsState } from "@/lib/connections";
import { localRef } from "@/lib/connections.logic";
import { errorReportsOn } from "@/lib/errorReports";
import { ensureFreeProvider, forgetFreePrevious, freeAccepted, freeRelay, turnOffFree, turnOnFree } from "@/lib/freeTier";
import { FREE_REF, freeOffered, isFree } from "@/lib/freeTier.logic";
import {
  choiceValue,
  keyGroupTitle,
  labelLine,
  modelGroups,
  modelStaged,
  parseChoice,
  pickPlan,
  sourceFor,
  type GroupInput,
  type ModelGroup,
} from "@/lib/modelPicker.logic";
import { providerById, type Catalog } from "../setup/setup.logic";
import catalogJson from "../setup/models.json";

const catalog = catalogJson as unknown as Catalog;
const MUTED = { color: "var(--pc-text-muted)" } as const;

function onPhone(): boolean {
  return typeof window !== "undefined" && typeof (window as unknown as { caelzaShell?: unknown }).caelzaShell === "object";
}

function splitRef(ref: string): [string, string] {
  const dot = ref.indexOf(".");
  return [ref.slice(0, dot), ref.slice(dot + 1)];
}

async function liveIds(ref: string): Promise<string[]> {
  const [kind, alias] = splitRef(ref);
  const r = await getCatalogModels(kind, alias);
  return (r.models ?? []).filter((m): m is string => typeof m === "string");
}

/** Every group's raw list. A list that can't be read falls back to the model saved there, so a brain never disappears from the picker. */
async function readGroups(st: ConnectionsState, phone: boolean, freeOn: boolean): Promise<GroupInput[]> {
  const inputs: Promise<GroupInput>[] = [];
  for (const ref of st.keys) {
    const [kind] = splitRef(ref);
    const known = providerById(catalog, kind);
    const ids = known ? known.models.map((m) => m.id) : [];
    inputs.push(
      (ids.length > 0 ? Promise.resolve(ids) : liveIds(ref).catch(() => [] as string[])).then((list) => ({
        provider: ref,
        source: "key" as const,
        title: keyGroupTitle(ref, known?.label),
        ids: list,
        saved: st.models[ref] ?? null,
      })),
    );
  }
  if (freeOn || isFree(st.provider)) {
    inputs.push(
      ensureFreeProvider()
        .then(() => liveIds(FREE_REF))
        .catch(() => [] as string[])
        .then((list) => ({
          provider: FREE_REF,
          source: "free" as const,
          title: "Caelza Free",
          ids: list.length > 0 ? list : ["auto"],
          saved: isFree(st.provider) ? st.model : null,
        })),
    );
  }
  const local = localRef(st.refs);
  if (local) {
    inputs.push(
      liveIds(local)
        .catch(() => [] as string[])
        .then((list) => ({
          provider: local,
          source: "local" as const,
          title: phone ? "On this phone" : "On this computer",
          ids: list,
          saved: st.models[local] ?? null,
        })),
    );
  }
  // Whatever the agent is on now is always there, even a brain none of the above covers.
  const cur = st.provider;
  if (cur && !st.keys.includes(cur) && cur !== FREE_REF && cur !== local) {
    const source = sourceFor(cur, FREE_REF) ?? "key";
    inputs.push(Promise.resolve({ provider: cur, source, title: cur, ids: [], saved: st.model }));
  }
  return Promise.all(inputs);
}

export default function ModelPicker({ st, onChanged, freeTick }: { st: ConnectionsState | null; onChanged: () => void; freeTick: number }) {
  const [groups, setGroups] = useState<ModelGroup[] | null>(null);
  const [picked, setPicked] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const phone = onPhone();
  const freeOn = freeOffered({ relay: freeRelay(), errorReports: errorReportsOn(), accepted: freeAccepted() });
  const nowValue = st?.provider && st.model ? choiceValue(st.provider, st.model) : "";

  useEffect(() => {
    if (!st) return;
    let cancelled = false;
    setGroups(null);
    setPicked(nowValue);
    readGroups(st, phone, freeOn)
      .then((inputs) => {
        if (!cancelled) setGroups(modelGroups(inputs, phone));
      })
      .catch(() => {
        if (!cancelled) setGroups([]);
      });
    return () => {
      cancelled = true;
    };
    // st changes on every read; freeTick when the Caelza Free card's yes changes.
  }, [st, freeTick, freeOn, phone, nowValue]);

  if (!st) return null;

  const choice = parseChoice(picked);
  const plan = choice ? pickPlan(choice, { provider: st.provider, model: st.model }, FREE_REF) : null;

  const choose = async () => {
    if (busy || !plan || plan.kind === "same") return;
    setBusy(true);
    setNote(null);
    try {
      if (plan.kind === "free") {
        await turnOnFree(st.agent, st.provider, plan.model);
      } else {
        const wasFree = isFree(st.provider);
        await giveBrain(st.agent, plan.door, modelStaged(plan.provider, plan.model));
        if (wasFree) {
          forgetFreePrevious(st.agent);
          // Cael rides along on Caelza Free only while the owner is on it.
          await turnOffFree("cael").catch(() => false);
        }
      }
      setNote({ tone: "ok", text: "Done. The next chat uses it. Your other brains are still saved." });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const total = (groups ?? []).reduce((n, g) => n + g.options.length, 0);

  return (
    <Card data-model-picker data-groups={groups ? groups.map((g) => g.source).join(" ") : ""}>
      <h2 className="text-base font-semibold text-pc-text">Model</h2>
      <p className="mt-1 text-sm" style={MUTED}>
        Every brain your agent can use, in one list: your keys, Caelza Free and the one on this device. Switching never deletes a key.
      </p>
      {groups === null ? (
        <p className="mt-2 text-sm" style={MUTED}>
          Looking…
        </p>
      ) : total === 0 ? (
        <p className="mt-2 text-sm" style={MUTED} data-model-empty>
          No brains yet. Save a key above, or turn on Caelza Free.
        </p>
      ) : (
        <label className="mt-2 block text-sm">
          <span className="cz-kicker">Choose a model</span>
          {/* A native list: it scrolls on a phone, shows the groups and needs no keyboard. */}
          <select className="cz-input w-full max-w-full" value={picked} onChange={(e) => setPicked(e.target.value)} data-model-select>
            {nowValue === "" ? (
              <option value="" disabled>
                Pick one
              </option>
            ) : null}
            {groups.map((g) => (
              <optgroup key={g.provider} label={g.title} data-group={g.source}>
                {g.options.map((o) => {
                  const value = choiceValue(g.provider, o.id);
                  const tags = [o.via, g.source === "free" ? labelLine(o.labels.filter((l) => l !== "free")) : labelLine(o.labels)].filter((t) => t);
                  return (
                    <option key={value} value={value}>
                      {o.name}
                      {tags.length ? ` · ${tags.join(" · ")}` : ""}
                      {value === nowValue ? " (now)" : ""}
                    </option>
                  );
                })}
              </optgroup>
            ))}
          </select>
        </label>
      )}
      {!freeOn && !isFree(st.provider) ? (
        <p className="mt-1 text-xs" style={MUTED} data-model-free-hint>
          Caelza Free's models show here once you turn on error reports and tick “I understand” on the Caelza Free card.
        </p>
      ) : null}
      <div className="mt-2">
        <Button variant="primary" size="md" disabled={busy || !plan || plan.kind === "same"} onClick={() => void choose()} data-model-use>
          {busy ? "Switching…" : "Use this model"}
        </Button>
      </div>
      {note ? (
        <p className="mt-1 text-sm" role={note.tone === "error" ? "alert" : "status"} style={note.tone === "error" ? { color: "var(--color-status-error)" } : MUTED}>
          {note.text}
        </p>
      ) : null}
    </Card>
  );
}
