// Skills from ClawHub on the Skills page, with nothing React in it: the
// shapes the gateway answers with (api_clawhub.rs), the trust signals in
// plain words, what a skill can do in plain words, the install gate the page
// mirrors (the gateway holds the real one), and Cael's safety talk the first
// time the owner opens Skills. `node --experimental-strip-types --test
// clawhub.logic.test.ts` runs the tests, so this file stays plain TypeScript
// with no path aliases.

export interface CatalogItem {
  owner: string;
  slug: string;
  name: string;
  summary: string;
  publisher: string;
  official: boolean;
  highlighted: boolean;
  suspicious: boolean;
  verdict: string | null;
  downloads: number;
  stars: number;
  installable: boolean;
  url: string;
}

export interface Catalog {
  items: CatalogItem[];
  official_only: boolean;
  fetched_at: number;
  offline: boolean;
  note: string | null;
  source: string;
}

export interface Scan {
  status: "clean" | "suspicious" | "malicious" | "pending" | "error" | "none" | string;
  has_warnings: boolean;
  summary: string | null;
  guidance: string | null;
  notes: string[];
}

export interface Needs {
  keys: string[];
  programs: string[];
  installs: string[];
  files: string[];
  websites: string[];
  os: string[];
}

export type Level = "ok" | "caution" | "danger" | "blocked";

export interface Gate {
  level: Level;
  reasons: string[];
  needs_extra_ok: boolean;
}

export interface Review {
  owner: string;
  slug: string;
  name: string;
  summary: string;
  version: string;
  license: string | null;
  publisher: string;
  official: boolean;
  downloads: number;
  stars: number;
  updated_at: number | null;
  url: string;
  audit_url: string;
  scan: Scan;
  moderation: Record<string, boolean>;
  needs: Needs;
  files: { path: string; size: number; sha256: string }[];
  gate: Gate;
  token: string;
  offline: boolean;
}

export interface Installed {
  dir_name: string;
  owner: string;
  slug: string;
  version: string;
  name: string;
  publisher: string;
  official: boolean;
  scan: string;
  level: Level;
  accepted_warnings: boolean;
  url: string;
  installed_at: number;
}

export type Tone = "ok" | "warn" | "error" | "neutral";

/** The dashboard's layout as the gateway hears it (lib/simple.logic.ts's LayoutMode). */
export type Layout = "simple" | "advanced";

/** What Simple says when it won't install a skill from an unverified maker (the gateway's SIMPLE_UNVERIFIED). */
export const SIMPLE_UNVERIFIED =
  "In Simple, Caelza only installs skills from makers ClawHub has verified, and this maker isn't verified. You can switch to Advanced (on the Dashboard, or the gear's Appearance tab) if you want to decide for yourself.";

/**
 * The gate as the owner's layout sees it. The gateway already answers the
 * review for the layout the page named; this keeps the page right even with
 * an older gateway or a saved review: in Simple an unverified maker is
 * blocked (no button, no tick), Advanced keeps "Be careful" and the extra tick.
 */
export function gateFor(review: Review, layout: Layout): Gate {
  if (layout !== "simple" || review.official) return review.gate;
  if (review.gate.level === "blocked" && review.gate.reasons.includes(SIMPLE_UNVERIFIED)) return review.gate;
  const reasons = [SIMPLE_UNVERIFIED, ...(review.gate.level === "blocked" ? review.gate.reasons : [])];
  return { level: "blocked", reasons, needs_extra_ok: false };
}

