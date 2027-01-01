// The agent on screen. Its body is the one it has in Ether Hollow, drawn by the
// town's own code (townDraw.ts): a portrait where it is small, the whole body,
// alive, where it is large. An owner who keeps the pixel character, and a browser
// that cannot draw the body, get the pixel character (vision M8): one part per layer composed on
// a 40 x 44 canvas from the exported PNGs, outlined and recoloured with the
// maths in looks.logic.ts, drawn crisp at any size. It blinks, and it talks
// while `talking` is true; with a fixed `frame` it holds still (a thumbnail,
// a bubble in the transcript). `useAgentLook` is the per-agent look from the
// Runtime (/api/looks/<alias>), the default until one is saved, shared
// across every place the agent is drawn and refreshed when the customizer
// saves. Composed frames are cached once per look and frame for the whole
// page, so forty bubbles of one agent cost one composition.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import { getLook } from "@/lib/api";
import { basePath } from "@/lib/basePath";
import { CHARACTERS_EVENT, characterImage } from "@/lib/characters";
import { MADE_EVENT, madeImage } from "@/lib/made";
import catalogJson from "./catalog.json";
import {
  AVATAR_SIZE,
  GRID,
  LAYERS,
  STAGES,
  avatarGeometry,
  avatarLook,
  defaultLook,
  finishPixels,
  normalizeLook,
  partUrl,
  recolorTable,
  sampleAvatar,
  type Catalog,
  type Frame,
  type Look as LookData,
} from "./looks.logic";
import { drawnBody, shotFor } from "./townBody.logic";
import { drawTown } from "./townDraw";

export const catalog = catalogJson as unknown as Catalog;

// ---- images ------------------------------------------------------------------

const images = new Map<string, Promise<HTMLImageElement>>();

/** A part's PNG, fetched once; a failed fetch is forgotten so the next draw tries again. */
function loadImage(url: string): Promise<HTMLImageElement> {
  let p = images.get(url);
  if (!p) {
    p = new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => {
        images.delete(url);
        reject(new Error(`could not load ${url}`));
      };
      img.src = url;
    });
    images.set(url, p);
  }
  return p;
}

/** A composed frame; `complete` is false when a part's PNG did not load (drawn without it, not cached). */
interface Composed {
  data: ImageData;
  complete: boolean;
}

/** The composed character for one frame, ready to draw (also the town's copy, townSheet.ts). */
export async function compose(look: LookData, frame: Frame): Promise<Composed> {
  const { width, height } = GRID;
  const sil = new Uint8Array(width * height);
  const det = new Uint8Array(width * height);
  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const ctx = out.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("no 2d context");
  const silCanvas = document.createElement("canvas");
  silCanvas.width = width;
  silCanvas.height = height;
  const sctx = silCanvas.getContext("2d", { willReadFrequently: true })!;
  const detCanvas = document.createElement("canvas");
  detCanvas.width = width;
  detCanvas.height = height;
  const dctx = detCanvas.getContext("2d", { willReadFrequently: true })!;
  // A made item worn on a layer is drawn in place of its piece; the piece, if the item does not load.
  const piece = (layer: (typeof LAYERS)[number]) => loadImage(partUrl(basePath, look.parts[layer], frame));
  const loaded = await Promise.all(
    LAYERS.map((layer) => {
      const made = look.made?.[layer];
      return (made ? madeImage(made).catch(() => piece(layer)) : piece(layer)).catch(() => null);
    }),
  );
  LAYERS.forEach((layer, i) => {
    const img = loaded[i];
    if (!img) return;
    const target = STAGES[layer] === "backdrop" ? ctx : STAGES[layer] === "silhouette" ? sctx : dctx;
    target.drawImage(img, 0, 0);
  });
  const silData = sctx.getImageData(0, 0, width, height).data;
  const detData = dctx.getImageData(0, 0, width, height).data;
  for (let i = 0; i < width * height; i++) {
    sil[i] = silData[i * 4 + 3]! > 0 ? 1 : 0;
    det[i] = detData[i * 4 + 3]! > 0 ? 1 : 0;
  }
  ctx.drawImage(silCanvas, 0, 0);
  ctx.drawImage(detCanvas, 0, 0);
  const data = ctx.getImageData(0, 0, width, height);
  finishPixels(data.data, sil, width, height, recolorTable(look.colors), det);
  return { data, complete: loaded.every((img) => img !== null) };
}

