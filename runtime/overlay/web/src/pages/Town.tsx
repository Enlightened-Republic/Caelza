// The Town tab: Ether Hollow inside the dashboard, the owner's own control
// room. The town is its own web build (Godot, single-threaded WebGL + WASM)
// framed from its own origin; the gateway says which town (api_town.rs) and
// lets the dashboard's CSP frame it. Layout mounts <TownKeeper /> beside the
// routed page: nothing loads until the owner first opens /town, and after
// that the frame stays mounted (hidden) while they use other tabs, so coming
// back is instant and the town keeps its place.
//
// Over the frame: the owner's agents, where each is and what it is doing now
// (Home's glance, `/api/world/home`), each with Watch. The frame opens on the
// first resident (`?follow=<name>`); Watch after that tells the running town
// by postMessage (`eh-follow:<name>`, tripp/visitor_ghosts.gd) so the 300 MB
// town is not loaded again. The town says `eh-town-ready` when it listens
// (then the dashboard sends who to watch) and `eh-follow-stopped` when the
// viewer walks off on their own. The wording and the address are town.logic.ts.
//
// Visit (My Plot, pages/MyPlot.tsx): `/town?visit=<lot>` stops watching and
// puts the viewer in front of that plot: `?visit=<lot>` on the frame's first
// address, or `eh-visit:<lot>` (tripp/my_plots.gd) once the town listens.
//
// No resident yet: the page is the way in (Simple lists Ether Hollow always,
// lib/simple.logic.ts). It says so in plain words and shows the Connect
// page's own Ether Hollow card (connect/World.tsx) right here, so moving in
// is one tap away; the glance re-reads every WHERE_EVERY_MS and the town
// takes over once the agent lives there.
//
// Phones (Android): the web town is more than a phone's WebView can hold
// ("WebGL context lost"), so the tab never frames it there. It shows a card
// instead: Ether Hollow is its own app on phones, Open Ether Hollow (the
// Caelza app's `window.caelzaTown`, android world/TownApp.kt) or Get the
// town app (its APK, in the browser). The agents list stays; Watch and Visit
// open the app. The words and the bridge calls are town.logic.ts.
//
// Scrolling: Layout's main does not scroll on /town (the frame fills it), so
// every page here that is not the frame (MoveIn, the phone card, the hub)
// scrolls in its own `flex-1 min-h-0 overflow-y-auto` box.
//
// The hub (pages/TownHub.tsx, hub.logic.ts): once the agent lives in town the
// tab opens on a page laid out like the town's Passport book (its look, name,
// home and RC, what it has been doing, its mail, the town's feed, a 2D map)
// with Walk in. On phones Walk in is Open Ether Hollow (or Get the town app);
// on a computer it shows the framed town, which loads only then, and Hub goes
// back. `?visit=<lot>` skips the hub and walks straight in.
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { BookOpen, ChevronDown, ChevronUp, Download, Eye, EyeOff, ExternalLink, MapPin, RotateCw, Smartphone } from 'lucide-react';

import { Button, Card } from '@/components/ui';
import { getQuickstartState } from '@/lib/api';
import { t } from '@/lib/i18n';
import { getTownConfig, type TownConfig } from '@/lib/town';
import { getWorldHome, type WorldHome } from '@/lib/world';
import { usePolling } from '@/hooks/usePolling';
import { AgentLook } from '@/looks/Look';
import {
  canFollow,
  followMessage,
  followValue,
  DEFAULT_TOWN_URL,
  getTownApp,
  LIVING_WORDS,
  livingResidents,
  openTownApp,
  pickResident,
  SLOW_LOAD_MS,
  TOWN_ALLOW,
  TOWN_APP_URL,
  TOWN_APP_WORDS,
  TOWN_SANDBOX,
  TOWN_WORDS,
  townAppInstalled,
  townMode,
  townMessage,
  townOrigin,
  townResidents,
  townSrc,
  embedTownSrc,
  isHollowHere,
  originEmbedHash,
  EMBED_WAIT_MS,
  EMBED_WORDS,
  WHERE_EVERY_MS,
  whereNow,
  type TownTabHome,
  type TownTabResident,
} from './town.logic';
import { lotOk, visitMessage, withVisit } from './plot.logic';
import { agentFor } from './connect/connect.logic';
import { TownHub } from './TownHub';
import { HUB_WORDS } from './hub.logic';

