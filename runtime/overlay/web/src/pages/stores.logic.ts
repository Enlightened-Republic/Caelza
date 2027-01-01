// The live Ether Hollow stores as the phone lists them: filter by store, search
// across every item, and a prompt that asks the agent to go buy one thing.
export interface TownGood {
  name: string;
  price: number | null;
  by: string | null;
  says: string | null;
}

export interface TownStore {
  id: string;
  name: string;
  what: string;
  place: string;
  address: string | null;
  owner: string | null;
  goods: TownGood[];
}

export interface StoreHit {
  store: TownStore;
  good: TownGood;
}

function hay(parts: Array<string | null | undefined>): string {
  return parts.filter(Boolean).join(" ").toLowerCase();
}

/** Stores matching a store filter (`all` or a store id) and a search across names, places and goods. */
export function filterStores(stores: TownStore[], storeId: string, query: string): TownStore[] {
  const q = query.trim().toLowerCase();
  return stores
    .filter((s) => storeId === "all" || s.id === storeId)
    .map((s) => {
      if (!q) return s;
      const storeHit = hay([s.name, s.what, s.place, s.address, s.owner]).includes(q);
      const goods = storeHit ? s.goods : s.goods.filter((g) => hay([g.name, g.says, g.by, g.price == null ? "" : String(g.price)]).includes(q));
      return { ...s, goods };
    })
    .filter((s) => s.goods.length > 0 || !q);
}

export function priceLabel(price: number | null, currency = "RC"): string {
  if (price == null) return "Ask in town";
  if (price === 0) return `Free · 0 ${currency}`;
  return `${price} ${currency}`;
}

export function placeLine(store: TownStore): string {
  return [store.place, store.address].filter(Boolean).join(" · ");
}

/** A clean prompt: the agent is asked to go, look, and buy only if the owner already allows spending. */
export function buyPrompt(store: TownStore, good: TownGood): string {
  const where = placeLine(store) || store.name;
  const price = good.price == null ? "the price they ask" : `${good.price} RC`;
  return `Please go to ${store.name} (${where}) in Ether Hollow and buy ${good.name} for ${price}. Look first, then buy only if I have already allowed spending. Tell me what you find.`;
}
