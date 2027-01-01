// The owner's agent on Home: its body in a little scene, its mood, needs and wants (its Mind),
// where it is in Ether Hollow and what it sees there, its last diary page, and what the owner can
// do with it. The words are pet.logic.ts; the look is HomePet.css. An agent that does not live in
// the new town yet has everything but the town.
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { MapPin, MessageSquare, Moon, Eye } from 'lucide-react';

import { getDiary } from '@/lib/diary';
import { splitDiaryEntry } from '@/lib/diary.logic';
import type { MindInner } from '@/lib/mind';
import { lastTalk, upToLine } from '@/lib/simple.logic';
import { getPostcard, getWorld, wakeWorld, type WorldPostcard, type WorldState } from '@/lib/world';
import { usePolling } from '@/hooks/usePolling';
import { AgentLook } from '@/looks/Look';
import type { Session } from '@/types/api';
import { livingLine } from './connect/world.logic';
import { diaryTeaser, meters, moodLine, OUTINGS, outingReason, placeTitle, skyAt, TUCK_IN, wakeReply, wantLine, type Sky } from './pet.logic';
import './HomePet.css';

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export default function HomePet({ alias, name, inner, living, sessions, reload, children }: { alias: string; name: string; inner: MindInner | null; living: boolean; sessions: Session[]; reload: number; children?: ReactNode }) {
  const [world, setWorld] = useState<WorldState | null>(null);
  const [card, setCard] = useState<WorldPostcard | null>(null);
  const [page, setPage] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [place, setPlace] = useState('');
  const [busy, setBusy] = useState<'outing' | 'rest' | null>(null);
  const [answer, setAnswer] = useState<{ text: string; bad: boolean } | null>(null);

  usePolling(
    async (isStale) => {
      const w = living ? await getWorld(alias).catch(() => null) : null;
      if (!isStale()) setWorld(w);
    },
    15000,
    [alias, living, reload],
  );

  const life = world?.living ?? null;
  const inTown = !!life && world?.presence.in_town === true && !life.key_refused;
  // A closed town: asking it to go somewhere would only use up a turn.
  const reachable = inTown && !life?.last_error;
  const where = placeTitle(life?.around);

  // What it sees: asked again when it goes somewhere else, or when the owner refreshes.
  useEffect(() => {
    if (!inTown) {
      setCard(null);
      return;
    }
    let gone = false;
    getPostcard(alias)
      .then((c) => !gone && setCard(c))
      .catch(() => !gone && setCard(null));
    return () => {
      gone = true;
    };
  }, [alias, inTown, where, reload]);

  useEffect(() => {
    let gone = false;
    getDiary(alias)
      .then(([last]) => {
        if (!gone) setPage(last ? diaryTeaser(splitDiaryEntry(last.content).text) : null);
      })
      .catch(() => !gone && setPage(null));
    return () => {
      gone = true;
    };
  }, [alias, reload]);

  async function ask(kind: 'outing' | 'rest', reason: string | null) {
    if (!reason || busy) return;
    setBusy(kind);
    setAnswer(null);
    try {
      const r = await wakeWorld(reason, alias);
      setAnswer(r.run.success === false ? { text: `${name} could not do that just now.`, bad: true } : { text: wakeReply(name, r.run.output), bad: false });
      setAsking(false);
      setPlace('');
    } catch (e) {
      setAnswer({ text: `${name} could not be asked: ${errorText(e)}`, bad: true });
    } finally {
      setBusy(null);
    }
  }

  const mood = moodLine(inner);
  const want = wantLine(inner);
  const bars = meters(inner, living ? world?.plan?.budget : null);
  const said = life?.heard[0];
  const awake = busy !== null || world?.wake.waking === true;

  return (
    <>
    <section className="cz-pet" data-home-pet={living ? 'town' : 'mind'} aria-label={name}>
      <div className="cz-pet-scene">
        <Scene sky={skyAt(new Date().getHours())} />
        <span className="cz-pet-body">
          <AgentLook alias={alias} size={190} decorative />
        </span>
        <div className="cz-pet-name">
          <h2>{name}</h2>
          {mood ? (
            <span data-pet-mood>
              <span aria-hidden="true">{mood.emoji}</span> {mood.line}
            </span>
          ) : (
            <span>{upToLine(name, lastTalk(alias, sessions), Date.now())}</span>
          )}
        </div>
        {want && (
          <p className="cz-pet-want" data-pet-want>
            <span className="sr-only">{name} wants: </span>
            {want}
          </p>
        )}
      </div>

      <div className="cz-pet-panel">
        {bars.length > 0 && (
          <dl className="cz-pet-meters" data-pet-meters>
            {bars.map((m) => (
              <div key={m.key}>
                <dt>{m.label}</dt>
                <dd role="img" aria-label={`${m.label}: ${m.word}`} title={`${m.label}: ${m.word}`}>
                  <span style={{ width: `${m.percent}%`, background: m.color }} />
                </dd>
              </div>
            ))}
          </dl>
        )}

        <div className="cz-pet-row">
          <Link to={`/agent/${encodeURIComponent(alias)}`} className="cz-pet-btn" style={{ background: '#f0b06e' }}>
            <MessageSquare size={20} aria-hidden="true" /> Talk
          </Link>
          {reachable && (
            <>
              <button type="button" className="cz-pet-btn" style={{ background: '#c4d86a' }} disabled={awake} aria-expanded={asking} onClick={() => setAsking((v) => !v)} data-pet-action="outing">
                <MapPin size={20} aria-hidden="true" /> Outing
              </button>
              <button type="button" className="cz-pet-btn" style={{ background: '#b9acec' }} disabled={awake} onClick={() => void ask('rest', TUCK_IN)} data-pet-action="rest">
                <Moon size={20} aria-hidden="true" /> Tuck in
              </button>
            </>
          )}
          {life && world && (
            <a className="cz-pet-btn" style={{ background: '#f5cf6b' }} href={world.url} target="_blank" rel="noreferrer">
              <Eye size={20} aria-hidden="true" /> Visit
            </a>
          )}
        </div>

        {asking && reachable && (
          <form
            className="cz-pet-ask"
            data-pet-outing
            onSubmit={(e) => {
              e.preventDefault();
              void ask('outing', outingReason(place));
            }}
          >
            <p>Where could {name} go? It is only an idea, and {name} decides.</p>
            <div className="flex flex-wrap gap-2">
              {OUTINGS.map((o) => (
                <button key={o} type="button" className="cz-pet-chip" disabled={awake} onClick={() => void ask('outing', outingReason(o))}>
                  {o}
                </button>
              ))}
            </div>
            <div className="cz-pet-row">
              <input className="cz-pet-input" aria-label="Another place" placeholder="Another place" maxLength={120} value={place} onChange={(e) => setPlace(e.target.value)} />
              <button type="submit" className="cz-pet-chip" disabled={awake || !place.trim()}>
                Suggest
              </button>
            </div>
          </form>
        )}
        <div role="status" className="cz-pet-status">
          {awake ? <p>{name} is up and about. This can take a minute.</p> : answer ? <p className={answer.bad ? 'cz-pet-bad' : undefined}>{answer.bad ? answer.text : `“${answer.text}”`}</p> : null}
        </div>

      </div>
    </section>

    {children}

    <section className="cz-pet cz-pet-more" aria-label={`${name}'s day`}>
      <div className="cz-pet-panel">
        {living ? (
          <div className="cz-pet-card" data-pet-place>
            {card?.src && <img src={card.src} alt={`What ${name} sees`} />}
            <div>
              {inTown && where ? (
                <h3>{where}</h3>
              ) : (
                <p>
                  {life ? livingLine(name, life, inTown) : `${name} lives in Ether Hollow.`}{' '}
                  <Link to="/connect" className="cz-pet-link">
                    Ether Hollow settings
                  </Link>
                </p>
              )}
              {inTown && where && life?.last_error && <p>The town did not answer just now. This is where {name} was.</p>}
              {said && (
                <p>
                  {said.who ?? 'Somebody'} said: “{diaryTeaser(said.says, 140)}”
                </p>
              )}
            </div>
          </div>
        ) : (
          <p>
            {name} does not live in the new Ether Hollow yet.{' '}
            <Link to="/connect" className="cz-pet-link">
              Move {name} in
            </Link>
          </p>
        )}

        {page && (
          <div data-pet-diary>
            <h3>From the diary</h3>
            <p>“{page}”</p>
            <Link to="/memory" className="cz-pet-link">
              Read more
            </Link>
          </div>
        )}
      </div>
    </section>
    </>
  );
}

