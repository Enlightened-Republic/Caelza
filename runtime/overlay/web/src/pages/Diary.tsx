// The Memory page in the Simple layout: the Diary. Once a night the owner's
// agent looks back over its day and writes an entry here in its own voice,
// first person, with its own model (the Runtime's "Nightly diary" job,
// diary.rs; its time and on/off live on the Automations page in Advanced).
// Under each entry, "What I kept": the day's short-term notes it promoted to
// lasting memories that night, each with its reason, so the owner can see
// what was kept and why. Never the help pages Cael reads, never the raw
// per-turn notes, never a notice that the Mind is switched off; the Mind's
// recall, review queue and device sharing are the Advanced Memory page.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';

import { Button, Card, PageHeader } from '@/components/ui';
import { getMapKeys, getMemory } from '@/lib/api';
import { useAgentName } from '@/lib/agentName';
import { DIARY_CATEGORY, diaryEntries, emptyDiaryText, splitDiaryEntry } from '@/lib/diary.logic';
import { formatRelative } from '@/lib/format';
import { existingAgent } from './setup/meet.logic';
import type { MemoryEntry } from '@/types/api';

export default function Diary() {
  const [mine, setMine] = useState<string | null>(null);
  const [entries, setEntries] = useState<MemoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const name = useAgentName(mine ?? '');

  useEffect(() => {
    let cancelled = false;
    setError(null);
    getMapKeys('agents')
      .then(({ keys }) => {
        const me = existingAgent(keys);
        if (cancelled) return null;
        setMine(me);
        return me ? getMemory(undefined, DIARY_CATEGORY, me) : [];
      })
      .then((rows) => {
        if (cancelled || rows === null) return;
        setEntries(diaryEntries(rows));
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason));
      });
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const who = name || 'Your agent';
  return (
    <div className="space-y-6 p-6">
      <PageHeader
        title="Diary"
        description={`${who}'s diary: every night, a look back at the day in ${name ? 'their' : 'its'} own words.`}
        actions={
          <Button variant="ghost" size="sm" onClick={() => setReload((n) => n + 1)} aria-label="Refresh">
            <RefreshCw size={14} aria-hidden="true" />
          </Button>
        }
      />
      {error ? (
        <p role="alert" className="text-sm text-status-error">
          The diary could not be read: {error}
        </p>
      ) : entries === null ? (
        <p className="text-sm text-pc-text-muted">…</p>
      ) : entries.length === 0 ? (
        <section className="cz-bubble">
          <div className="cz-kicker cz-kicker-violet">{who}</div>
          <p className="cz-bubble-text">
            {emptyDiaryText()}{' '}
            {mine && (
              <Link to={`/agent/${encodeURIComponent(mine)}`} className="cz-link">
                Say hi
              </Link>
            )}
          </p>
        </section>
      ) : (
        <ul className="space-y-3" data-diary>
          {entries.map((e) => {
            const page = splitDiaryEntry(e.content);
            return (
              <li key={e.id ?? e.key}>
                <Card>
                  {e.timestamp && <p className="mb-2 text-xs text-pc-text-faint">{formatRelative(e.timestamp)}</p>}
                  <p className="whitespace-pre-wrap text-sm text-pc-text">{page.text}</p>
                  {page.kept.length > 0 && (
                    <div className="mt-3 border-t border-pc-border pt-2" data-diary-kept>
                      <p className="text-xs font-medium text-pc-text-muted">What I kept</p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-pc-text-muted">
                        {page.kept.map((k) => (
                          <li key={k}>{k}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
