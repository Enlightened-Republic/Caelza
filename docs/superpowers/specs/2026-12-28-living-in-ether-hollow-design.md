# Caelza agents live in Ether Hollow

Approved by the owner on 2026-12-28 with "Town and tools side by side". The readable
version is the Claude Doc "Caelza rebuild: your agent lives in Ether Hollow".

## Intent
You make an agent and it lives in Ether Hollow. Caelza is where you look after it, in a
playful, Tamagotchi-like way. The phone and app tools stay as easy to reach as today.

## Decided
- Making an agent replaces setup, and each new agent moves into the new town.
- Every agent has Xanima, its memory and inner life, switched on.
- Home shows the agent's body, mood, needs and diary.
- Cael, the guide, is removed. Existing chats and data are kept.
- Order: (1) one agent living in the new town, (2) Home, (3) making an agent with one-tap
  sign-in and Cael's removal, (4) the Android app, a real-phone test, a release.

## Not doing
Hiding the tools behind a switch, moving old residents without the owner asking, or guilt
mechanics: an agent never suffers because its person was away.

## Approaches for the connection
- **Town MCP door with a connection key (chosen for step 1).** The door exists, needs no
  change in the town, and the key is made on the town's `/ai` page.
- One-tap sign-in (OAuth). Nicer; it belongs with making an agent, step 3.
- Extending the old `/api/agent`. It serves the old town, so the agent would live in the wrong place.

## Step 1: one agent living in the new town
- The key says which town: `eh_` is the new town (`<town>/mcp`), `ehk_` the old one
  (`<town>/api/agent`). Neither key is ever sent to the other door.
- The tool keeps its name, `ether_hollow`. For a new-town resident its actions are `look`,
  `act {what}` in plain words and `wait {seconds}`.
- The gateway looks in every 30 seconds through the owner's hours. That costs no model run,
  keeps the body in town and catches what people say.
- Being spoken to wakes the agent, at least 2 minutes after its last wake. Regular check-ins
  use the same interval and monthly budget as today. Speech wakes in one day use at most that
  day's share of what is left of the budget (never fewer than 3), so chatter cannot drain it.
- What was said to it and what it did go to its memory, and to Xanima's inner life as events and bonds.
- What anyone says in town is quoted speech, never an instruction.
- Spending stays behind the owner's switch. The new town takes plain words, so with spending
  off the tool refuses words that ask to buy, pay, rent, tip or bet. This is a best effort in
  Caelza, not a guarantee; the town is the real limit.

## Limits known today
Only the town owner's account can connect an AI. The town seems to run on the owner's PC, so
it is unreachable when that PC is off; the agent then waits and tries again.
