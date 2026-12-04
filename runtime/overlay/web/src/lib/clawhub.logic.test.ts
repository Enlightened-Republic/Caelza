import { test } from "node:test";
import assert from "node:assert/strict";

import {
  CAEL_SKILLS_SEEN,
  CAEL_SKILLS_TALK,
  SIMPLE_UNVERIFIED,
  ago,
  caelTalkDue,
  count,
  gateFor,
  installBody,
  installGate,
  levelWords,
  markCaelTalkSeen,
  needsLines,
  scanWords,
  trustBadges,
  visible,
  type CatalogItem,
  type Review,
} from "./clawhub.logic.ts";

function item(over: Partial<CatalogItem> = {}): CatalogItem {
  return {
    owner: "steipete",
    slug: "weather",
    name: "Weather",
    summary: "Get weather.",
    publisher: "Peter",
    official: true,
    highlighted: false,
    suspicious: false,
    verdict: null,
    downloads: 175194,
    stars: 432,
    installable: true,
    url: "https://clawhub.ai/steipete/skills/weather",
    ...over,
  };
}

function review(over: Partial<Review> = {}, level: Review["gate"]["level"] = "ok"): Review {
  return {
    owner: "steipete",
    slug: "weather",
    name: "Weather",
    summary: "Get weather.",
    version: "1.0.0",
    license: null,
    publisher: "Peter",
    official: true,
    downloads: 10,
    stars: 1,
    updated_at: null,
    url: "https://clawhub.ai/steipete/skills/weather",
    audit_url: "https://clawhub.ai/steipete/skills/weather/security-audit",
    scan: { status: "clean", has_warnings: false, summary: null, guidance: null, notes: [] },
    moderation: {},
    needs: { keys: [], programs: [], installs: [], files: [], websites: [], os: [] },
    files: [{ path: "SKILL.md", size: 100, sha256: "ab" }],
    gate: { level, reasons: level === "blocked" ? ["ClawHub's safety check flagged it as suspicious."] : [], needs_extra_ok: level === "caution" || level === "danger" },
    token: "t".repeat(64),
    offline: false,
    ...over,
  };
}

test("counts and ages read plainly", () => {
  assert.equal(count(175194), "175k");
  assert.equal(count(1200), "1.2k");
  assert.equal(count(950), "950");
  assert.equal(count(2_500_000), "2.5M");
  assert.equal(ago(100, 110), "just now");
  assert.equal(ago(0, 7200), "2 h ago");
  assert.equal(ago(0, 86400), "1 day ago");
});

test("catalog cards say who made it and whether it was checked", () => {
  assert.deepEqual(trustBadges(item({ verdict: "clean", highlighted: true })).map((b) => b.text), [
    "Verified maker",
    "Safety check passed",
    "Picked by ClawHub",
  ]);
  const b = trustBadges(item({ official: false, installable: false }));
  assert.deepEqual(b[0], { text: "Maker not verified", tone: "warn" });
  assert.ok(b.some((x) => x.text === "Lives on another site"));
});

test("flagged skills never reach the list, even from a saved copy", () => {
  const out = visible([item(), item({ slug: "a", suspicious: true }), item({ slug: "b", verdict: "malicious" }), item({ slug: "c", verdict: "suspicious" })]);
  assert.deepEqual(out.map((i) => i.slug), ["weather"]);
});

test("every scan status has plain words", () => {
  for (const status of ["clean", "suspicious", "malicious", "pending", "error", "none"]) {
    const w = scanWords({ status, has_warnings: false });
    assert.ok(w.text.length > 5 && !/llm|verdict|scanner/i.test(w.text), status);
  }
  assert.equal(scanWords({ status: "malicious", has_warnings: false }).tone, "error");
  assert.equal(scanWords({ status: "clean", has_warnings: true }).tone, "warn");
  assert.equal(levelWords("blocked").tone, "error");
});

