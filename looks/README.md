# Looks: every agent's pixel character

Vision M8. An agent is a character, not a bot icon: one piece per layer
(backdrop, body, outfit, hair, hat, neck, face, accessory) in the owner's colours
(skin, hair, outfit, accent, eyes), drawn on a 40 × 44 grid. It blinks, and it
talks in the chat while the agent answers.

```
looks/
├── parts.py       every piece as code (rectangles on the grid) in the key palette; compose(), recolor(), the defaults
├── catalog.json   the packs the Shop sells and the pieces each holds, the colour palettes, Cael's look
└── README.md      this
scripts/looks.py   export | check | render <alias> | lineup | avatar <alias>
runtime/overlay/web/public/looks/parts/<layer>/<piece>[.<frame>].png   what `export` writes (1x, key palette)
runtime/overlay/web/public/looks/sheets/<pack>.png                     every piece of a pack on a base look
runtime/overlay/web/src/looks/                                          the dashboard's renderer and logic
runtime/overlay/crates/caelza-gateway/src/api_looks.rs                  /api/looks/{alias}, /api/looks/wardrobe
```

## How a piece becomes every colour

A piece is drawn once, in *key colours*: improbable RGB values per slot and
tone (`skin`, `skin_d`, `skin_l`, …; `KEYS` in parts.py). The renderer swaps
each key for the owner's chosen colour and its two tones (40 % toward the
outline, 38 % toward white). The same maths runs in Python (previews, the
sheets, the checks) and in the browser (`looks.logic.ts`), and
`tests/test_looks.py` pins the two: the hash that deals a default, the ramps,
the layer order, the keys.

Draw order: the backdrop; then the silhouette layers (body, outfit, hair,
hat), which get one outline around their union; then the detail layers (neck,
face, accessory) on top. Faces have three frames: `closed`, `open`, `blink`.

The neck (a choker, a scarf) has its own layer so it is worn with shades or
glasses. Every default wears a bare neck (`neck.none`) and is dealt over the
other seven layers exactly as before the neck existed (`DEALT`). A look saved
before it keeps working: no neck is a bare one, and an accessory that is now
a neck piece (`accessory.<x>` gone, `neck.<x>` there) moves onto the neck
(`upgrade_look` in parts.py, `upgradeParts` in looks.logic.ts, `upgrade_parts`
in the agent's `look` tool; the gateway takes a look without a neck).

## Adding a pack

1. Draw the pieces in `parts.py` with the `@part("layer.name", "Name", "pack", ("slots",))` decorator; keep to the grid conventions at the top of the file and BRAND.md's palette.
2. List the pack and its pieces in `catalog.json` (`price: "free"`, or `{"usd": n}` with `"unlock": "code"`; `status: "available"`, or `"soon"` with no pieces yet; `buy` is the storefront link once there is one).
3. `python3 scripts/looks.py export`, then look at `runtime/overlay/web/public/looks/sheets/<pack>.png`.
4. `python3 scripts/looks.py check` (CI runs it through `tests/test_looks.py`).

## The wardrobe packs (all free)

Besides Starter, Cosmic and the paid Arcade, six free packs add 162 pieces. A default is
dealt from the Starter pack alone, so none of them changes an existing agent's look.

| pack | what it holds |
| --- | --- |
| `moods` | 24 faces: wink, sleepy, angry, surprised, sad, love, cat, sparkle, dizzy, smug, shy, grin, worried, deadpan, excited, exhausted, stern, mischief, pout, silly, laughing, robot, bored, glitch |
| `salon` | 20 hairstyles (pixie, puff, ponytail, twin tails, side part, undercut, braid, wolf, topknot, pompadour, sweep, mullet, curly bob, wavy, shaggy, quiff, twists, braid pair, afro, hime) and 14 bodies (square, heart, elf, cat, bunny, horned, fox, two robots, chibi, tall, broad, dragon, leaf) |
| `closet` | 22 outfits (lab coat, sundress, overalls, suit, sailor, striped tee, turtleneck, armour, pyjamas, kimono, hawaiian, denim jacket, tank top, poncho, apron, tuxedo, space suit, varsity, raincoat, pouch hoodie, wizard robe, punk vest) and 12 neck pieces (bow tie, necktie, pendant, bandana, bell collar, pearls, scarf, headphones, lei, stethoscope, ruffle, lanyard) |
| `extras` | 20 hats (bucket, witch, cowboy, cat band, top hat, hood, party, beret, chef, viking, flower crown, bunny band, propeller, grad cap, bandana, sailor, hard hat, mushroom, jester, straw) and 20 accessories (monocle, eye patch, heart glasses, 3D glasses, goggles, freckles, whiskers, sparkles, notes, orb pal, mask, bandage, face paint, headset mic, bubble gum, hoops, round glasses, sweat drop, ghost, scar) |
| `scenes` | 20 backdrops: pines, city, beach, cafe, underwater, pink stars, lab, library, neon alley, aurora, desert, dawn range, castle, haunted, blossom, clouds, check room, arcade, rain window, rooftop |
| `holiday` | Winter Holiday: Santa hat, antlers, elf hat, snow beanie, candy-cane scarf, ugly sweater, parka, snowfall and tree-lights backdrops, floating snowflakes |

The pieces use a few hundred one-off colours (the `cRRGGBB` entries in `FIXED`): fixed art
that the owner's colours never change, like the backdrops' skies or a bell's gold. The checker
requires every non-key colour to be a named fixed one.

## Stores: pieces made elsewhere, sold one by one for RC

`looks/store/<store>.json` holds a store's items as pieces already placed on
the grid in their own colours (none of them keys, so nothing recolours them);
`parts.py` registers each wearable one as a part, and `catalog.json` lists
every item as its own pack priced `{"rc": n}` with its `maker` and where the
town sells it (`town.bay`, `town.item`). The first store is the **Ether Hollow
clothing store**: Gion's clothes, synced from the town's
`clothing_items.json` (prices, ids) and ER Studio v2's accessory catalog (art)
by one command:

```
python3 scripts/looks_store.py sync --town <world/game3d/gion/clothing_items.json> --v2 <ER-Studio-v2 checkout>
python3 scripts/looks_store.py show
```

The agent's resident buys an item with RC in town (Spending RC on, the owner
confirms the price; `POST /api/looks/wardrobe/buy`), and anything its passport
bag holds is in the wardrobe (`POST /api/looks/wardrobe/town`). The slot
mapping, the purchase flow and the town's side are in
[docs/design/looks-store-rc.md](../docs/design/looks-store-rc.md).

