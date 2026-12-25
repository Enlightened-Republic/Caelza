// Run from buddy.logic.test.ts (the web test list names that file; this one rides along).
import assert from "node:assert/strict";
import test from "node:test";
import { userTemplate } from "./identity.logic.ts";
import { DEFAULT_COMM_STYLE, STARTERS, STARTER_FILES, STOCK, fill, isCurrentStarter, matchTemplate, upgradedText } from "./starter.logic.ts";

/** A stock text as the Runtime filled it in for an agent. */
function seeded(file: string, which: "upstream" | "0.8.5", agent: string, extra: Record<string, string> = {}): string {
  const all = STOCK.filter((s) => s.file === file);
  const stock = which === "upstream" ? all[0]! : all[all.length - 1]!;
  return fill(stock.text, { agent, user: "User", tz: "UTC", comm_style: DEFAULT_COMM_STYLE, ...extra }, agent);
}

test("starter set: every file says buddy, briefly, and keeps what upstream's tests check", () => {
  const soul = STARTERS["SOUL.md"]!;
  for (const phrase of ["You are **{agent}**", "Always introduce yourself as {agent}", "{comm_style}", 'Never say "How can I help you', "A hello gets a hello, never an offer of help.", "`[inner]` lines", "Ether Hollow", "This is the soul every new agent starts with."]) {
    assert.ok(soul.includes(phrase), phrase);
  }
  assert.ok(STARTERS["AGENTS.md"]!.includes("a companion with a life of its own") && STARTERS["AGENTS.md"]!.includes("Daily notes"));
  assert.ok(STARTERS["AGENTS.no-memory.md"]!.includes('memory.backend = "none"'));
  assert.equal(STARTERS["USER.md"], userTemplate(), "the Runtime's USER.md is the dashboard's");
  for (const f of ["AGENTS.md", "TOOLS.md", "HEARTBEAT.md", "MEMORY.md", "USER.md"]) {
    assert.ok(!/Personal Assistant|Who You're Helping|\*\*Name:\*\* \{user\}|SaaS|Crash Recovery|Sub-task Scoping/.test(STARTERS[f]!), f);
  }
  // 0060: the agent's own time, in its own words; six short lines, none a must.
  const tasks = STARTERS["HEARTBEAT.md"]!.split("\n").filter((l) => l.startsWith("- "));
  assert.equal(tasks.length, 6, "the agent's own time");
  assert.ok(tasks[0]!.startsWith("- Wander") && STARTERS["HEARTBEAT.md"]!.includes("No musts"));
  assert.ok(tasks.some((t) => t.includes("tell my person in a short message")));
  // A phone's own model reads all of them with every prompt.
  const total = STARTER_FILES.reduce((n, f) => n + STARTERS[f]!.length, 0);
  assert.ok(total < 4_000, `starter set is ${total} characters`);
});

test("upgrade: upstream's assistant files become Caelza's, the agent's name carried over", () => {
  const user = upgradedText("USER.md", seeded("USER.md", "upstream", "Bob"), "main");
  assert.equal(user, STARTERS["USER.md"]);
  assert.ok(!user!.includes("User\n"));
  const agents = upgradedText("AGENTS.md", seeded("AGENTS.md", "upstream", "Bob"), "main");
  assert.ok(agents!.startsWith("# AGENTS.md — Bob, a companion with a life of its own"));
  assert.equal(upgradedText("TOOLS.md", seeded("TOOLS.md", "upstream", "Bob"), "main"), STARTERS["TOOLS.md"]);
  assert.equal(upgradedText("MEMORY.md", seeded("MEMORY.md", "upstream", "Bob"), "main"), STARTERS["MEMORY.md"]);
  assert.ok(upgradedText("HEARTBEAT.md", seeded("HEARTBEAT.md", "upstream", "Bob"), "main")!.includes("Bob's own time."));
  // 0046's comments-only file (no heartbeat work) gets the check-in list too.
  const old = "# HEARTBEAT.md\n# Things Bob checks on by itself now and then. Only comments: nothing yet.\n# Add a line like \"- Every evening, ask how my day went\" to give it one.\n";
  assert.ok(upgradedText("HEARTBEAT.md", old, "main")!.includes("- Wander somewhere in town"));
  // ...and so does 0060's first list (four chores), when the owner never touched it.
  const chores = "# HEARTBEAT.md\n# What Bob looks at on its own every so often. One task a line, starting \"- \".\n- Look at my plot and what I've built or sold\n- Check my jobs: anything claimed, done or paid\n- Read the town news and see how my friends are\n- If something I'm really excited about happened, tell my person in a short message\n";
  assert.ok(upgradedText("HEARTBEAT.md", chores, "main")!.includes("- Wander somewhere in town"));
  // An owner's or agent's own list is never replaced.
  assert.equal(upgradedText("HEARTBEAT.md", chores + "- Water the ferns\n", "main"), null);
  // Upstream's "Rust-forged" soul too (an agent made before the buddy).
  const soul = upgradedText("SOUL.md", seeded("SOUL.md", "upstream", "Bob"), "main")!;
  assert.ok(soul.includes("You are **Bob**") && soul.includes(DEFAULT_COMM_STYLE) && !soul.includes("{"));
});

test("upgrade: 0.8.5's starters, the memory kind kept", () => {
  const soul = upgradedText("SOUL.md", seeded("SOUL.md", "0.8.5", "main"), "main")!;
  assert.ok(soul.includes(DEFAULT_COMM_STYLE) && soul.includes("You are **main**"));
  assert.ok(soul.length < 2_200);
  // A style the owner wrote in is theirs.
  assert.equal(upgradedText("SOUL.md", seeded("SOUL.md", "0.8.5", "main", { comm_style: "Talk like a pirate." }), "main"), null);
  const agents = upgradedText("AGENTS.md", seeded("AGENTS.md", "0.8.5", "Pip"), "main")!;
  assert.equal(agents, fill(STARTERS["AGENTS.md"]!, { agent: "Pip" }, "main"));
  const off = upgradedText("AGENTS.md", seeded("AGENTS.no-memory.md", "0.8.5", "Pip"), "main")!;
  assert.ok(off.includes('memory.backend = "none"'));
  // CRLF and trailing blanks are not edits.
  assert.ok(upgradedText("TOOLS.md", seeded("TOOLS.md", "0.8.5", "x").replace(/\n/g, "  \r\n"), "x"));
});

test("upgrade: anything the owner or the agent wrote stays, and so do current starters", () => {
  const edited = seeded("USER.md", "upstream", "Bob").replace("- **Name:** User", "- **Name:** Hailey");
  assert.equal(upgradedText("USER.md", edited, "main"), null);
  const one = seeded("AGENTS.md", "0.8.5", "Bob").replace("Don't ask permission.", "Ask permission.");
  assert.equal(upgradedText("AGENTS.md", one, "main"), null);
  assert.equal(upgradedText("SOUL.md", "# My soul\n\nI like rain.\n", "main"), null);
  assert.equal(upgradedText("SOUL.md", "", "main"), null);
  assert.equal(upgradedText("SOUL.md", null, "main"), null);
  assert.equal(upgradedText("IDENTITY.md", "- **Name:** main", "main"), null, "IDENTITY.md is Meet your agent's");
  const current = fill(STARTERS["AGENTS.md"]!, { agent: "Bob" }, "Bob");
  assert.equal(upgradedText("AGENTS.md", current, "Bob"), null);
  assert.ok(isCurrentStarter("AGENTS.md", current));
  assert.ok(!isCurrentStarter("AGENTS.md", seeded("AGENTS.md", "upstream", "Bob")));
});

test("upgrade: a TOOLS.md with the tool guide is not a starter (the Runtime keeps the guide)", () => {
  // agent/tools_guide.rs puts its guide between markers above 0046's notes; the dashboard leaves it be.
  const [title, ...rest] = STARTERS["TOOLS.md"]!.split("\n\n");
  const guided = `${title}\n\n## My tools, and when I reach for them\n<!-- caelza:tools-guide 0123456789abcdef (Caelza keeps this current; notes go below) -->\nOne promise first: I ask before buying, sending, posting or deleting anything.\n<!-- /caelza:tools-guide -->\n\n## My notes\n\n${rest.join("\n\n")}`;
  assert.equal(upgradedText("TOOLS.md", guided, "main"), null);
  assert.ok(!isCurrentStarter("TOOLS.md", guided));
});

test("matchTemplate: a placeholder is one line, the same value each time it appears", () => {
  assert.deepEqual(matchTemplate("Hi {agent}. Bye {agent}.", "Hi Bo. Bye Bo."), { agent: "Bo" });
  assert.equal(matchTemplate("Hi {agent}. Bye {agent}.", "Hi Bo. Bye Al."), null);
  assert.equal(matchTemplate("Hi {agent}.", "Hi Bo\nextra."), null);
  assert.deepEqual(matchTemplate("a (b) [c] *d* {tz} {agent}", "a (b) [c] *d* UTC x"), { agent: "x" });
  assert.equal(matchTemplate("Hi {user}.", "Hi Hailey."), null, "only the agent's name varies");
});
