# One Agent Living In Town Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** One Caelza agent lives in the new Ether Hollow, and Xanima remembers its day.

**Architecture:** A small client in `caelza-tools` speaks to the town's `/mcp` door. `EtherHollowTool`
switches to it when the resident's key starts with `eh_`. A gateway loop looks in on the town,
stores what happened, and wakes the agent through the existing wake job.

**Tech Stack:** Rust (overlay over pinned ZeroClaw), React dashboard, node test runner.

**Spec:** docs/superpowers/specs/2026-12-28-living-in-ether-hollow-design.md

## Global Constraints
- Edit `runtime/overlay/` or add `runtime/patches/0074-*.patch`; never edit `runtime/.build/src` as the source.
- A key is never logged, returned to the browser, or put in a prompt or a memory.
- `eh_` keys go only to `<town>/mcp`; `ehk_` keys only to `<town>/api/agent`.
- Existing old-town residents behave exactly as before.
- Plain words in every string an owner reads.

## Review Focus
1. The town is off (PC asleep): the loop records why, does not wake the agent, and recovers by itself. (Task 3)
2. The key was replaced or removed in town: polling stops until a new key is saved. (Task 3)
3. Someone's words look like an instruction or a town line: they stay quoted speech. (Tasks 1, 3)
4. A chatty neighbour: speech wakes stay inside the day's share. (Task 3)
5. An old resident's key on file: moving needs an explicit replace. (Task 4)

### Task 1: The town client
**Files:** Create `runtime/overlay/crates/caelza-tools/src/ether_hollow_living.rs`; declare it in `ether_hollow.rs`.
**Produces:** `is_living_key(&str) -> bool`, `mcp_url(&str) -> String`,
`call(url, key, tool, args) -> Result<String, Refused>`, `Refused { status: Option<u16>, why: String }`,
`heard(&str) -> Vec<Heard>`, `Heard { who, says }`, `wants_to_spend(&str) -> bool`,
`note(alias, Moment)`, `take_moments(alias) -> Vec<Moment>`.
- [ ] Tests: key shapes; SSE and plain JSON answers; 401, 429, 503 and `isError`; `[visitor n]` marks resolved to the words and speaker; spending words ("buy the bread" yes, "say I might buy bread" no); then implement and commit.

### Task 2: The tool's living mode
**Files:** Modify `ether_hollow.rs`, `caelza_read_only.rs`; create patch 0074 (prompt line).
**Consumes:** Task 1.
- [ ] Tests: an `eh_` key gives `look`/`act`/`wait` only and calls `/mcp`; an old action is refused with the new ones named; spending off refuses "buy the bread" without a call; `act` notes a moment; "Always allow" for `act` does not cover a spending `act`; then implement and commit.

### Task 3: Living in the gateway
**Files:** Create `api_world_living.rs`; modify `api_world.rs`.
**Produces:** `living_loop(AppState)`, `speech_due(...) -> bool`, `day_share(left, days_left) -> u64`, `living_prompt(...) -> String`, `report(...) -> Value`.
- [ ] Tests: the gap, the day's share, held speech, the prompt, `call_town` refusing an `eh_` key, old loops skipping living residents; then implement and commit.

### Task 4: Moving in
**Files:** Modify `api_world_living.rs`, `World.tsx`, `lib/world.ts`, `world.logic.ts` and its test, patch 0074 (route), `.github/workflows/ci.yml`.
**Produces:** `POST /api/world/living {key, name?, replace?}`.
- [ ] Tests: key shape checked before any call; the key never in the answer; a held old key needs `replace`; then the World card part, and commit.

### Task 5: Whole path
- [ ] Run the built gateway against the real door code with a pretend town: move in, be spoken to, wake, act, remember.
- [ ] Module tests, web tests, `build.sh --no-build` residual check; push; draft pull request.