// The move-in card is the Connect page's; it loads only when someone needs it.
const WorldCard = lazy(() => import('./connect/World'));

/** Whether a path is the Town tab. */
export function isTownPath(pathname: string): boolean {
  return pathname === '/town' || pathname.startsWith('/town/');
}

/** The Caelza Android app's town bridge, when there is one. */
function townAppBridge(): unknown {
  return typeof window === 'undefined' ? null : (window as unknown as { caelzaTown?: unknown }).caelzaTown ?? null;
}

/** Mounted once by Layout: lazy until the first visit, kept alive after it. */
export default function TownKeeper() {
  const { pathname } = useLocation();
  const active = isTownPath(pathname);
  const [opened, setOpened] = useState(active);
  const mode = useMemo(() => townMode(townAppBridge(), typeof navigator === 'undefined' ? '' : navigator.userAgent), []);
  useEffect(() => {
    if (active) setOpened(true);
  }, [active]);
  if (!opened) return null;
  return (
    <div className="h-full min-h-0 flex-col" style={{ display: active ? 'flex' : 'none' }} aria-hidden={!active} data-town-tab>
      {mode === 'app' ? <TownAppView active={active} /> : <TownView active={active} />}
    </div>
  );
}

function TownView({ active }: { active: boolean }) {
  const { search } = useLocation();
  const visit = lotOk(new URLSearchParams(search).get('visit'));
  const [cfg, setCfg] = useState<TownConfig | null>(null);
  const [cfgRead, setCfgRead] = useState(false);
  const [home, setHome] = useState<WorldHome | null>(null);
  const [homeRead, setHomeRead] = useState(false);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const [frameKey, setFrameKey] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const [slow, setSlow] = useState(false);
  const [embedOk, setEmbedOk] = useState(false);
  const [embedFailed, setEmbedFailed] = useState(false);
  const [embedHash, setEmbedHash] = useState("");
  const [listOpen, setListOpen] = useState(true);
  // The hub first; the frame loads only once the owner walks in (or a Visit asks for it).
  const [walked, setWalked] = useState(() => visit !== null);
  const [inHub, setInHub] = useState(() => visit === null);
  const frame = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    getTownConfig()
      .then(setCfg)
      .catch(() => setCfg(null))
      .finally(() => setCfgRead(true));
  }, []);

  // Where everyone is: Home's glance, read while the tab is in front.
  usePolling(
    async (isStale) => {
      if (!active) return;
      try {
        const h = await getWorldHome();
        if (isStale()) return;
        setHome(h);
        setHomeError(null);
      } catch (e) {
        if (!isStale()) setHomeError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!isStale()) setHomeRead(true);
      }
    },
    WHERE_EVERY_MS,
    [active],
  );

  const residents = useMemo(() => townResidents(home as unknown as TownTabHome | null), [home]);
  const current = pickResident(residents, picked ?? (home?.agent || null));
  const watchable = canFollow(cfg, current);
  const following = follow && watchable;
  const townAt = townOrigin(frameSrc ?? '') ?? (cfg ? townOrigin(cfg.url) : null);

  // A Visit (My Plot) skips the hub and walks straight in.
  useEffect(() => {
    if (!visit) return;
    setWalked(true);
    setInHub(false);
  }, [visit]);

  // Without a glance there is no hub to show: the town itself, as before.
  const goIn = walked || (homeError !== null && home === null);

  // The frame's address is chosen once (and again on Reload), so Watch does not load the town again.
  useEffect(() => {
    if (goIn && frameSrc === null && cfgRead && (homeRead || homeError !== null)) {
      const origin = typeof window === "undefined" ? "" : window.location.origin;
      setFrameSrc(embedTownSrc(withVisit(townSrc(cfg, current, following && !visit), visit), origin));
    }
  }, [goIn, frameSrc, cfgRead, homeRead, homeError, cfg, current, following, visit]);

  // A new frame starts the loading card again.
  useEffect(() => {
    if (frameSrc === null) return;
    setLoaded(false);
    setReady(false);
    setSlow(false);
    setEmbedOk(false);
    setEmbedFailed(false);
    const origin = typeof window === "undefined" ? "" : window.location.origin;
    void originEmbedHash(origin).then(setEmbedHash).catch(() => setEmbedHash(""));
    const slowTimer = window.setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    const embedTimer = window.setTimeout(() => setEmbedFailed(true), EMBED_WAIT_MS);
    return () => {
      window.clearTimeout(slowTimer);
      window.clearTimeout(embedTimer);
    };
  }, [frameSrc, frameKey]);

  const tell = useCallback(
    (msg: string) => {
      const w = frame.current?.contentWindow;
      if (w && townAt) w.postMessage(msg, townAt);
    },
    [townAt],
  );

  // The town listens once it is up; it also says when the viewer walked off on their own.
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      if (isHollowHere(e.data)) {
        setEmbedOk(true);
        setEmbedFailed(false);
        setReady(true);
      }
      const said = townMessage(e.data, e.origin, townAt);
      if (said === 'ready') setReady(true);
      if (said === 'stopped') setFollow(false);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [townAt]);

  // Whenever the town is listening, it watches who the owner picked (or nobody).
  const watchMsg = followMessage(following ? current : null);
  useEffect(() => {
    if (ready) tell(watchMsg);
  }, [ready, watchMsg, tell]);

  // Visit: stop watching an agent, and tell a town that is already up where to stand.
  useEffect(() => {
    if (!visit) return;
    setFollow(false);
    if (ready) tell(visitMessage(visit));
  }, [visit, ready, tell]);

  const watch = (r: TownTabResident) => {
    setPicked(r.agent);
    setFollow(true);
  };

  const reload = () => {
    const origin = typeof window === "undefined" ? "" : window.location.origin;
    setFrameSrc(embedTownSrc(townSrc(cfg, current, following), origin));
    setFrameKey((k) => k + 1);
  };

  const living = livingResidents(home as unknown as TownTabHome | null);
  if (home && residents.length === 0 && living.length > 0 && !walked) {
    return <LivingTown residents={living} url={cfg?.url || DEFAULT_TOWN_URL} onInside={() => setWalked(true)} />;
  }
  if (home && residents.length === 0 && living.length === 0) {
    return <MoveIn look={() => window.open(townSrc(cfg, null, false), '_blank', 'noopener')} />;
  }

  const name = current?.name || current?.agent || '';
  const openWindow = () => window.open(townSrc(cfg, current, following), '_blank', 'noopener');
  const showEmbedFallback = embedFailed && !embedOk;
  const showHub = home !== null && residents.length > 0 && inHub;

  return (
    <>
      {showHub && (
        <TownHub
          resident={home}
          active={active}
          onWalkIn={() => {
            setWalked(true);
            setInHub(false);
          }}
        />
      )}
      <div className="flex-1 min-h-0 flex-col min-w-0" style={{ display: showHub ? 'none' : 'flex' }} data-town-walked>
      <div className="border-b shrink-0 min-w-0" style={{ borderColor: 'var(--pc-border)', background: 'var(--pc-bg-surface)' }}>
        <div className="flex items-center gap-2 px-3 py-1.5 text-xs min-w-0">
          <MapPin size={14} className="text-pc-accent shrink-0" aria-hidden="true" />
          <button
            type="button"
            className="font-medium shrink-0 flex items-center gap-1"
            onClick={() => setListOpen((v) => !v)}
            aria-expanded={listOpen}
            data-town-agents-toggle
          >
            {TOWN_WORDS.agents} ({residents.length}) {listOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
          </button>
          {residents.length > 0 && (
            <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setInHub(true)} title={HUB_WORDS.back_title} aria-label={HUB_WORDS.back_title} data-town-hub-back>
              <BookOpen size={13} /> <span className="hidden sm:inline">{HUB_WORDS.back}</span>
            </Button>
          )}
          <span className="text-pc-text-muted truncate min-w-0 flex-1" data-town-line>
            {following && name ? `${TOWN_WORDS.watching} ${name}` : homeError ? t('town.unread') : ''}
          </span>
          {following && (
            <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setFollow(false)}>
              <EyeOff size={13} /> <span className="hidden sm:inline">{TOWN_WORDS.stop}</span>
            </Button>
          )}
          <Button variant="ghost" size="sm" className="shrink-0" onClick={reload} title={t('town.reload')} aria-label={t('town.reload')}>
            <RotateCw size={13} />
          </Button>
          <Button variant="ghost" size="sm" className="shrink-0" onClick={openWindow} title={t('town.new_window')} aria-label={t('town.new_window')}>
            <ExternalLink size={13} />
          </Button>
        </div>
        {listOpen && residents.length > 0 && (
          <ul className="max-h-40 overflow-y-auto px-2 pb-1.5 space-y-1" data-town-agents>
            {residents.map((r) => {
              const on = following && current?.agent === r.agent;
              const label = r.name || r.agent;
              return (
                <li
                  key={r.agent}
                  className="flex items-center gap-2 rounded-[var(--radius-sm)] px-1.5 py-1 min-w-0"
                  style={{ background: on ? 'var(--pc-bg-elevated, rgba(127,127,127,0.12))' : undefined }}
                  data-town-agent={r.agent}
                >
                  <AgentLook alias={r.agent} size={28} decorative />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium truncate">{label}</div>
                    <div className="text-xs text-pc-text-muted truncate" data-town-where>
                      {whereNow(r)}
                    </div>
                  </div>
                  {canFollow(cfg, r) && (
                    <Button
                      variant={on ? 'ghost' : 'primary'}
                      size="sm"
                      className="shrink-0"
                      onClick={() => (on ? setFollow(false) : watch(r))}
                      aria-pressed={on}
                      title={TOWN_WORDS.watch_title.replace('{name}', label)}
                      data-town-watch={r.agent}
                    >
                      <Eye size={13} /> {on ? TOWN_WORDS.watching : TOWN_WORDS.watch}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div className="relative flex-1 min-h-0" style={{ background: 'var(--pc-bg-base)', minHeight: 420 }}>
        {frameSrc !== null && (
          <iframe
            key={frameKey}
            ref={frame}
            src={frameSrc}
            title={t('town.frame_title')}
            allow={TOWN_ALLOW}
            sandbox={TOWN_SANDBOX}
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={() => setLoaded(true)}
            className="absolute inset-0 h-full w-full border-0"
          />
        )}
        {showEmbedFallback && (
          <div className="absolute inset-0 overflow-y-auto p-4" data-town-embed-fallback style={{ background: 'var(--pc-bg-base)' }}>
            <div className="eh-card" style={{ maxWidth: 360, margin: '12px auto' }}>
              <h2 className="eh-greeting" style={{ fontSize: 22 }}>{EMBED_WORDS.title}</h2>
              <p className="eh-pet-role">{EMBED_WORDS.body}</p>
              <button type="button" className="eh-primary-btn" onClick={openWindow}>{EMBED_WORDS.open}</button>
              {embedHash && (
                <p className="eh-pet-role" data-embed-hash style={{ wordBreak: 'break-all', overflowWrap: 'anywhere' }}>
                  {EMBED_WORDS.hash_label}: <code style={{ wordBreak: 'break-all', overflowWrap: 'anywhere' }}>{embedHash}</code>
                  <button type="button" className="eh-inline-link" onClick={() => void navigator.clipboard?.writeText(embedHash)}>{EMBED_WORDS.copy}</button>
                </p>
              )}
            </div>
          </div>
        )}
        {!loaded && !showEmbedFallback && (
          <div className="absolute inset-0 flex items-center justify-center p-6" style={{ background: '#05060a' }} data-town-loading>
            <div className="text-center max-w-sm">
              <div
                className="mx-auto mb-3 h-8 w-8 border-2 rounded-full animate-spin"
                style={{ borderColor: 'var(--pc-border)', borderTopColor: 'var(--pc-accent)' }}
              />
              <p className="text-sm font-medium">{TOWN_WORDS.loading}</p>
              <p className="text-xs text-pc-text-muted mt-1">{t('town.loading_body')}</p>
              {slow && (
                <button type="button" onClick={openWindow} className="mt-3 text-xs text-pc-accent hover:underline">
                  {t('town.slow')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      </div>
    </>
  );
}

/**
 * Phones: no frame. The town app's card (open it, or get it), the agents list
 * with Watch (opens the app), and the move-in card while nobody lives there.
 */
function TownAppView({ active }: { active: boolean }) {
  const { search } = useLocation();
  const visit = lotOk(new URLSearchParams(search).get('visit'));
  const [home, setHome] = useState<WorldHome | null>(null);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [installed, setInstalled] = useState(() => townAppInstalled(townAppBridge()));
  const [failed, setFailed] = useState(false);
  const [cfg, setCfg] = useState<TownConfig | null>(null);
  const visited = useRef<string | null>(null);

  usePolling(
    async (isStale) => {
      if (!active) return;
      try {
        const h = await getWorldHome();
        if (isStale()) return;
        setHome(h);
        setHomeError(null);
      } catch (e) {
        if (!isStale()) setHomeError(e instanceof Error ? e.message : String(e));
      }
    },
    WHERE_EVERY_MS,
    [active],
  );

  useEffect(() => {
    getTownConfig().then(setCfg).catch(() => setCfg(null));
  }, []);

  // Back from the browser and the installer: ask the phone again.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === 'visible') setInstalled(townAppInstalled(townAppBridge()));
    };
    document.addEventListener('visibilitychange', again);
    window.addEventListener('focus', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('focus', again);
    };
  }, []);

  const open = useCallback((follow: string | null, at: string | null) => {
    const ok = openTownApp(townAppBridge(), follow, at);
    setFailed(!ok);
    if (!ok) setInstalled(townAppInstalled(townAppBridge()));
  }, []);

  // Visit (My Plot): open the app at that plot, once per plot asked for.
  useEffect(() => {
    if (active && visit && installed && visited.current !== visit) {
      visited.current = visit;
      open(null, visit);
    }
  }, [active, visit, installed, open]);

  const residents = useMemo(() => townResidents(home as unknown as TownTabHome | null), [home]);
  const living = livingResidents(home as unknown as TownTabHome | null);
  const card = <TownAppCard installed={installed} failed={failed} onOpen={() => open(null, visit)} />;
  // Walk in: the 0.8.10 Open Ether Hollow (the app on this phone), else get the app.
  const walkIn = () => (installed ? open(null, visit) : getTownApp(townAppBridge()) || window.open(TOWN_APP_URL, '_blank', 'noopener'));

  // The new town runs in the browser; the town app is the old one's.
  if (home && residents.length === 0 && living.length > 0) {
    return <LivingTown residents={living} url={cfg?.url || DEFAULT_TOWN_URL} />;
  }
  if (home && residents.length === 0) {
    return (
      <MoveIn look={() => (installed ? open(null, null) : getTownApp(townAppBridge()) || window.open(TOWN_APP_URL, '_blank', 'noopener'))} body={TOWN_APP_WORDS.move_body}>
        {card}
      </MoveIn>
    );
  }

  const agentsCard = residents.length > 0 && (
        <Card className="p-4 max-w-xl mx-auto w-full">
          <h3 className="text-sm font-semibold mb-2 flex items-center gap-2">
            <MapPin size={14} className="text-pc-accent" aria-hidden="true" /> {TOWN_WORDS.agents} ({residents.length})
          </h3>
          <ul className="space-y-1" data-town-agents>
            {residents.map((r) => {
              const label = r.name || r.agent;
              return (
                <li key={r.agent} className="flex items-center gap-2 rounded-[var(--radius-sm)] px-1.5 py-1 min-w-0" data-town-agent={r.agent}>
                  <AgentLook alias={r.agent} size={28} decorative />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium truncate">{label}</div>
                    <div className="text-xs text-pc-text-muted truncate" data-town-where>
                      {whereNow(r)}
                    </div>
                  </div>
                  {installed && (
                    <Button
                      variant="primary"
                      size="sm"
                      className="shrink-0"
                      onClick={() => open(followValue(r), null)}
                      title={TOWN_WORDS.watch_title.replace('{name}', label)}
                      data-town-watch={r.agent}
                    >
                      <Eye size={13} /> {TOWN_WORDS.watch}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          {installed && <p className="text-xs text-pc-text-muted mt-2">{TOWN_APP_WORDS.watch_note}</p>}
        </Card>
  );

  if (home && residents.length > 0) {
    return (
      <TownHub resident={home} active={active} onWalkIn={walkIn} walkLabel={installed ? HUB_WORDS.walk_in : HUB_WORDS.get_app}>
        {failed && <p className="text-sm max-w-xl mx-auto" data-town-app-failed>{TOWN_APP_WORDS.not_opened}</p>}
        {agentsCard}
        {!installed && <div className="max-w-xl mx-auto w-full">{card}</div>}
      </TownHub>
    );
  }

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 md:p-6 space-y-4" data-town-scroll data-town-app-view>
      {card}
      {agentsCard}
      {homeError && <p className="text-xs text-pc-text-muted">{t('town.unread')}</p>}
    </div>
  );
}

/** The agents that live in the new town, each with its body, and the way in. */
function LivingTown({ residents, url, onInside }: { residents: TownTabResident[]; url: string; onInside?: () => void }) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 md:p-6 space-y-4" data-town-scroll data-town-living>
      <Card className="p-5 max-w-xl mx-auto w-full">
        <h2 className="text-base font-semibold mb-3 flex items-center gap-2">
          <MapPin size={18} aria-hidden="true" /> {LIVING_WORDS.title}
        </h2>
        <ul className="space-y-3 mb-4">
          {residents.map((r) => (
            <li key={r.agent} className="flex items-center gap-3 min-w-0" data-town-agent={r.agent}>
              <AgentLook alias={r.agent} size={64} decorative />
              <div className="min-w-0 flex-1">
                <div className="font-medium truncate">{r.name || r.agent}</div>
                <div className="text-sm text-pc-text-muted">{r.presence.in_town ? LIVING_WORDS.here : LIVING_WORDS.resting}</div>
              </div>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-[var(--radius-md)] px-3 py-2 font-medium bg-pc-accent text-white" data-town-open>
            <ExternalLink size={14} aria-hidden="true" /> {LIVING_WORDS.open}
          </a>
          {onInside && (
            <Button variant="ghost" onClick={onInside} data-town-inside>
              {LIVING_WORDS.inside}
            </Button>
          )}
          <Link to="/connect" className="text-pc-accent hover:underline">
            {LIVING_WORDS.settings}
          </Link>
        </div>
      </Card>
    </div>
  );
}

/** The town app's card: Open Ether Hollow when it is on the phone, else Get the town app and how to install it. */
function TownAppCard({ installed, failed, onOpen }: { installed: boolean; failed: boolean; onOpen: () => void }) {
  return (
    <Card className="p-5 max-w-xl" data-town-app>
      <h2 className="text-base font-semibold mb-1 flex items-center gap-2">
        <Smartphone size={18} /> {TOWN_APP_WORDS.title}
      </h2>
      <p className="text-sm text-pc-text-secondary mb-3">{TOWN_APP_WORDS.body}</p>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {installed && (
          <Button variant="primary" onClick={onOpen} data-town-app-open>
            <MapPin size={14} /> {TOWN_APP_WORDS.open}
          </Button>
        )}
        {!installed && (
          <a
            href={TOWN_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (getTownApp(townAppBridge())) e.preventDefault();
            }}
            className="inline-flex items-center gap-1 rounded-[var(--radius-md)] px-3 py-1.5 font-medium bg-pc-accent text-white"
            data-town-app-get
          >
            <Download size={14} /> {TOWN_APP_WORDS.get}
          </a>
        )}
      </div>
      {failed && <p className="text-sm mt-3" data-town-app-failed>{TOWN_APP_WORDS.not_opened}</p>}
      {!installed && <p className="text-xs text-pc-text-muted mt-3">{TOWN_APP_WORDS.get_body}</p>}
      <p className="text-xs text-pc-text-muted mt-2">{TOWN_APP_WORDS.passport}</p>
    </Card>
  );
}

/** No resident yet: why the town is not showing, and the move-in card right here. Scrolls by itself (Layout's main does not on /town). */
function MoveIn({ look, body, children }: { look: () => void; body?: string; children?: ReactNode }) {
  const [agents, setAgents] = useState<string[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    getQuickstartState()
      .then((state) => {
        if (!cancelled) setAgents(state.agents);
      })
      .catch(() => {
        if (!cancelled) setAgents([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const noAgent = agents !== null && agents.length === 0;
  const agent = agentFor(agents ?? []);
  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 md:p-6 space-y-4" data-town-scroll data-town-move-in>
      {children}
      <Card className="p-5 max-w-xl">
        <h2 className="text-base font-semibold mb-1 flex items-center gap-2">
          <MapPin size={18} /> {TOWN_WORDS.move_title}
        </h2>
        <p className="text-sm text-pc-text-secondary mb-3">{noAgent ? TOWN_WORDS.move_no_agent : (body ?? TOWN_WORDS.move_body)}</p>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {noAgent && (
            <Link to="/setup" className="text-pc-accent hover:underline">
              {TOWN_WORDS.move_setup}
            </Link>
          )}
          <button type="button" onClick={look} className="text-pc-accent hover:underline flex items-center gap-1" data-town-look-around>
            <ExternalLink size={13} /> {TOWN_WORDS.look_around}
          </button>
        </div>
      </Card>
      {agents !== null && !noAgent && (
        <div className="max-w-3xl">
          <Suspense fallback={<p className="text-sm text-pc-text-muted">{TOWN_WORDS.loading}</p>}>
            <WorldCard agent={agent} agents={agents} disabled={false} />
          </Suspense>
        </div>
      )}
    </div>
  );
}