/** 175194 -> "175k", 1200 -> "1.2k", 950 -> "950". */
export function count(n: number): string {
  if (!Number.isFinite(n) || n < 0) return "0";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1).replace(/\.0$/, "")}k`;
  return String(Math.round(n));
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function ago(thenSecs: number, nowSecs: number): string {
  const d = Math.max(0, Math.round(nowSecs - thenSecs));
  if (d < 60) return "just now";
  if (d < 3600) return `${Math.round(d / 60)} min ago`;
  if (d < 86400) return `${Math.round(d / 3600)} h ago`;
  const days = Math.round(d / 86400);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

/** The little labels on a catalog card, most important first. */
export function trustBadges(item: CatalogItem): { text: string; tone: Tone }[] {
  const out: { text: string; tone: Tone }[] = [];
  out.push(item.official ? { text: "Verified maker", tone: "ok" } : { text: "Maker not verified", tone: "warn" });
  if (item.verdict === "clean") out.push({ text: "Safety check passed", tone: "ok" });
  if (item.highlighted) out.push({ text: "Picked by ClawHub", tone: "neutral" });
  if (!item.installable) out.push({ text: "Lives on another site", tone: "neutral" });
  return out;
}

/** ClawHub's scan, in one plain line and a colour. */
export function scanWords(scan: Pick<Scan, "status" | "has_warnings">): { text: string; tone: Tone } {
  switch (scan.status) {
    case "clean":
      return scan.has_warnings
        ? { text: "Safety check passed, with notes worth reading.", tone: "warn" }
        : { text: "Safety check passed.", tone: "ok" };
    case "suspicious":
      return { text: "Safety check flagged it as suspicious.", tone: "error" };
    case "malicious":
      return { text: "Safety check found harmful code.", tone: "error" };
    case "pending":
      return { text: "Safety check isn't finished yet.", tone: "warn" };
    case "error":
      return { text: "Safety check couldn't finish.", tone: "warn" };
    default:
      return { text: "Never checked for safety.", tone: "warn" };
  }
}

/** The review's headline for each level. */
export function levelWords(level: Level): { title: string; tone: Tone } {
  switch (level) {
    case "ok":
      return { title: "Looks fine. Read what it can do, then decide.", tone: "ok" };
    case "caution":
      return { title: "Be careful. Read the warnings before you install.", tone: "warn" };
    case "danger":
      return { title: "Risky. Nobody has checked this one for you.", tone: "error" };
    default:
      return { title: "Caelza won't install this one.", tone: "error" };
  }
}

/** What the skill can do and needs, one plain sentence each. */
export function needsLines(needs: Needs): string[] {
  const out: string[] = [];
  const list = (xs: string[]) => xs.slice(0, 8).join(", ");
  if (needs.keys.length) out.push(`Wants keys or passwords: ${list(needs.keys)}. Only give them if you trust the maker.`);
  if (needs.programs.length) out.push(`Runs programs on your device: ${list(needs.programs)}.`);
  if (needs.installs.length) out.push(`Asks to install more software: ${list(needs.installs)}.`);
  if (needs.files.length) out.push(`Reads files of yours: ${list(needs.files)}.`);
  if (needs.websites.length) out.push(`Talks to these websites: ${list(needs.websites)}.`);
  if (needs.os.length) out.push(`Made for: ${list(needs.os)}.`);
  if (!out.length) out.push("It doesn't say it needs anything special. It is written instructions your agent reads.");
  return out;
}

/** The plain facts about where it came from. */
export function originLines(r: Review): string[] {
  return [
    `Made by ${r.publisher} (@${r.owner})${r.official ? ", a maker ClawHub has verified" : ", not verified by ClawHub"}.`,
    `Version ${r.version || "?"}${r.license ? `, license ${r.license}` : ""}. ${count(r.downloads)} downloads, ${count(r.stars)} stars.`,
    `${r.files.length} file${r.files.length === 1 ? "" : "s"}: ${r.files.slice(0, 6).map((f) => f.path).join(", ")}${r.files.length > 6 ? ", ..." : ""}.`,
  ];
}

export interface Consent {
  /** The owner ticked "I understand what this skill can do". */
  understood: boolean;
  /** The owner ticked "I read the warnings and still want it" (caution/danger only). */
  acceptRisk: boolean;
}

/** Whether the install button may be pressed, and if not, why. The gateway checks the same again. */
export function installGate(review: Review | null, consent: Consent, layout: Layout = "simple"): { ok: boolean; why: string } {
  if (!review) return { ok: false, why: "Open a skill's review first." };
  const gate = gateFor(review, layout);
  if (gate.level === "blocked") return { ok: false, why: gate.reasons.join(" ") || "Caelza won't install this one." };
  if (review.offline) return { ok: false, why: "You're offline. This is a saved copy; you can read it but not install it." };
  if (!consent.understood) return { ok: false, why: "Tick that you understand what it can do." };
  if (gate.needs_extra_ok && !consent.acceptRisk) return { ok: false, why: "Tick that you read the warnings." };
  return { ok: true, why: "" };
}

/** The install request; `confirm` is only true from the review's button. The gateway checks `layout` again. */
export function installBody(review: Review, agent: string, consent: Consent, layout: Layout = "simple") {
  return {
    owner: review.owner,
    slug: review.slug,
    agent,
    token: review.token,
    confirm: consent.understood,
    accept_risk: review.gate.needs_extra_ok ? consent.acceptRisk : false,
    layout,
  };
}

/** Catalog cards: suspicious ones are never shown, even from an older saved list. */
export function visible(items: CatalogItem[]): CatalogItem[] {
  return items.filter((i) => !i.suspicious && i.verdict !== "malicious" && i.verdict !== "suspicious");
}

// --- Cael's safety talk --------------------------------------------------------

/** Set once Cael has given his safety talk on the Skills page. */
export const CAEL_SKILLS_SEEN = "caelza_skills_cael_seen";

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void } | null;

export function caelTalkDue(storage: Store): boolean {
  try {
    return storage?.getItem(CAEL_SKILLS_SEEN) !== "1";
  } catch {
    return true;
  }
}

export function markCaelTalkSeen(storage: Store): void {
  try {
    storage?.setItem(CAEL_SKILLS_SEEN, "1");
  } catch {
    /* private mode: he'll say it again next time, which is fine */
  }
}

/** What Cael says, in short pieces (no model needed; it is the same every time). */
export const CAEL_SKILLS_TALK: { title: string; lines: string[] }[] = [
  {
    title: "Hi! Before you add skills...",
    lines: [
      "A skill is a set of written instructions your agent follows. Some come from ClawHub, a public shelf where anyone can share one.",
      "That's the fun part and the risky part: a stranger's instructions can tell your agent to do things you didn't mean.",
    ],
  },
  {
    title: "What Caelza checks for you",
    lines: [
      "ClawHub runs a safety check on every version. If it says harmful or suspicious, Caelza won't install it.",
      "Caelza checks again before installing: every file must match what ClawHub lists, and skills that bring programs are refused.",
    ],
  },
  {
    title: "What you check",
    lines: [
      "Look for \"Verified maker\". In Simple, Caelza only installs skills from verified makers.",
      "In Advanced you can add others after reading their warnings. Ask yourself if you trust the maker first.",
      "Read what it can do: keys it wants, programs it runs, websites it talks to. If a weather skill wants your email password, say no.",
      "Nothing installs until you say yes, and you can remove any skill here later.",
    ],
  },
];
