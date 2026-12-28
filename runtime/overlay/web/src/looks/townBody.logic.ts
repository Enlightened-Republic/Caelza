// The agent's 3D body in the new town, dressed like its picture here. The town writes a whole
// body as one short line (`me:sk#e0a98a.hc#7b6bff.hs24`): a two-letter feature with a number from
// its list, or a colour. Anything left out takes the town's plain default. Only pieces that are
// free in town are named here: a look that costs RC is the agent's own to earn.
import type { Layer, Look, Slot } from "./looks.logic";

const COLORS: readonly [Slot, string][] = [
  ["skin", "sk"],
  ["hair", "hc"],
  ["outfit", "tc"],
  ["accent", "sc"],
  ["eyes", "ec"],
];

/** Our part and the town's piece nearest to it. */
const PIECES: Record<string, string> = {
  "body.bot": "kd1.hd2.sh3",
  "body.orb": "kd10",
  "body.cat_gamer": "er5.ta2",
  "body.cat_knight": "er5.ta2",
  "body.cat_cowboy": "er5.ta2",
  "body.cat_chef": "er5.ta2",
  "outfit.tee": "ts0",
  "outfit.hoodie": "ts2",
  "outfit.constellation": "ts2",
  "outfit.eh_graphic_hoodie": "ts2",
  "outfit.cat_gamer_hoodie": "ts2",
  "outfit.eh_grunge_flannel": "ts3",
  "outfit.cat_chef_jacket": "ts3",
  "outfit.cat_cowboy_vest": "ts3",
  "outfit.eh_ugly_sweater": "ts5",
  "outfit.jacket": "ts7",
  "outfit.bomber": "ts7",
  "outfit.eh_studded_leather_jacket": "ts7",
  "outfit.eh_varsity_bomber": "ts7",
  "outfit.cat_knight_armor": "ts9.ps7",
  "outfit.cloak": "ts10",
  "hair.none": "hs0",
  "hair.bob": "hs12",
  "hair.nebula": "hs13",
  "hair.long": "hs14",
  "hair.swoop": "hs24",
  "hair.mohawk": "hs25",
  "hair.eh_punk_mohawk": "hs25",
  "hair.spikes": "hs26",
  "hair.buns": "hs28",
  "face.half": "es8",
  "face.happy": "es6",
  "face.dot": "es9",
  "face.star": "pu5",
  "face.swirl": "pu9",
  "face.galaxy": "pu2",
  "accessory.glasses": "ex1",
  "accessory.shades": "ex2",
  "accessory.eh_wayfarer_shades": "ex2",
  "accessory.visor": "ex2",
};

const LAYERS: readonly Layer[] = ["body", "outfit", "hair", "face", "accessory"];

/** The look as the town's own line. */
export function townBody(look: Pick<Look, "parts" | "colors">): string {
  const bits: string[] = [];
  for (const [slot, key] of COLORS) {
    const hex = (look.colors[slot] ?? "").toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(hex)) bits.push(key + hex);
  }
  for (const layer of LAYERS) {
    const piece = PIECES[look.parts[layer] ?? ""];
    if (piece) bits.push(piece);
  }
  return `me:${bits.length ? bits.join(".") : "sk6"}`;
}