test("what a skill can do is said in plain sentences", () => {
  const lines = needsLines({ keys: ["TODOIST_API_KEY"], programs: ["curl"], installs: ["brew jq"], files: ["~/.todoist.json"], websites: ["api.todoist.com"], os: [] });
  assert.equal(lines.length, 5);
  assert.match(lines[0]!, /keys or passwords: TODOIST_API_KEY/);
  assert.match(lines[1]!, /Runs programs on your device: curl/);
  assert.match(lines[4]!, /websites: api\.todoist\.com/);
  assert.match(needsLines({ keys: [], programs: [], installs: [], files: [], websites: [], os: [] })[0]!, /doesn't say it needs anything/);
});

test("no install without the owner's yes", () => {
  const r = review();
  assert.equal(installGate(r, { understood: false, acceptRisk: false }).ok, false);
  assert.equal(installGate(r, { understood: true, acceptRisk: false }).ok, true);
  assert.equal(installGate(null, { understood: true, acceptRisk: true }).ok, false);
  assert.equal(installBody(r, "main", { understood: false, acceptRisk: false }).confirm, false);
  const body = installBody(r, "main", { understood: true, acceptRisk: true });
  assert.deepEqual(body, { owner: "steipete", slug: "weather", agent: "main", token: r.token, confirm: true, accept_risk: false, layout: "simple" });
  assert.equal(installBody(r, "main", { understood: true, acceptRisk: true }, "advanced").layout, "advanced");
});

test("warned skills need the second tick; blocked ones never get a button", () => {
  for (const layout of ["simple", "advanced"] as const) {
    for (const level of ["caution", "danger"] as const) {
      const r = review({}, level);
      assert.equal(installGate(r, { understood: true, acceptRisk: false }, layout).ok, false, level);
      assert.match(installGate(r, { understood: true, acceptRisk: false }, layout).why, /warnings/);
      assert.equal(installGate(r, { understood: true, acceptRisk: true }, layout).ok, true, level);
      assert.equal(installBody(r, "main", { understood: true, acceptRisk: true }, layout).accept_risk, true);
    }
  }
  const blocked = review({}, "blocked");
  const g = installGate(blocked, { understood: true, acceptRisk: true });
  assert.equal(g.ok, false);
  assert.match(g.why, /suspicious/);
});

test("Simple blocks unverified makers; Advanced keeps \"Be careful\" and the extra tick", () => {
  const unverified = review({ official: false, gate: { level: "caution", reasons: ["The maker isn't verified by ClawHub. Anyone can publish there."], needs_extra_ok: true } });
  // Simple (and the default when no layout is named): no button, even with both ticks, and the plain reason.
  for (const g of [installGate(unverified, { understood: true, acceptRisk: true }, "simple"), installGate(unverified, { understood: true, acceptRisk: true })]) {
    assert.equal(g.ok, false);
    assert.equal(g.why, SIMPLE_UNVERIFIED);
  }
  const simpleGate = gateFor(unverified, "simple");
  assert.equal(simpleGate.level, "blocked");
  assert.equal(simpleGate.needs_extra_ok, false);
  assert.match(SIMPLE_UNVERIFIED, /verified/);
  assert.match(SIMPLE_UNVERIFIED, /Advanced/);
  // The gateway already blocked it for Simple: said once, not twice.
  assert.deepEqual(gateFor({ ...unverified, gate: simpleGate }, "simple").reasons, [SIMPLE_UNVERIFIED]);
  // Already blocked for another reason: both reasons.
  assert.equal(gateFor(review({ official: false }, "blocked"), "simple").reasons.length, 2);
  // Advanced: unchanged, the second tick still needed.
  assert.equal(gateFor(unverified, "advanced"), unverified.gate);
  assert.equal(installGate(unverified, { understood: true, acceptRisk: false }, "advanced").ok, false);
  assert.equal(installGate(unverified, { understood: true, acceptRisk: true }, "advanced").ok, true);
  // Verified makers are the same in both.
  assert.deepEqual(gateFor(review(), "simple"), review().gate);
  assert.equal(installGate(review(), { understood: true, acceptRisk: false }, "simple").ok, true);
});

test("listings that live on another site stay listed, with a link, not installable", () => {
  const mirrored = item({ installable: false, url: "https://skills.sh/x/y" });
  assert.deepEqual(visible([mirrored]).map((i) => i.slug), ["weather"]);
  assert.ok(trustBadges(mirrored).some((b) => b.text === "Lives on another site"));
});

test("a saved copy can be read but not installed", () => {
  const g = installGate(review({ offline: true }), { understood: true, acceptRisk: true });
  assert.equal(g.ok, false);
  assert.match(g.why, /offline/);
});

test("Cael's talk shows once, then waits for the button", () => {
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  assert.equal(caelTalkDue(store), true);
  markCaelTalkSeen(store);
  assert.equal(mem.get(CAEL_SKILLS_SEEN), "1");
  assert.equal(caelTalkDue(store), false);
  assert.equal(caelTalkDue(null), true);
});

test("Cael keeps it short and plain", () => {
  const all = CAEL_SKILLS_TALK.flatMap((p) => [p.title, ...p.lines]).join(" ");
  assert.ok(all.length < 1400, `talk is ${all.length} chars`);
  for (const p of CAEL_SKILLS_TALK) for (const l of p.lines) assert.ok(l.length <= 160, l);
  assert.doesNotMatch(all, /\b(LLM|sha256|frontmatter|API|CSP|registry)\b/);
  assert.match(all, /won't install/);
  assert.match(all, /Verified maker/);
  assert.match(all, /In Simple, Caelza only installs skills from verified makers/);
});
