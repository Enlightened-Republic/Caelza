// Skills from ClawHub on the Skills page: a searchable shelf of the public
// catalog (cached by the gateway, readable offline), a review of each skill
// before anything is installed (what it can do, who made it, ClawHub's safety
// check, the gate's verdict), the owner's "I understand, install", and the
// skills installed from here with a Remove button. Cael gives his safety talk
// the first time the owner opens Skills, and again from "What should I know?".
// In Simple only verified makers are listed and a skill from anyone else is
// blocked with the reason (the gateway refuses it too); Advanced keeps the
// "Verified makers only" switch and "Be careful" with the extra tick.
import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ExternalLink, Search, ShieldAlert, ShieldCheck, ShieldX, Store, Trash2, X } from 'lucide-react';
import { Badge, Button, Card } from '@/components/ui';
import { AgentLook } from '@/looks/Look';
import { askConfirm } from '@/lib/ask';
import { useBackCloses } from '@/lib/backClose';
import { useLayoutMode } from '@/lib/simple';
import {
  browseClawHub,
  installClawHubSkill,
  listClawHubInstalled,
  removeClawHubSkill,
  reviewClawHubSkill,
} from '@/lib/clawhub';
import {
  CAEL_SKILLS_TALK,
  ago,
  caelTalkDue,
  count,
  gateFor,
  installGate,
  levelWords,
  markCaelTalkSeen,
  needsLines,
  originLines,
  scanWords,
  trustBadges,
  visible,
  type Catalog,
  type CatalogItem,
  type Installed,
  type Layout,
  type Review,
  type Tone,
} from '@/lib/clawhub.logic';

/** The gateway answers `{"error": "..."}`; the page shows the sentence. */
function errorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  try {
    const parsed = JSON.parse(msg);
    if (parsed && typeof parsed.error === 'string') return parsed.error;
  } catch {
    /* plain text */
  }
  return msg;
}

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const toneColor: Record<Tone, string> = {
  ok: 'var(--color-status-success, #34d399)',
  warn: 'var(--color-status-warning, #fbbf24)',
  error: 'var(--color-status-error, #f87171)',
  neutral: 'var(--pc-text-muted)',
};

