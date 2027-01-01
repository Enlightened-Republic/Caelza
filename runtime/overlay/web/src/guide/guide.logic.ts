// "Explain this screen" (vision §3.4, the Guide everywhere) with nothing
// React in it: which screen a route is and the strings that explain it. `node
// --experimental-strip-types --test guide.logic.test.ts` runs the tests,
// so this file stays plain TypeScript with no path aliases.

export type Screen =
  | "home"
  | "bodies"
  | "memory"
  | "procedures"
  | "agents"
  | "agent"
  | "looks"
  | "shop"
  | "town"
  | "connect"
  | "setup"
  | "quickstart"
  | "config"
  | "tools"
  | "skills"
  | "sops"
  | "runs"
  | "integrations"
  | "plugins"
  | "cron"
  | "dashboard"
  | "logs"
  | "pairing"
  | "doctor"
  | "canvas"
  | "acp"
  | "other";

const BY_SEGMENT: Record<string, Screen> = {
  bodies: "bodies",
  memory: "memory",
  procedures: "procedures",
  agents: "agents",
  agent: "agent",
  looks: "looks",
  shop: "shop",
  town: "town",
  connect: "connect",
  setup: "setup",
  quickstart: "quickstart",
  config: "config",
  tools: "tools",
  skills: "skills",
  sops: "sops",
  runs: "runs",
  integrations: "integrations",
  plugins: "plugins",
  cron: "cron",
  dashboard: "dashboard",
  logs: "logs",
  pairing: "pairing",
  doctor: "doctor",
  canvas: "canvas",
  "acp-console": "acp",
};

/** The screen a route shows: `/` is Home, `/setup/<section>` is the Config explorer, `/agent/<alias>` the chat. */
export function screenOf(pathname: string): Screen {
  const segments = pathname.split("/").filter(Boolean);
  const first = segments[0];
  if (!first) return "home";
  if (first === "setup" && segments.length > 1) return "config";
  return BY_SEGMENT[first.toLowerCase()] ?? "other";
}

/** The string keys for a screen: what it is, and the next step. */
export function screenKeys(screen: Screen): { text: string; next: string } {
  return { text: `guide.screen_${screen}`, next: `guide.next_${screen}` };
}

/** Where the next step goes; null when it stays on this screen. */
export function nextRoute(screen: Screen): string | null {
  const routes: Partial<Record<Screen, string>> = {
    home: "/agents",
    bodies: "/procedures",
    memory: "/agents",
    procedures: "/sops",
    agents: "/looks",
    agent: "/looks",
    looks: "/shop",
    shop: "/looks",
    town: "/connect",
    connect: "/agents",
    setup: "/quickstart",
    quickstart: "/setup",
    config: "/setup",
    tools: "/config",
    skills: "/agents",
    sops: "/procedures",
    runs: "/procedures",
    integrations: "/config",
    plugins: "/skills",
    cron: "/procedures",
    dashboard: "/",
    logs: "/doctor",
    pairing: "/",
    doctor: "/logs",
    canvas: "/agents",
    acp: "/agents",
    other: "/",
  };
  return routes[screen] ?? null;
}

/** A question is a line of text; blank or absurdly long ones are not sent. */
export function questionOk(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && t.length <= 2000;
}
