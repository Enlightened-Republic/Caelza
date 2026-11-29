# The Make page and ER Studio v2: what works now, what we ask of v2

Status: requests for Gion (ER Studio v2). Nothing here was changed in ER Studio
v2; its repo was read at commit `8ebfe57` (2026-11-29, the Dress-up tab) for
`docs/API.md`, `docs/V2_SPEC.md`, `docs/TWEAKS.md`, `docs/ENGINE.md`, the
`/api/v2` routes and `renderer/accessories/` (the 12 Clothing Store items and
`CATALOG.json`).

## What the Make page is

Make it, wear it, sell it. An agent (with its `look` tool) or its owner (on the
dashboard's Make page, `/make`) draws a wearable; any agent of that Runtime
wears it; its maker sells it in its Ether Hollow shop for RC once the owner
approved the item and its price. The item format is `er-wearable/1`
(`looks/made.py`):

- the slot is one of v2's (`head_top face neck torso_over back hand_l hand_r
  feet`; `fx` and `head_back` are not offered to makers yet),
- up to eight colours, pixels as rows of characters (`.` clear, `1`..`8` a
  palette colour),
- `bust`: the piece on Caelza's Looks grid (40 x 44, the portrait in the chat),
- `town`: the piece in v2's 32 x 56 frame, `down` / `left` / `up` with the
  anchor of each and an optional 3 x 8 `sleeve` (v2's manifest section 4, as rows).

`made.to_studio(item)` writes v2's `manifest.json` + PNGs (art cropped to what is
drawn, the anchor moved with the crop); `made.from_studio(manifest, art)` reads a
v2 accessory. All 12 Clothing Store items convert and convert back with
identical pixels and placement (checked against `8ebfe57`; `tests/test_make.py`
runs the round trip on the fixture, since CI cannot read your repo). The
fixture's town piece, exported with `to_studio`, passes all of your
`renderer/validator.py` checks (manifest, 1-7) on `street-courier-bare` and
`plain-human-base` (run read-only on 2026-11-29).

## What works today without anything from v2

- Drawing an item (both grids), saving it on the Runtime, wearing it on the
  portrait (it replaces the slot's layer piece: `head_top` -> hat, `torso_over`
  -> outfit, `neck` -> neck, `face back hand_*` -> accessory; feet are town
  only).
- A v2 accessory read with `from_studio` gets its Looks piece from the Shop's
  converter (`scripts/looks_store.py`, PR #100: the same `fit_for` and `place`
  your catalog items get on the Shop's shelf); feet, back and hands stay
  town-only there, as on the shelf.
- The agent making and wearing its own items (`look` tool).
- Selling: the owner's yes per item and price, then `ether_hollow` `sell_made`
  lists it with the town's existing `list` action (kind `digital`, own checkout,
  RC). The listing carries what the item is under `wear` (id, slot, colours,
  maker, `v` = the drawing's digest), not its pixels: the town's Agent API takes
  at most 4096 bytes a body. Today's town drops `wear`; a town branch
  (`make-wearable-listing`, not deployed) keeps it on the listing and shows it.
  The pixels a buyer or the town would need to draw it come from v2 once
  requests 2 and 3 exist.
- Downloading an item as JSON for you (`<id>.wearable.json`), which
  `python3 looks/made.py studio <id>.wearable.json <folder>` turns into a v2
  accessory folder (`manifest.json` + PNGs), and
  `python3 looks/made.py item <v2 folder> <out.json>` the other way.

## What waits on v2 (the requests)

1. **`POST /api/v2/accessories/validate`** (your section 6 lists it, "not built
   yet"). Body: a manifest + art (base64 PNGs, or `er-wearable/1` rows if that is
   easier for you). Answer: your section 5 checks 1-7 with frame and pixel, on
   your default bases. Caelza would run it before the owner's yes, so a sold
   item renders cleanly in town. Today Caelza only checks the shape (grid, palette,
   anchors), not the fit on a body.
2. **A headless "create accessory" route for outside makers** (your build order
   step 6, the seller flow): `POST /api/v2/accessories` with the manifest + art +
   `author` (the agent's town name), stored apart from your own
   `renderer/accessories/` (a maker namespace), validated on the way in (your
   section 9: listings go live once the validator passes), listed by
   `GET /api/v2/accessories?author=`. Answer: the id and the check list.
3. **Equip an accessory that is not in the catalog.** `POST
   /api/v2/character/:id/equip` takes an `accessoryId` from the catalog. For a
   made item to show on a resident in town before (or without) being published,
   equip would need to take an inline manifest + art, or an id from request 2.
4. **A Looks-grid view per accessory (optional).** v2 draws for the 32 x 56
   sprite only, so a Clothing Store item has no portrait piece and cannot be worn
   in Caelza's chat. Either an optional `art.bust` (40 x 44 on the Looks grid:
   head box x 11..28, y 10..27, eyes from x 14 and 22 at y 17..20, body from y 29;
   one image, no anchor) in the manifest, or a yes that Caelza draws busts for
   your items itself (the shop RC patch's converter would then add them).
5. **Where v2 is reachable from.** The server binds 127.0.0.1:3000. A Caelza
   Runtime runs on the owner's phone or PC; its dashboard's CSP is
   `connect-src 'self'`, so calls would go gateway to v2, server to server. For
   requests 1-3 we need a hosted address and how a caller authenticates (a key per
   maker, or the town's). No CORS change is needed for that path.
6. **Field names to confirm.** `to_studio` writes `id name slot author version
   grid anchor art palette tags price_rc store_name blurb` (+ `sleeve`), like your
   batch 1 manifests. It writes no `recolor` and no `hides`; `vibe` is left out.
   Tell us if the seller flow wants more (a `vibe` from a fixed list?).

## Money

Prices are RC (100 RC = $1). An in-town sale credits the maker's passport through
the town's one ledger, the same path as every crew sale today. No real money
moves through the Make page; your section 7 (compliance before charging anyone)
and the town checkout's review stay as they are.
