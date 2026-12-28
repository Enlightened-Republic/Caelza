// Home: status before chat. Is it alive (Runtime), is it remembering (Mind),
// does it have a body (Body); what waits on the owner; what happened while
// they were away. Phone-first: one column at 390 px. The upstream dashboard
// (uptime, sessions, channels, health, cost) lives on at /dashboard, and the
// old `/?tab=` deep links are forwarded there.
import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Activity,
  Brain,
  ClipboardList,
  LayoutDashboard,
  MapPin,
  MessageSquare,
  Moon,
  RefreshCw,
  Smartphone,
  TabletSmartphone,
  BookHeart,
  Shirt,
  Sparkles,
} from 'lucide-react';
import { useSimple } from '@/lib/simple';
import { lastTalk, moodFor, upToLine } from '@/lib/simple.logic';

import ApprovalQueue from '@/components/ApprovalQueue';
import { Badge, Button, Card, PageHeader, StatCard } from '@/components/ui';
import { getMapKeys, getSessions, getStatus } from '@/lib/api';
import { getBodiesStatus, getBodyDevices, type BodiesStatus, type BodyDevice } from '@/lib/bodies';
import { formatRelative } from '@/lib/format';
import { t } from '@/lib/i18n';
import { getMindDigest, getMindInner, getMindStatus, type MindDigest, type MindInner, type MindStatus } from '@/lib/mind';
import { listRuns, runStatusBadge, type SopRunSummary } from '@/lib/sops';
import { getWorldHome, type WorldHome } from '@/lib/world';
import TownCards from './HomeTown';
import HomePet from './HomePet';
import { AgentLook } from '@/looks/Look';
import { loadAgentName, useAgentName } from '@/lib/agentName';
import { parseName } from '@/lib/identity.logic';
import { getIdentity } from '@/lib/identity';
import { GUIDE_ALIAS } from '@/pages/setup/meet.logic';
import { upgradeStarterFilesOnce } from '@/lib/starter';
import { NOT_NOW_KEY, existingAgent, keptKey, meetPath, meetRedirect } from './setup/meet.logic';
import type { Session, StatusResponse } from '@/types/api';
import { usePolling } from '@/hooks/usePolling';
import {
  agentTiles,
  bodyTile,
  commitmentTone,
  dueLabel,
  mindTile,
  partitionRuns,
  recentSessions,
  runtimeTile,
  sessionLabel,
  sleepLine,
  sopEngineOff,
  SOP_OFF_TEXT,
  townTile,
  type AgentTile as AgentTileData,
  type Tile,
} from './home.logic';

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
  const [runtime, setRuntime] = useState<Loaded<StatusResponse>>(EMPTY);
  const [mind, setMind] = useState<Loaded<MindStatus>>(EMPTY);
  const [digest, setDigest] = useState<Loaded<MindDigest>>(EMPTY);
  const [bodies, setBodies] = useState<Loaded<BodiesStatus>>(EMPTY);
  const [devices, setDevices] = useState<BodyDevice[] | null>(null);
  const [runs, setRuns] = useState<Loaded<SopRunSummary[]>>(EMPTY);
  const [sessions, setSessions] = useState<Loaded<Session[]>>(EMPTY);
  const [agents, setAgents] = useState<Loaded<string[]>>(EMPTY);
  const [town, setTown] = useState<Loaded<WorldHome>>(EMPTY);
  // How the owner's agent feels (its Mind); null until it is read, or when it could not be.
  const [inner, setInner] = useState<MindInner | null>(null);
  const [reload, setReload] = useState(0);
  const refresh = useCallback(() => setReload((n) => n + 1), []);

  usePolling(
    async (isStale) => {
      // The town's glance is the gateway's own state plus a passport it refreshes at most every five minutes.
      const [s, m, b, r, se, ag, w] = await Promise.allSettled([
        getStatus(),
        getMindStatus(),
        getBodiesStatus(),
        listRuns(),
        getSessions(),
        getMapKeys('agents'),
        getWorldHome(),
      ]);
      if (isStale()) return;
      setRuntime(settle(s));
      setMind(settle(m));
      setBodies(settle(b));
      setRuns(settle(r));
      setSessions(settle(se));
      setTown(settle(w));
      setAgents(ag.status === 'fulfilled' ? { data: ag.value.keys, error: null } : { data: null, error: errorText(ag.reason) });
      const mindStatus = m.status === 'fulfilled' ? m.value : null;
      const bodyStatus = b.status === 'fulfilled' ? b.value : null;
      const wantDigest = !!(mindStatus?.enabled && mindStatus.healthy && mindStatus.has_token);
      const wantDevices = !!(bodyStatus?.enabled && bodyStatus.connected && (bodyStatus.tools ?? []).includes('device_list'));
      const [d, dv] = await Promise.allSettled([
        wantDigest ? getMindDigest() : Promise.resolve(null),
        wantDevices ? getBodyDevices() : Promise.resolve(null),
      ]);
      if (isStale()) return;
      setDigest(d.status === 'fulfilled' ? { data: d.value, error: null } : { data: null, error: errorText(d.reason) });
      setDevices(dv.status === 'fulfilled' && dv.value ? dv.value.devices : null);
      const own = ag.status === 'fulfilled' ? existingAgent(ag.value.keys) : null;
      const feels = own && wantDigest ? await getMindInner(own).catch(() => null) : null;
      if (!isStale()) setInner(feels);
    },
    15000,
    [reload],
  );

  // The phone's app makes the agent (`main`) before the dashboard loads, so the
  // fresh-install redirect to Setup never fires there: when the owner's only
  // agent was never given a name, Home sends them to meet it (name, personality,
  // look), unless they kept it as it is or said "not now" in this visit.
  // Keyed by the list's contents: the 15 s poll hands a new array each time.
  const agentKey = agents.data ? agents.data.join('\n') : null;
  const asksTab = !!params.get('tab');
  useEffect(() => {
    if (agentKey === null || asksTab) return;
    const agentList = agentKey === '' ? [] : agentKey.split('\n');
    const only = existingAgent(agentList);
    if (!only) return;
    let cancelled = false;
    // The file itself, not the name cache: the cache says the alias when the file could not be read.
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
  // Agents made by an older Caelza still have its starter files (upstream's assistant checklist,
  // a USER.md calling the owner "User"): the ones still word for word a starter become Caelza's
  // own, once a visit. Nothing anyone wrote is touched (lib/starter.logic.ts).
  useEffect(() => {
    if (agentKey === null) return;
    for (const a of agentKey.split('\n')) if (a && a !== GUIDE_ALIAS) upgradeStarterFilesOnce(a);
  }, [agentKey]);
  const mine = agents.data ? existingAgent(agents.data) : null;
  const mineName = useAgentName(mine ?? '');
  // Simple (the default layout): the agent's face first, no runtime tiles, no "switched off" notices.
  const simple = useSimple();
  useEffect(() => {
    if (mine) void loadAgentName(mine);
  }, [mine]);

  // The upstream dashboard's tabs were deep-linked as `/?tab=…`; keep them working.
  if (params.get('tab')) {
    return <Navigate to={{ pathname: '/dashboard', search: location.search }} replace />;
  }

  const tiles: Array<Tile & { icon: React.ReactNode }> = [
    { ...runtimeTile(runtime.data, runtime.error), icon: <Activity size={18} /> },
    { ...mindTile(mind.data, mind.error), icon: <Brain size={18} /> },
    { ...bodyTile(bodies.data, devices, bodies.error), icon: <Smartphone size={18} /> },
    // Ether Hollow (vision M10, slice 5): where the agent is, its RC, the last wake; the card is on Connect.
    { ...townTile(town.data, town.error), icon: <MapPin size={18} /> },
  ];

  const buckets = partitionRuns(runs.data ?? []);
  const privateBrain = mind.data?.status?.brains?.find((b) => b.brain === 'private') ?? mind.data?.status?.brains?.[0];
  const reviewPending = (privateBrain?.reviews?.pending ?? 0) + (privateBrain?.quarantine?.held ?? 0);
  const waitingCount = buckets.waiting.length + reviewPending;
  const recent = recentSessions(sessions.data ?? []);
  const crew = agentTiles(agents.data ?? [], sessions.data ?? []);

  // The agent's own screen: when its Mind says how it feels, or it lives in the new town.
  const livesInTown = !!town.data?.enabled && !!town.data.residents?.some((r) => r.agent === mine && r.living);
  const pet = mine && (inner?.on || livesInTown) ? <HomePet alias={mine} name={mineName} inner={inner} living={livesInTown} sessions={sessions.data ?? []} reload={reload} /> : null;

  return (
    <div className="space-y-6 p-6">
      <PageHeader
        title="Home"
        description={simple ? `How ${mineName || 'your agent'} is doing.` : 'Is it alive, is it remembering, what did it do while you were away.'}
        actions={
          <Button variant="ghost" size="sm" onClick={refresh} aria-label="Refresh">
            <RefreshCw size={14} aria-hidden="true" />
          </Button>
        }
      />

      {pet}

      {simple ? (
        !pet && mine && <Face alias={mine} name={mineName} sessions={sessions.data ?? []} />
      ) : (
        <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-4" data-testid="home-tiles">
          {tiles.map((tile) => (
            <Link key={tile.label} to={tile.to} className="block rounded-[var(--radius-md)] focus:outline-none focus-visible:ring-2 focus-visible:ring-pc-accent">
              <StatCard label={tile.label} value={tile.value} sublabel={tile.sublabel} tone={tile.tone} icon={tile.icon} className="h-full" />
            </Link>
          ))}
        </div>
      )}

      {/* The agents, each with its look (vision M8): the ones you talked to last come first; a tap opens the chat. */}
      <Card>
        {/* On a phone the title sits on its own line and the two links wrap under it, each on one line. */}
        <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1" data-home-agents-head>
          <div className="cz-eyebrow whitespace-nowrap">Your agents</div>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1 [&>a]:whitespace-nowrap">
            {mine && (
              <Link to={meetPath(mine)} className="text-xs text-pc-accent hover:underline" data-home-meet>
                Rename or re-look {mineName}
              </Link>
            )}
            <Link to="/looks" className="text-xs text-pc-accent hover:underline">
              Change their looks
            </Link>
          </span>
        </div>
        <p className="mb-3 text-xs text-pc-text-faint">Tap one to talk to it.</p>
        {agents.error ? (
          <p className="text-xs text-status-error">The agents could not be read: {agents.error}</p>
        ) : agents.data === null ? (
          <p className="text-sm text-pc-text-muted">…</p>
        ) : crew.tiles.length === 0 ? (
          <p className="text-sm text-pc-text-muted">
            No agent yet.{' '}
            <Link to="/setup" className="text-pc-accent hover:underline">
              Set one up
            </Link>
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" data-testid="home-agents">
            {crew.tiles.map((tile) => (
              <AgentTile key={tile.alias} tile={tile} />
            ))}
            {crew.more > 0 && (
              <Link to="/agents" className="flex items-center justify-center rounded-[var(--radius-md)] border border-dashed border-pc-border p-3 text-sm text-pc-text-secondary hover:border-pc-accent/50">
                and {crew.more} more
              </Link>
            )}
          </div>
        )}
      </Card>

      {/* Ether Hollow on Home: friends in town, the town's calendar with an RSVP, one RC wallet (HomeTown.tsx). */}
      {town.data?.enabled && (
        <TownCards town={town.data} reload={reload} />
      )}

      {/* Simple shows this only when something is waiting, and never "Procedures are off". */}
      {(!simple || waitingCount > 0) && (
      <Card>
        <div className="mb-1 flex items-center justify-between">
          <div className="cz-eyebrow">Waiting on you</div>
          <Badge tone={waitingCount > 0 ? 'warn' : 'ok'}>{waitingCount}</Badge>
        </div>
        <p className="mb-3 text-xs text-pc-text-faint">Procedures held at an approval gate, and memories the Mind would not take without you.</p>
        {runs.error && sopEngineOff(runs.error) ? (
          simple ? null : <p className="text-sm text-pc-text-muted">{SOP_OFF_TEXT}</p>
        ) : (
          <>
            {runs.error && <p className="mb-2 text-xs text-status-error">Runs could not be read: {runs.error}</p>}
            <ApprovalQueue runs={buckets.waiting} onDecided={refresh} emptyText="No procedure is waiting for a decision." />
          </>
        )}
        {reviewPending > 0 && (
          <p className="mt-3 text-sm text-pc-text-secondary">
            {reviewPending} memory change{reviewPending === 1 ? '' : 's'} await your review.{' '}
            <Link to="/memory" className="text-pc-accent hover:underline">
              Open the review queue
            </Link>
          </p>
        )}
      </Card>
      )}

      {simple && !(mind.data?.enabled && mind.data.healthy) ? (
        // No Mind on this device: no "the Mind is not active" notice, just the recent chats.
        recent.length > 0 && (
          <Card>
            <div className="mb-1 cz-eyebrow">Recent chats</div>
            <ul className="mt-2 space-y-1.5">
              {recent.map((s) => (
                <li key={s.session_key} className="flex flex-wrap items-center gap-2 text-sm">
                  {s.agent_alias && <AgentLook alias={s.agent_alias} size={18} frame="closed" decorative className="shrink-0" />}
                  <Link to={s.agent_alias ? `/agent/${encodeURIComponent(s.agent_alias)}` : '/agents'} className="text-pc-text hover:underline">
                    <SessionLabel session={s} />
                  </Link>
                  <span className="text-xs text-pc-text-faint">{formatRelative(s.last_activity)}</span>
                </li>
              ))}
            </ul>
          </Card>
        )
      ) : (
        <Card>
          <div className="mb-1 cz-eyebrow">Since you were away</div>
          <p className="mb-3 text-xs text-pc-text-faint">The Mind's attention, what it dreamt, what it committed to; and what the Runtime ran in the last day.</p>
          <Digest mind={mind.data} digest={digest} runs={buckets.finished} sessions={recent} />
        </Card>
      )}

      <Card>
        <div className="mb-3 cz-eyebrow">Go to</div>
        {simple ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            <GoLink to="/agent" icon={<MessageSquare size={16} />} label="Chat" hint="talk together" />
            <GoLink to="/memory" icon={<BookHeart size={16} />} label="Diary" hint="what they remember" />
            <GoLink to="/skills" icon={<Sparkles size={16} />} label="Skills" hint="things they can do" />
            <GoLink to="/where" icon={<TabletSmartphone size={16} />} label="Where I live" hint="phone, devices, apps" />
            <GoLink to="/style" icon={<Shirt size={16} />} label="Style" hint="looks, shop, make" />
          </div>
        ) : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          <GoLink to="/agents" icon={<MessageSquare size={16} />} label={t('nav.agents')} hint="talk to the agent" />
          <GoLink to="/bodies" icon={<TabletSmartphone size={16} />} label="Bodies" hint="phones and sensors" />
          <GoLink to="/memory" icon={<Brain size={16} />} label="Memory" hint="what it remembers" />
          <GoLink to="/procedures" icon={<ClipboardList size={16} />} label="Procedures" hint="what it follows" />
          <GoLink to="/dashboard" icon={<LayoutDashboard size={16} />} label={t('nav.dashboard')} hint="runtime details" />
        </div>
        )}
      </Card>
    </div>
  );
}

