# Making an agent (step 3) Implementation Plan

**Goal:** Setup makes an agent, turns its Mind on and moves it into Ether Hollow with one tap; Cael is gone.

**Architecture:** The gateway is an OAuth client of the town (`/.well-known/oauth-authorization-server`,
dynamic registration, PKCE, loopback redirect). The config keeps a handle (`eh_link:<alias>`) where a pasted
key would be; the tokens behind it sit encrypted in `<install root>/world/town-links.json` and are renewed
in one place, the door's `post`, so every existing path (looks, wakes, postcard, the tool) works unchanged.

**Spec:** `docs/superpowers/specs/2026-12-28-living-in-ether-hollow-design.md`

## Constraints
- A token goes only to the town it came from. The handle itself never leaves the device.
- The way back needs `https` or a loopback address (the town's rule); elsewhere the owner pastes a key.
- The callback has no login of its own: a random, single-use, ten-minute `state` stands in for it.
- Nothing is saved until the town has answered with the new connection.
- Cael's agent, chats and files on a device that has him stay; nothing makes, shows off or updates him.

## Tasks
1. `ether_hollow_link.rs` (tools): `Link`, `bearer`, `renew`, `save`, `forget`; `post` asks it for the token and
   tries once more after a 401. Tests: another town's address is refused, an old token is renewed once, a dead one says sign in.
2. `api_world_link.rs` (gateway): `POST /api/world/link` (start), `GET /api/world/link` (how it is going),
   `GET /api/world/link/back` (the town's answer). `move_in` is shared with the pasted key.
3. `townLook` (web): the pixel look as the town's look string, so the 3D body matches. Only free pieces.
4. Setup: after the brain, a "Move into Ether Hollow" screen; the Mind installs in the background where it can.
5. Cael: no button, no voice, no creation (web, app, `model-setup.sh`).
6. End to end against the town's real door code, then CI.

## Review focus
- The owner says no on the town's page, or closes it. - The town restarts between start and answer.
- Two agents signed in one after the other. - The account may not connect an agent. - Caelza is open from another device.
