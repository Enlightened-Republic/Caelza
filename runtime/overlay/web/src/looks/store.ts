// A store's items bought with RC (the Ether Hollow clothing store: Gion's
// clothes). The gateway does the town's side (api_world.rs
// handle_wardrobe_buy / handle_wardrobe_town): the resident key never
// reaches the browser, the Spending RC switch gates the purchase, and the
// town's own `buy` charges the passport and credits the maker through the
// town's ledger. The wardrobe comes back with the item opened.
import { apiFetch } from "@/lib/api";
import { storeRequest, type CatalogPack, type Wardrobe } from "./looks.logic";

export interface StoreBuyResult {
  pack: string;
  /** false when the passport bag already held it (nothing was charged). */
  bought: boolean;
  already: boolean;
  rc?: number;
  balance?: number | null;
  ledger_line?: number | null;
  wardrobe: Wardrobe;
}

export interface StoreTownResult {
  /** The packs the passport bag holds, now opened here. */
  held: string[];
  wardrobe: Wardrobe;
}

function q(agent?: string): string {
  return agent ? `?agent=${encodeURIComponent(agent)}` : "";
}

/** Buy one item with the resident's RC: `confirmRc` is the price the owner confirmed. */
export function buyStoreItem(pack: CatalogPack, confirmRc: number, agent?: string): Promise<StoreBuyResult> {
  return apiFetch<StoreBuyResult>("/api/looks/wardrobe/buy" + q(agent), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...storeRequest(pack), confirm_rc: confirmRc, name: pack.name }),
  });
}

/** The store items the resident's passport bag holds join the wardrobe. */
export function wardrobeFromTown(packs: CatalogPack[], agent?: string): Promise<StoreTownResult> {
  return apiFetch<StoreTownResult>("/api/looks/wardrobe/town" + q(agent), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: packs.map(storeRequest) }),
  });
}