/** Simple Home's first card: the agent's face, its mood, one line of what it has been up to, and Chat. */
function Face({ alias, name, sessions }: { alias: string; name: string; sessions: Session[] }) {
  const now = Date.now();
  const last = lastTalk(alias, sessions);
  const mood = moodFor(last, now);
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-4" data-home-face>
        <span className="flex h-24 w-24 shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-md)] bg-pc-accent/10">
          <AgentLook alias={alias} size={92} decorative />
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="text-xl font-semibold text-pc-text">{name}</div>
          <div className="text-sm text-pc-text-secondary">
            <span aria-hidden="true">{mood.emoji}</span> {mood.word}
          </div>
          <p className="text-sm text-pc-text-faint">{upToLine(name, last, now)}</p>
        </div>
        <Link to={`/agent/${encodeURIComponent(alias)}`} className="w-full sm:w-auto">
          <Button className="w-full">
            <MessageSquare size={14} aria-hidden="true" /> Chat with {name}
          </Button>
        </Link>
      </div>
    </Card>
  );
}

/** One agent on Home: its look (alive, like in the agents list), its name, when you last talked. */
function AgentTile({ tile }: { tile: AgentTileData }) {
  return (
    <Link to={tile.to} title={tile.detail} className="flex items-center gap-3 rounded-[var(--radius-md)] border border-pc-border bg-pc-elevated p-3 text-sm hover:border-pc-accent/50">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-md)] bg-pc-accent/10">
        <AgentLook alias={tile.alias} size={40} decorative />
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium text-pc-text">{useAgentName(tile.alias)}</span>
        <span className="block text-xs text-pc-text-faint">{tile.line}</span>
      </span>
    </Link>
  );
}