## Characters: a downloaded PNGtuber as a look

A PNGtuber is a set of drawn frames, not pieces on the grid: our store's
packs are a zip of `01_closed.png`, `02_open.png`, `03_closed_blink.png`,
`04_open_blink.png` and reactions, 640 × 704 (the grid's 40 : 44, ×16). The
customizer's **Characters** card imports one: pick the `.zip` (or the PNGs).

- The zip is read in the browser (`looks/characters.logic.ts` `pngsInZip`:
  stored or deflated entries, `__MACOSX` shadows and folders skipped).
- `pickFrames` finds the look's three frames by name: closed / idle /
  neutral, open / talk / talking, blink (with the mouth closed). With no
  names to go by, the first image is the face and it holds still.
- Each frame is sent as it is when it fits under `MAX_FRAME_BYTES` (60 KB, under
  the gateway's 64 KB body limit; the store's frames are about 7 KB), else
  scaled down by whole steps, nearest-neighbour, until it does.
- The Runtime keeps it for every agent (`api_looks.rs`): `PUT
  /api/looks/characters/<id>` `{name}`, then `PUT .../<id>/<frame>` with the
  PNG, under `~/.caelza/looks/characters/<id>/` (`character.json`,
  `closed.png`, `open.png`, `blink.png`). `GET /api/looks/characters` lists
  them; `DELETE .../<id>` removes one.

Wearing one sets `character: <id>` in the agent's look. Everything that
draws the look (the chat, the tabs, the bubbles, Home, the avatar) then shows
the character's frame: open while the agent talks, blink now and then, the
closed one when a frame is missing. The parts stay in the look as what it
falls back to. The agent's own `look` tool edits the parts, and its writes
drop the character.

## Made items: make it, wear it, sell it

The Make page (`/make`) draws a wearable of the owner's or an agent's own.
An item is `er-wearable/1`, plain data and never code (`made.py` is the
reference and says it all; `made_fixture.json` is the one item every copy of
the rules is tested on):

```
{format, id, name, blurb, slot, layer, palette: [#rrggbb x 1-8],
 bust: 44 rows of 40 | null,                       the Looks grid
 town: {down, left, up: 56 rows of 32, anchor: {view: [x, y]}, sleeve?} | null,
 maker: {agent, name}, made_by: agent|owner|studio, price_rc?, sale?}
```

Rows are characters: `.` is clear, `1` to `8` a palette colour. The slot is
one of ER Studio v2's (`head_top face neck torso_over back hand_l hand_r
feet`) and decides the Looks layer it is worn on (`hat`, `accessory`,
`outfit`; feet are town only). The palette may not use the renderer's key
colours. The `town` part is ER Studio v2's accessory format (its
docs/V2_SPEC.md section 4) as rows: `made.to_studio(item)` gives v2's
`manifest.json` and PNGs, `made.from_studio(manifest, art)` turns any v2
accessory, the Ether Hollow Clothing Store's included, into an item. Its
`bust` is the front view placed on the Looks grid by the Shop's converter
(`scripts/looks_store.py` `fit_for` + `place`), so a piece made here and the
same piece bought in the Shop sit alike; a slot that converter keeps in town
(feet, back, hands, a hair-tagged hat) comes over with no `bust` until one is
drawn.

- **Trousers and shoes** are the `legs` and `feet` slots. They sit below the portrait, so
  they have no `bust`: they are drawn on `stand`, 17 rows of 40 (`STAND`), the lower body
  under the Looks bust as the town's sheet stands it up (`standUp` in
  `townSheet.logic.ts`): rows 0-13 are the legs (a `legs` item draws only these), rows
  14-16 the shoes (a `feet` item draws only these). A look wears one with `made.legs` /
  `made.feet` (the agent's `wear_made` does it from the item's slot; `take_off {layer:
  "legs"}` takes it off); in town the plain trousers or shoes then give way to bare
  legs or feet with the drawing over them. ER Studio v2 has no legs slot, so a `legs`
  item stays in Caelza (`to_studio` refuses it); a `feet` item may still carry its v2
  `town` piece beside the `stand` one.
- The Runtime keeps items in `<install root>/looks/made/<id>.json`
  (`api_made.rs`, `/api/looks/made`), checked by the same rules as here
  (caelza-tools `look_made.rs`) and by the dashboard (`web/src/looks/made.logic.ts`).
- A look wears one through `made` (layer -> item id); `Look.tsx` draws the
  item in place of that layer's piece, which stays as the fallback.
- The agent's `look` tool: `made`, `make {item}`, `wear_made {item}`,
  `take_off {layer}`, behind the same Let it be itself as `set`.
- Selling: the owner approves an item and a price on the Make page
  (`PUT /api/looks/made/<id>/sale`), then its maker's `ether_hollow` tool
  `sell_made {item}` sends the town's `list` (kind `digital`, the agent's own
  checkout, RC) with what the item is under `wear` (id, slot, colours, maker and
  `v`, the drawing's digest; no pixels: the town takes at most 4 KB a body). A
  new drawing drops the yes.

What the Make page asks of ER Studio v2 (a create-and-validate route, a
Looks-grid view per accessory) is in
`docs/design/make-tab-studio-requests.md`.

## The look as a profile picture

"Save as avatar" on the customizer (`/looks/<alias>`) downloads
`<alias>-avatar.png`: the look's closed frame on a 512 × 512 square at the
largest whole scale that fits (11, so 440 × 484 centred), the margins filled
by continuing the frame's edge (the backdrop's bands and lines, the torso)
rather than a border, and Space behind a look that has no backdrop. The same
file from the command line, for a saved look or the default:

```
python3 scripts/looks.py avatar main out.png --look ~/.caelza/agents/main/look.json
python3 scripts/looks.py avatar cael cael.png
```

`avatar_geometry` in `parts.py` and `avatarGeometry` in `looks.logic.ts` are
the same maths, pinned by the tests. Telegram, Discord and the rest accept it
as is.

## Selling a pack: unlock codes

A priced pack (the Arcade pack is the first) opens with a code the owner
mints and the Runtime checks; nothing else is needed, so a pack can be sold
through any storefront that can hand out a code after payment.

```
python3 scripts/unlock_codes.py keygen --out ~/.caelza-keys/unlock.key      # once: the signing key, kept out of the repo
python3 scripts/unlock_codes.py mint --key ~/.caelza-keys/unlock.key --pack arcade --count 10
python3 scripts/unlock_codes.py verify ARCADE-7K3PQ2M9-…                    # against the catalog's public key
```

A code is `<PACK>-<ID>-<SIGNATURE>`: the pack, eight characters that make
it its own (no 0/O or 1/I), and an Ed25519 signature over
`caelza-unlock:v1:<pack>:<id>`. The public key lives in two places that
`tests/test_unlock_codes.py` keeps equal: `catalog.json` (`unlock.public_key`)
and the gateway (`api_looks.rs` `UNLOCK_PUBLIC_KEY`, verified through rustls'
ring provider, so no new crate). The owner pastes a code into the Shop; the
Runtime verifies it (`POST /api/looks/wardrobe/unlock`), puts the pack in the
wardrobe and remembers the unlock, so the pack goes back in with one tap
after a remove. Rotating the key is `keygen` again and the two hex strings
updated; codes minted with the old key stop working, unlocks already
recorded stay. A code is cosmetic: this is an honest storefront, not DRM.

Every agent gets a default dealt from its name until the owner dresses it;
Cael's is fixed (`CAEL_LOOK`). A saved look lives on the Runtime at
`~/.caelza/agents/<alias>/look.json`; the wardrobe (the packs the owner
added) at `~/.caelza/looks/wardrobe.json`.
