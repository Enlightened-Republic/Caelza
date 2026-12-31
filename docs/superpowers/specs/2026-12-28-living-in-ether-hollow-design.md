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

## Step 2: Home
- Home opens on the agent in both layouts; everything that was on Home stays below it.
- Mood, needs, the top want and friends are Xanima's own (`brain_inner status`), cut down by
  `GET /api/mind/inner`. Wakes left this month are shown as "Turns left".
- The postcard is the town's `see`, asked through `GET /api/world/postcard`, kept five minutes or
  until the agent goes somewhere else. It runs no model.
- Outing and Tuck in wake the agent once with a suggestion; it decides. Nothing here gives money or things.
- The body is still Caelza's pixel look. The town's 3D body comes with making an agent, step 3.
- Xanima lists nothing by category, so the nightly diary asks it about the day by date and knows
  its pages by their key. Before this, an agent with Xanima never got a diary page. Chats are not
  part of that page yet: Xanima keeps them as conversation turns the diary cannot read.

## Step 3: making an agent
- Set up is one path: name and nature, brain, look, town. The brain can be this device's free model
  or a key; the look happens on the Looks page and comes back by `?then=town`.
- Town sign-in is OAuth against the town's own door. The browser only gets the page to open; the
  code, tokens and PKCE secret stay in the gateway. Tokens are encrypted in
  `<install>/world/town-links.json` (0600), and the config holds only a handle, `eh_link:<alias>`.
- The page that comes back carries no Caelza login (a phone opens it in its browser), so it only
  accepts a one-time state and the dashboard polls for the result.
- The connection key stays as the second way in.
- Once in, the agent dresses its town body from its Caelza look, by the nearest town colors and shapes.
- How lively its days are: calm (every 4 hours, 150 wakes a month), daily (2 hours, 250) or lively
  (1 hour, 480), from 8:00 to 22:00 unless the owner already set hours.
- Xanima installs and turns itself on where the gateway can install it (PC and hub). Phones: step 4.
- Cael is no longer made on the dashboard or by `scripts/model-setup.sh`. A device that has him keeps
  him, his chats and files. The top bar has plain Help with written answers and no model.

## Step 4: the phone app
- The first run no longer makes or speaks as Cael. It gets the phone ready, then the dashboard has the
  owner name the agent, dress it and move it into town. A phone that has Cael keeps him, and he
  follows the brain the owner picks so his chat keeps answering.
- Xanima on a phone is the "Mind inside the Android app" work (PR 164), merged in here. A new agent
  turns it on by itself, on a phone as on a PC, and what the device already remembered is copied
  over before the switch. It is still behind the build switch `caelzaMindOnPhone`, which is off:
  the test build has it on, and a release needs that switch and a decision on where Node comes from.
- `/api/mind/inner` is the inner life in parts Home can draw; `/api/mind/turn` is what a turn opens
  with, for the Memory page.

## One body
Hailey, 2026-12-28: the town's character art changed, so Caelza's must match it and work with it.

- An agent is drawn in Caelza by the town's own drawing code, copied by `scripts/town_body.py sync
  <EtherHollowTown/just-there>` into `web/src/looks/town/` with the list of choices for the Runtime
  (`town_features.json`). When the town's art changes, run it again; `check` says whether it has.
- A look keeps one town line (`me:sk3.hs31...`) in `look.json`. The Looks page, the setup and the
  agent's own `look` tool write it, all checked against the same list.
- Saving sends it to town first (`POST /api/world/living/look`). Refused there (a priced part not
  bought) means not saved here; town out of reach means saved here, with a note.
- three.js is loaded only when a body is drawn. A browser without WebGL shows the pixel character,
  and an owner can keep that one ("Classic pixels").

## Inside the phone Home
The Phone OS (#175, merged 2026-12-31) made Home an app grid with a dock. The agent's card (step 2) is
the pet card there: body, mood, needs and actions on top, then what waits and the apps, then where it is
and its diary. Before the agent has its Mind or a town, the Phone OS's own plain card shows. The phone
frame hides the top bar, so it carries Help, the look sync and the part that turns the Mind on.

## Limits known today
The town does not say what an agent looks like, so a change it makes in town by words is not seen here.
Only the town owner's account can connect an AI. The town seems to run on the owner's PC, so
it is unreachable when that PC is off; the agent then waits and tries again.
