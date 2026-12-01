// The made items on the Runtime (api_made.rs `/api/looks/made`): the wearables
// drawn on the Make page, by the owner or by an agent's `look` tool, worn by any
// agent of this Runtime, sold in Ether Hollow by their maker once the owner said
// yes. A worn item is drawn from its rows (no PNG on the Runtime), once per page.
import { apiFetch } from "./api";
import { BUST, STAND, rowsToRgba, type LowerSlot, type MadeItem } from "@/looks/made.logic";

export function listMade(): Promise<{ items: MadeItem[] }> {
  return apiFetch<{ items: MadeItem[] }>("/api/looks/made");
}

export function getMade(id: string): Promise<MadeItem> {
  return apiFetch<MadeItem>(`/api/looks/made/${encodeURIComponent(id)}`);
}

export function putMade(item: MadeItem): Promise<MadeItem> {
  return apiFetch<MadeItem>(`/api/looks/made/${encodeURIComponent(item.id)}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(item),
  }).then((saved) => {
    madeChanged(saved.id);
    return saved;
  });
}

export function deleteMade(id: string): Promise<unknown> {
  return apiFetch(`/api/looks/made/${encodeURIComponent(id)}`, { method: "DELETE" }).then((r) => {
    madeChanged(id);
    return r;
  });
}

/** The owner's yes to sell the item in town at up to `rc` RC, or (null) the yes taken back. */
export function putMadeSale(id: string, rc: number | null): Promise<MadeItem> {
  return apiFetch<MadeItem>(`/api/looks/made/${encodeURIComponent(id)}/sale`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ approved_rc: rc }),
  });
}

// ---- a worn item as an image, once per page ------------------------------------------

const images = new Map<string, Promise<HTMLImageElement>>();
const EVENT = "caelza-made-changed";
export const MADE_EVENT = EVENT;

/** The item's Looks piece as a 40 x 44 image (for Look.tsx's compose); a failure is tried again next draw. */
export function madeImage(id: string): Promise<HTMLImageElement> {
  let p = images.get(id);
  if (!p) {
    p = (async () => {
      const item = await getMade(id);
      if (!item.bust) throw new Error(`${id} has no Looks piece`);
      const canvas = document.createElement("canvas");
      canvas.width = BUST.width;
      canvas.height = BUST.height;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("no 2d context");
      ctx.putImageData(new ImageData(rowsToRgba(item.bust, item.palette, BUST.width, BUST.height), BUST.width, BUST.height), 0, 0);
      return await new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`${id} did not draw`));
        img.src = canvas.toDataURL("image/png");
      });
    })();
    p.catch(() => images.delete(id));
    images.set(id, p);
  }
  return p;
}

/** A worn legs or feet item's standing piece as RGBA (40 x 17) for the town's sheet; null when the item
 *  is gone, is not for that slot or has none drawn, and the plain legs or shoes stay. */
export async function madeStand(id: string, slot: LowerSlot): Promise<Uint8ClampedArray | null> {
  try {
    const item = await getMade(id);
    if (item.slot !== slot || !item.stand) return null;
    return rowsToRgba(item.stand, item.palette, STAND.width, STAND.height);
  } catch {
    return null;
  }
}

/** After a save or a removal: drop the cached image and tell every Look. */
export function madeChanged(id?: string): void {
  if (id) images.delete(id);
  else images.clear();
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    window.dispatchEvent(new CustomEvent(EVENT, { detail: id ?? null }));
  }
}
