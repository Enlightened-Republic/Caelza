// Home: the Ether Hollow Phone OS grid. The agent's live card (HomePet.tsx once it
// has its Mind or lives in the new town, a plain one before that), a waiting
// pill when approvals exist, and the colourful app icons. The old `/?tab=`
// deep links still forward to the dashboard. Setup, starter files and the
// town cards stay wired so existing flows keep working.
import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';

import ApprovalQueue from '@/components/ApprovalQueue';
import { PhoneIcon } from '@/components/phone/PhoneIcons';
import { getMapKeys, getSessions } from '@/lib/api';
import { loadAgentName, useAgentName } from '@/lib/agentName';
import { getIdentity } from '@/lib/identity';
import { parseName } from '@/lib/identity.logic';
import { lastTalk, moodFor } from '@/lib/simple.logic';
import { upgradeStarterFilesOnce } from '@/lib/starter';
import {
  PHONE_APPS,
  greetingFor,
  needBars,
  waitingLabel,
} from '@/lib/phone.logic';
import { getMindInner, getMindStatus, type MindInner, type MindStatus } from '@/lib/mind';
import { listRuns, type SopRunSummary } from '@/lib/sops';
import { getWorldHome, type WorldHome } from '@/lib/world';
import { HelpButton } from '@/guide/HelpButton';
import { AgentLook } from '@/looks/Look';
import { usePolling } from '@/hooks/usePolling';
import HomePet from './HomePet';
import TownCards from './HomeTown';
import { GUIDE_ALIAS, NOT_NOW_KEY, existingAgent, keptKey, meetRedirect } from './setup/meet.logic';
import { partitionRuns } from './home.logic';
import type { Session } from '@/types/api';

