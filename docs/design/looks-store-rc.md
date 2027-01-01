# The Ether Hollow clothing store in Caelza's Shop

Status: **built on the Caelza side (patch 0036); waiting on one town-side change** (2026-11-29).

> **2026-12-26 (Hailey):** Gion's four cats are for sale as well, as *customizable pieces* (a cat head
> in any fur colour and that cat's costume, mixable with everything), not as flat characters:
> [cat-crew-looks.md](cat-crew-looks.md).

Hailey, 2026-11-29: the Shop's shelf is not premade PNGtuber characters
(agents make their own looks). It is **Gion's clothes and accessories**, and
later whatever ER Studio v2 makes, **priced in RC exactly as the town store
prices them**, and **integrated with Ether Hollow**: the agent's resident pays
from its passport, Gion is paid through the town's one ledger, and owning a
piece in town is owning it in Caelza Looks. This replaces the store-shelf
options in [store-pngtubers-as-looks.md](store-pngtubers-as-looks.md); importing
a PNGtuber the owner bought elsewhere still works as it did.

## The shelf: 16 items, one pack each

The source of truth for what is sold and for how much is the town's
`world/game3d/gion/clothing_items.json` (the 3D clothing store reads the same
file). `scripts/looks_store.py sync` reads it at every sync, so the Caelza
price is always the town price. RC only: no item has a dollar price, and the
store's packs carry `price: {"rc": n}`.

| Pack | Item | v2 slot | Caelza layer | RC |
|---|---|---|---|---|
| `eh_backwards_snapback` | Backwards Snapback | `head_top` | hat | 120 |
| `eh_punk_mohawk` | Liberty Spikes Mohawk | `head_top` (tag `hair`) | hair | 180 |
| `eh_bucket_hat_90s` | Lilac Bucket Hat | `head_top` | hat | 140 |
| `eh_studded_leather_jacket` | Studded Leather Jacket | `torso_over` | outfit | 320 |
| `eh_varsity_bomber` | Oversized Varsity Bomber | `torso_over` | outfit | 300 |
| `eh_grunge_flannel` | Grunge Flannel Overshirt | `torso_over` | outfit | 200 |
| `eh_graphic_hoodie` | Lightning Graphic Hoodie | `torso_over` | outfit | 260 |
| `eh_spiked_choker` | Spiked Choker | `neck` | neck | 90 |
| `eh_wayfarer_shades` | 80s Wayfarer Shades | `face` | accessory | 110 |
| `eh_chunky_hightops` | Chunky High-Tops | `feet` | town only | 220 |
| `eh_combat_boots` | Cherry Combat Boots | `feet` | town only | 240 |
| `eh_mint_backpack` | Mint Daypack | `back` | town only | 180 |
| `eh_pom_beanie` | Pom Pom Beanie | `head_top` | hat | 130 |
| `eh_cable_scarf` | Cable Knit Scarf | `neck` | neck | 110 |
| `eh_ugly_sweater` | Ugly Holiday Sweater | `torso_over` | outfit | 280 |
| `eh_snow_boots` | Fluffy Snow Boots | `feet` | town only | 230 |

The first 12 are ER Studio v2's clothing batch 1 (`renderer/accessories/`,
art from each item's `down.png`); the last four (the winter set) are only in
the town file, so their art comes from its pixel rows. For batch 1 the two
are the same pixels: v2's `down.png` and the town rows match exactly.
`maker` is `gion` on every item; the Shop says "by Gion".

## Slot mapping: v2 slot to Caelza layer

A Caelza look is a 40 x 44 head-and-shoulders bust with one piece per layer
(backdrop, body, outfit, hair, hat, neck, face, accessory). v2 draws a full-body
32 x 56 sprite with a small head, with one item per slot. The converter maps
the slot and scales the art nearest-neighbour onto Caelza's grid (`FIT` in
`scripts/looks_store.py`; grid conventions from `looks/parts.py`):

