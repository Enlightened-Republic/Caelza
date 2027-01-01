// An agent drawn as it is in Ether Hollow: the town's own body, from the town's own code. The drawing
// (three.js and the town's modules, booth.js) is loaded the first time a body is needed and shared by
// the whole page. Where a browser cannot draw it, `drawTown` says so and the pixel character stands in.
import type { Booth, Pose, Shot } from "./booth";

/** Null once the browser has shown that it cannot. */
let booth: Promise<Booth | null> | null = null;

function open(): Promise<Booth | null> {
  booth ??= import("./booth.js")
    .then((m) => new m.Booth())
    .catch(() => null);
  return booth;
}

/** Bodies are drawn one after another, with a breath between, so a page of tiles never freezes. */
let line: Promise<unknown> = Promise.resolve();
const breath = () => new Promise<void>((r) => setTimeout(r, 0));

/** Draw the look onto the canvas at its own size; false when this browser cannot. */
export function drawTown(canvas: HTMLCanvasElement, look: string, shot: Shot, pose?: Pose, wanted: () => boolean = () => true): Promise<boolean> {
  const mine = line.then(async () => {
    if (!wanted()) return true;
    let b = await open();
    if (b?.lost) {
      // The phone took the drawing surface back (the app was in the background): start another.
      b.end();
      booth = null;
      b = await open();
    }
    if (!b) return false;
    try {
      if (wanted()) b.take(look, canvas, shot, pose);
      return true;
    } catch {
      return false;
    } finally {
      await breath();
    }
  });
  line = mine.catch(() => undefined);
  return mine;
}
