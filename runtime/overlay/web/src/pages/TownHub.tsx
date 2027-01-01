// The Ether Hollow page's hub: the Town tab once the agent lives in town,
// laid out like the town's own Passport book (world/game3d/tripp/passport.gd,
// world/cos/PASSPORT-REDESIGN.md): a night cabinet with a gold outline and one
// hard shadow, the passport plate on top (look, name, passport no., home, RC,
// where it is now) with Walk in, then a tab grid over short pages: Day (what
// it has been doing, its plan), Mail (messages to and from it), Town (news,
// events, new shops) and Map (who is where, 2D).
//
// Data: the owner's glance (`/api/world/home`, polled by Town.tsx and passed
// in) and one hub read (`/api/world/hub`, lib/townHub.ts) every
// HUB_EVERY_MS while the tab is in front and the page is visible. Every
// line is the town's own answer or the gateway's own record; a part that
// could not be read says so. The words and the shaping are hub.logic.ts.
//
// Phone first: the page is its own `flex-1 min-h-0 overflow-y-auto` box
// (Layout's main does not scroll on /town), each page shows HUB_SHOWN lines
// and "More" opens the rest.
import { useState, type CSSProperties, type ReactNode } from 'react';
import { BookOpen, Footprints, MapPin } from 'lucide-react';

import { getTownHub, type TownHub as TownHubData } from '@/lib/townHub';
import type { WorldHomeResident } from '@/lib/world';
import { usePolling } from '@/hooks/usePolling';
import { AgentLook } from '@/looks/Look';
import {
  dayLines,
  HUB_EVERY_MS,
  HUB_SHOWN,
  HUB_TABS,
  HUB_WORDS,
  hubErrors,
  lastWake,
  mailLines,
  mapView,
  noPlanLine,
  passportHead,
  planRows,
  plotPlace,
  shown,
  townLines,
  type HubLine,
  type HubTab,
} from './hub.logic';

// The Passport's palette (PASSPORT-REDESIGN.md).
const C = {
  night: '#140d24',
  page: '#1c132e',
  wood: '#2a1f12',
  gold: '#c9a24a',
  goldHi: '#f0c14b',
  goldLt: '#ffe08a',
  ink: '#f6f0e6',
  muted: '#b7a9c9',
  faint: '#8a7a9e',
  line: '#3a2a58',
  line2: '#4a3870',
  cyan: '#3cefff',
  stamp: '#962834',
  well: '#0e0818',
  shadow: '#0a0610',
};

const kicker: CSSProperties = { fontSize: 10, letterSpacing: '0.14em', textTransform: 'uppercase', fontWeight: 700 };

