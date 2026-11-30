// My Plot as the dashboard talks to the gateway about it (api_world_plot.rs):
// the town's plot answer (open plots, the resident's own plot, the shop of
// styles, colours and yard goods, the balance) and the RC pack links. Every
// tap that costs RC carries the price the owner confirmed; the gateway also
// needs the Spending RC switch on for it.
import { apiFetch } from './api';

export interface PlotOpen {
  lot: string;
  id: string;
  name: string;
  price_rc: number;
  x: number;
  z: number;
  rect: [number, number, number, number];
  front: 'north' | 'south';
}

export interface PlotGood {
  id: string;
  item: string;
  name: string;
  color: string | null;
  slot: number;
}

export interface PlotMine {
  lot: string;
  place: string;
  rect: [number, number, number, number] | null;
  front: 'north' | 'south' | null;
  price_rc: number;
  bought_at: string;
  style: string;
  styles_owned: string[];
  colors: Record<string, string>;
  items: PlotGood[];
  room_left: number;
}

export interface PlotStyle {
  id: string;
  name: string;
  rc: number;
  about: string;
}

export interface PlotItem {
  id: string;
  name: string;
  rc: number;
}

export interface PlotShop {
  styles: PlotStyle[];
  parts: string[];
  colors: Record<string, string>;
  default_colors: Record<string, string>;
  items: PlotItem[];
  items_max: number;
}

export interface PlotAnswer {
  mine: PlotMine | null;
  open: PlotOpen[];
  shop: PlotShop;
  balance: number;
}

export interface PlotPack {
  id: string;
  usd: number;
  rc: number;
  bonus?: number;
  on_sale: boolean;
  url?: string;
}

export interface PlotState {
  plot: PlotAnswer;
  packs: { live?: boolean; packs?: PlotPack[]; note?: string } | null;
  spend: boolean;
  name: string;
  agent: string;
}

export interface PlotTapResult {
  plot?: PlotMine;
  balance?: number;
  charged_rc?: number;
  error?: string;
}

function q(agent?: string): string {
  return agent ? `?agent=${encodeURIComponent(agent)}` : '';
}

function post<T>(path: string, body: unknown, agent?: string): Promise<T> {
  return apiFetch<T>(path + q(agent), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function getPlot(agent?: string): Promise<PlotState> {
  return apiFetch<PlotState>('/api/world/plot' + q(agent));
}

export function buyPlot(lot: string, confirm_rc: number, agent?: string): Promise<PlotTapResult> {
  return post('/api/world/plot/buy', { lot, confirm_rc }, agent);
}

export function stylePlot(body: { style?: string; colors?: Record<string, string>; confirm_rc?: number }, agent?: string): Promise<PlotTapResult> {
  return post('/api/world/plot/style', body, agent);
}

export function addPlotItem(item: string, confirm_rc: number, agent?: string, color?: string): Promise<PlotTapResult> {
  return post('/api/world/plot/item', color ? { item, confirm_rc, color } : { item, confirm_rc }, agent);
}

export function removePlotItem(id: string, agent?: string): Promise<PlotTapResult> {
  return post('/api/world/plot/item/remove', { id }, agent);
}
