// Backup brains: the reads and writes (the rules are in backupBrains.logic.ts).
// The list is the Runtime's own `fallback` on the brain the agent is on; a
// change is one config write and a reload, like the model picker's.
import { getProp, listProps, patchConfig, reloadDaemon } from "@/lib/api";
import { stringArray } from "@/pages/connect/connect.logic";
import { freeAccepted, freeRelay } from "@/lib/freeTier";
import { errorReportsOn } from "@/lib/errorReports";
import { chainOps, pruneOps, type Op } from "@/lib/backupBrains.logic";
import { providerRefs } from "@/lib/connections.logic";

/** The backup list saved on `ref` (empty when there is none). */
export async function readChain(ref: string): Promise<string[]> {
  return getProp(`providers.models.${ref}.fallback`)
    .then((p) => stringArray(p.value))
    .catch(() => [] as string[]);
}

/** Caelza Free counts as a backup only once the owner has it on for this device. */
export function freeOn(refs: ReadonlyArray<string>, freeRef: string): boolean {
  return refs.includes(freeRef) && freeRelay() !== null && freeAccepted() && errorReportsOn();
}

async function write(ops: Op[]): Promise<void> {
  if (ops.length === 0) return;
  // The config API takes JSON-pointer paths (connect.logic serverOps writes the same way).
  await patchConfig(ops as Parameters<typeof patchConfig>[0]);
  await reloadDaemon().catch(() => undefined);
}

/** Save `primary`'s backup list. */
export async function saveChain(primary: string, chain: ReadonlyArray<string>, hadOne: boolean): Promise<void> {
  await write(chainOps(primary, chain, hadOne));
}

/** Take `gone` out of every brain's backup list (before its key is removed). */
export async function pruneBrain(gone: string): Promise<void> {
  const r = await listProps("providers.models").catch(() => null);
  // Every brain's list, asked for one by one: a listing may leave a list's value out.
  const lists: Record<string, string[]> = {};
  for (const ref of providerRefs((r?.entries ?? []).map((e) => e.path))) lists[ref] = await readChain(ref);
  const ops = pruneOps(gone, lists);
  if (ops.length) await patchConfig(ops as Parameters<typeof patchConfig>[0]);
}
