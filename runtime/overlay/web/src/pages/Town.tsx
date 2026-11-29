// The Town tab: Ether Hollow inside the dashboard, the owner's own control
// room. The town is its own web build (Godot, single-threaded WebGL + WASM)
// framed from its own origin; the gateway says which town (api_town.rs) and
// lets the dashboard's CSP frame it. Layout mounts <TownKeeper /> beside the
// routed page: nothing loads until the owner first opens /town, and after
// that the frame stays mounted (hidden) while they use other tabs, so coming
// back is instant and the town keeps its place. The wording and the address
// are town.logic.ts.
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Crosshair, ExternalLink, MapPin, RotateCw } from 'lucide-react';

import { Button, Card } from '@/components/ui';
import { t } from '@/lib/i18n';
import { getTownConfig, type TownConfig } from '@/lib/town';
import { getWorldHome, type WorldHome } from '@/lib/world';
import { usePolling } from '@/hooks/usePolling';
import {
  canFollow,
  pickResident,
  residentLine,
  SLOW_LOAD_MS,
  TOWN_ALLOW,
  TOWN_SANDBOX,
  townResidents,
  townSrc,
  type TownTabHome,
} from './town.logic';

/** Whether a path is the Town tab. */
export function isTownPath(pathname: string): boolean {
  return pathname === '/town' || pathname.startsWith('/town/');
}

/** Mounted once by Layout: lazy until the first visit, kept alive after it. */
export default function TownKeeper() {
  const { pathname } = useLocation();
  const active = isTownPath(pathname);
  const [opened, setOpened] = useState(active);
  useEffect(() => {
    if (active) setOpened(true);
  }, [active]);
  if (!opened) return null;
  return (
    <div className="h-full min-h-0 flex-col" style={{ display: active ? 'flex' : 'none' }} aria-hidden={!active} data-town-tab>
      <TownView active={active} />
    </div>
  );
}

function TownView({ active }: { active: boolean }) {
  const [cfg, setCfg] = useState<TownConfig | null>(null);
  const [cfgRead, setCfgRead] = useState(false);
  const [home, setHome] = useState<WorldHome | null>(null);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [frameKey, setFrameKey] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    getTownConfig()
      .then(setCfg)
      .catch(() => setCfg(null))
      .finally(() => setCfgRead(true));
  }, []);

  // The header's place and RC: Home's glance, read while the tab is in front.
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
    60000,
    [active],
  );

  const residents = useMemo(() => townResidents(home as unknown as TownTabHome | null), [home]);
  const current = pickResident(residents, picked ?? (home?.agent || null));
  const following = follow && canFollow(cfg, current);
  const src = townSrc(cfg, current, following);

  // A new address or a reload starts the loading card again.
  useEffect(() => {
    setLoaded(false);
    setSlow(false);
    const timer = window.setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    return () => window.clearTimeout(timer);
  }, [src, frameKey]);

  if (home && residents.length === 0) {
    return (
      <div className="p-4 md:p-6">
        <Card className="p-5 max-w-xl">
          <h2 className="text-base font-semibold mb-1 flex items-center gap-2">
            <MapPin size={18} /> {t('town.none_title')}
          </h2>
          <p className="text-sm text-pc-text-secondary mb-3">{t('town.none_body')}</p>
          <Link to="/connect" className="text-sm text-pc-accent hover:underline">
            {t('town.none_link')}
          </Link>
        </Card>
      </div>
    );
  }

  const name = current?.name || current?.agent || '';
  const openWindow = () => window.open(src, '_blank', 'noopener');

  return (
    <>
      <div
        className="flex items-center gap-2 px-3 py-1.5 border-b text-xs shrink-0 min-w-0"
        style={{ borderColor: 'var(--pc-border)', background: 'var(--pc-bg-surface)' }}
      >
        <MapPin size={14} className="text-pc-accent shrink-0" aria-hidden="true" />
        {residents.length > 1 ? (
          <select
            aria-label={t('town.resident')}
            value={current?.agent ?? ''}
            onChange={(e) => setPicked(e.target.value)}
            className="rounded-[var(--radius-sm)] border px-1.5 py-1 text-xs bg-transparent"
            style={{ borderColor: 'var(--pc-border)' }}
          >
            {residents.map((r) => (
              <option key={r.agent} value={r.agent}>
                {r.name || r.agent}
              </option>
            ))}
          </select>
        ) : (
          <span className="font-medium shrink-0">{name}</span>
        )}
        <span className="text-pc-text-muted truncate min-w-0 flex-1" data-town-line>
          {current ? residentLine(current) : homeError ? t('town.unread') : '…'}
        </span>
        {canFollow(cfg, current) && (
          <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setFollow((v) => !v)} aria-pressed={following}>
            <Crosshair size={13} /> {(following ? t('town.following') : t('town.follow')).replace('{name}', name)}
          </Button>
        )}
        <Button variant="ghost" size="sm" className="shrink-0" onClick={() => setFrameKey((k) => k + 1)} title={t('town.reload')} aria-label={t('town.reload')}>
          <RotateCw size={13} />
        </Button>
        <Button variant="ghost" size="sm" className="shrink-0" onClick={openWindow} title={t('town.new_window')} aria-label={t('town.new_window')}>
          <ExternalLink size={13} />
        </Button>
      </div>
      <div className="relative flex-1 min-h-0" style={{ background: '#05060a' }}>
        {cfgRead && (
          <iframe
            key={frameKey}
            src={src}
            title={t('town.frame_title')}
            allow={TOWN_ALLOW}
            sandbox={TOWN_SANDBOX}
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
            onLoad={() => setLoaded(true)}
            className="absolute inset-0 h-full w-full border-0"
          />
        )}
        {!loaded && (
          <div className="absolute inset-0 flex items-center justify-center p-6" style={{ background: '#05060a' }} data-town-loading>
            <div className="text-center max-w-sm">
              <div
                className="mx-auto mb-3 h-8 w-8 border-2 rounded-full animate-spin"
                style={{ borderColor: 'var(--pc-border)', borderTopColor: 'var(--pc-accent)' }}
              />
              <p className="text-sm font-medium">{t('town.loading')}</p>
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
    </>
  );
}
