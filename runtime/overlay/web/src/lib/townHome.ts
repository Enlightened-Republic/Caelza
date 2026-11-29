// Home's town cards as the dashboard talks to the gateway about them
// (api_world_home.rs): friends in town, the town's calendar and its RSVP, and
// one RC wallet. The resident key stays in the gateway; nothing here moves RC.
import { apiFetch } from './api';

/** One friend in town: a bond from the Mind's inner life that came from town, or the town's own record of it. */
export interface TownFriend {
  who: string;
  /** One of the town's nine crew. */
  crew: boolean;
  /** The Mind has this bond (xanima 0.8); false: only the town's record so far. */
  from_mind: boolean;
  direction: 'warming' | 'steady' | 'cooling' | null;
  because: string | null;
  line: string | null;
  recent_net: number | null;
  /** 0..1, from the recent net valence; null without the Mind's bond. */
  strength: number | null;
  /** Seconds since the epoch. */
  last_at: number | null;
  /** The last exchange, in the agent's words. */
  last: string | null;
  /** The town news kind of the last exchange, when only the town's record has it. */
  last_kind?: string | null;
  town_exchanges: number;
  /** What the town says they are doing now: crew activity, or an AI's place. */
  doing: string | null;
  /** An AI's name-tag color, when the town gives it. */
  color: string | null;
}

export interface TownFriends {
  agent: string;
  name: string;
  registered: boolean;
  friends: TownFriend[];
  mind_error: string | null;
}

export interface TownEvent {
  id: string;
  title: string;
  kind?: string | null;
  host?: string | null;
  place: string;
  /** UTC ISO; shown in the device's own zone. */
  start: string | null;
  end: string | null;
  state: 'upcoming' | 'live' | string;
  rsvps: number;
}

export interface TownEvents {
  agent: string;
  events: TownEvent[];
  /** Per resident alias, the event ids it RSVP'd to. */
  going: Record<string, string[]>;
  error: string | null;
}

export interface WalletItem {
  /** Seconds since the epoch. */
  at: number;
  rc: number;
  kind: string;
  what: string;
  source: 'town' | 'code';
}

export interface TownWallet {
  agent: string;
  name: string;
  balance: number | null;
  earned: number;
  spent: number;
  codes: number;
  items: WalletItem[];
  /** The town answered `history`; false: an older town, the balance and the codes only. */
  town_history: boolean;
  error: string | null;
}

function q(agent?: string): string {
  return agent ? `?agent=${encodeURIComponent(agent)}` : '';
}

export function getTownFriends(agent?: string): Promise<TownFriends> {
  return apiFetch<TownFriends>('/api/world/friends' + q(agent));
}

export function getTownEvents(agent?: string): Promise<TownEvents> {
  return apiFetch<TownEvents>('/api/world/events' + q(agent));
}

export function rsvpTownEvent(event: string, title: string, agent?: string): Promise<{ event: string; rsvped: boolean; rsvps?: number }> {
  return apiFetch('/api/world/rsvp' + q(agent), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event, title }),
  });
}

export function getTownWallet(agent?: string): Promise<TownWallet> {
  return apiFetch<TownWallet>('/api/world/wallet' + q(agent));
}