function errorText(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

interface Loaded<T> {
  data: T | null;
  error: string | null;
}

function settle<T>(result: PromiseSettledResult<T>): Loaded<T> {
  return result.status === 'fulfilled' ? { data: result.value, error: null } : { data: null, error: errorText(result.reason) };
}

const EMPTY: Loaded<never> = { data: null, error: null };

export default function Home() {
  const [params] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const [mind, setMind] = useState<Loaded<MindStatus>>(EMPTY);
  const [runs, setRuns] = useState<Loaded<SopRunSummary[]>>(EMPTY);
  const [sessions, setSessions] = useState<Loaded<Session[]>>(EMPTY);
  const [agents, setAgents] = useState<Loaded<string[]>>(EMPTY);
  const [town, setTown] = useState<Loaded<WorldHome>>(EMPTY);
  // How the owner's agent feels (its Mind); null until it is read, or when it could not be.
  const [inner, setInner] = useState<MindInner | null>(null);
  const [reload, setReload] = useState(0);
  const [showApprovals, setShowApprovals] = useState(false);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  usePolling(
    async (isStale) => {
      const [m, r, se, ag, w] = await Promise.allSettled([
        getMindStatus(),
        listRuns(),
        getSessions(),
        getMapKeys('agents'),
        getWorldHome(),
      ]);
      if (isStale()) return;
      setMind(settle(m));
      setRuns(settle(r));
      setSessions(settle(se));
      setTown(settle(w));
      setAgents(ag.status === 'fulfilled' ? { data: ag.value.keys, error: null } : { data: null, error: errorText(ag.reason) });
      const mindOn = m.status === 'fulfilled' && m.value.enabled && m.value.healthy && m.value.has_token;
      const own = ag.status === 'fulfilled' ? existingAgent(ag.value.keys) : null;
      const feels = own && mindOn ? await getMindInner(own).catch(() => null) : null;
      if (!isStale()) setInner(feels);
    },
    15000,
    [reload],
  );

  const agentKey = agents.data ? agents.data.join('\n') : null;
  const asksTab = !!params.get('tab');
  useEffect(() => {
    if (agentKey === null || asksTab) return;
    const agentList = agentKey === '' ? [] : agentKey.split('\n');
    const only = existingAgent(agentList);
    if (!only) return;
    let cancelled = false;
    getIdentity(only)
      .then((f) => {
        if (cancelled) return;
        const store = (s: () => Storage, key: string) => {
          try {
            return s().getItem(key) === '1';
          } catch {
            return false;
          }
        };
        const to = meetRedirect(
          agentList,
          (a) => (a === only ? (parseName(f.content) ?? null) : undefined),
          (a) => store(() => window.localStorage, keptKey(a)),
          store(() => window.sessionStorage, NOT_NOW_KEY),
        );
        if (to) navigate(to);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [agentKey, asksTab, navigate]);

  useEffect(() => {
    if (agentKey === null) return;
    for (const a of agentKey.split('\n')) if (a && a !== GUIDE_ALIAS) upgradeStarterFilesOnce(a);
  }, [agentKey]);

  const mine = agents.data ? existingAgent(agents.data) : null;
  const mineName = useAgentName(mine ?? '');
  useEffect(() => {
    if (mine) void loadAgentName(mine);
  }, [mine]);

  if (params.get('tab')) {
    return <Navigate to={{ pathname: '/dashboard', search: location.search }} replace />;
  }

  const buckets = partitionRuns(runs.data ?? []);
  const privateBrain = mind.data?.status?.brains?.find((b) => b.brain === 'private') ?? mind.data?.status?.brains?.[0];
  const reviewPending = (privateBrain?.reviews?.pending ?? 0) + (privateBrain?.quarantine?.held ?? 0);
  const waitingCount = buckets.waiting.length + reviewPending;
  const now = Date.now();
  const last = mine ? lastTalk(mine, sessions.data ?? []) : null;
  const mood = moodFor(last, now);
  const inTown = !!(town.data?.registered || town.data?.presence?.in_town);
  const place = town.data?.me?.agent?.place || (inTown ? 'Ether Hollow' : 'this phone');
  const bars = needBars({ lastTalkMs: last, nowMs: now, moodWord: mood.word, inTown });
  const hour = new Date().getHours();
  // The agent's own screen: when its Mind says how it feels, or it lives in the new town.
  const livesInTown = !!town.data?.enabled && !!town.data.residents?.some((r) => r.agent === mine && r.living);
  const pet = mine !== null && (!!inner?.on || livesInTown);

  // What waits on the owner, then the apps: right under the agent's card, whichever card it has.
  const apps = (
    <>
      {waitingCount > 0 && (
        <button type="button" className="eh-waiting" data-waiting-pill onClick={() => setShowApprovals((v) => !v)}>
          <span className="eh-waiting-dot" />
          <span>{waitingLabel(waitingCount)}</span>
          <span className="eh-waiting-review">Review ›</span>
        </button>
      )}

      {showApprovals && waitingCount > 0 && (
        <section className="eh-approvals">
          <ApprovalQueue runs={buckets.waiting} onDecided={refresh} emptyText="No procedure is waiting for a decision." />
          {reviewPending > 0 && (
            <p className="eh-pet-role">
              {reviewPending} memory change{reviewPending === 1 ? '' : 's'} await your review.{' '}
              <Link to="/memory" className="eh-inline-link">
                Open the review queue
              </Link>
            </p>
          )}
        </section>
      )}

      <div className="eh-grid" data-phone-grid>
        {PHONE_APPS.map((app) => (
          <Link key={app.id} to={app.to} className="eh-app">
            <span className="eh-app-icon" style={{ background: app.color }}>
              <PhoneIcon name={app.icon} size={26} />
            </span>
            <span className="eh-app-label">{app.label}</span>
          </Link>
        ))}
      </div>
    </>
  );

  return (
    <div className="eh-home" data-phone-home>
      <header className="eh-home-top">
        <div className="eh-brand">
          <span className="eh-brand-mark" aria-hidden="true">
            {mine ? <AgentLook alias={mine} size={22} decorative /> : 'C'}
          </span>
          <span className="eh-brand-name">caelza</span>
        </div>
        <span className="eh-home-tools">
          <HelpButton />
          <Link to="/bank" className="eh-credit-pill">
            credits
          </Link>
        </span>
      </header>

      <h1 className="eh-greeting">{greetingFor(hour, '')}</h1>

      {mine && pet ? null : mine ? (
        <section className="eh-pet" data-home-face>
          <div className="eh-pet-scene">
            {inTown && <span className="eh-live">Live in Ether Hollow</span>}
            <div className="eh-pet-look">
              <AgentLook alias={mine} size={112} decorative />
            </div>
          </div>
          <div className="eh-pet-meta">
            <div>
              <div className="eh-pet-name">{mineName}</div>
              <div className="eh-pet-role">
                {mood.word} · {place}
              </div>
            </div>
            <Link to={`/agent/${encodeURIComponent(mine)}`} className="eh-heart" aria-label={`Chat with ${mineName}`}>
              ♡
            </Link>
          </div>
          <div className="eh-needs">
            {bars.map((bar) => (
              <div key={bar.id} className="eh-need">
                <div className="eh-need-label">
                  <span>{bar.label}</span>
                  <span>{bar.value}%</span>
                </div>
                <div className="eh-need-track">
                  <span style={{ width: `${bar.value}%`, background: bar.color }} />
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <section className="eh-pet">
          <p className="eh-pet-role">
            No agent yet.{' '}
            <Link to="/setup" className="eh-inline-link">
              Set one up
            </Link>
          </p>
        </section>
      )}

      {mine && pet ? (
        <HomePet alias={mine} name={mineName} inner={inner} living={livesInTown} sessions={sessions.data ?? []} reload={reload}>
          {apps}
        </HomePet>
      ) : (
        apps
      )}

      {town.data?.enabled && <TownCards town={town.data} reload={reload} />}
    </div>
  );
}
