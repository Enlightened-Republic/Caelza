// One look everywhere: the look drawn as the town's copy (townSheet.logic.ts
// says what that is). The same composition Look.tsx draws on screen, so the
// agent in Ether Hollow is the agent on the dashboard: the parts in the
// owner's colours with no backdrop, or the PNGtuber character it wears.
import { characterImage } from "@/lib/characters";
import { compose } from "./Look";
import { madeStand } from "@/lib/made";
import { GRID, type Frame, type Look } from "./looks.logic";
import { SHEET_FRAMES, SHEET_MAX_BYTES, FRAME_MIN, fitFrame, standUp, townLook, type Lower } from "./townSheet.logic";

export interface TownSheet {
  blob: Blob;
  frames: number;
  width: number;
  height: number;
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

function encode(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error("could not encode the town's look"))), "image/png"));
}

/** A character's frame, or its closed one when it has no such frame. */
async function characterFrame(id: string, frame: Frame, closed: HTMLImageElement): Promise<HTMLImageElement> {
  if (frame === "closed") return closed;
  return characterImage(id, frame).catch(() => closed);
}

/** The look as the town's sheet: closed, open, blink side by side. */
export async function townSheetPng(look: Look): Promise<TownSheet> {
  if (look.character) {
    const id = look.character;
    const closed = await characterImage(id, "closed");
    const imgs = await Promise.all(SHEET_FRAMES.map((f) => characterFrame(id, f, closed)));
    let size = fitFrame(closed.naturalWidth, closed.naturalHeight);
    // A detailed drawing may not fit the town's 48 KB at 128 px: smaller until it does.
    for (;;) {
      const [c, ctx] = canvas(size.width * imgs.length, size.height);
      imgs.forEach((img, i) => ctx.drawImage(img, i * size.width, 0, size.width, size.height));
      const blob = await encode(c);
      if (blob.size <= SHEET_MAX_BYTES) return { blob, frames: imgs.length, width: size.width, height: size.height };
      const next = { width: Math.floor(size.width * 0.75), height: Math.floor(size.height * 0.75) };
      if (next.width < FRAME_MIN || next.height < FRAME_MIN) throw new Error("that character is too detailed for the town, even small");
      size = next;
    }
  }
  const worn = townLook(look);
  const parts = await Promise.all(SHEET_FRAMES.map((f) => compose(worn, f)));
  if (parts.some((p) => !p.complete)) throw new Error("a piece of the look did not load; the town gets it next time");
  // The Looks grid is a bust; in town the agent stands, so each frame gets the rest of the figure.
  // Made trousers and shoes the look wears (the Make page's legs and feet items) are drawn over the plain ones.
  const lower: Lower = {};
  for (const slot of ["legs", "feet"] as const) {
    const id = look.made?.[slot];
    const px = id ? await madeStand(id, slot) : null;
    if (px) lower[slot] = px;
  }
  let bodies = parts.map((p) => standUp(p.data.data, GRID.width, GRID.height, look.colors, lower));
  if (bodies.some((b) => b.height !== bodies[0]!.height)) bodies = parts.map((p) => ({ data: p.data.data, width: GRID.width, height: GRID.height }));
  const fh = bodies[0]!.height;
  const [c, ctx] = canvas(GRID.width * bodies.length, fh);
  bodies.forEach((b, i) => ctx.putImageData(new ImageData(new Uint8ClampedArray(b.data), GRID.width, b.height), i * GRID.width, 0));
  return { blob: await encode(c), frames: bodies.length, width: GRID.width, height: fh };
}