/** Composed frames for the page, by look and frame. The customizer makes a new
 *  key per tweak, so the cache is emptied when it grows past a few hundred. A
 *  frame missing a part (its PNG did not load) is drawn but not kept. */
const composed = new Map<string, Promise<Composed>>();
const COMPOSED_LIMIT = 240;

function composedFrame(key: string, look: LookData, frame: Frame): Promise<Composed> {
  const id = `${key}\n${frame}`;
  let p = composed.get(id);
  if (!p) {
    if (composed.size >= COMPOSED_LIMIT) composed.clear();
    p = compose(look, frame);
    const mine = p;
    p.then(
      (c) => {
        if (!c.complete && composed.get(id) === mine) composed.delete(id);
      },
      () => {
        if (composed.get(id) === mine) composed.delete(id);
      },
    );
    composed.set(id, p);
  }
  return p;
}

// ---- the avatar ------------------------------------------------------------------

/** The look as a square PNG for a profile picture (vision M8): the closed
 *  frame at the largest whole scale that fits, Space behind it when it has
 *  no backdrop; `scripts/looks.py avatar` writes the same file. */
export async function avatarPng(look: LookData, size = AVATAR_SIZE): Promise<Blob> {
  if (look.character) return characterAvatarPng(look.character, size);
  const body = drawnBody(look);
  if (body) {
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    if (await drawTown(canvas, body, shotFor(body, false))) return townAvatarPng(canvas, size);
  }
  const { data, complete } = await compose(avatarLook(look), "closed");
  if (!complete) throw new Error("a piece of the look did not load; try again");
  const g = avatarGeometry(size);
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.putImageData(new ImageData(sampleAvatar(data.data, GRID.width, GRID.height, g), size, size), 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("could not encode the avatar"))), "image/png");
  });
}

/** The body's portrait on the night the pixel avatar has behind it: a profile picture is never see-through. */
function townAvatarPng(portrait: HTMLCanvasElement, size: number): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = "#b9b3d6";
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(portrait, 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("could not encode the avatar"))), "image/png");
  });
}

/** A drawn character's closed frame on the square, as large as fits, crisp. */
async function characterAvatarPng(id: string, size: number): Promise<Blob> {
  const img = await characterImage(id, "closed");
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.imageSmoothingEnabled = false;
  const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  ctx.drawImage(img, Math.floor((size - w) / 2), Math.floor((size - h) / 2), w, h);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("could not encode the avatar"))), "image/png");
  });
}

/** Hand a file to the browser's downloads, named. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// ---- the component ---------------------------------------------------------------

export interface LookProps {
  look: LookData;
  /** Height in CSS pixels; the width follows the 40 : 44 grid. */
  size?: number;
  /** The mouth moves while true (the agent is answering). */
  talking?: boolean;
  /** A fixed frame, no blinking (thumbnails, the bubbles of a transcript). */
  frame?: Frame;
  /** Hidden from assistive tech: the text beside it already names the agent. */
  decorative?: boolean;
  className?: string;
  title?: string;
  style?: CSSProperties;
  /** How the town's body is framed (the Looks page's tiles); by default a portrait, or all of it when large. */
  shot?: readonly [number, number, number];
}

