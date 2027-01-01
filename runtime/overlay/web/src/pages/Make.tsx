// The Make page (/make): make it, wear it, sell it. The owner (or the agent,
// with its `look` tool's `make`) draws a wearable: a name, the slot it is worn
// in, up to eight colours, and its pixels on the Looks grid (40 x 44, worn on
// the portrait in place of one layer's piece) and, for the town, in ER Studio
// v2's 32 x 56 frame (down, left, up). Saved on the Runtime (/api/looks/made),
// worn by any agent with one tap, and sold in Ether Hollow by its maker once
// the owner approves the item and its price here: the agent's `ether_hollow`
// tool then lists it with `sell_made`, and a sale pays the maker in RC through
// the town's ledger (100 RC = $1). The format is looks/made.logic.ts.
// Phone-first: one column at 390 px, the grid fits the width.
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Link } from "react-router-dom";
import { Brush, Check, Download, Eraser, PaintBucket, Plus, Save, Shirt, Store, Trash2, X } from "lucide-react";

import { Button, PageHeader } from "@/components/ui";
import { loadAgentSummaries, type AgentSummary } from "@/lib/agents";
import { getLook, putLook } from "@/lib/api";
import { t } from "@/lib/i18n";
import { askConfirm } from "@/lib/ask";
import { deleteMade, listMade, putMade, putMadeSale } from "@/lib/made";
import { AgentLook, catalog, rememberLook } from "@/looks/Look";
import { normalizeLook } from "@/looks/looks.logic";
import {
  BUST,
  CLEAR,
  INKS,
  ITEM_SLOTS,
  MAX_COLORS,
  NAME_MAX,
  BLURB_MAX,
  RC_MAX,
  STAND,
  STAND_LEGS_ROWS,
  TOWN,
  VIEWS,
  blankStand,
  blankTown,
  dropColor,
  fill,
  forSaving,
  listingText,
  mirror,
  newItem,
  paint,
  rcToUsd,
  rowsToRgba,
  saleState,
  shift,
  slug,
  standable,
  validateItem,
  wearMade,
  wearable,
  withSlot,
  type ItemSlot,
  type MadeItem,
  type Rows,
  type View,
} from "@/looks/made.logic";

const MUTED = { color: "var(--pc-text-muted)" } as const;
type Surface = "bust" | "stand" | View;
/** Legs and feet are worn below the portrait: they are drawn on the standing piece, not on the Looks grid. */
const isLower = (slot: ItemSlot) => slot === "legs" || slot === "feet";
type Tool = "pen" | "eraser" | "fill" | "anchor";

/** A drawing on a canvas at 1x, scaled crisp by CSS. */
function Pixels({ rows, palette, width, height, size, className }: { rows: Rows; palette: string[]; width: number; height: number; size: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(new ImageData(rowsToRgba(rows, palette, width, height), width, height), 0, 0);
  }, [rows, palette, width, height]);
  return <canvas ref={ref} width={width} height={height} className={className} style={{ height: size, width: Math.round((size * width) / height), imageRendering: "pixelated" }} aria-hidden="true" />;
}