/** A recent chat's line: the agent's name (Lio), not its alias (main). */
function SessionLabel({ session }: { session: Session }) {
  const name = useAgentName(session.agent_alias ?? '');
  return <>{sessionLabel(session, name)}</>;
}

function GoLink({ to, icon, label, hint }: { to: string; icon: React.ReactNode; label: string; hint: string }) {
  return (
    <Link to={to} className="flex items-center gap-3 rounded-[var(--radius-md)] border border-pc-border bg-pc-elevated p-3 text-sm hover:border-pc-accent/50">
      <span className="text-pc-accent" aria-hidden="true">
        {icon}
      </span>
      <span>
        <span className="block font-medium text-pc-text">{label}</span>
        <span className="block text-xs text-pc-text-faint">{hint}</span>
      </span>
    </Link>
  );
}

function Digest({
  mind,
  digest,
  runs,
  sessions,
}: {
  mind: MindStatus | null;
  digest: Loaded<MindDigest>;
  runs: SopRunSummary[];
  sessions: Session[];
}) {
  const d = digest.data;
  const sleep = sleepLine(d?.last_sleep ?? null);
  const mindOff = mind !== null && !mind.enabled;
  const mindSilent = mind !== null && mind.enabled && (!mind.healthy || !mind.has_token);
  const nothingFromMind = d && d.attention.length === 0 && !d.focus && !sleep && d.commitments.length === 0 && d.open_items.length === 0;

  return (
    <div className="space-y-4">
      {mindOff && (
        <p className="text-sm text-pc-text-muted">
          The Mind is not the active memory backend, so there is no overnight digest.{' '}
          <Link to="/memory" className="text-pc-accent hover:underline">
            How to turn it on
          </Link>
        </p>
      )}
      {mindSilent && <p className="text-sm text-pc-text-muted">The Mind is configured but could not be read; its tile above says why.</p>}
      {digest.error && <p className="text-xs text-status-error">Digest: {digest.error}</p>}
      {d?.errors.map((e) => (
        <p key={e} className="text-xs text-status-warning">
          {e}
        </p>
      ))}

      {d && (d.attention.length > 0 || d.focus || sleep) && (
        <section>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-pc-text-faint">The Mind</h3>
          {sleep && (
            <p className="flex items-center gap-2 text-sm text-pc-text-secondary">
              <Moon size={14} className="shrink-0 text-pc-accent" aria-hidden="true" /> {sleep}
            </p>
          )}
          {d.focus && (
            <p className="mt-1 text-sm text-pc-text-secondary">
              Focus: <span className="text-pc-text">{d.focus}</span>
            </p>
          )}
          {d.attention.length > 0 && (
            <ul className="mt-1 space-y-1 text-sm text-pc-text-secondary">
              {d.attention.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {d && d.commitments.length > 0 && (
        <section>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-pc-text-faint">Commitments</h3>
          <ul className="space-y-1.5">
            {d.commitments.slice(0, 6).map((c) => {
              const due = dueLabel(c.due_at);
              return (
                <li key={c.node_id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="text-pc-text">{c.title}</span>
                  {c.counterparty && c.counterparty !== 'self' && <span className="text-xs text-pc-text-faint">to {c.counterparty}</span>}
                  {due && <Badge tone={commitmentTone(c)}>{due}</Badge>}
                  {c.blocked && <Badge tone="warn">blocked</Badge>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {d && d.open_items.length > 0 && (
        <section>
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-pc-text-faint">Open questions</h3>
          <ul className="space-y-1.5">
            {d.open_items.slice(0, 6).map((o) => (
              <li key={o.node_id} className="flex flex-wrap items-center gap-2 text-sm">
                <Badge tone={o.contradicted_at ? 'error' : 'neutral'}>{o.kind}</Badge>
                <span className="text-pc-text-secondary">{o.text}</span>
                {o.load_bearing ? <span className="text-xs text-pc-text-faint">load-bearing</span> : null}
              </li>
            ))}
          </ul>
        </section>
      )}

      {nothingFromMind && <p className="text-sm text-pc-text-muted">The Mind has nothing pressing: no open commitments or questions, nothing flagged.</p>}

      <section>
        <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-pc-text-faint">The Runtime, last 24 hours</h3>
        {runs.length === 0 && sessions.length === 0 && <p className="text-sm text-pc-text-muted">No procedures finished and no conversations moved.</p>}
        {runs.length > 0 && (
          <ul className="space-y-1.5">
            {runs.slice(0, 6).map((r) => (
              <li key={r.run_id} className="flex flex-wrap items-center gap-2 text-sm">
                <Link to={`/runs/${encodeURIComponent(r.sop_name)}/${encodeURIComponent(r.run_id)}`} className="text-pc-text hover:underline">
                  {r.sop_name}
                </Link>
                <Badge tone={runStatusBadge(r.status)}>{t(`sops.run_status.${r.status}`)}</Badge>
                <span className="text-xs text-pc-text-faint">{formatRelative(r.completed_at ?? r.started_at)}</span>
              </li>
            ))}
          </ul>
        )}
        {sessions.length > 0 && (
          <ul className="mt-2 space-y-1.5">
            {sessions.map((s) => (
              <li key={s.session_key} className="flex flex-wrap items-center gap-2 text-sm">
                {s.agent_alias && <AgentLook alias={s.agent_alias} size={18} frame="closed" decorative className="shrink-0" />}
                <Link to="/dashboard?tab=sessions" className="text-pc-text hover:underline">
                  <SessionLabel session={s} />
                </Link>
                <span className="text-xs text-pc-text-faint">
                  {s.message_count} message{s.message_count === 1 ? '' : 's'} · {formatRelative(s.last_activity)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
