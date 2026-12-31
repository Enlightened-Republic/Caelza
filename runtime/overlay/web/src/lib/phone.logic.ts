// Ether Hollow Phone OS: the Home grid, the dock, and the back-header titles.
// Pure TypeScript with no imports, so `node --experimental-strip-types --test`
// can run phone.logic.test.ts.

export interface PhoneApp {
  id: string;
  to: string;
  label: string;
  color: string;
  icon: string;
}

/** The 4-column Home grid, in the approved Option A order. */
export const PHONE_APPS: ReadonlyArray<PhoneApp> = [
  { id: "messages", to: "/agent", label: "Messages", color: "#3d9a5f", icon: "messages" },
  { id: "phone", to: "/phone", label: "Phone", color: "#2f9e8f", icon: "phone" },
  { id: "town", to: "/town", label: "Town", color: "#8b6ad6", icon: "town" },
  { id: "diary", to: "/memory", label: "Diary", color: "#e08a3a", icon: "diary" },
  { id: "bank", to: "/bank", label: "Bank", color: "#3d7ea6", icon: "bank" },
  { id: "stores", to: "/stores", label: "Stores", color: "#d45a8a", icon: "stores" },
  { id: "findmy", to: "/where", label: "Find My", color: "#4a90b8", icon: "findmy" },
  { id: "jobs", to: "/jobs", label: "Jobs", color: "#c9a227", icon: "jobs" },
  { id: "calendar", to: "/calendar", label: "Calendar", color: "#c42a49", icon: "calendar" },
  { id: "mail", to: "/mail", label: "Mail", color: "#4a7fd4", icon: "mail" },
  { id: "brain", to: "/settings?tab=brain", label: "Brain", color: "#7b6bff", icon: "brain" },
  { id: "settings", to: "/settings", label: "Settings", color: "#6b6570", icon: "settings" },
];

export interface DockItem {
  id: string;
  to: string;
  label: string;
  icon: string;
}

export const PHONE_DOCK: ReadonlyArray<DockItem> = [
  { id: "home", to: "/", label: "Home", icon: "home" },
  { id: "chat", to: "/agent", label: "Chat", icon: "messages" },
  { id: "talk", to: "/phone", label: "Talk", icon: "phone" },
  { id: "town", to: "/town", label: "Town", icon: "town" },
  { id: "settings", to: "/settings", label: "Settings", icon: "settings" },
];

const TITLES: Record<string, string> = {
  agent: "Messages",
  agents: "Messages",
  phone: "Phone",
  town: "Town",
  memory: "Diary",
  bank: "Bank",
  stores: "Stores",
  style: "Stores",
  looks: "Stores",
  shop: "Stores",
  make: "Stores",
  skills: "Stores",
  where: "Find My",
  bodies: "Find My",
  pairing: "Find My",
  connect: "Find My",
  jobs: "Jobs",
  calendar: "Calendar",
  cron: "Calendar",
  mail: "Mail",
  settings: "Settings",
  dashboard: "Brain",
  connections: "Settings",
  procedures: "Jobs",
};

/** The phone-style back header title for a path. */
export function phoneTitle(pathname: string): string {
  const first = pathname.split("/").filter(Boolean)[0];
  if (!first) return "Home";
  return TITLES[first] ?? first.replace(/-/g, " ");
}

/** True on the Home grid, where the dock is the only chrome. */
export function isPhoneHome(pathname: string): boolean {
  return pathname === "/" || pathname === "";
}

/** Greeting from the local hour. */
export function greetingFor(hour: number, name: string): string {
  const who = name.trim();
  const hello = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  return who ? `${hello}, ${who}` : hello;
}

export interface NeedBar {
  id: "energy" | "mood" | "social";
  label: string;
  value: number;
  color: string;
}

/** Compact needs from what Home already knows: last talk, mood word, town. */
export function needBars(opts: {
  lastTalkMs: number | null;
  nowMs: number;
  moodWord: string;
  inTown: boolean;
}): NeedBar[] {
  const ago = opts.lastTalkMs === null ? 48 * 3600 * 1000 : Math.max(0, opts.nowMs - opts.lastTalkMs);
  const energy = ago < 2 * 3600 * 1000 ? 88 : ago < 24 * 3600 * 1000 ? 72 : ago < 3 * 24 * 3600 * 1000 ? 54 : 38;
  const moodMap: Record<string, number> = {
    Happy: 94,
    "Doing fine": 78,
    "Excited to meet you": 86,
    "Taking it easy": 74,
    Daydreaming: 70,
  };
  const mood = moodMap[opts.moodWord] ?? 70;
  const social = opts.inTown ? 76 : 48;
  return [
    { id: "energy", label: "Energy", value: energy, color: "#e0a23a" },
    { id: "mood", label: "Mood", value: mood, color: "#e08a6a" },
    { id: "social", label: "Social", value: social, color: "#3d9a5f" },
  ];
}

export function waitingLabel(count: number): string {
  if (count <= 0) return "";
  return count === 1 ? "Waiting on you · 1 approval" : `Waiting on you · ${count} approvals`;
}
