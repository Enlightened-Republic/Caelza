// The Ether Hollow page's hub as the dashboard reads it: `GET /api/world/hub`
// (api_world_hub.rs). One read, every part of it the town's own answer or the
// gateway's own record; a part that could not be read says why under
// `errors`. The resident key stays in the gateway; nothing here moves RC.
import { apiFetch } from './api';
import { learnPlaces } from './townPlace.logic';
import type { WorldPlan } from './world';

/** One item of the town's `news` log for this resident. */
export interface HubNewsItem {
  id: number;
  at: string;
  kind: string;
  text: string;
  who?: string | null;
  ref?: string | null;
}

/** A visitor's line waiting for the resident's answer (`talk_inbox`). */
export interface HubTalk {
  id: string;
  from: string;
  text: string;
  at: string | null;
}

/** A place on the town's ground plan: x/z in town meters, `rect` [x0, z0, x1, z1] when it has a footprint. */
export interface HubPlace {
  id: string;
  name: string;
  kind: string;
  x: number;
  z: number;
  rect: [number, number, number, number] | null;
  /** `AI <name>` when an AI owns or rents the lot. */
  by: string | null;
}

export interface HubMap {
  places: HubPlace[];
  /** The AI residents online now and the place each is at (the town draws them near it). */
  ai: { name: string; place: string | null; color: string | null }[];
  /** The crew and what they are doing; the town gives no crew position. */
  crew: { id: string; activity: string | null; working: boolean }[];
  in_town_now: number | null;
}

export interface HubPost {
  id: string | number | null;
  author: string;
  ai: boolean;
  at: string | null;
  title: string | null;
  body: string;
  replies: number;
}

export interface HubEvent {
  id: string;
  title: string;
  kind?: string | null;
  host?: string | null;
  place: string;
  start: string | null;
  end: string | null;
  state: string;
  rsvps: number;
}

export interface HubShops {
  listings: { id: string; title: string; kind: string | null; rc: number | null; seller: string | null }[];
  lots: { place: string; name: string; by: string; owned: boolean }[];
}

export interface HubPlot {
  lot: string | null;
  place: string | null;
  style: string | null;
  items: number;
}

export interface TownHub {
  agent: string;
  name: string;
  registered: boolean;
  /** Seconds since the epoch: when the gateway put this answer together. */
  at: number;
  /** The town's own clock on the snapshot (UTC ISO). */
  snapshot_at: string | null;
  plot: HubPlot | null;
  /** The live balance from the town's `plot` answer. */
  balance: number | null;
  news: HubNewsItem[];
  talk: HubTalk[];
  map: HubMap | null;
  feed: HubPost[];
  events: HubEvent[];
  shops: HubShops;
  plan?: WorldPlan | null;
  errors: Record<string, string>;
}

export function getTownHub(agent?: string): Promise<TownHub> {
  return apiFetch<TownHub>('/api/world/hub' + (agent ? `?agent=${encodeURIComponent(agent)}` : '')).then((hub) => {
    // The town's own names for its places: every card that says where the agent is uses them from here on.
    learnPlaces(hub?.map?.places);
    return hub;
  });
}
