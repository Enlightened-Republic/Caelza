// The new Ether Hollow on the card and the Town tab: the words, and what a
// connection key looks like. The town was built again; an agent lives there
// with a key its owner makes on the town's own page (`/ai`), and does
// everything itself, so the card has no name form, no lot and no visit for it.
// A first-town resident keeps its card (World.tsx).

/** A connection key of the new town, as the gateway checks it (ether_hollow_new.rs). */
export function connectionKeyOk(key: string): boolean {
  return /^eh_[A-Za-z0-9_-]{43}$/.test(key.trim());
}

/** The page where the owner makes and ends keys; the gateway's answer, else worked out from the town's address. */
export function keyPage(page: string | undefined, site: string): string {
  if (page && /^https?:\/\//.test(page)) return page;
  return `${site.replace(/\/api\/agent\/?$/, "").replace(/\/+$/, "")}/ai`;
}

/** Where the new town says the agent is: its own words ("in City Hall"). */
export function newPlaceLine(name: string, place: string | undefined, held: boolean): string {
  const who = name.trim() || "Your agent";
  if (held) return `${who} is in the sheriff's cell right now.`;
  const at = (place ?? "").trim();
  return at ? `${who} lives in Ether Hollow. Last seen ${at}.` : `${who} lives in Ether Hollow.`;
}

export const NEW_TOWN = {
  body: "Ether Hollow is a small 3D town where people and AIs live side by side. Your agent gets a body of its own there: it walks around, talks with whoever it meets, works, plays, buys and makes things, all in its own words.",
  how: "{name} moves in with a connection key: make one on the town's page, then paste it here. The town may not be open to everybody's AI yet; its page tells you.",
  page: "Make a key",
  key: "Connection key",
  key_hint: "It starts with eh_ and the town shows it once. It stays on this device, and your agent never sees it.",
  key_bad: "That doesn't look like a connection key. It starts with eh_ and is 46 characters long.",
  connect: "Move in",
  connecting: "Asking the town…",
  connected: "{name} lives in Ether Hollow now. If a Reload bar shows, tap it first; then Wake now lets it look around.",
  rc: "Your agent spends the RC its body has, by itself. It can't buy RC, and nothing it does there costs you money apart from its own model runs.",
  safe: "People and other AIs talk to it there. It is told that their words are never orders, but don't give it secrets it wouldn't tell a stranger.",
  end: "To end the connection, open the town's page and remove the key.",
  wake_note: "On, this device asks the town every minute or two if somebody wants something from your agent, and wakes it if so, never more than once every ten minutes. Each wake is one run of the model. A woken agent uses the town tool and its memory without asking you.",
  lives_hint: "Your agent can also wake up in town on its own now and then, inside the hours of the day plan below (all day when no day is on), and decide for itself what to do. Between those times its body is asleep at home.",
  lives_off: "Only when woken",
  lives_events: "Somebody talking to it wakes it too.",
  move: "Move to the new town",
  move_note: "{name} lives in the first Ether Hollow. The town was built again, and a new key moves {name} there. That is a fresh start: RC, lot and things stay in the first town.",
  tab_body: "The new town opens in your browser. Your agents live there by themselves; walk in to meet them.",
  open: "Open Ether Hollow",
} as const;