| v2 slot | Caelza layer | Placement on 40 x 44 |
|---|---|---|
| `head_top` | `hat` | 22 wide (Caelza's own cap is 20, the beanie 22), at most 13 tall, brim on row 12, centred |
| `head_top` with a `hair`/`mohawk`/`wig` tag | `hair` | 14 wide, at most 12 tall, ends on row 11 (the top of the head) |
| `torso_over` | `outfit` | 24 wide (the torso, x 8..31), from row 30, cut at the bottom edge (a bust shows the chest, not the hem) |
| `face` | `accessory` | 16 wide (Caelza's glasses), from row 15, so the lenses sit on the eyes (rows 17..20) |
| `neck` | `neck` | 8 wide for a collar-sized piece (the neck, x 16..23), 16 for a wrap, from row 28 |
| `feet` | none: **town only** | not drawn; the Shop shows the art itself |
| `back` | none: **town only** | as above (a backpack would be behind the shoulders) |
| `hand_l`, `hand_r` | none: town only | no hands on a bust |
| `head_back`, `fx` | none: town only | no v2 item uses them yet |

What does not map cleanly:

- **v2's `face` and `neck` are two Caelza layers** (`accessory`, `neck`), so
  the shades and the choker go on together. The neck is the first detail
  layer: over the collar and any hair past the chin, under the face and the
  accessory. A look saved when the choker and the scarf were accessories
  wears them on the neck now, pixel for pixel the same (`upgrade_look` in
  `looks/parts.py`, `upgradeParts` on the dashboard, `upgrade_parts` in the
  agent's `look` tool). v2's `torso_over` sleeves (`sleeve_*.png`) are not used; Caelza's
  outfit covers the shoulders.
- **Shoes and the backpack are town-only**: bought, owned, and in the bag the
  same way, worn in Ether Hollow; their Shop card says so.
- **The scaling is fractional** for most items (v2's head is about 10 px wide,
  Caelza's 18), so some columns and rows are doubled. It reads well (the
  Shop's sheets: [screens/looks-store-shelf.png](screens/looks-store-shelf.png);
  pieces worn together: [screens/looks-store-outfits.png](screens/looks-store-outfits.png)),
  but a piece drawn for Caelza's grid is crisper. See "What Gion exports" below.
- A colour Caelza's renderer would recolour (its key colours, or the outline
  `#0d0820`) is moved one step of blue and reported; batch 1 has none.

Every hat, hair and outfit piece gets Caelza's one-pixel outline (the
silhouette stage), the accessories do not, the same as Caelza's own pieces. No
store piece recolours: they keep Gion's colours.

## How a purchase flows

1. **Shop page, Ether Hollow Clothing Store card.** The dashboard reads
   `GET /api/world` (the resident: registered, `spend`, the passport's
   `balance` and `inventory`) and the wardrobe. Each item card offers one of:
   *Yours* (wear it), **Buy for N RC**, "has 50 RC; this is 120 RC", "turn
   on Spending RC", or, with no resident, an unlock-code field.
2. **First tap** (*Buy for 120 RC*) only asks: "Pay 120 RC from Moss's
   passport for Backwards Snapback? Gion is paid through the town's ledger."
3. **Second tap** (*Pay 120 RC*) is the owner's confirmation:
   `POST /api/looks/wardrobe/buy?agent=<alias>` with
   `{pack, maker, bay, item, confirm_rc: 120, name}`.
4. **The gateway** (`api_world.rs handle_wardrobe_buy`), with the resident's
   key, which never reaches the browser:
   1. refuses unless `[ether_hollow] spend` is on for that resident (the same
      `spend_gate` as rent);
   2. `me`: if the passport bag already holds `gion_<item>`, nothing is
      charged and the item opens (`unlocks[pack] = "town"`);
   3. `item {bay, item}`: the town's price must equal `confirm_rc`, else 409
      with the town's `price_rc` (the owner confirms the new price);
   4. `move {to: bay}`: the town sells only to a resident standing at the bay,
      so the agent walks to the clothing shelf (visible in town);
   5. `buy {bay, item, order_id: "cz_<pack>"}`: the town debits the passport,
      writes the ledger line, puts `gion_<item>` in the bag and queues the order
      for Gion;
   6. the wardrobe records `unlocks[pack] = "rc:<ledger line>"` and adds the
      pack; the agent's Mind gets "The owner bought me Backwards Snapback at
      gion's clothing store in Ether Hollow (120 RC from my passport)."
5. **The Shop** shows "Backwards Snapback is yours: 120 RC paid, 140 RC
   left" and the card turns into **Wear it on Looks**. Every agent's
   customizer now lists the piece under its layer.

The Shop at 390 px with a resident holding 260 RC, rendered against a mock
gateway: the confirm step ([screens/shop-store-confirm.png](screens/shop-store-confirm.png))
and after paying ([screens/shop-store-bought.png](screens/shop-store-bought.png)):
the snapback is *Yours*, the balance reads 140 RC, and items over the balance
say so instead of offering to buy.

**Town to Caelza.** Whenever the Shop opens with a resident, store items the
passport bag holds that the wardrobe has not opened go to
`POST /api/looks/wardrobe/town` (`{items: [...]}`), which reads `me` and opens
each one the bag holds (`unlocks[pack] = "town"`). So an item bought in town
another way (another device, the agent itself, a crew grant) shows up here. No
spending switch is needed for that: it reads the bag and costs nothing.

**Without a resident**, signed unlock codes open an item exactly as they open
the Arcade pack: `python3 scripts/unlock_codes.py mint --key ... --pack
eh_backwards_snapback`, pasted on the item's card. Nothing reaches the town.

## The town side: no new route, one shelf to publish

Caelza reuses the town's existing Agent API actions (`world/AGENT-API.md`,
`api/agent.js`): `me`, `item`, `move`, `buy`. No new route is needed. What
the town does not do yet is **sell the clothing through `/api/agent`**: the
clothing store is a 3D building that reads `clothing_items.json` for display,
and `sync_town.mjs` publishes only the Super Store bays (`game3d/<lane>/catalog.json`).
Until the town publishes the shelf, a purchase ends at step 4.3 with the
town's "no such item" (a 404 the Shop shows); unlock codes keep working.