export function TownHub({
  resident,
  active,
  onWalkIn,
  walkLabel = HUB_WORDS.walk_in,
  children,
}: {
  resident: WorldHomeResident | null;
  active: boolean;
  onWalkIn: () => void;
  walkLabel?: string;
  /** Under the booklet: the agents list, the town app card. */
  children?: ReactNode;
}) {
  const [hub, setHub] = useState<TownHubData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<HubTab>('day');
  const agent = resident?.agent;

  usePolling(
    async (isStale) => {
      if (!active || !agent) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      try {
        const h = await getTownHub(agent);
        if (isStale()) return;
        setHub(h);
        setError(null);
      } catch (e) {
        if (!isStale()) setError(e instanceof Error ? e.message : String(e));
      }
    },
    HUB_EVERY_MS,
    [active, agent],
  );

  const head = passportHead(resident, hub);
  const problem = hubErrors(hub, error);

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 md:p-6 space-y-4" data-town-scroll data-town-hub>
      <section
        className="mx-auto w-full"
        style={{
          maxWidth: 560,
          background: 'linear-gradient(180deg, #24183c, #1a1230)',
          border: `3px solid ${C.wood}`,
          outline: `3px solid ${C.gold}`,
          boxShadow: `0 8px 0 ${C.shadow}`,
          color: C.ink,
          padding: 14,
        }}
        aria-label="Ether Hollow passport"
      >
        <header className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div style={{ ...kicker, color: C.goldHi }}>{HUB_WORDS.kicker}</div>
            <div style={{ fontSize: 24, fontWeight: 900, letterSpacing: '0.04em', color: C.goldHi, textShadow: '2px 2px 0 #6a4a10', lineHeight: 1.1 }}>
              {HUB_WORDS.title}
            </div>
            <div style={{ ...kicker, color: C.muted, fontSize: 9 }}>{HUB_WORDS.edition}</div>
          </div>
          <button
            type="button"
            onClick={onWalkIn}
            title={HUB_WORDS.walk_in_title}
            className="shrink-0 inline-flex items-center gap-1.5"
            style={{
              ...kicker,
              fontSize: 12,
              background: C.goldHi,
              color: '#1a0c08',
              border: '2px solid #000',
              boxShadow: '3px 3px 0 #000',
              padding: '8px 12px',
              minHeight: 40,
            }}
            data-town-hub-walk-in
          >
            <Footprints size={15} aria-hidden="true" /> {walkLabel}
          </button>
        </header>

        <div className="mt-3 flex gap-3 items-start" data-town-hub-passport>
          <div className="shrink-0 flex items-center justify-center" style={{ width: 92, height: 108, border: `3px solid ${C.cyan}`, background: C.night }}>
            {agent ? <AgentLook alias={agent} size={80} decorative /> : null}
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="truncate" style={{ fontSize: 18, fontWeight: 800 }} data-town-hub-name>
              {head.name || '…'}
            </div>
            {head.pid && (
              <div>
                <div style={{ ...kicker, fontSize: 9, color: C.faint }}>{HUB_WORDS.passport_no}</div>
                <div className="inline-block font-mono" style={{ fontSize: 13, fontWeight: 700, color: C.goldLt, border: `2px solid ${C.line}`, background: '#120c20', padding: '1px 6px' }}>
                  {head.pid}
                </div>
              </div>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <Plate label={HUB_WORDS.plot} value={head.home} />
              <Plate label={HUB_WORDS.balance} value={head.rc} gold data="data-town-hub-rc" />
            </div>
          </div>
        </div>
        <p className="mt-2 text-xs flex items-center gap-1.5" style={{ color: head.inTown ? C.cyan : C.muted }} data-town-hub-now>
          <MapPin size={12} aria-hidden="true" /> <span className="min-w-0">{head.now}</span>
        </p>

        <nav className="mt-3 grid grid-cols-4 gap-1.5" role="tablist" aria-label="Passport pages">
          {HUB_TABS.map((t) => {
            const on = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setTab(t.id)}
                style={{
                  ...kicker,
                  fontSize: 11,
                  minHeight: 34,
                  background: on ? C.goldHi : '#160e28',
                  color: on ? '#1a0c08' : C.muted,
                  border: on ? '2px solid #000' : `2px solid ${C.line2}`,
                  boxShadow: on ? '3px 3px 0 #000' : undefined,
                }}
                data-town-hub-tab={t.id}
              >
                {t.label}
              </button>
            );
          })}
        </nav>

        <div className="mt-3" style={{ background: C.page, border: `2px solid ${C.line}`, padding: 12, minHeight: 160 }} role="tabpanel">
          {!hub && !error && <p className="text-sm" style={{ color: C.muted }}>{HUB_WORDS.loading}</p>}
          {tab === 'day' && <DayPage hub={hub} resident={resident} />}
          {tab === 'mail' && <Lines key="mail" title={HUB_WORDS.mail_title} lines={mailLines(hub, head.name)} empty={hub ? HUB_WORDS.no_mail : null} data="mail" />}
          {tab === 'town' && <Lines key="town" title={HUB_WORDS.town_title} lines={townLines(hub)} empty={hub ? HUB_WORDS.no_feed : null} data="town" />}
          {tab === 'map' && <MapPage hub={hub} me={head.name} myPlace={resident?.me?.agent?.place ?? null} />}
        </div>
        {problem && (
          <p className="mt-2 text-xs" style={{ color: C.faint }} data-town-hub-errors>
            {problem}
          </p>
        )}
        <p className="mt-2 font-mono" style={{ fontSize: 9, color: C.faint }}>
          <BookOpen size={10} className="inline mr-1" aria-hidden="true" />
          From the town, read about once a minute.
        </p>
      </section>
      {children}
    </div>
  );
}

function Plate({ label, value, gold, data }: { label: string; value: string; gold?: boolean; data?: string }) {
  const attrs = data ? { [data]: true } : {};
  return (
    <div className="min-w-0" style={{ border: `2px solid ${C.line}`, background: C.well, padding: '3px 6px' }} {...attrs}>
      <div style={{ ...kicker, fontSize: 9, color: C.faint }}>{label}</div>
      <div className="truncate" style={{ fontSize: 13, fontWeight: 700, color: gold ? C.goldHi : C.ink }}>
        {value}
      </div>
    </div>
  );
}

function Head({ children }: { children: ReactNode }) {
  return <h3 style={{ ...kicker, fontSize: 11, color: C.goldHi, marginBottom: 6 }}>{children}</h3>;
}

function Lines({ title, lines, empty, data }: { title: string; lines: HubLine[]; empty: string | null; data: string }) {
  const [open, setOpen] = useState(false);
  const { rows, hidden } = shown(lines, open);
  return (
    <div data-town-hub-page={data}>
      <Head>{title}</Head>
      {rows.length === 0 && empty && <p className="text-sm" style={{ color: C.muted }}>{empty}</p>}
      <ul className="space-y-1.5">
        {rows.map((l) => (
          <li key={l.key} className="text-sm flex gap-2 items-start min-w-0" style={{ borderBottom: `1px solid ${C.line}`, paddingBottom: 6 }}>
            <span
              className="shrink-0"
              style={{
                ...kicker,
                fontSize: 9,
                padding: '1px 5px',
                marginTop: 2,
                color: l.out ? C.cyan : l.live ? '#1a0c08' : C.goldLt,
                background: l.live ? C.goldHi : 'transparent',
                border: `1px solid ${l.out ? C.cyan : l.live ? '#000' : C.stamp}`,
              }}
            >
              {l.tag}
            </span>
            <span className="min-w-0 flex-1 break-words" style={{ color: C.ink }}>
              {l.text}
              {l.when && <span style={{ color: C.faint }}> · {l.when}</span>}
            </span>
          </li>
        ))}
      </ul>
      {lines.length > HUB_SHOWN && <MoreButton open={open} hidden={hidden} onClick={() => setOpen((v) => !v)} />}
    </div>
  );
}