/** From this height on the whole body is shown, and it moves. */
const WHOLE_FROM = 120;
/** The town's passport colour behind a portrait: a dark body on a dark page would be lost. */
const PORTRAIT = { background: "#b9b3d6", borderRadius: "22%" } as const;
const stillPlease = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Look({ look, size = 64, talking = false, frame, decorative = false, className, title, style, shot }: LookProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [shown, setShown] = useState<Frame>(frame ?? "closed");
  const [mouth, setMouth] = useState<"closed" | "open">("closed");
  const [blinking, setBlinking] = useState(false);
  const key = useMemo(() => JSON.stringify(look), [look]);
  const [cannot, setCannot] = useState(false);
  const body = cannot ? null : drawnBody(look);
  const width = Math.round((size * GRID.width) / GRID.height);
  const whole = size >= WHOLE_FROM;
  const live = !!body && !frame && (whole || talking);
  const [y, distance, turn] = shot ?? shotFor(body ?? "", whole);
  // A character re-imported or removed: draw again.
  const [rev, setRev] = useState(0);
  useEffect(() => {
    if (!look.character || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const id = look.character;
    const on = (e: Event) => {
      const d = (e as CustomEvent<string | null>).detail;
      if (d === null || d === id) setRev((n) => n + 1);
    };
    window.addEventListener(CHARACTERS_EVENT, on);
    return () => window.removeEventListener(CHARACTERS_EVENT, on);
  }, [look.character]);
  // A made item redrawn or removed on the Make page: compose again.
  const madeKey = JSON.stringify(look.made ?? null);
  useEffect(() => {
    if (!look.made || typeof window === "undefined" || typeof window.addEventListener !== "function") return;
    const ids = new Set(Object.values(look.made));
    const on = (e: Event) => {
      const d = (e as CustomEvent<string | null>).detail;
      if (d === null || ids.has(d)) {
        composed.clear();
        setRev((n) => n + 1);
      }
    };
    window.addEventListener(MADE_EVENT, on);
    return () => window.removeEventListener(MADE_EVENT, on);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [madeKey]);

  // Which frame to show: a fixed one, else the blink over the mouth.
  useEffect(() => {
    if (frame) setShown(frame);
    else setShown(blinking ? "blink" : mouth);
  }, [frame, blinking, mouth]);

  // Talking: the mouth alternates while it lasts, then closes. The timers are
  // the globals, not window's: a node test renders this with a stub window.
  useEffect(() => {
    if (frame || !talking) {
      setMouth("closed");
      return;
    }
    const id = setInterval(() => setMouth((m) => (m === "open" ? "closed" : "open")), 160);
    return () => clearInterval(id);
  }, [talking, frame]);

  // Blinking: every 2.5 to 5 seconds, for 120 ms.
  useEffect(() => {
    if (frame) return;
    let open: ReturnType<typeof setTimeout> | null = null;
    let close: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      close = setTimeout(() => {
        setBlinking(true);
        open = setTimeout(() => {
          setBlinking(false);
          schedule();
        }, 120);
      }, 2500 + Math.random() * 2500);
    };
    schedule();
    return () => {
      if (close !== null) clearTimeout(close);
      if (open !== null) clearTimeout(open);
    };
  }, [frame]);

  // The town's body: once, again for a blink, and over and over while it is large or talking.
  const eyesShut = !live && shown === "blink";
  useEffect(() => {
    if (!body || typeof document === "undefined") return;
    let gone = false;
    let drawing = false;
    const began = Date.now();
    const draw = () => {
      const canvas = ref.current;
      if (!canvas || gone || drawing || (live && document.hidden)) return;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const [w, h] = [Math.round(width * dpr), Math.round(size * dpr)];
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      drawing = true;
      const t = live ? 1 + (Date.now() - began) / 1000 : 1;
      void drawTown(canvas, body, [y, distance, turn], { t, blink: eyesShut || (live && t % 3.7 < 0.12), talk: live && talking }, () => !gone).then((ok) => {
        drawing = false;
        if (!ok && !gone) setCannot(true);
      });
    };
    draw();
    const id = live && !stillPlease() ? setInterval(draw, 50) : null;
    return () => {
      gone = true;
      if (id !== null) clearInterval(id);
    };
  }, [body, live, eyesShut, talking, width, size, y, distance, turn]);

  // Compose on demand; the frame is shared with every other Look of this look.
  // A drawn character shows its own frame (a missing open or blink frame shows
  // the closed one); if even that does not load, the parts underneath it do.
  useEffect(() => {
    if (typeof document === "undefined" || body) return;
    let cancelled = false;
    const drawParts = () =>
      composedFrame(key, look, shown)
        .then(({ data }) => {
          const canvas = ref.current;
          if (!canvas || cancelled) return;
          if (canvas.width !== GRID.width || canvas.height !== GRID.height) {
            canvas.width = GRID.width;
            canvas.height = GRID.height;
          }
          canvas.getContext("2d")?.putImageData(data, 0, 0);
        })
        .catch(() => {
          /* a part that failed to load leaves the canvas as it was */
        });
    if (look.character) {
      const id = look.character;
      void characterImage(id, shown)
        .catch(() => (shown === "closed" ? Promise.reject(new Error("no closed frame")) : characterImage(id, "closed")))
        .then((img) => {
          const canvas = ref.current;
          if (!canvas || cancelled) return;
          if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) {
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
          }
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0);
        })
        .catch(() => void drawParts());
    } else {
      void drawParts();
    }
    return () => {
      cancelled = true;
    };
  }, [key, shown, look, rev, body]);

  const a11y = decorative ? { "aria-hidden": true as const } : { role: "img", "aria-label": title ?? "the agent's look", title };
  return (
    <canvas
      ref={ref}
      width={GRID.width}
      height={GRID.height}
      className={`cz-look${className ? ` ${className}` : ""}`}
      data-body={body ? "town" : "pixel"}
      style={{ width, height: size, ...(look.character ? { objectFit: "contain" as const } : null), ...(body ? { imageRendering: "auto" as const, ...(whole ? null : PORTRAIT) } : null), ...style }}
      {...a11y}
    />
  );
}

