/** What one look is made of: a feature's two letters and its choice, or a colour as #rrggbb. */
export type TownChoice = Record<string, number | string>;
/** name, group, options (a colour is a [name, #rrggbb] pair), words it is known by, kind ('c' colour, 'm' many). */
export type TownFeature = readonly [string, string, readonly (string | readonly [string, string])[], string, ("c" | "m")?];
export const FEATURES: Record<string, TownFeature>;
/** Feature → option → what it costs in town, in RC. Anything not here is free. */
export const PRICES: Record<string, Record<number, number>>;
export const LEGENDS: Record<number, string>;
export function readlook(line: string): TownChoice | null;
export function writelook(choice: TownChoice): string;
export function colorof(feature: string, value: number | string): string;
export function anylook(random?: () => number): string;
export function wildlook(random?: () => number): string;
export function askind(choice: TownChoice, kind: number, home?: TownChoice | null): TownChoice;
export function shaven(line: string): string;
export function lookwords(line: string | TownChoice): string;
