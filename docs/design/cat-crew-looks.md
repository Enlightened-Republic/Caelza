# The Cat Crew in the Shop: Gion's cats, built to be dressed

Status: **built on the Caelza side; prices settled as a rare collection (2026-12-26); the town shelf `bay_gion_cats` is added in the world repo** (2026-12-26).

Hailey, 2026-12-26: *"put some for sale on the caelza shop with the option to
customize them."* This updates her 2026-11-29 call that the Shop's shelf is not
premade PNGtuber characters ([looks-store-rc.md](looks-store-rc.md): agents make their own
looks). The answer to both is the same: sell Gion's four cats **as look pieces, not as flat
pictures**. A flat PNGtuber cannot be recoloured or dressed; a piece on the grid is recoloured by
the owner's colour pickers and mixed with every other piece the owner has.

![Each cat in three fur colours, then mixed looks](screens/cat-crew-contact-sheet.png)

*The contact sheet: `python3 scripts/looks.py cats out.png`. Each cat whole in three fur
colours (rows), then four mixed looks that borrow pieces across cats and from the Starter's
own clothes.*

## What is for sale

Gion's PNGtubers (`Products/PNGTuber Avatars/`: Gamer, Knight, Cowboy and Chef Cat) are
characters in cat-ear gear: a cat-ear headset, a cat-ear helm, a hat the ears poke through, a
toque with ears. The Shop sells them as a **cat head plus that cat's costume**, one pack per cat,
and a bundle. All redrawn natively on Caelza's 40 x 44 bust (not scaled down from the 640 x 704
art), in the house style: limited palette, outlined silhouette.

| Pack | Pieces (layer) | Slots it recolours | RC |
|---|---|---|---|
| `eh_cat_gamer` Gamer Cat | Gamer Cat head (body), Cat-ear headband (hat), Gamer headset (accessory), Gamer hoodie (outfit), Console pendant (neck) | skin; accent is the glow; outfit the hoodie | 500 |
| `eh_cat_knight` Knight Cat | Knight Cat head, Cat-ear helm (hat), Knight armour (outfit), Steel gorget (neck) | skin; outfit is the steel, accent the crest and the red panel | 500 |
| `eh_cat_cowboy` Cowboy Cat | Cowboy Cat head, Cowboy hat (hat), Cowboy vest (outfit), Bandana (neck) | skin; outfit the leather, accent the hat band and the bandana | 500 |
| `eh_cat_chef` Chef Cat | Chef Cat head, Chef toque (hat), Chef jacket (outfit), Neckerchief (neck) | skin; outfit the whites, accent the apron and the neckerchief | 500 |
| `eh_cat_crew` Cat Crew | all four packs, 17 pieces; no parts of its own | everything above | 1,750 (instead of 2,000) |

Maker `gion` on every one; the Shop says "by Gion". RC only, like the clothing shelf: no dollar
price anywhere.

## How "customize" works, with no new renderer

A Caelza piece is drawn once in *key colours* and the renderer swaps them for the owner's
colours ([looks/README.md](../../looks/README.md)). The cats use exactly that:

- **The fur is the `skin` key.** Each cat head is a `body` piece (like Sprout and Bot): the head
  box, ears with pink insides, cheek fluff, a lighter muzzle and whisker lines, all in the `skin`
  key and its two tones, so the owner's skin colour picker is the fur picker. The four heads are
  four markings on that one shape: **Gamer** plain with a lit muzzle, **Knight** a tabby (brow M,
  cheek bars, dark ear tips), **Cowboy** a pointed cat (dark nose and mouth mask, dark ear tips),
  **Chef** a bicolour (a white blaze, a white muzzle, a dark patch over one eye). The markings are
  tones of the fur plus white, so they hold in any colour (see the dark, ginger and cream rows).