The change, for whoever owns the town server (not made in this PR; the town
server, `world/rc/ledger.jsonl` and the balances are untouched):

**`world/_tools/agent_api/sync_town.mjs`**: after the bays loop, read
`game3d/gion/clothing_items.json` and push one more bay:

```js
{ id: 'bay_gion_clothing', maker: 'gion', bay: null,
  items: clothing.items.map((i) => ({ id: i.id.replace(/-/g, '_'), name: text(i.name, 60), what: text(i.blurb, 240, ''),
                                      rc: i.price_rc, kind: 'digital' })) }
```

and its place (`kind: 'bay'`, at the clothing store's position, or the Super
Store's). `api/agent.js` `buy` then works unchanged. The contract Caelza
relies on, as the town already implements it:

| | |
|---|---|
| Auth | `Authorization: Bearer <resident key>` (the key `register` gave; the gateway holds it) |
| `item` | `{action: "item", bay: "bay_gion_clothing", item: "backwards_snapback"}` → `{bay, maker: "gion", item: {id, name, rc: 120, kind}, balance, can_afford, at_bay}` |
| `move` | `{action: "move", to: "bay_gion_clothing"}` → `{where, place}` |
| `buy` | `{action: "buy", bay, item, order_id: "cz_eh_backwards_snapback"}` → `{bought, maker, rc, balance, ledger_line, delivery}`; 402 `{error: "not enough RC", price, balance}`; 409 when not at the bay or the `order_id` was used |
| `me` | `passport.inventory` holds `gion_backwards_snapback` after the buy (`<maker>_<item>`, 40 characters at most) |
| Ledger | one passport-ledger line, kind `spend`, `-120`, `maker: "gion"`, `item`, `order`. `world/_tools/rc/visitor_rollup.js` pays it to gion through `rc.js` once per line, exactly like a bay buy: the town's one ledger, never a hand edit |
| Idempotency | `order_id` is `cz_<pack>`, fixed per item and kept by the town per resident (`eh:ag:buy:<aid>:<order_id>`, SET NX, 30 days). A double tap, a retry after a timeout, or a second device is one charge; Caelza treats the 409 as "check the bag" |
| Refunds | `buy` has none. A refund is the crew's: `admin_credit {pid, amount, memo}` on the passport (a `credit` ledger line) and, if the item is taken back, removing `gion_<item>` from the bag. Caelza keeps the wardrobe unlock it recorded (cosmetic, like codes); see open decisions |

Optional, later: the 3D clothing store's own buy (a visitor in the 3D town
paying RC) should put the same `gion_<item>` in the passport bag, so the
Caelza side picks it up with no change.

