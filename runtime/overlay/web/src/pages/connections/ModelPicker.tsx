// The model picker: one list per agent of every model it can think with,
// grouped by where it comes from (modelPicker.logic.ts modelGroups): each
// provider with a saved key (its models from the catalog behind Set up),
// Caelza Plus / Pro (the plan's models, from the relay through the saved key),
// Caelza Free (the relay's own list, OpenRouter's free models and NVIDIA NIM,
// "auto" first) once the owner has said yes to it, and the local model on this
// device. Cael, the guide, gets Plus, Free and this device (sourcesFor).
// Picking one points THAT agent at that provider and model in one step: a key
// brain or Plus through lib/brain.ts giveBrain with no key in the write,
// Caelza Free through lib/freeTier.ts turnOnFree. Nothing is removed by a pick,
// so every saved key stays saved and switching back is one more pick. Nothing
// ever switches by itself (Hailey 2026-12-17): when Plus runs out of credits
// the chat says so and the owner picks here.
import { useEffect, useState } from "react";

import { Button, Card } from "@/components/ui";
import { getCatalogModels } from "@/lib/api";
import { giveBrain } from "@/lib/brain";
import type { ConnectionsState } from "@/lib/connections";
import { localRef } from "@/lib/connections.logic";
import { errorReportsOn } from "@/lib/errorReports";
import { ensureFreeProvider, forgetFreePrevious, freeAccepted, freeRelay, turnOffFree, turnOnFree } from "@/lib/freeTier";
import { FREE_REF, freeOffered, isFree } from "@/lib/freeTier.logic";
import { lastSnapshot } from "@/lib/plus";
import { PLUS_REF, groupTitle, isPlus } from "@/lib/plus.logic";
import { localBrain } from "@/lib/backupBrains.logic";
import {
  GUIDE,
  choiceValue,
  doorFor,
  groupsFor,
  keyGroupTitle,
  labelLine,
  modelGroups,
  modelStaged,
  parseChoice,
  pickPlan,
  sharedWith,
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

/** The local brain each agent goes with: Cael keeps his own local one (`.guide`) when he has it. */
function localFor(agent: string, provider: string | null, refs: ReadonlyArray<string>): string | null {
  if (agent === GUIDE && provider && sourceFor(provider, FREE_REF) === "local") return provider;
  return localBrain(refs) ?? localRef(refs);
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
  const anyOn = (test: (p: string | null) => boolean) => st.agents.some((a) => test(a.provider));
  if (st.plus || anyOn(isPlus)) {
    const snap = lastSnapshot();
    // The plan's models through the saved key (the relay's /v1/models); else the last ones read here.
    inputs.push(
      liveIds(PLUS_REF)
        .catch(() => [] as string[])
        .then((list) => ({
          provider: PLUS_REF,
          source: "plus" as const,
          title: groupTitle(snap?.me),
          ids: list.length > 0 ? list : snap?.me.models.length ? snap.me.models : ["auto"],
          saved: st.models[PLUS_REF] ?? null,
        })),
    );
  }
  if (freeOn || anyOn(isFree)) {
    inputs.push(
      ensureFreeProvider()
        .then(() => liveIds(FREE_REF))
        .catch(() => [] as string[])
        .then((list) => ({
          provider: FREE_REF,
          source: "free" as const,
          title: "Caelza Free",
          ids: list.length > 0 ? list : ["auto"],
          saved: st.models[FREE_REF] ?? null,
        })),
    );
  }
  const locals = new Set<string>();
  for (const a of st.agents) {
    const l = localFor(a.name, a.provider, st.refs);
    if (l) locals.add(l);
  }
  for (const local of locals) {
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
  // Whatever an agent is on now is always there, even a brain none of the above covers.
  for (const a of st.agents) {
    const cur = a.provider;
    if (cur && !st.keys.includes(cur) && cur !== FREE_REF && cur !== PLUS_REF && !locals.has(cur)) {
      const source = sourceFor(cur, FREE_REF) ?? "key";
      inputs.push(Promise.resolve({ provider: cur, source, title: cur, ids: [], saved: st.models[cur] ?? null }));
    }
  }
  return Promise.all(inputs);
}

/** One agent's groups: its sources (Cael's are narrower), its own local brain, and always the brain it is on now. */
function agentGroups(agent: { name: string; provider: string | null }, all: ReadonlyArray<ModelGroup>, st: ConnectionsState, ownerOnFree: boolean): ModelGroup[] {
  const local = localFor(agent.name, agent.provider, st.refs);
  return groupsFor(agent.name, all).filter((g) => {
    if (g.provider === agent.provider) return true;
    if (g.source === "local") return g.provider === local;
    // Cael rides along on Caelza Free only while the owner's agent is on it (freeTier.logic caelMayUseFree).
    if (g.source === "free" && agent.name === GUIDE) return ownerOnFree;
    return true;
  });
}

function agentTitle(name: string, owner: string): string {
  if (name === GUIDE) return "Cael (your guide)";
  if (name === owner) return name === "main" ? "Your agent" : name;
  return name;
}

function AgentModelRow({
  agent,
  groups,
  st,
  busy,
  onPick,
}: {
  agent: { name: string; provider: string | null };
  groups: ModelGroup[];
  st: ConnectionsState;
  busy: boolean;
  onPick: (agent: string, current: string | null, value: string) => Promise<void>;
}) {
  const model = agent.provider ? (st.models[agent.provider] ?? null) : null;
  const nowValue = agent.provider && model ? choiceValue(agent.provider, model) : "";
  const [picked, setPicked] = useState(nowValue);
  useEffect(() => setPicked(nowValue), [nowValue]);
  const choice = parseChoice(picked);
  const plan = choice ? pickPlan(choice, { provider: agent.provider, model }, FREE_REF) : null;
  const total = groups.reduce((n, g) => n + g.options.length, 0);
  const shared = sharedWith(agent.name, agent.provider, st.agents);
  const title = agentTitle(agent.name, st.agent);

  return (
    <div className="mt-3" data-agent-model={agent.name}>
      <label className="block text-sm">
        <span className="cz-kicker">{title}</span>
        {total === 0 ? (
          <p className="text-sm" style={MUTED} data-model-empty>
            No brains yet. Save a key below, or turn on Caelza Free.
          </p>
        ) : (
          // A native list: it scrolls on a phone, shows the groups and needs no keyboard.
          <select
            className="cz-input w-full max-w-full"
            value={picked}
            onChange={(e) => setPicked(e.target.value)}
            data-model-select
            aria-label={`Model for ${title}`}
          >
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
        )}
      </label>
      {shared.length > 0 ? (
        <p className="mt-1 text-xs" style={MUTED} data-model-shared>
          Shares this brain with {shared.map((n) => agentTitle(n, st.agent)).join(", ")}: a new model here is theirs too.
        </p>
      ) : null}
      <div className="mt-1">
        <Button
          variant="primary"
          size="sm"
          disabled={busy || !plan || plan.kind === "same"}
          onClick={() => void onPick(agent.name, agent.provider, picked)}
          data-model-use
        >
          {busy ? "Switching…" : "Use this model"}
        </Button>
      </div>
    </div>
  );
}

export default function ModelPicker({ st, onChanged, freeTick }: { st: ConnectionsState | null; onChanged: () => void; freeTick: number }) {
  const [groups, setGroups] = useState<ModelGroup[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const phone = onPhone();
  const freeOn = freeOffered({ relay: freeRelay(), errorReports: errorReportsOn(), accepted: freeAccepted() });

  useEffect(() => {
    if (!st) return;
    let cancelled = false;
    setGroups(null);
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
  }, [st, freeTick, freeOn, phone]);

  if (!st) return null;
  const ownerOnFree = isFree(st.provider);

  const pick = async (agent: string, current: string | null, value: string) => {
    const choice = parseChoice(value);
    const model = current ? (st.models[current] ?? null) : null;
    const plan = choice ? pickPlan(choice, { provider: current, model }, FREE_REF) : null;
    if (busy || !plan || plan.kind === "same") return;
    setBusy(true);
    setNote(null);
    try {
      if (plan.kind === "free") {
        await turnOnFree(agent, current, plan.model);
      } else {
        const provider = plan.kind === "plus" ? PLUS_REF : plan.provider;
        const source = plan.kind === "plus" ? "plus" : (sourceFor(plan.provider, FREE_REF) ?? "key");
        await giveBrain(agent, doorFor(agent, source), modelStaged(provider, plan.model));
        if (isFree(current)) {
          forgetFreePrevious(agent);
          // Cael rides along on Caelza Free only while the owner is on it.
          if (agent === st.agent) await turnOffFree(GUIDE).catch(() => false);
        }
      }
      setNote({ tone: "ok", text: `Done. ${agentTitle(agent, st.agent)}'s next chat uses it. Your other brains are still saved.` });
      onChanged();
    } catch (e) {
      setNote({ tone: "error", text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const all = groups ?? [];
  return (
    <Card data-model-picker data-groups={groups ? groups.map((g) => g.source).join(" ") : ""}>
      <h2 className="text-base font-semibold text-pc-text">Model</h2>
      <p className="mt-1 text-sm" style={MUTED}>
        Each agent has its own list of every brain it can use: your keys, Caelza Plus, Caelza Free and the one on this device. Switching never deletes a key, and
        nothing switches by itself.
      </p>
      {groups === null ? (
        <p className="mt-2 text-sm" style={MUTED}>
          Looking…
        </p>
      ) : (
        st.agents.map((a) => <AgentModelRow key={a.name} agent={a} groups={agentGroups(a, all, st, ownerOnFree)} st={st} busy={busy} onPick={pick} />)
      )}
      {!freeOn && !isFree(st.provider) ? (
        <p className="mt-2 text-xs" style={MUTED} data-model-free-hint>
          Caelza Free's models show here once you turn on error reports and tick “I understand” on the Caelza Free card.
        </p>
      ) : null}
      {note ? (
        <p className="mt-2 text-sm" role={note.tone === "error" ? "alert" : "status"} style={note.tone === "error" ? { color: "var(--color-status-error)" } : MUTED}>
          {note.text}
        </p>
      ) : null}
    </Card>
  );
}
