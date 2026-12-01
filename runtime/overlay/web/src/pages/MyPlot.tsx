// My Plot: the owner buys their resident a plot in Ether Hollow with RC and
// makes it theirs, in three steps: pick a plot on the map, pick a house style
// and its colours, fill the yard. The RC balance is always on top beside Get RC
// (the town's Stripe pack links for this resident, or a code in the Shop), and
// Visit opens the Town tab in front of the plot. The data and every tap are the
// gateway's (api_world_plot.rs, with the resident's key); the words and the
// map are plot.logic.ts. Anything that costs RC needs the Spending RC switch
// and a price the owner saw.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Coins, Eye, Home as HomeIcon, MapPin, Trees, X } from 'lucide-react';

import { Badge, Button, Card, PageHeader } from '@/components/ui';
import { getWorldHome, type WorldHome } from '@/lib/world';
import { errorText, taken } from '@/lib/gatewayError';
import { addPlotItem, buyPlot, getPlot, removePlotItem, stylePlot, type PlotState } from '@/lib/plot';
import { askConfirm } from '@/lib/ask';
import {
  canAfford,
  fill,
  firstStep,
  mapBox,
  mapFrame,
  mapLots,
  packButtons,
  PART_LABELS,
  PLOT_WORDS as W,
  rc,
  shortBy,
  stepOpen,
  stylePrice,
  swatches,
  visitPath,
  type Step,
} from './plot.logic';