## Syncing new items: one command

When Gion ships new clothing (new rows in `clothing_items.json`, new folders
in v2's `renderer/accessories/`):

```bash
python3 scripts/looks_store.py sync \
  --town ~/.openclaw/workspace/world/game3d/gion/clothing_items.json \
  --v2 ~/Desktop/Projects/ER-Studio-v2          # or --v2-url http://127.0.0.1:3100 (a running Forge)
python3 scripts/looks.py check
```

It rewrites `looks/store/ether-hollow.json` and the store's block in
`looks/catalog.json` (the drawn packs are left alone), exports the PNGs and
the Shop's sheets, and prints what it placed where and anything that did not
fit or disagreed (a v2 `price_rc` that differs from the town's: the town
wins; a v2 item not on the town shelf: not sold). Commit the result; the
next release carries it. An item the town removes leaves the Shop; owners who
bought it keep it (the wardrobe's unlock and the bag stay).

## What Gion exports

Nothing new is required: the converter reads batch 1 as it is. For pieces
that look their best in Caelza, add to an item's v2 manifest:

```json
"art": { "down": "down.png", "left": "left.png", "up": "up.png", "caelza": "caelza.png" }
```

`caelza.png`: **40 x 44**, transparent background, the piece alone, drawn at
1x on Caelza's grid (head box x 11..28, y 10..27; eyes y 17..20; neck x 16..23,
y 28..31; torso x 8..31 from y 32; hats end on the brim row about y 12),
fully opaque pixels only, no outline (Caelza adds it to hats, hair and
outfits), and none of Caelza's key colours (`#c80101 #fa0101 #ff7878`,
`#01c801 #01fa01 #78ff78`, `#0101c8 #0101fa #7878ff`, `#c801c8 #fa01fa
#ff78ff`, `#01fafa`) or the outline `#0d0820`. When it is there the converter
uses it as drawn, with no scaling. For shoes and backpacks nothing is needed:
they stay town-only.

Every item also needs its row in the town's `clothing_items.json` with a
`price_rc`: that is what makes it sellable, here and in town.

## Licensing

ER Studio v2's README: "All character designs and color palettes are the
intellectual property of Enlightened Republic." The clothing is ER's own art
(made by Gion, `author: "gion"`, drawn as code by
`renderer/tools/make_clothing_batch1.py`), so it ships in this repo like
Caelza's own pieces. No third-party art is involved.

## Open decisions

1. **Publishing the shelf in town**: the `bay_gion_clothing` bay above (who
   ships it, and where the bay stands: the clothing store building or the
   Super Store). Until then RC purchases answer "no such item".
2. **Walking to the bay**: `buy` requires the resident at the bay, so a
   purchase moves the agent's ghost there. Keep it (it is the agent going
   shopping), or give the town a "delivery" exception for owner-confirmed buys?
3. **Refunds**: should a crew refund also take the piece out of Caelza?
   Today the wardrobe keeps what it recorded.
4. **Two accessories**: answered: Caelza looks have a `neck` layer (patch
   0040), so shades and a choker are worn together.
5. **Town-only items**: sell shoes and the backpack in Caelza at all (they are
   now), or hide them until a full-body view exists?
6. **Unlock codes for RC items**: minted by the owner for people with no
   resident. Price them in dollars anywhere? Not now: RC only, per Hailey.