export function SkillsHub({ agent, onChanged }: { agent: string; onChanged?: () => void }) {
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const layout: Layout = useLayoutMode();
  const simple = layout === 'simple';
  const [officialChoice, setOfficialOnly] = useState(true);
  // Simple: verified makers only, no switch.
  const officialOnly = simple || officialChoice;
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [installed, setInstalled] = useState<Installed[]>([]);
  const [open, setOpen] = useState<CatalogItem | null>(null);
  const [talk, setTalk] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Cael's talk, once, the first time Skills is opened on this device.
  useEffect(() => {
    if (caelTalkDue(storage())) setTalk(true);
  }, []);

  const closeTalk = useCallback(() => {
    markCaelTalkSeen(storage());
    setTalk(false);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    browseClawHub(query, officialOnly, layout)
      .then((c) => {
        if (!cancelled) setCatalog(c);
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [query, officialOnly, layout]);

  const loadInstalled = useCallback(() => {
    if (!agent) return;
    listClawHubInstalled(agent)
      .then((r) => setInstalled(r.skills))
      .catch(() => setInstalled([]));
  }, [agent]);

  useEffect(() => {
    loadInstalled();
  }, [loadInstalled]);

  const remove = async (s: Installed) => {
    const yes = await askConfirm({
      title: `Remove ${s.name}?`,
      body: 'Your agent stops using it right away. A copy is kept aside, so nothing is lost.',
      confirmLabel: 'Remove',
      danger: true,
    });
    if (!yes) return;
    try {
      await removeClawHubSkill(agent, s.dir_name);
      setNotice(`${s.name} removed.`);
      loadInstalled();
      onChanged?.();
    } catch (e) {
      setError(errorText(e));
    }
  };

  const items = catalog ? visible(catalog.items) : [];
  const now = Math.floor(Date.now() / 1000);

  return (
    <section className="space-y-4" data-skills-hub>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Store className="h-5 w-5" style={{ color: 'var(--pc-accent)' }} aria-hidden="true" />
          <span className="text-sm font-semibold uppercase tracking-wider text-pc-text">Get more skills</span>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setTalk(true)} data-skills-cael>
            What should I know?
          </Button>
        </div>
        <p className="text-sm text-pc-text-muted">
          From ClawHub, a public shelf where anyone can share a skill. Caelza shows you what each one can do before
          anything is installed. ClawHub is run by others; listing a skill here isn't a promise it's safe.
        </p>
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
          }}
        >
          <div className="relative flex-1 min-w-[12rem]">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4" style={{ color: 'var(--pc-text-faint)' }} aria-hidden="true" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Look for a skill (weather, notes, calendar...)"
              aria-label="Look for a skill"
              className="input-electric w-full pl-10 pr-4 py-2.5 text-sm"
              maxLength={100}
            />
          </div>
          <Button type="submit" size="sm">Search</Button>
          {!simple && (
            <label className="flex items-center gap-2 text-xs text-pc-text-muted">
              <input type="checkbox" checked={officialOnly} onChange={(e) => setOfficialOnly(e.target.checked)} />
              Verified makers only
            </label>
          )}
        </form>
        {simple && (
          <p className="text-xs text-pc-text-muted" data-skills-simple-verified>
            In Simple, only skills from makers ClawHub has verified can be installed. Switch to Advanced (gear,
            Appearance) to see everyone.
          </p>
        )}
        {catalog?.offline && (
          <p className="text-xs" style={{ color: toneColor.warn }}>
            {catalog.note ?? "You're offline; this is the saved list."} Saved {ago(catalog.fetched_at, now)}.
          </p>
        )}
        {error && <p className="text-sm text-status-error">{error}</p>}
        {notice && <p className="text-sm text-status-success">{notice}</p>}
      </Card>

      {installed.length > 0 && (
        <Card className="space-y-2" data-skills-installed>
          <div className="text-sm font-semibold text-pc-text">Installed from ClawHub</div>
          <ul className="space-y-2">
            {installed.map((s) => (
              <li key={s.dir_name} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium text-pc-text">{s.name}</span>
                <span className="text-xs text-pc-text-muted">
                  v{s.version} by @{s.owner}
                  {s.accepted_warnings ? ' (you accepted its warnings)' : ''}
                </span>
                <Button size="sm" variant="ghost" className="ml-auto" onClick={() => void remove(s)} aria-label={`Remove ${s.name}`}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> Remove
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {loading && !catalog ? (
        <p className="text-sm text-pc-text-muted">Looking on ClawHub...</p>
      ) : items.length === 0 && catalog ? (
        <p className="text-sm text-pc-text-muted">
          Nothing found
          {!officialOnly
            ? '.'
            : simple
              ? ' from verified makers.'
              : ' from verified makers. Untick "Verified makers only" to see more.'}
        </p>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {items.map((it) => (
            <Card key={`${it.owner}/${it.slug}`} className="space-y-2">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-pc-text truncate">{it.name}</div>
                  <div className="text-xs text-pc-text-muted truncate">
                    by {it.publisher} · {count(it.downloads)} downloads
                  </div>
                </div>
              </div>
              <p className="text-sm text-pc-text-muted line-clamp-3">{it.summary}</p>
              <div className="flex flex-wrap gap-1">
                {trustBadges(it).map((b) => (
                  <Badge key={b.text} tone={b.tone}>{b.text}</Badge>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                {it.installable ? (
                  <Button size="sm" onClick={() => setOpen(it)}>Look closer</Button>
                ) : null}
                <a href={it.url} target="_blank" rel="noopener noreferrer" className="text-xs text-pc-accent hover:underline inline-flex items-center gap-1">
                  On ClawHub <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            </Card>
          ))}
        </div>
      )}

      {open && typeof document !== 'undefined'
        ? createPortal(
            <ReviewPanel
              item={open}
              agent={agent}
              layout={layout}
              onClose={() => setOpen(null)}
              onInstalled={(name) => {
                setOpen(null);
                setNotice(`${name} installed. Your agent can use it from its next message.`);
                loadInstalled();
                onChanged?.();
              }}
            />,
            document.body,
          )
        : null}
      {talk && typeof document !== 'undefined' ? createPortal(<CaelTalk onClose={closeTalk} />, document.body) : null}
    </section>
  );
}

function ReviewPanel({
  item,
  agent,
  layout,
  onClose,
  onInstalled,
}: {
  item: CatalogItem;
  agent: string;
  layout: Layout;
  onClose: () => void;
  onInstalled: (name: string) => void;
}) {
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [understood, setUnderstood] = useState(false);
  const [acceptRisk, setAcceptRisk] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    reviewClawHubSkill(item.owner, item.slug, layout)
      .then((r) => {
        if (!cancelled) setReview(r);
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      });
    return () => {
      cancelled = true;
    };
  }, [item.owner, item.slug, layout]);

  // Android's Back closes this sheet first; it used to leave the Skills page with the sheet open.
  useBackCloses(true, onClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const consent = { understood, acceptRisk };
  const gate = installGate(review, consent, layout);
  // The verdict for this layout: in Simple an unverified maker is blocked, with the reason.
  const verdict = review ? gateFor(review, layout) : null;
  const level = verdict ? levelWords(verdict.level) : null;
  const scan = review ? scanWords(review.scan) : null;
  const LevelIcon = verdict?.level === 'ok' ? ShieldCheck : verdict?.level === 'blocked' ? ShieldX : ShieldAlert;

  const install = async () => {
    if (!review || !gate.ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      await installClawHubSkill(review, agent, consent, layout);
      onInstalled(review.name);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cz-guide-backdrop" onClick={onClose} role="presentation">
      <div className="cz-guide-panel" role="dialog" aria-modal="true" aria-label={`Before you install ${item.name}`} onClick={(e) => e.stopPropagation()} data-skills-review>
        <div className="cz-guide-head">
          <div className="min-w-0 flex-1">
            <div className="cz-kicker cz-kicker-violet">Before you install</div>
            <div className="text-sm font-semibold text-pc-text truncate">{item.name}</div>
          </div>
          <button type="button" className="cz-icon-btn cz-guide-close" aria-label="Close" onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </div>

        {!review && !error && <p className="cz-note">Checking it on ClawHub...</p>}
        {error && <p className="cz-guide-err">{error}</p>}

        {review && verdict && level && scan && (
          <div className="space-y-3 text-sm" style={{ overflowY: 'auto' }}>
            <div className="flex items-start gap-2" style={{ color: toneColor[level.tone] }}>
              <LevelIcon className="h-5 w-5 shrink-0" aria-hidden="true" />
              <div>
                <div className="font-semibold">{level.title}</div>
                {verdict.reasons.map((r) => (
                  <div key={r}>{r}</div>
                ))}
              </div>
            </div>

            <div>
              <div className="font-semibold text-pc-text">What it can do</div>
              <ul className="list-disc pl-5 text-pc-text-muted">
                {needsLines(review.needs).map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>

            <div>
              <div className="font-semibold text-pc-text">Where it came from</div>
              <ul className="list-disc pl-5 text-pc-text-muted">
                {originLines(review).map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </div>

            <div>
              <div className="font-semibold text-pc-text">ClawHub's safety check</div>
              <p style={{ color: toneColor[scan.tone] }}>{scan.text}</p>
              {review.scan.summary && <p className="text-pc-text-muted">{review.scan.summary}</p>}
              {review.scan.notes.length > 0 && (
                <ul className="list-disc pl-5 text-pc-text-muted">
                  {review.scan.notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
              {review.scan.guidance && <p className="text-pc-text-muted">Its advice: {review.scan.guidance}</p>}
              <a href={review.audit_url} target="_blank" rel="noopener noreferrer" className="text-xs text-pc-accent hover:underline inline-flex items-center gap-1">
                Full safety report on ClawHub <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            </div>

            {verdict.level !== 'blocked' && !review.offline && (
              <div className="space-y-2">
                <label className="flex items-start gap-2">
                  <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} data-skills-understood />
                  <span>I understand what this skill can do, and I want my agent ({agent}) to have it.</span>
                </label>
                {verdict.needs_extra_ok && (
                  <label className="flex items-start gap-2" style={{ color: toneColor[level.tone] }}>
                    <input type="checkbox" checked={acceptRisk} onChange={(e) => setAcceptRisk(e.target.checked)} data-skills-accept-risk />
                    <span>I read the warnings above and still want it.</span>
                  </label>
                )}
              </div>
            )}

            {!gate.ok && verdict.level !== 'blocked' && <p className="cz-note">{gate.why}</p>}

            <div className="flex flex-wrap gap-2">
              {verdict.level !== 'blocked' && (
                <Button onClick={() => void install()} disabled={!gate.ok || busy} variant={verdict.level === 'ok' ? 'primary' : 'danger'} data-skills-install>
                  {busy ? 'Installing...' : 'I understand, install'}
                </Button>
              )}
              <Button variant="ghost" onClick={onClose}>
                {verdict.level === 'blocked' ? 'Close' : 'Not now'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function CaelTalk({ onClose }: { onClose: () => void }) {
  useBackCloses(true, onClose);
  const [page, setPage] = useState(0);
  const last = page >= CAEL_SKILLS_TALK.length - 1;
  const part = CAEL_SKILLS_TALK[Math.min(page, CAEL_SKILLS_TALK.length - 1)]!;
  return (
    <div className="cz-guide-backdrop" onClick={onClose} role="presentation">
      <div className="cz-guide-panel" role="dialog" aria-modal="true" aria-label="Cael on skills" onClick={(e) => e.stopPropagation()} data-skills-cael-talk>
        <div className="cz-guide-head">
          <AgentLook alias="cael" size={56} />
          <div className="min-w-0 flex-1">
            <div className="cz-kicker cz-kicker-violet">Cael</div>
            <div className="text-sm font-semibold text-pc-text">{part.title}</div>
          </div>
          <button type="button" className="cz-icon-btn cz-guide-close" aria-label="Close" onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="cz-bubble cz-guide-bubble">
          <div className="cz-bubble-text">
            {part.lines.map((l) => (
              <p key={l}>{l}</p>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-pc-text-faint">
            {page + 1} of {CAEL_SKILLS_TALK.length}
          </span>
          {page > 0 && (
            <Button size="sm" variant="ghost" onClick={() => setPage(page - 1)}>
              Back
            </Button>
          )}
          <Button size="sm" className="ml-auto" onClick={() => (last ? onClose() : setPage(page + 1))}>
            {last ? 'Got it' : 'Next'}
          </Button>
        </div>
        <p className="cz-note">More questions? Tap my face in the top bar and ask.</p>
      </div>
    </div>
  );
}

export default SkillsHub;
