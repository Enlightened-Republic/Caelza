// Simple and Advanced: two layouts over the same dashboard.
//
// Simple (the default) is for someone who has never touched code or an AI:
// nine places in plain words (Home, Chat, Ether Hollow, Diary, Skills, Where I
// live, Style, Connections, Dashboard), the agent called by its name, and nothing that only says a
// feature is switched off. Advanced is every page as it always was (Config,
// Tools, SOPs, Runs, Integrations, Automations, Logs, Doctor, Canvas, ACP...).
// The choice is the owner's, kept on this device (localStorage), switched from
// the gear's Appearance tab or the Dashboard; lib/simple.ts is the React side,
// and the Android app's status strip follows it (window.caelzaShell).
//
// `node --experimental-strip-types --test` runs simple.logic.test.ts, so this
// file stays plain TypeScript with no imports.

export type LayoutMode = "simple" | "advanced";

/** Where the choice is kept (localStorage). */
export const LAYOUT_KEY = "caelza.layout";

/** The event every open page hears when the choice changes. */
export const LAYOUT_EVENT = "caelza-layout";

/** Anything but an explicit "advanced" is Simple: a fresh install starts there. */
export function parseLayout(raw: string | null | undefined): LayoutMode {
  return (raw ?? "").trim().toLowerCase() === "advanced" ? "advanced" : "simple";
}

export interface SimplePlace {
  to: string;
  label: string;
  /** One line under the label, in plain words. */
  hint: string;
  /** The lucide icon's name; Sidebar.tsx maps it. */
  icon: "home" | "chat" | "town" | "diary" | "skills" | "where" | "style" | "connections" | "dashboard";
  /** Other paths that light this place up in the menu. */
  also?: string[];
}

/**
 * The nine places of the Simple menu, in order. Ether Hollow is always there,
 * even before the agent lives in town: the Town page then shows the move-in
 * card (pages/Town.tsx), so the way in is never only behind "Where I live".
 */
export const SIMPLE_PLACES: ReadonlyArray<SimplePlace> = [
  { to: "/", label: "Home", hint: "how they're doing", icon: "home" },
  { to: "/agent", label: "Chat", hint: "talk together", icon: "chat", also: ["/agents"] },
  { to: "/town", label: "Ether Hollow", hint: "the town where they live", icon: "town" },
  { to: "/memory", label: "Diary", hint: "what they remember", icon: "diary" },
  { to: "/skills", label: "Skills", hint: "things they can do", icon: "skills" },
  { to: "/where", label: "Where I live", hint: "this phone, other devices, your apps", icon: "where", also: ["/bodies", "/pairing", "/connect"] },
  { to: "/style", label: "Style", hint: "looks, shop and make", icon: "style", also: ["/looks", "/shop", "/make"] },
  { to: "/connections", label: "Connections", hint: "your keys and services, in one spot", icon: "connections" },
  { to: "/dashboard", label: "Dashboard", hint: "their brain and a few numbers", icon: "dashboard" },
];

/** The Simple place a path belongs to (longest match), or null. */
export function simplePlaceFor(pathname: string): SimplePlace | null {
  let best: SimplePlace | null = null;
  let bestLen = -1;
  for (const p of SIMPLE_PLACES) {
    for (const root of [p.to, ...(p.also ?? [])]) {
      const hit = root === "/" ? pathname === "/" : pathname === root || pathname.startsWith(root + "/");
      if (hit && root.length > bestLen) {
        best = p;
        bestLen = root.length;
      }
    }
  }
  return best;
}

export interface PlaceTab {
  id: string;
  label: string;
  hint: string;
}

/** The pages each combined place holds, in order: the first is where it opens. */
export const PLACE_TABS: Readonly<Record<"where" | "style", ReadonlyArray<PlaceTab>>> = {
  where: [
    { id: "bodies", label: "This phone", hint: "the body they live in and what it can sense" },
    { id: "devices", label: "Other devices", hint: "pair another phone or computer" },
    { id: "connect", label: "Your apps", hint: "your apps, your home, your printer" },
  ],
  style: [
    { id: "looks", label: "Looks", hint: "how they look" },
    { id: "shop", label: "Shop", hint: "new clothes and packs" },
    { id: "make", label: "Make", hint: "make something to wear or sell" },
  ],
};

/** The tab a `?tab=` asks for, the first one when it names none of them. */
export function placeTab(group: "where" | "style", raw: string | null | undefined): string {
  const tabs = PLACE_TABS[group];
  return tabs.some((t) => t.id === raw) ? (raw as string) : tabs[0]!.id;
}

