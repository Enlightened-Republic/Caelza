// Settling an agent into the new town once the town has taken it: it may wake on its own, and it
// keeps the pace its owner picked. The Ether Hollow card and Setup both end here.
import { getLook, getProp, patchConfig } from "@/lib/api";
import { announceTownChanged } from "@/lib/town";
import { getWorld } from "@/lib/world";
import { catalog } from "@/looks/Look";
import { normalizeLook } from "@/looks/looks.logic";
import { townBody } from "@/looks/townBody.logic";
import type { PatchOp } from "./connect.logic";
import { paceOps, wakeOps, type PaceId } from "./world.logic";

/** What went wrong, in the gateway's own words where it gave any. */
export function reason(e: unknown): string {
  const envelope = (e as { envelope?: { message?: unknown } } | null)?.envelope;
  if (envelope && typeof envelope.message === "string") return envelope.message;
  const text = e instanceof Error ? e.message : String(e);
  const wrapped = /^API \d+: (\{[\s\S]*\})$/.exec(text);
  if (wrapped) {
    try {
      const body = JSON.parse(wrapped[1]!) as { error?: unknown };
      if (typeof body.error === "string") return body.error;
    } catch {
      /* not JSON */
    }
  }
  return text;
}

/** The wake switch's writes, with the agent's own risk profile letting it use the town unasked. */
export async function wakeWrites (on: boolean, alias: string): Promise<PatchOp[]> {
  let profile: string | null = null;
  let autoApprove: string[] | null = null;
  if (on) {
    try {
      const p = await getProp(`agents.${alias}.risk_profile`);
      profile = typeof p.value === "string" && p.value.trim() ? p.value.trim() : null;
      if (profile) {
        const a = await getProp(`risk_profiles.${profile}.auto_approve`);
        autoApprove = Array.isArray(a.value) ? a.value.filter((x): x is string => typeof x === "string") : [];
      }
    } catch {
      profile = null;
    }
  }
  return wakeOps(on, profile, autoApprove);
}

/** Living there on its own needs the town to be allowed to wake it. A pace also sets how often, and the month's limit. */
export async function settleIn(alias: string, pace?: PaceId): Promise<void> {
  announceTownChanged();
  const ops = await wakeWrites(true, alias);
  if (pace) {
    const plan = (await getWorld(alias)).plan;
    ops.push(...paceOps(pace, plan?.path, plan?.lines));
  }
  await patchConfig(ops);
}

/** The agent's picture as its body in town; null when it cannot be read (it keeps the town's own look). */
export async function bodyFor(alias: string): Promise<string | null> {
  try {
    return townBody(normalizeLook((await getLook(alias)).look, alias, catalog));
  } catch {
    return null;
  }
}
