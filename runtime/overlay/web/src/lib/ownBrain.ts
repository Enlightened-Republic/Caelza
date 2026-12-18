// Every agent its own model (rules in ownBrain.logic.ts): the Runtime makes,
// refreshes and tidies an agent's own copy of a brain (POST /api/caelza/brains,
// api_caelza_brains.rs), so the key is copied inside the Runtime and never comes
// back to the page. pointAgent is the one way a pick moves an agent.
import { apiFetch } from "@/lib/api";
import { giveBrain, type BrainResult } from "@/lib/brain";
import type { BrainDoor } from "@/lib/brain.logic";
import { modelStaged } from "@/lib/modelPicker.logic";
import { targetFor, type AgentOn } from "@/lib/ownBrain.logic";

/** Make (or refresh) `agent`'s own copy of `base` with `model`; its ref. */
export async function ownCopy(base: string, agent: string, model: string): Promise<string> {
  const r = await apiFetch<{ provider?: string }>("/api/caelza/brains", {
    method: "POST",
    body: JSON.stringify({ op: "own", base, agent, model }),
  });
  if (typeof r.provider !== "string" || r.provider === "") throw new Error("Caelza couldn't give this agent its own copy of that brain. Restart Caelza and try again.");
  return r.provider;
}

/** After `base`'s key (or relay) changed: every copy of it takes the new one. */
export async function syncCopies(base: string): Promise<void> {
  await apiFetch("/api/caelza/brains", { method: "POST", body: JSON.stringify({ op: "sync", base }) });
}

/** Copies no agent is on any more (it picked another brain, or was deleted) go, key and all. Never throws. */
export async function tidyCopies(): Promise<void> {
  await apiFetch("/api/caelza/brains", { method: "POST", body: JSON.stringify({ op: "tidy" }) }).catch(() => undefined);
}

/**
 * Point `agent` at `model` on `base`: the brain itself, or the agent's own copy
 * of it when another agent is there with a different model (targetFor). Then
 * whatever copy it left behind is tidied away.
 */
export async function pointAgent(
  agent: string,
  base: string,
  model: string,
  door: BrainDoor,
  st: { agents: ReadonlyArray<AgentOn>; models: Readonly<Record<string, string | null | undefined>> },
): Promise<BrainResult> {
  const target = targetFor(agent, base, model, st.agents, st.models);
  if (target !== base) await ownCopy(base, agent, model);
  const result = await giveBrain(agent, door, modelStaged(target, model));
  await tidyCopies();
  return result;
}