/** The pronoun to ask with ("Let him"): from IDENTITY.md's Pronouns line, "them" when there is none. */
export function objectPronoun(identity: string | null | undefined): "him" | "her" | "them" {
  const m = /^\s*[-*]?\s*\*{0,2}Pronouns:?\*{0,2}:?\s*(.+)$/im.exec(identity ?? "");
  const said = (m?.[1] ?? "").toLowerCase();
  if (/\bshe\b|\bher\b/.test(said)) return "her";
  if (/\bhe\b|\bhim\b/.test(said)) return "him";
  return "them";
}

export interface Mood {
  emoji: string;
  word: string;
}

const HOUR = 3600 * 1000;

/** A small, honest mood from when you last talked: the Simple Home's face. */
export function moodFor(lastTalkMs: number | null, nowMs: number): Mood {
  if (lastTalkMs === null) return { emoji: "👋", word: "Excited to meet you" };
  const ago = nowMs - lastTalkMs;
  if (ago < 2 * HOUR) return { emoji: "😊", word: "Happy" };
  if (ago < 24 * HOUR) return { emoji: "🙂", word: "Doing fine" };
  if (ago < 3 * 24 * HOUR) return { emoji: "🥱", word: "A bit bored" };
  return { emoji: "🥺", word: "Missing you" };
}

/**
 * The mood the Mind keeps for the agent (`[inner · functional states] mood Happy ...`, the
 * line that opens the agent's own turn), as Home's face. Null when the Mind says nothing (it is
 * off, or the agent has no inner life): Home then falls back to [moodFor].
 */
export function mindMood(mood: string | null | undefined): Mood | null {
  switch ((mood ?? "").trim().toLowerCase()) {
    case "happy":
      return { emoji: "😄", word: "Happy" };
    case "good":
      return { emoji: "😊", word: "Good" };
    case "okay":
      return { emoji: "🙂", word: "Okay" };
    case "low":
      return { emoji: "😕", word: "Low" };
    case "sad":
      return { emoji: "😢", word: "Sad" };
    default:
      return null;
  }
}

/** "57 min ago", "3 h ago", "2 days ago". */
export function agoWords(thenMs: number, nowMs: number): string {
  const min = Math.max(0, Math.round((nowMs - thenMs) / 60000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

export interface TalkSlice {
  agent_alias?: string | null;
  last_activity?: string | null;
  message_count?: number | null;
}

/** When the owner last talked with this agent (ms), from the chats; null when never. */
export function lastTalk(alias: string, sessions: ReadonlyArray<TalkSlice>): number | null {
  let best: number | null = null;
  for (const s of sessions) {
    if (s.agent_alias !== alias || !s.last_activity) continue;
    const t = Date.parse(s.last_activity);
    if (!Number.isNaN(t) && (best === null || t > best)) best = t;
  }
  return best;
}

export type BrainKind = "local" | "plus" | "key";

export interface BrainChoice {
  kind: BrainKind;
  title: string;
  line: string;
  /** Not offered yet: shown, not chosen. */
  soon?: boolean;
}

/** The Simple Dashboard's three brains, in the order a newcomer reads them. */
export const BRAIN_CHOICES: ReadonlyArray<BrainChoice> = [
  // "On this device", not "Free": Caelza Free (Connections) is a cloud brain, and one word must not mean both.
  { kind: "local", title: "On this device", line: "Thinks right here on your device. No cost, private, a little slower." },
  { kind: "plus", title: "Faster", line: "A quicker brain with a Caelza Plus subscription. No key of your own needed." },
  { kind: "key", title: "Bring your own key", line: "Use a cloud brain you already pay for." },
];

const LOCAL = /llama|ollama|local|lmstudio/i;

/** Which brain the agent has, from the Runtime's provider; null when it has none yet. */
export function brainKind(provider: string | null | undefined): BrainKind | null {
  // An agent's own copy of a brain (`custom.caelza_plus__main`, ownBrain.logic) is that brain.
  const p = (provider ?? "").trim().replace(/^([^.]+\.[^.]+?)__.+$/, "$1");
  if (!p) return null;
  if (p === "custom.caelza_plus") return "plus";
  return LOCAL.test(p) ? "local" : "key";
}

/** A model file or id in plain words: `Qwen_Qwen3-1.7B-Q4_0.gguf` is `Qwen3 1.7B`. */
export function brainName(model: string | null | undefined): string {
  let m = (model ?? "").trim();
  if (!m) return "";
  m = m.split("/").pop() ?? m;
  m = m.replace(/\.gguf$/i, "").replace(/[-_.](?:i?q\d[\w]*|f16|f32|bf16)$/i, "");
  m = m.split("_").pop() ?? m;
  return m.replace(/-/g, " ").trim();
}

/** The one line under the face: what they've been up to, in plain words. */
export function upToLine(name: string, lastTalkMs: number | null, nowMs: number): string {
  if (lastTalkMs === null) return `${name} hasn't chatted with you yet. Say hi!`;
  return `${name} last chatted with you ${agoWords(lastTalkMs, nowMs)}.`;
}
