// What an agent's body can be, as the town's passport shows it: the tabs, how each small picture is
// framed, and one choice put on a look. The choices themselves are the town's (town/features.js).
import { FEATURES, PRICES, anylook, askind, lookwords, readlook, shaven, writelook, type TownChoice } from "./town/features.js";
import { describeLook } from "../lib/buddy.logic.ts";
import { drawnBody, townLine } from "./townBody.logic.ts";
import { fnv1a, type Catalog, type Look } from "./looks.logic.ts";

export const TABS: readonly (readonly [string, readonly string[]])[] = [
  ["Kind", ["kd"]],
  ["Hair", ["hs", "hc", "h2"]],
  ["Skin", ["sk", "mk", "mg"]],
  ["Face", ["fs", "ns", "nz", "fx"]],
  ["Eyes", ["es", "ec", "pu", "ez", "la", "bw", "e2"]],
  ["Mouth", ["mo", "lc", "fh"]],
  ["Ears", ["er", "ho"]],
  ["Wings", ["wi", "ta"]],
  ["Clothes", ["ts", "tc", "ps", "pc", "sh", "sc"]],
  ["Body", ["bd", "hd"]],
  ["Extras", ["ex", "gc"]],
  ["Special", ["lg", "au"]],
];

const TITLES: Record<string, string> = {
  kd: "What kind of being", hs: "Hair", hc: "Hair color", h2: "Hair tips", sk: "Skin", mk: "Marks, as many as you like", mg: "Markings",
  fs: "Face shape", ns: "Nose", nz: "Nose size", fx: "Wilder parts, as many as you like", es: "Eye shape", ec: "Eye color", pu: "Pupils",
  ez: "Eye size", la: "Lashes", bw: "Eyebrows", e2: "One eye in another color", mo: "Mouth", lc: "Lip color", fh: "Facial hair", er: "Ears",
  ho: "Horns, crowns and antennae", wi: "Wings", ta: "Tail", ts: "Top", tc: "Top color", ps: "Bottoms", pc: "Bottoms color", sh: "Shoes",
  sc: "Shoe color", bd: "Build", hd: "Hands", ex: "Extras, as many as you like", gc: "Color of everything that glows",
  lg: "Whole bodies from town", au: "Aura, goes with any body",
};
export const title = (key: string) => TITLES[key] ?? key;

/** [height looked at, distance, turn], from the town's passport. */
const SHOTS: Record<string, readonly [number, number, number]> = {
  lg: [0.95, 5.5, 0.35], au: [0.82, 5.4, 0.3], kd: [1.12, 4.1, 0.4], fx: [1.16, 2.1, 0.35], pu: [1.25, 1.05, 0.2], ho: [1.42, 4, 0.35], wi: [1, 5.6, 2.75],
  mg: [1.18, 2.2, 0.4], hd: [0.63, 1.7, 0.35], sh: [0.14, 1.7, 0.5], fs: [1.2, 2.35, 0.3], mk: [1.2, 1.75, 0.3], es: [1.25, 1.15, 0.22], ez: [1.25, 1.3, 0.22],
  la: [1.25, 1.1, 0.3], bw: [1.28, 1.3, 0.22], ns: [1.19, 1.12, 0.62], nz: [1.19, 1.3, 0.6], mo: [1.11, 1.05, 0.2], fh: [1.13, 1.75, 0.3], er: [1.3, 2.5, 0.62],
  hs: [1.26, 2.95, 0.45], ex: [1.21, 2, 0.35], bd: [0.76, 4.7, 0.35], ta: [0.76, 4.4, 2.55], ts: [0.78, 2.6, 0.35], ps: [0.42, 2.7, 0.35],
};
export const tileShot = (key: string) => SHOTS[key] ?? ([1.2, 2.6, 0.3] as const);

export interface Option {
  name: string;
  /** #rrggbb for a colour; "" for "same as the rest". */
  color?: string;
  /** RC in town; 0 is free. */
  price: number;
}

export const isColor = (key: string) => FEATURES[key]?.[4] === "c";
export const isMany = (key: string) => FEATURES[key]?.[4] === "m";
export function optionsOf(key: string): Option[] {
  return (FEATURES[key]?.[2] ?? []).map((o, i) => ({ name: typeof o === "string" ? o : o[0], ...(typeof o === "string" ? {} : { color: o[1] }), price: PRICES[key]?.[i] ?? 0 }));
}

export function isOn(line: string, key: string, value: number | string): boolean {
  const v = readlook(line)?.[key];
  return isMany(key) && typeof v === "number" && typeof value === "number" ? ((v >> value) & 1) === 1 : v === value;
}

/** One choice put on (or, of the things one can have many of, taken off again). */
export function pick(line: string, key: string, value: number | string): string {
  const was: TownChoice = readlook(line) ?? readlook("me:sk6")!;
  if (key === "kd") return writelook(askind(was, Number(value), was));
  const next: TownChoice = { ...was, [key]: isMany(key) ? Number(was[key]) ^ (1 << Number(value)) : value };
  // A legend is a whole body: a part changed takes it off, or the change would not show.
  if (key !== "lg") next.lg = 0;
  return writelook(next);
}

/** What on this line costs RC in town, by name. */
export function dues(line: string): { name: string; price: number }[] {
  const o = readlook(line);
  if (!o) return [];
  return Object.keys(PRICES).flatMap((key) => {
    const { name, price } = optionsOf(key)[Number(o[key])] ?? { name: "", price: 0 };
    return price ? [{ name, price }] : [];
  });
}

/** A newcomer's own look, always the same for the same name: nobody starts out as "the normal one". */
export function newcomer(name: string): string {
  let n = (fnv1a(name) % 2147483646) + 1;
  return shaven(anylook(() => (n = (n * 48271) % 2147483647) / 2147483647));
}

/** The look in words, for the agent's own files: whichever of the two it is drawn as. */
export function lookInWords(look: Look, catalog: Catalog): string {
  if (!drawnBody(look)) return describeLook(look, catalog);
  const words = lookwords(townLine(look));
  return words ? `${words[0]!.toUpperCase()}${words.slice(1)}.` : describeLook(look, catalog);
}