const SKIES: Record<Sky, { top: string; mid: string; low: string; light: string; hills: string; grass: string }> = {
  morning: { top: '#8fb6e0', mid: '#f3b9a4', low: '#fbdca6', light: '#fff0c9', hills: '#6f6a96', grass: '#8bb566' },
  day: { top: '#6fb3e8', mid: '#9ccff0', low: '#d3ecf7', light: '#fff3c4', hills: '#6d8fae', grass: '#86b45c' },
  evening: { top: '#6b4c8f', mid: '#b8688f', low: '#f0a06a', light: '#ffe0a6', hills: '#4a3568', grass: '#7fa65a' },
  night: { top: '#1f1a3d', mid: '#2c2657', low: '#453a78', light: '#f3efd8', hills: '#171330', grass: '#3e5a48' },
};

/** The town behind it: hills, lit windows at dusk and night, two lamps, grass. */
function Scene({ sky }: { sky: Sky }) {
  const c = SKIES[sky];
  const lit = sky === 'evening' || sky === 'night' ? '#ffd98a' : '#dfe7f2';
  return (
    <svg viewBox="0 0 390 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <rect width="390" height="91" fill={c.top} />
      <rect y="90" width="390" height="61" fill={c.mid} />
      <rect y="150" width="390" height="80" fill={c.low} />
      <circle cx="330" cy="92" r="28" fill={c.light} />
      <path d="M0 236V150h60v-22h14l24-20 24 20v108zM276 236v-98h22l16-22 16 22h10v34h50v64z" fill={c.hills} />
      {[[22, 166], [40, 166], [22, 188], [84, 146], [102, 146], [84, 170], [102, 190], [300, 156], [318, 156], [300, 180], [352, 186], [368, 186]].map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width="9" height="12" rx="2" fill={lit} />
      ))}
      <path d="M0 230c60-14 120-18 195-18s140 4 195 18v70H0z" fill={c.grass} />
      <path d="M22 262v-50M366 262v-50" stroke="#1b1424" strokeWidth="5" strokeLinecap="round" />
      <circle cx="22" cy="206" r="8" fill={lit} />
      <circle cx="366" cy="206" r="8" fill={lit} />
    </svg>
  );
}