// ---- the per-agent look -------------------------------------------------------------

const looks = new Map<string, LookData>();
const pending = new Map<string, Promise<LookData>>();
const EVENT = "caelza-look-changed";

/** Remember a look for an agent and tell every `useAgentLook` of it. */
/** The window when it is a real one (a node test renders with a stub). */
function realWindow(): Window | null {
  return typeof window !== "undefined" && typeof window.addEventListener === "function" ? window : null;
}

function announce(alias: string): void {
  realWindow()?.dispatchEvent(new CustomEvent(EVENT, { detail: alias }));
}

export function rememberLook(alias: string, look: LookData): void {
  looks.set(alias, look);
  announce(alias);
}

export function forgetLook(alias: string): void {
  looks.delete(alias);
  pending.delete(alias);
  announce(alias);
}

async function fetchLook(alias: string): Promise<LookData> {
  try {
    const r = await getLook(alias);
    return normalizeLook(r.look, alias, catalog);
  } catch {
    return defaultLook(alias, catalog);
  }
}

/** The agent's look: the default at once, the saved one as soon as the Runtime answers. */
export function useAgentLook(alias: string): LookData {
  const [look, setLook] = useState<LookData>(() => looks.get(alias) ?? defaultLook(alias, catalog));
  useEffect(() => {
    let cancelled = false;
    const known = looks.get(alias);
    if (known) setLook(known);
    else {
      let p = pending.get(alias);
      if (!p) {
        p = fetchLook(alias).then((l) => {
          looks.set(alias, l);
          pending.delete(alias);
          return l;
        });
        pending.set(alias, p);
      }
      void p.then((l) => {
        if (!cancelled) setLook(l);
      });
    }
    const onChange = (e: Event) => {
      if ((e as CustomEvent<string>).detail !== alias) return;
      const next = looks.get(alias);
      if (next) setLook(next);
      else void fetchLook(alias).then((l) => {
        looks.set(alias, l);
        if (!cancelled) setLook(l);
      });
    };
    const w = realWindow();
    w?.addEventListener(EVENT, onChange);
    return () => {
      cancelled = true;
      w?.removeEventListener(EVENT, onChange);
    };
  }, [alias]);
  return look;
}

/** The agent drawn wherever it appears: the list, the chat header and tabs,
 *  the bubbles, the Home tiles. `frame` holds it still; `decorative` hides it
 *  from assistive tech where the agent's name is already beside it. */
export function AgentLook({
  alias,
  size = 32,
  talking = false,
  frame,
  decorative = false,
  className,
  pixel = false,
}: {
  alias: string;
  size?: number;
  talking?: boolean;
  frame?: Frame;
  decorative?: boolean;
  className?: string;
  /** The pixel character whatever the agent is drawn as (the Make page draws over it). */
  pixel?: boolean;
}) {
  const own = useAgentLook(alias);
  const look = useMemo<LookData>(() => (pixel ? { ...own, style: "pixel" } : own), [own, pixel]);
  return <Look look={look} size={size} talking={talking} frame={frame} decorative={decorative} className={className} title={decorative ? undefined : alias} />;
}
