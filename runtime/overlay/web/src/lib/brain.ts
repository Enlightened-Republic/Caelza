// Caelza: give the agent that is already here a new brain (lib/brain.logic.ts
// says what is written and why the full wizard could not do it). The provider
// is made, its model and key written, the agent pointed at it, the Runtime
// reloaded so the next chat uses it, and the agent read back to be sure.
import { createMapKey, getMapKeys, getProp, patchConfig, reloadDaemon } from "@/lib/api";
import { brainOps, brainTook, profileOps, providerRef, type BrainDoor, type StagedBrain } from "@/lib/brain.logic";

export interface BrainResult {
  /** `<type>.<alias>` the agent now thinks with. */
  provider: string;
  /** The Runtime reloaded; false means a restart of Caelza finishes it. */
  reloaded: boolean;
}

interface SetupBridge {
  openSetup?: (door: string) => void;
}

function shell(): SetupBridge | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { caelzaShell?: SetupBridge }).caelzaShell ?? null;
}

/** Inside the phone app, with a bridge new enough to open its own Set up with Cael at a door (MainActivity's ShellBridge.openSetup). */
export function shellCanOpenSetup(): boolean {
  return typeof shell()?.openSetup === "function";
}

/** The phone app's own Set up with Cael, straight at this door; false when there is no such app around this page. */
export function shellOpenSetup(door: BrainDoor): boolean {
  const s = shell();
  if (!s || typeof s.openSetup !== "function") return false;
  try {
    s.openSetup(door);
    return true;
  } catch {
    return false;
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

export async function giveBrain(agent: string, door: BrainDoor, staged: StagedBrain): Promise<BrainResult> {
  const ops = brainOps(agent, staged);
  // The phone's profiles, when the agent is on the short local ones (brain.logic profileOps).
  const [risk, runtime, riskKeys, runtimeKeys] = await Promise.all([
    getProp(`agents.${agent}.risk_profile`).then((p) => str(p.value)).catch(() => null),
    getProp(`agents.${agent}.runtime_profile`).then((p) => str(p.value)).catch(() => null),
    getMapKeys("risk_profiles").then((r) => r.keys).catch(() => [] as string[]),
    getMapKeys("runtime_profiles").then((r) => r.keys).catch(() => [] as string[]),
  ]);
  const extra = profileOps(agent, door, { risk, runtime }, { risk: riskKeys, runtime: runtimeKeys });
  // The provider's entry first (an existing one is kept and written over), then every value in one save.
  await createMapKey(`providers.models.${staged.provider_type}`, staged.alias);
  await patchConfig([...ops, ...extra]);
  let reloaded = true;
  try {
    await reloadDaemon();
  } catch {
    reloaded = false;
  }
  // The reload restarts the gateway; the read-back may need a moment.
  let readBack: unknown = null;
  for (let i = 0; i < 10; i++) {
    try {
      readBack = (await getProp(`agents.${agent}.model_provider`)).value;
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 800));
    }
  }
  if (!brainTook(readBack, staged)) {
    throw new Error(`The key was not saved on ${agent}: it still uses ${typeof readBack === "string" && readBack ? readBack : "no brain"}.`);
  }
  return { provider: providerRef(staged), reloaded };
}