export default function MyPlot() {
  const navigate = useNavigate();
  const [home, setHome] = useState<WorldHome | null>(null);
  const [agent, setAgent] = useState<string | null>(null);
  const [st, setSt] = useState<PlotState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [part, setPart] = useState('walls');

  useEffect(() => {
    getWorldHome()
      .then(setHome)
      .catch((e) => setError(errorText(e)));
  }, []);

  const residents = useMemo(() => (home?.residents ?? []).filter((r) => r.registered), [home]);
  const current = agent ?? home?.agent ?? residents[0]?.agent ?? null;

  // Only the newest read is shown: a slow answer for the resident the owner
  // just left must not put its plot, prices and balance under the one they picked.
  const reads = useRef(0);
  const load = useCallback(async () => {
    if (!current) return;
    const mine = ++reads.current;
    try {
      const s = await getPlot(current);
      if (mine !== reads.current) return;
      setSt(s);
      setError(null);
      setStep((now) => now ?? firstStep(!!s.plot.mine));
    } catch (e) {
      if (mine === reads.current) setError(errorText(e));
    }
  }, [current]);

  useEffect(() => {
    setSt(null);
    setStep(null);
    setPicked(null);
    setNotice(null);
    void load();
  }, [load]);

  const mine = st?.plot.mine ?? null;
  const balance = st?.plot.balance ?? null;
  const shop = st?.plot.shop;
  const openPlots = st?.plot.open ?? [];
  const mineRect = mine?.rect ?? null;
  const packs = packButtons(st?.packs ?? null);
  const name = st?.name || current || '';

  /** One tap: true when the town took it. A refusal is shown and answers false. */
  async function tap(label: string, run: () => Promise<{ error?: string; balance?: number }>, done?: string): Promise<boolean> {
    setBusy(label);
    setNotice(null);
    setError(null);
    try {
      taken(await run());
      if (done) setNotice(done);
      await load();
      return true;
    } catch (e) {
      setError(errorText(e));
      // what the town refused may have changed (a price, the balance, who owns the plot)
      void load();
      return false;
    } finally {
      setBusy(null);
    }
  }

  if (home && residents.length === 0 && !home.registered) {
    return (
      <div className="p-4 md:p-6 max-w-3xl">
        <PageHeader title={W.title} description={W.intro} />
        <Card className="mt-4">
          <Link to="/connect" className="text-sm text-pc-accent hover:underline">
            {W.no_resident}
          </Link>
        </Card>
      </div>
    );
  }

  const spendOff = st ? !st.spend : false;
  const cur: Step = step ?? 1;

  return (
    <div className="p-4 md:p-6 max-w-4xl space-y-4" data-my-plot>
      <PageHeader
        title={W.title}
        description={W.intro}
        actions={
          mine ? (
            <Button variant="primary" onClick={() => navigate(visitPath(mine.lot))} data-plot-visit>
              <Eye size={14} /> {W.visit}
            </Button>
          ) : null
        }
      />

      {/* The balance and Get RC, always on top. */}
      <Card className="flex flex-wrap items-center gap-3" data-plot-rc>
        <Coins size={18} className="text-pc-accent" aria-hidden="true" />
        <div className="text-2xl font-semibold text-pc-text" data-plot-balance>
          {rc(balance)}
        </div>
        <span className="text-xs text-pc-text-muted">{name}</span>
        {residents.length > 1 && (
          <div className="flex flex-wrap gap-1" role="group" aria-label="Resident">
            {residents.map((r) => (
              <Button key={r.agent} size="sm" variant={r.agent === current ? 'primary' : 'ghost'} onClick={() => setAgent(r.agent)} aria-pressed={r.agent === current}>
                {r.name || r.agent}
              </Button>
            ))}
          </div>
        )}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-pc-text-secondary">{W.get_rc}:</span>
          {packs.map((p) => (
            <a key={p.id} href={p.url} target="_blank" rel="noopener noreferrer" className="cz-btn cz-btn-ghost text-sm rounded-[var(--radius-sm)] border border-pc-border px-2 py-1 hover:border-pc-accent" data-plot-pack={p.id}>
              {p.label}
            </a>
          ))}
          <Link to="/shop" className="text-xs text-pc-accent hover:underline">
            {W.have_code}
          </Link>
        </div>
        {packs.length > 0 && <p className="w-full text-xs text-pc-text-faint">{fill(W.get_rc_body, { name })}</p>}
      </Card>

      {spendOff && <p className="text-sm text-status-warning" data-plot-spend-off>{W.spend_off}</p>}
      {error && <p className="text-sm text-status-error">{error}</p>}
      {notice && <p className="text-sm text-status-success">{notice}</p>}

      {/* The three steps. */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label={W.title}>
        {([1, 2, 3] as Step[]).map((n) => {
          const label = n === 1 ? W.step1 : n === 2 ? W.step2 : W.step3;
          const Icon = n === 1 ? MapPin : n === 2 ? HomeIcon : Trees;
          return (
            <Button key={n} role="tab" aria-selected={cur === n} variant={cur === n ? 'primary' : 'ghost'} disabled={!stepOpen(n, !!mine)} onClick={() => setStep(n)} data-plot-step={n}>
              <Icon size={14} /> {n}. {label}
            </Button>
          );
        })}
      </div>

      {cur === 1 && st && (
        <Card data-plot-map>
          {mine && <p className="mb-2 text-sm font-medium text-pc-text">{fill(W.owned, { lot: mine.lot })}</p>}
          {!mine && openPlots.length === 0 && <p className="text-sm text-pc-text-muted">{W.none_open}</p>}
          <PlotMap open={openPlots} mine={mine && mineRect ? { lot: mine.lot, rect: mineRect } : null} picked={picked} onPick={mine ? undefined : setPicked} />
          {!mine && picked && (() => {
            const p = openPlots.find((x) => x.lot === picked);
            if (!p) return null;
            const ok = canAfford(balance, p.price_rc);
            return (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <Button
                  variant="primary"
                  disabled={busy !== null || !ok || spendOff}
                  onClick={async () => {
                    if (!(await askConfirm({ title: fill(W.confirm_buy, { lot: p.lot, rc: rc(p.price_rc) }), confirmLabel: fill(W.buy, { lot: p.lot, rc: rc(p.price_rc) }) }))) return;
                    void tap('buy', () => buyPlot(p.lot, p.price_rc, current ?? undefined), fill(W.owned, { lot: p.lot })).then((ok) => ok && setStep(2));
                  }}
                  data-plot-buy={p.lot}
                >
                  {busy === 'buy' ? '…' : fill(W.buy, { lot: p.lot, rc: rc(p.price_rc) })}
                </Button>
                {!ok && <span className="text-sm text-status-warning">{fill(W.need, { rc: rc(shortBy(balance, p.price_rc)) })}</span>}
              </div>
            );
          })()}
        </Card>
      )}

      {cur === 2 && mine && shop && (
        <Card data-plot-house>
          <div className="grid gap-4 md:grid-cols-[1fr_220px]">
            <div>
              <div className="grid grid-cols-2 gap-2">
                {shop.styles.map((s) => {
                  const price = stylePrice(s, mine.styles_owned);
                  const on = mine.style === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      className="rounded-[var(--radius-md)] border p-3 text-left"
                      style={{ borderColor: on ? 'var(--pc-accent)' : 'var(--pc-border)' }}
                      disabled={busy !== null || (price > 0 && spendOff)}
                      onClick={async () => {
                        if (on) return;
                        if (price > 0 && !(await askConfirm({ title: fill(W.confirm_style, { name: s.name, rc: rc(price) }), confirmLabel: rc(price) }))) return;
                        void tap('style', () => stylePlot(price > 0 ? { style: s.id, confirm_rc: price } : { style: s.id }, current ?? undefined));
                      }}
                      aria-pressed={on}
                      data-plot-style={s.id}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-pc-text">{s.name}</span>
                        <Badge tone={price === 0 ? 'ok' : 'neutral'}>{s.rc === 0 ? W.included : price === 0 ? W.yours : rc(price)}</Badge>
                      </div>
                      <p className="mt-1 text-xs text-pc-text-muted">{s.about}</p>
                    </button>
                  );
                })}
              </div>
              <div className="mt-4 flex flex-wrap gap-1" role="group" aria-label="Part">
                {shop.parts.map((p) => (
                  <Button key={p} size="sm" variant={part === p ? 'primary' : 'ghost'} onClick={() => setPart(p)} aria-pressed={part === p}>
                    {PART_LABELS[p] ?? p}
                  </Button>
                ))}
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5" data-plot-swatches>
                {swatches(shop.colors).map(([cname, hex]) => (
                  <button
                    key={cname}
                    type="button"
                    title={cname}
                    aria-label={`${PART_LABELS[part] ?? part}: ${cname}`}
                    disabled={busy !== null}
                    onClick={() => void tap('paint', () => stylePlot({ colors: { [part]: hex } }, current ?? undefined))}
                    className="h-7 w-7 rounded-full border"
                    style={{ background: hex, borderColor: mine.colors[part] === hex ? 'var(--pc-accent)' : 'var(--pc-border)', borderWidth: mine.colors[part] === hex ? 3 : 1 }}
                  />
                ))}
              </div>
            </div>
            <HousePreview style={mine.style} colors={mine.colors} />
          </div>
        </Card>
      )}

      {cur === 3 && mine && shop && (
        <Card data-plot-yard>
          <p className="mb-2 text-xs text-pc-text-muted">
            {mine.items.length}/{shop.items_max}
            {mine.room_left <= 0 ? ` · ${W.yard_full}` : ''}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {shop.items.map((i) => (
              <Button
                key={i.id}
                variant="ghost"
                disabled={busy !== null || mine.room_left <= 0 || spendOff || !canAfford(balance, i.rc)}
                onClick={async () => {
                  if (!(await askConfirm({ title: fill(W.confirm_item, { name: i.name, rc: rc(i.rc) }), confirmLabel: rc(i.rc) }))) return;
                  void tap('item', () => addPlotItem(i.id, i.rc, current ?? undefined));
                }}
                data-plot-item={i.id}
              >
                {i.name} · {rc(i.rc)}
              </Button>
            ))}
          </div>
          {mine.items.length > 0 && (
            <ul className="mt-4 flex flex-wrap gap-2" data-plot-goods>
              {mine.items.map((g) => (
                <li key={g.id} className="flex items-center gap-1 rounded-full border border-pc-border px-2 py-0.5 text-sm">
                  {g.name}
                  <button type="button" aria-label={`${W.remove} ${g.name}`} disabled={busy !== null} onClick={() => void tap('remove', () => removePlotItem(g.id, current ?? undefined))}>
                    <X size={12} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </div>
  );
}

/** The open plots (and the resident's own) on a little map of Back Street. */
function PlotMap({
  open,
  mine,
  picked,
  onPick,
}: {
  open: { lot: string; rect: [number, number, number, number]; price_rc: number }[];
  mine: { lot: string; rect: [number, number, number, number] } | null;
  picked: string | null;
  onPick?: (lot: string) => void;
}) {
  const box = mapBox([...open, mine]);
  const lots = mapLots(open, mine, picked, box);
  const f = mapFrame(box);
  return (
    <svg viewBox={f.viewBox} className="w-full rounded-[var(--radius-md)]" style={{ background: 'var(--pc-bg-elevated, #1b1d24)', maxHeight: 280 }} role="img" aria-label="Plots for sale">
      <rect x={0} y={f.streetY - 2.5} width={f.width} height={5} fill="#6f6a7a" />
      <text x={2} y={f.streetY + 1.2} fontSize={2.6} fill="#f2efe8">
        Back Street
      </text>
      {lots.map((l) => {
        const fill = l.state === 'mine' ? '#2a9d8f' : l.state === 'picked' ? '#e0b84a' : '#4f8f3a';
        return (
          <g key={l.lot} onClick={onPick && l.state !== 'mine' ? () => onPick(l.lot) : undefined} style={{ cursor: onPick && l.state !== 'mine' ? 'pointer' : 'default' }} data-plot-lot={l.lot}>
            <rect x={l.x} y={l.y} width={l.w} height={l.h} rx={0.8} fill={fill} stroke="#f2efe8" strokeWidth={l.state === 'open' ? 0.2 : 0.6} />
            <text x={l.x + l.w / 2} y={l.y + l.h / 2} fontSize={3.4} textAnchor="middle" fill="#fff" fontWeight={700}>
              {l.lot}
            </text>
            {l.state !== 'mine' && (
              <text x={l.x + l.w / 2} y={l.y + l.h / 2 + 3.4} fontSize={1.9} textAnchor="middle" fill="#fff">
                {l.price}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** A flat picture of the house in its colours, so a colour change shows at once. */
function HousePreview({ style, colors }: { style: string; colors: Record<string, string> }) {
  const walls = colors.walls ?? '#c8b89a';
  const roof = colors.roof ?? '#9e4a32';
  const trim = colors.trim ?? '#f2efe8';
  const door = colors.door ?? '#3a6fb0';
  const tall = style === 'twostorey';
  const aframe = style === 'aframe';
  return (
    <svg viewBox="0 0 100 100" className="w-full max-w-[220px]" role="img" aria-label="Your house" data-plot-preview={style}>
      <rect x={0} y={88} width={100} height={12} fill="#7fa865" />
      {aframe ? (
        <>
          <polygon points="50,10 12,88 88,88" fill={roof} />
          <polygon points="50,18 18,88 82,88" fill={walls} />
          <rect x={41} y={38} width={18} height={14} fill="#96bed2" stroke={trim} strokeWidth={2} />
        </>
      ) : (
        <>
          <rect x={18} y={tall ? 34 : 52} width={64} height={tall ? 54 : 36} fill={walls} />
          <polygon points={tall ? '12,36 50,16 88,36' : '12,54 50,28 88,54'} fill={roof} />
          {tall && <rect x={18} y={60} width={64} height={2} fill={trim} />}
          {style !== 'cottage' && <rect x={24} y={tall ? 66 : 60} width={12} height={10} fill="#96bed2" stroke={trim} strokeWidth={1.5} />}
          <rect x={64} y={tall ? 66 : 60} width={12} height={10} fill="#96bed2" stroke={trim} strokeWidth={1.5} />
          {tall && <rect x={24} y={42} width={12} height={10} fill="#96bed2" stroke={trim} strokeWidth={1.5} />}
          {tall && <rect x={64} y={42} width={12} height={10} fill="#96bed2" stroke={trim} strokeWidth={1.5} />}
          {style === 'cottage' && <circle cx={30} cy={65} r={6} fill="#96bed2" stroke={trim} strokeWidth={1.5} />}
        </>
      )}
      <rect x={44} y={70} width={12} height={18} fill={door} stroke={trim} strokeWidth={1.5} />
    </svg>
  );
}