export default function Make() {
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [items, setItems] = useState<MadeItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<MadeItem | null>(null);

  const reload = () =>
    listMade()
      .then((r) => setItems(r.items))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));

  useEffect(() => {
    void loadAgentSummaries()
      .then((list) => setAgents(list.filter((a) => a.alias !== "cael")))
      .catch(() => setAgents([]));
    void reload();
  }, []);

  const taken = useMemo(() => (items ?? []).map((i) => i.id), [items]);
  const start = () => {
    const agent = agents[0]?.alias ?? "main";
    setEditing(newItem(agent, agent, taken));
  };

  if (editing) {
    return (
      <Editor
        key={editing.id}
        initial={editing}
        agents={agents}
        taken={taken}
        onDone={() => {
          setEditing(null);
          void reload();
        }}
      />
    );
  }

  return (
    <div className="p-6 space-y-4">
      <PageHeader
        title={t("make.title")}
        description={t("make.subtitle")}
        actions={
          <Button onClick={start}>
            <Plus className="h-4 w-4" /> {t("make.new")}
          </Button>
        }
      />
      {error && (
        <div className="card p-4 text-sm" style={{ color: "var(--color-status-error)" }}>
          {error}
        </div>
      )}
      <div className="card p-4 text-sm space-y-1" style={MUTED}>
        <p>{t("make.how_make")}</p>
        <p>{t("make.how_wear")}</p>
        <p>{t("make.how_sell")}</p>
      </div>
      {items === null ? (
        <div className="card p-6 text-sm text-center" style={MUTED}>
          {t("make.loading")}
        </div>
      ) : items.length === 0 ? (
        <div className="card p-6 text-sm text-center" style={MUTED}>
          {t("make.empty")}
        </div>
      ) : (
        <div className="cz-make-items grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))" }}>
          {items.map((item) => {
            const sale = saleState(item);
            return (
              <button key={item.id} type="button" className="card p-3 text-left space-y-2" onClick={() => setEditing(item)} data-made-item={item.id}>
                <div className="flex justify-center">
                  {item.bust ? (
                    <Pixels rows={item.bust} palette={item.palette} width={BUST.width} height={BUST.height} size={88} />
                  ) : item.town ? (
                    <Pixels rows={item.town.down} palette={item.palette} width={TOWN.width} height={TOWN.height} size={88} />
                  ) : item.stand ? (
                    <Pixels rows={item.stand} palette={item.palette} width={STAND.width} height={STAND.height} size={88} />
                  ) : null}
                </div>
                <div className="font-semibold text-sm text-pc-text truncate">{item.name}</div>
                <div className="text-xs" style={MUTED}>
                  {t(`make.slot_${item.slot}`)} · {t("make.by").replace("{agent}", item.maker.name || item.maker.agent)}
                </div>
                <div className="text-xs" style={MUTED}>
                  {sale.kind === "listed"
                    ? t("make.state_listed").replace("{rc}", String(sale.rc))
                    : sale.kind === "approved"
                      ? t("make.state_approved").replace("{rc}", String(sale.rc))
                      : t("make.state_private")}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Editor({ initial, agents, taken, onDone }: { initial: MadeItem; agents: AgentSummary[]; taken: string[]; onDone: () => void }) {
  const isNew = !taken.includes(initial.id);
  const [item, setItem] = useState<MadeItem>(() => ({ ...initial }));
  const [surface, setSurface] = useState<Surface>(isLower(initial.slot) ? "stand" : "bust");
  const [tool, setTool] = useState<Tool>("pen");
  const [ink, setInk] = useState("1");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [saved, setSaved] = useState<MadeItem | null>(isNew ? null : initial);
  const [rc, setRc] = useState<number>(initial.sale?.approved_rc ?? initial.price_rc ?? 150);
  const painting = useRef(false);

  const town = item.town;
  const rows: Rows | null = surface === "bust" ? item.bust : surface === "stand" ? (item.stand ?? null) : town ? town[surface] : null;
  const grid = surface === "bust" ? BUST : surface === "stand" ? STAND : TOWN;
  const width = grid.width;
  const height = grid.height;
  const cell = Math.max(6, Math.min(14, Math.floor(340 / width)));

  const setRows = (next: Rows) => {
    if (surface === "bust") setItem((it) => ({ ...it, bust: next }));
    else if (surface === "stand") setItem((it) => ({ ...it, stand: next }));
    else setItem((it) => ({ ...it, town: { ...(it.town ?? blankTown()), [surface]: next } }));
  };

  const at = (e: ReactPointerEvent<HTMLDivElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [Math.floor(((e.clientX - r.left) / r.width) * width), Math.floor(((e.clientY - r.top) / r.height) * height)];
  };
  const act = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!rows) return;
    const [x, y] = at(e);
    if (tool === "anchor") {
      if (surface !== "bust" && surface !== "stand" && town) setItem((it) => ({ ...it, town: { ...it.town!, anchor: { ...it.town!.anchor, [surface]: [x, y] } } }));
      return;
    }
    if (tool === "fill") setRows(fill(rows, x, y, ink));
    else setRows(paint(rows, x, y, tool === "eraser" ? CLEAR : ink));
  };

  const owner = agents.find((a) => a.alias === item.maker.agent)?.alias ?? item.maker.agent;
  const dirty = !saved || JSON.stringify(forSaving(item)) !== JSON.stringify(forSaving({ ...saved, sale: item.sale }));
  const save = async (): Promise<MadeItem | null> => {
    const ready = forSaving({ ...item, id: isNew && !saved ? slug(item.name, taken) : item.id });
    const p = validateItem(ready);
    setProblems(p);
    if (p.length) return null;
    setBusy(true);
    try {
      const done = await putMade(ready);
      setSaved(done);
      setItem({ ...done, bust: done.bust ?? item.bust, town: done.town ?? item.town, stand: done.stand ?? item.stand });
      setNote(t("make.saved").replace("{name}", done.name));
      return done;
    } catch (e) {
      setNote(`${t("make.save_failed")} ${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally {
      setBusy(false);
    }
  };

  const wear = async (alias: string) => {
    const done = saved && !dirty ? saved : await save();
    if (!done || !(wearable(done) || standable(done))) return;
    setBusy(true);
    try {
      const current = normalizeLook((await getLook(alias)).look, alias, catalog);
      const look = { ...current, made: wearMade(current.made, done) };
      await putLook(alias, look);
      rememberLook(alias, look);
      setNote(t("make.worn").replace("{agent}", alias));
    } catch (e) {
      setNote(`${t("make.wear_failed")} ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const approve = async (yes: boolean) => {
    const done = saved && !dirty ? saved : await save();
    if (!done) return;
    if (yes && (!Number.isInteger(rc) || rc < 1 || rc > RC_MAX)) {
      setNote(t("make.price_bad"));
      return;
    }
    setBusy(true);
    try {
      const next = await putMadeSale(done.id, yes ? rc : null);
      setSaved(next);
      setItem((it) => ({ ...it, sale: next.sale }));
      setNote(yes ? t("make.approved").replace("{agent}", owner).replace("{rc}", String(rc)).replace("{usd}", rcToUsd(rc)) : t("make.unapproved"));
    } catch (e) {
      setNote(`${t("make.save_failed")} ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!saved || !(await askConfirm({ title: t("make.remove_confirm").replace("{name}", saved.name), confirmLabel: t("make.remove"), danger: true }))) return;
    await deleteMade(saved.id).catch(() => undefined);
    onDone();
  };

  const download = () => {
    const blob = new Blob([JSON.stringify(forSaving(item), null, 1) + "\n"], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${item.id}.wearable.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };

  const sale = saleState(saved ?? item);
  const listing = listingText(item);

  return (
    <div className="p-6 space-y-4 cz-make">
      <PageHeader
        title={isNew && !saved ? t("make.new_title") : item.name}
        description={t("make.editor_help")}
        actions={
          <Button variant="ghost" size="sm" onClick={onDone}>
            <X className="h-4 w-4" /> {t("make.back")}
          </Button>
        }
      />

      <section className="card p-4 space-y-3">
        <label className="block text-sm">
          {t("make.name")}
          <input className="input w-full" value={item.name} maxLength={NAME_MAX} onChange={(e) => setItem({ ...item, name: e.target.value })} />
        </label>
        <label className="block text-sm">
          {t("make.blurb")}
          <input className="input w-full" value={item.blurb ?? ""} maxLength={BLURB_MAX} onChange={(e) => setItem({ ...item, blurb: e.target.value })} />
        </label>
        <div className="flex flex-wrap gap-3">
          <label className="text-sm">
            {t("make.slot")}
            <select
              className="input"
              value={item.slot}
              onChange={(e) => {
                const next = withSlot(item, e.target.value as ItemSlot);
                setItem(next);
                if (isLower(next.slot)) setSurface("stand");
                else if (surface === "stand") setSurface("bust");
              }}
            >
              {ITEM_SLOTS.map((s) => (
                <option key={s} value={s}>
                  {t(`make.slot_${s}`)}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            {t("make.maker")}
            <select className="input" value={item.maker.agent} onChange={(e) => setItem({ ...item, maker: { agent: e.target.value, name: e.target.value } })} disabled={item.made_by === "agent"}>
              {(agents.length ? agents : [{ alias: item.maker.agent } as AgentSummary]).map((a) => (
                <option key={a.alias} value={a.alias}>
                  {a.alias}
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      <section className="card p-4 space-y-3" aria-label={t("make.colours")}>
        <div className="text-sm font-semibold">{t("make.colours")}</div>
        <div className="flex flex-wrap gap-2 items-center">
          {item.palette.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              <button
                type="button"
                className="h-9 w-9 rounded"
                style={{ background: c, outline: ink === INKS[i] ? "2px solid var(--pc-accent)" : "1px solid var(--pc-border)" }}
                aria-label={t("make.ink").replace("{n}", String(i + 1))}
                onClick={() => {
                  setInk(INKS[i]!);
                  if (tool === "eraser") setTool("pen");
                }}
              />
              <input type="color" value={c} aria-label={t("make.ink_colour").replace("{n}", String(i + 1))} onChange={(e) => setItem({ ...item, palette: item.palette.map((p, j) => (j === i ? e.target.value.toLowerCase() : p)) })} />
              {item.palette.length > 1 && (
                <button
                  type="button"
                  aria-label={t("make.ink_remove")}
                  onClick={() => {
                    const drop = (r: Rows | null) => (r ? dropColor(r, i) : r);
                    setItem({
                      ...item,
                      palette: item.palette.filter((_, j) => j !== i),
                      bust: drop(item.bust),
                      stand: item.stand ? dropColor(item.stand, i) : item.stand,
                      town: item.town ? { ...item.town, down: dropColor(item.town.down, i), left: dropColor(item.town.left, i), up: dropColor(item.town.up, i) } : null,
                    });
                    setInk("1");
                  }}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </span>
          ))}
          {item.palette.length < MAX_COLORS && (
            <Button variant="ghost" size="sm" onClick={() => setItem({ ...item, palette: [...item.palette, "#ffffff"] })}>
              <Plus className="h-4 w-4" /> {t("make.add_colour")}
            </Button>
          )}
        </div>
      </section>

      <section className="card p-4 space-y-3">
        <div className="flex flex-wrap gap-2" role="tablist">
          {((item.slot === "legs" ? ["stand"] : isLower(item.slot) ? ["stand", ...VIEWS] : ["bust", ...VIEWS]) as Surface[]).map((s) => (
            <Button
              key={s}
              size="sm"
              variant={surface === s ? "primary" : "ghost"}
              onClick={() => {
                setSurface(s);
                if (s === "stand" && !item.stand) setItem({ ...item, stand: blankStand() });
                else if (s !== "bust" && s !== "stand" && !item.town) setItem({ ...item, town: blankTown() });
              }}
              role="tab"
              aria-selected={surface === s}
            >
              {t(`make.surface_${s}`)}
            </Button>
          ))}
        </div>
        <p className="text-xs" style={MUTED}>
          {surface === "bust" ? t("make.bust_help") : surface === "stand" ? t("make.stand_help") : t("make.town_help")}
        </p>
        <div className="flex flex-wrap gap-2">
          {([
            ["pen", Brush],
            ["eraser", Eraser],
            ["fill", PaintBucket],
          ] as const).map(([k, Icon]) => (
            <Button key={k} size="sm" variant={tool === k ? "primary" : "ghost"} onClick={() => setTool(k)} aria-pressed={tool === k}>
              <Icon className="h-4 w-4" /> {t(`make.tool_${k}`)}
            </Button>
          ))}
          {surface !== "bust" && surface !== "stand" && (
            <Button size="sm" variant={tool === "anchor" ? "primary" : "ghost"} onClick={() => setTool("anchor")} aria-pressed={tool === "anchor"}>
              + {t("make.tool_anchor")}
            </Button>
          )}
          {rows && (
            <>
              <Button size="sm" variant="ghost" onClick={() => setRows(mirror(rows))}>
                {t("make.flip")}
              </Button>
              {([
                [0, -1, "↑"],
                [0, 1, "↓"],
                [-1, 0, "←"],
                [1, 0, "→"],
              ] as const).map(([dx, dy, arrow]) => (
                <Button key={arrow} size="sm" variant="ghost" onClick={() => setRows(shift(rows, dx, dy))} aria-label={t("make.nudge")}>
                  {arrow}
                </Button>
              ))}
              {surface === "up" && town && (
                <Button size="sm" variant="ghost" onClick={() => setRows(town.down)}>
                  {t("make.copy_down")}
                </Button>
              )}
            </>
          )}
        </div>
        {rows && (
          <div className="flex flex-wrap gap-4 items-start">
            <div
              className="cz-make-grid relative touch-none select-none"
              style={{ width: cell * width, height: cell * height, background: "repeating-conic-gradient(var(--pc-bg-elevated) 0% 25%, transparent 0% 50%) 0 0 / 16px 16px", border: "1px solid var(--pc-border)" }}
              onPointerDown={(e) => {
                painting.current = true;
                e.currentTarget.setPointerCapture(e.pointerId);
                act(e);
              }}
              onPointerMove={(e) => {
                if (painting.current && (tool === "pen" || tool === "eraser")) act(e);
              }}
              onPointerUp={() => (painting.current = false)}
              onPointerCancel={() => (painting.current = false)}
              role="img"
              aria-label={t("make.grid_label")}
            >
              {surface === "bust" && (
                <div className="absolute inset-0 pointer-events-none" style={{ opacity: 0.3 }}>
                  <AgentLook alias={item.maker.agent} size={cell * height} frame="closed" decorative pixel />
                </div>
              )}
              <div className="absolute inset-0 pointer-events-none">
                <Pixels rows={rows} palette={item.palette} width={width} height={height} size={cell * height} />
              </div>
              {surface === "stand" && (
                <div
                  className="absolute pointer-events-none"
                  style={{ left: 0, right: 0, top: STAND_LEGS_ROWS * cell, borderTop: "1px dashed var(--pc-accent)" }}
                  title={t("make.surface_stand")}
                />
              )}
              {surface !== "bust" && surface !== "stand" && town && (
                <div
                  className="absolute pointer-events-none"
                  style={{ left: town.anchor[surface][0] * cell, top: town.anchor[surface][1] * cell, width: cell, height: cell, outline: "2px solid var(--pc-accent)" }}
                  title={t("make.anchor_here")}
                />
              )}
            </div>
            {surface === "bust" && (
              <div className="space-y-2 text-center">
                <div className="text-xs" style={MUTED}>
                  {t("make.preview")}
                </div>
                <div className="relative" style={{ height: 132, width: 120 }}>
                  <AgentLook alias={item.maker.agent} size={132} frame="closed" decorative pixel />
                  {item.bust && (
                    <div className="absolute inset-0">
                      <Pixels rows={item.bust} palette={item.palette} width={BUST.width} height={BUST.height} size={132} />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {problems.length > 0 && (
        <div className="card p-4 text-sm space-y-1" style={{ color: "var(--color-status-error)" }} data-make-problems>
          <div>{t("make.problems")}</div>
          <ul className="list-disc pl-5">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {note && (
        <div className="card p-4 text-sm flex items-center gap-2" role="status">
          <Check className="h-4 w-4 shrink-0" style={{ color: "var(--pc-accent)" }} aria-hidden="true" /> {note}
        </div>
      )}

      <section className="card p-4 flex flex-wrap gap-2">
        <Button onClick={() => void save()} disabled={busy}>
          <Save className="h-4 w-4" /> {t("make.save")}
        </Button>
        {item.layer && (
          <Button variant="ghost" onClick={() => void wear(item.maker.agent)} disabled={busy || item.bust === null}>
            <Shirt className="h-4 w-4" /> {t("make.wear_on").replace("{agent}", item.maker.agent)}
          </Button>
        )}
        <Button variant="ghost" onClick={download}>
          <Download className="h-4 w-4" /> {t("make.download")}
        </Button>
        {saved && (
          <Button variant="danger" onClick={() => void remove()} disabled={busy}>
            <Trash2 className="h-4 w-4" /> {t("make.remove")}
          </Button>
        )}
        <Link to={`/looks/${encodeURIComponent(item.maker.agent)}`} className="text-sm self-center" style={MUTED}>
          {t("make.open_looks")}
        </Link>
      </section>

      <section className="card p-4 space-y-3" aria-label={t("make.sell_title")}>
        <div className="text-sm font-semibold flex items-center gap-2">
          <Store className="h-4 w-4" /> {t("make.sell_title")}
        </div>
        <p className="text-sm" style={MUTED}>
          {t("make.sell_help").replace("{agent}", owner)}
        </p>
        <div className="text-xs space-y-1" style={MUTED} data-make-listing>
          <div>
            {t("make.listing_title")} <span className="text-pc-text">{listing.title}</span>
          </div>
          <div>
            {t("make.listing_words")} <span className="text-pc-text">{listing.description}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <label className="text-sm">
            {t("make.price")}
            <input className="input w-28" type="number" min={1} max={RC_MAX} step={1} value={rc} onChange={(e) => setRc(Math.round(Number(e.target.value)))} />
          </label>
          <span className="text-sm" style={MUTED}>
            {t("make.rc_usd").replace("{usd}", rcToUsd(rc || 0))}
          </span>
          {sale.kind === "none" ? (
            <Button onClick={() => void approve(true)} disabled={busy}>
              <Check className="h-4 w-4" /> {t("make.approve").replace("{agent}", owner)}
            </Button>
          ) : (
            <>
              <Button onClick={() => void approve(true)} disabled={busy}>
                {t("make.approve_again")}
              </Button>
              <Button variant="ghost" onClick={() => void approve(false)} disabled={busy}>
                {t("make.unapprove")}
              </Button>
            </>
          )}
        </div>
        <p className="text-xs" style={MUTED} data-make-sale-state>
          {sale.kind === "listed"
            ? t("make.state_listed_long").replace("{rc}", String(sale.rc)).replace("{listing}", sale.listing)
            : sale.kind === "approved"
              ? t("make.state_approved_long").replace("{agent}", owner).replace("{rc}", String(sale.rc))
              : t("make.state_private_long")}
        </p>
      </section>
    </div>
  );
}