function MoreButton({ open, hidden, onClick }: { open: boolean; hidden: number; onClick: () => void }) {
  if (!open && hidden === 0) return null;
  return (
    <button type="button" onClick={onClick} className="mt-2" style={{ ...kicker, fontSize: 10, color: C.cyan, border: `2px solid ${C.line2}`, padding: '4px 10px', minHeight: 30 }} data-town-hub-more>
      {open ? HUB_WORDS.less : `${HUB_WORDS.more} (${hidden})`}
    </button>
  );
}

function DayPage({ hub, resident }: { hub: TownHubData | null; resident: WorldHomeResident | null }) {
  const plan = planRows(hub, resident);
  const wake = lastWake(resident);
  return (
    <div className="space-y-4" data-town-hub-page="day">
      <div>
        {wake && (
          <p className="text-sm mb-2" style={{ color: C.muted }} data-town-hub-wake>
            {wake}
          </p>
        )}
        <Lines title={HUB_WORDS.day_title} lines={dayLines(hub)} empty={hub ? HUB_WORDS.no_day : null} data="day-lines" />
      </div>
      {hub && (
        <div data-town-hub-plan>
          <Head>{HUB_WORDS.plan_title}</Head>
          {plan.length === 0 ? (
            <p className="text-sm" style={{ color: C.muted }} data-town-hub-no-plan>{noPlanLine(hub)}</p>
          ) : (
            <ul className="space-y-1">
              {plan.map((p) => (
                <li key={p.key} className="text-sm flex gap-2" style={{ color: p.ran ? C.faint : C.ink }}>
                  <span className="font-mono shrink-0" style={{ color: p.now ? C.cyan : C.goldLt }}>
                    {p.at}
                  </span>
                  <span className="min-w-0">
                    {p.text}
                    {p.ran ? ' · done' : p.now ? ' · now' : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function MapPage({ hub, me, myPlace }: { hub: TownHubData | null; me: string; myPlace: string | null }) {
  const view = mapView(hub?.map ?? null, me, myPlace, plotPlace(hub));
  if (!hub) return null;
  if (!view) {
    return (
      <div data-town-hub-page="map" data-town-hub-map-missing>
        <Head>{HUB_WORDS.map_title}</Head>
        <p className="text-sm" style={{ color: C.muted }}>{HUB_WORDS.map_missing}</p>
      </div>
    );
  }
  return (
    <div data-town-hub-page="map">
      <Head>
        {HUB_WORDS.map_title}
        {view.count ? ` · ${view.count}` : ''}
      </Head>
      <svg viewBox={`0 0 ${view.width} ${view.height}`} className="w-full h-auto block" style={{ background: C.well, border: `2px solid ${C.line}` }} role="img" aria-label="Map of Ether Hollow" data-town-hub-map>
        {view.boxes.map((b) =>
          b.point ? (
            <circle key={b.id} cx={b.x + b.w / 2} cy={b.y + b.h / 2} r={2} fill={C.line2}>
              <title>{b.name}</title>
            </circle>
          ) : (
            <rect key={b.id} x={b.x} y={b.y} width={b.w} height={b.h} fill={b.owned ? '#2a1d44' : '#160e28'} stroke={b.mine ? C.goldHi : C.line2} strokeWidth={b.mine ? 2 : 1}>
              <title>{b.name}</title>
            </rect>
          ),
        )}
        {view.boxes
          .filter((b) => !b.point && b.w >= 34)
          .map((b) => (
            <text key={`t-${b.id}`} x={b.x + b.w / 2} y={b.y + b.h / 2 + 3} textAnchor="middle" fontSize={7} fill={C.faint} style={{ pointerEvents: 'none' }}>
              {b.name.length > 14 ? `${b.name.slice(0, 13)}…` : b.name}
            </text>
          ))}
        {view.dots.map((d) => (
          <circle key={d.key} cx={d.x} cy={d.y} r={d.me ? 4.5 : 3.5} fill={d.color} stroke="#000" strokeWidth={1}>
            <title>{d.name}</title>
          </circle>
        ))}
      </svg>
      <p className="text-xs mt-2" style={{ color: C.faint }}>
        {HUB_WORDS.map_note}
      </p>
      {view.crew.length > 0 && (
        <ul className="mt-2 space-y-1" data-town-hub-crew>
          {view.crew.map((c) => (
            <li key={c.id} className="text-xs" style={{ color: C.muted }}>
              <span style={{ color: C.goldLt, fontWeight: 700 }}>{c.id}</span>
              {c.activity ? ` · ${c.activity}` : c.working ? ' · working' : ''}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
