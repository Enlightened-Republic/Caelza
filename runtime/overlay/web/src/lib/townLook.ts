// One look everywhere: the agent's look as its body in Ether Hollow and its
// passport photo. The gateway (api_world_look.rs) keeps the town's copy and
// sends it with the resident's key; this side draws it (looks/townSheet.ts)
// whenever the gateway says the town's copy is behind the look: a Looks save,
// a registration, the agent dressing itself ("Let it be itself"), the owner
// turning the switch back on.
import { apiFetch } from "./api";
import { getLook } from "./api";
import { getToken } from "./auth";
import { apiOrigin, basePath } from "./basePath";
import { catalog } from "@/looks/Look";
import { normalizeLook } from "@/looks/looks.logic";
import { townSheetPng } from "@/looks/townSheet";
import { SYNC_EVENT, lookQuery, needsSync, type TownLookState } from "@/looks/townSheet.logic";

export function getTownLooks(): Promise<{ looks: TownLookState[] }> {
  return apiFetch<{ looks: TownLookState[] }>("/api/world/looks");
}

export function getTownLook(agent: string): Promise<TownLookState> {
  return apiFetch<TownLookState>("/api/world/look" + lookQuery(agent));
}

export function setTownLookShare(agent: string, share: boolean): Promise<TownLookState> {
  return apiFetch<TownLookState>("/api/world/look/share" + lookQuery(agent), {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ share }),
  });
}

function putTownLook(agent: string, of: string, frames: number, png: Blob): Promise<TownLookState> {
  return apiFetch<TownLookState>("/api/world/look" + lookQuery(agent, { of, frames }), {
    method: "PUT",
    headers: { "Content-Type": "image/png" },
    body: png,
  });
}

/** The sheet the gateway last kept, as an object URL (an <img> cannot send the token); null when there is none. */
export async function townLookSheetUrl(agent: string): Promise<string | null> {
  const headers = new Headers();
  const token = getToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const r = await fetch(`${apiOrigin}${basePath}/api/world/look/sheet${lookQuery(agent)}`, { headers });
  if (!r.ok) return null;
  return URL.createObjectURL(await r.blob());
}

/** Ask every TownLookSync to look now (after a registration, the switch, a save). */
export function townLookChanged(agent?: string): void {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(SYNC_EVENT, { detail: agent ?? null }));
  }
}

/** A look the town refused is not drawn again for RETRY_MS, unless it changes. */
const RETRY_MS = 10 * 60_000;
const tried = new Map<string, { hash: string; at: number }>();
const busy = new Set<string>();

/** Send one agent's look when the gateway says the town's copy is behind. Returns the state after. */
export async function syncTownLook(state: TownLookState): Promise<TownLookState> {
  const agent = state.agent;
  const last = tried.get(agent);
  const recent = last && Date.now() - last.at < RETRY_MS ? last.hash : null;
  if (!needsSync(state, recent) || busy.has(agent)) return state;
  busy.add(agent);
  try {
    const look = normalizeLook((await getLook(agent)).look, agent, catalog);
    const sheet = await townSheetPng(look);
    const after = await putTownLook(agent, state.look_hash, sheet.frames, sheet.blob);
    tried.delete(agent);
    return after;
  } catch (e) {
    tried.set(agent, { hash: state.look_hash, at: Date.now() });
    throw e;
  } finally {
    busy.delete(agent);
  }
}

/** Every resident whose town copy is behind, one after another; a failure for one does not stop the rest. */
export async function syncAllTownLooks(only?: string | null): Promise<TownLookState[]> {
  if (only) tried.delete(only);   // asked for by name: try it now
  const { looks } = await getTownLooks();
  const out: TownLookState[] = [];
  for (const s of looks) {
    if (only && s.agent !== only) {
      out.push(s);
      continue;
    }
    try {
      out.push(await syncTownLook(s));
    } catch {
      out.push(s);
    }
  }
  return out;
}