- **The costume is on the other keys, one convention across all four cats:** `outfit` is the main
  cloth or metal (the hoodie, the steel, the vest and the hat leather, the chef whites) and
  `accent` the trim (the glow, the crest and red panel, the hat band and the bandana, the apron).
  The owner picks both colours as for any piece. A few details are fixed colours on purpose (gold
  buttons and badges, the pink inside an ear, the black of a headset's mic).
- **Every piece is independent.** A hat is a `hat`, a jacket an `outfit`, a pendant a `neck`
  piece, the headset an `accessory`. Wear the Cowboy hat on the Chef head with the Knight's
  armour, put a Gamer headset over a Chef jacket, give a cat head the Starter's beanie and
  bomber (the contact sheet's bottom row). The cats' headgear carries its own cat ears (as in the
  source art, where the ears are part of the hat), so a helm or a toque keeps its ears on any
  head; the Cowboy hat's ears are `skin` pieces coming up through the crown, so they take the
  fur colour.
- **Part ids** are `body.cat_<cat>`, `hat.cat_gamer_ears`, `hat.cat_knight_helm`,
  `hat.cat_cowboy_hat`, `hat.cat_chef_toque`, `outfit.cat_<cat>_<name>`, `neck.cat_<cat>_<name>`,
  `accessory.cat_gamer_headset`; the drawing is `looks/parts.py` "the Cat Crew", the PNGs are
  exported with the rest (`scripts/looks.py export`).

Agents get them too: the agent's own `look` tool wears any piece its owner's wardrobe holds
(`owned_packs`), the cats' included.

## The bundle

The catalog had no bundles. `eh_cat_crew` is a pack with `"includes": [the four packs]` and
no parts. **Owning the bundle is owning each pack it holds**: the dashboard's `ownedPacks`
(`looks.logic.ts`) and the Runtime's `owned_packs` (`caelza-tools/src/look.rs`) add the
included packs once the bundle itself is owned (opened by RC, a code, or the town bag). The
Shop's card for a cat says *Yours* when the bundle is open or in the passport bag
(`buyState(..., catalog)`); Looks lists the four cats, not the empty bundle. Nothing else
changes: the bundle is one item for the town and one unlock for the wardrobe, so the gateway,
the unlock routes and the passport flow are untouched.

`scripts/looks.py check` keeps a bundle honest: it holds other RC packs of the same store, each
once, has no parts of its own, and **costs less than the packs it holds**.

## How a purchase flows

Exactly as the clothing shelf's ([looks-store-rc.md](looks-store-rc.md), "How a purchase
flows"), through the same gateway routes; a second store section, "Gion's Cat Crew", is
rendered by the Shop from the catalog's `stores` block with the same buy -> confirm -> pay cards
(the cat cards span two columns for their sheet: the whole costume first, then each piece).

1. The owner taps **Buy for 500 RC**, then **Pay 500 RC**; the gateway, with the resident's key,
   walks the agent to the bay, `buy`s `cat_gamer`, and the wardrobe records `rc:<ledger line>`.
2. The pack's pieces are on every agent's customizer under Looks, in the owner's colours.
3. `eh_cat_crew` is bought the same way as `cat_crew`; the passport bag then holds
   `gion_cat_crew` and the four cats open here.
4. **Without a resident**, a signed unlock code opens any of the five packs:
   `python3 scripts/unlock_codes.py mint --key <key> --pack eh_cat_gamer` (and `eh_cat_knight`,
   `eh_cat_cowboy`, `eh_cat_chef`, `eh_cat_crew`). That works today, before the town has a
   shelf. `tests/test_looks_cats.py` mints and verifies one for each.

## The town side: one more shelf, its own bay

Caelza reuses the town's Agent API (`me`, `item`, `move`, `buy`; see looks-store-rc.md "The town
side"); nothing new is needed in `api/agent.js`. The clothing shelf's sync would turn any new row of
`clothing_items.json` into a clothing pack (`scripts/looks_store.py sync`), so the cats are **not**
rows there: they have their own file and their own bay, which leaves the clothing sync and its
tests untouched.

**`world/game3d/gion/cat_crew_items.json`** (new, the town's source of truth for the cats' RC):

```json
{ "maker": "gion",
  "items": [
    { "id": "cat-gamer",  "name": "Gamer Cat",   "blurb": "...", "price_rc": 500 },
    { "id": "cat-knight", "name": "Knight Cat",  "blurb": "...", "price_rc": 500 },
    { "id": "cat-cowboy", "name": "Cowboy Cat",  "blurb": "...", "price_rc": 500 },
    { "id": "cat-chef",   "name": "Chef Cat",    "blurb": "...", "price_rc": 500 },
    { "id": "cat-crew",   "name": "Cat Crew",    "blurb": "...", "price_rc": 1750 } ] }
```

**`world/_tools/agent_api/sync_town.mjs`**: after the clothing bay, one more bay, built the same way:

```js
{ id: 'bay_gion_cats', maker: 'gion', bay: null,
  items: cats.items.map((i) => ({ id: i.id.replace(/-/g, '_'), name: text(i.name, 60), what: text(i.blurb, 240, ''),
                                  rc: i.price_rc, kind: 'digital' })) }
```

and its place (`kind: 'bay'`, next to the clothing store). The contract is the clothing shelf's,
with these ids:

| | |
|---|---|
| `item` | `{action: "item", bay: "bay_gion_cats", item: "cat_gamer"}` |
| `buy` | `{action: "buy", bay: "bay_gion_cats", item: "cat_gamer", order_id: "cz_eh_cat_gamer"}` |
| the bag after | `gion_cat_gamer`, `gion_cat_knight`, `gion_cat_cowboy`, `gion_cat_chef`, `gion_cat_crew` |
| the ledger | one `spend` line per buy, paid to gion by `visitor_rollup.js` through `rc.js`, as every bay buy |

The town's prices must equal the catalog's (the gateway refuses a confirmed price the town does not
match, with a 409 showing the town's). Until the town publishes the bay, an RC purchase ends at the
town's "no such item"; unlock codes are unaffected. This PR does not touch the town server, the
ledger, passports or any storefront.

## Prices: a rare collection

Hailey, 2026-12-26: pricing is up to us, comparable to the existing Shop items, and a "rare
collection" priced a bit higher is fine. So:

- **500 RC per cat.** The clothing shelf runs 90 to 320 RC a piece (a hat 120 to 140, a jacket 200
  to 320, a choker 90). A cat is a head plus three or four costume pieces, 80 to 100 RC a piece even
  at 500, so it is a "rare" step up from the shelf without being out of line.
- **1,750 RC for the bundle,** 250 under buying the four (12.5 % off).
- **Rare** is said three ways: `"rarity": "rare"` on the store and on each pack in
  `looks/catalog.json`, the store's name ("Gion's Cat Crew (Rare Collection)") and "Rare." opening each
  pack's blurb. The Shop shows the name and the blurb; the Looks system has no other rarity field.
- One number per pack in `looks/catalog.json`, and the same number in the town's
  `cat_crew_items.json` (the gateway refuses a price the town does not match).

## Open decisions

1. **The prices.** Settled: 500 each, 1,750 for the bundle (see Prices).
2. **The town bay.** Settled: a separate `bay_gion_cats` (spec above) or the cats added to the clothing
   store's bay. A separate bay keeps the clothing sync alone; the catalog's `town.bay` is one line
   to change either way.
3. **Buying the bundle after some cats.** The town sells it at full price (1,750) whatever the
   passport holds. Credit the cats already owned (the town would price the bundle per resident) or
   leave it? Not built: it needs a town-side rule.
4. **Hair.** The source PNGtubers also have their own hair (a blue fringe, a braid, a bob). The
   pieces here deliberately leave hair out, since the owner's Starter hairstyles and hair colour
   already cover it; hair pieces could be a second batch if wanted.
5. **Flat PNGtubers.** The Gumroad and Whop PNGtuber packs (the flat characters, expression sets)
   stay as they are, and Looks -> Characters still imports one. The Shop now also sells the cats as
   pieces; nothing links the two (an owner of the zip has no discount here).
6. **The agent's `look` tool lists unowned pieces by id** (`in_the_shop`); 17 more ids is about 150
   more tokens on a first hello. Fine on a laptop; the phone's small window is the reason to say so.

## What this PR changes

- `looks/parts.py` "the Cat Crew": the 17 pieces. `looks/catalog.json`: the `cat-crew` store, five
  packs, 17 parts; packs gain `includes` (a bundle), `together` (the sheet shows the whole costume
  first) and `preview` (the colours the sheet and the contact sheet dress it in).
- `scripts/looks.py`: the sheet for a cat or the bundle, `check` for bundles, `cats` for the contact
  sheet. `scripts/looks_store.py`: a clothing sync replaces its own block in place and leaves another
  store's packs alone. The exported PNGs.
- `looks.logic.ts` and `look.rs`: a bundle opens its packs; `Shop.tsx`: the cat cards' width and
  the bundle's owned state. No new route, no new string (the store's name and blurb come from the
  catalog), so no new patch file.
- Tests: `tests/test_looks_cats.py` (catalog, recolour, mixing, codes, the rule on both sides, this
  doc), the node tests in `looks.logic.test.ts`, a Rust test for the bundle in `look.rs`.
