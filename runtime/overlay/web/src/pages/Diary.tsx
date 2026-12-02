// The Memory page in the Simple layout: the Diary. What the owner's agent has
// lived and kept, newest first, in its own words; never the help pages Cael
// reads (getMemory drops them, lib/guideDocs.logic.ts) and never a notice
// that the Mind is switched off. The Mind's recall, review queue and device
// sharing are the Advanced Memory page.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';

import { Button, Card, PageHeader } from '@/components/ui';
import { getMapKeys, getMemory } from '@/lib/api';
import { useAgentName } from '@/lib/agentName';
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
        return me ? getMemory(undefined, undefined, me) : [];
      })
      .then((rows) => {
        if (cancelled || rows === null) return;
        setEntries([...rows].sort((a, b) => String(b.timestamp ?? '').localeCompare(String(a.timestamp ?? ''))));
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
        description={`What ${who} remembers about you and your days together.`}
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
            Nothing in my diary yet. Tell me about your day, or ask me to remember something, and it lands here.{' '}
            {mine && (
              <Link to={`/agent/${encodeURIComponent(mine)}`} className="cz-link">
                Say hi
              </Link>
            )}
          </p>
        </section>
      ) : (
        <ul className="space-y-3" data-diary>
          {entries.map((e) => (
            <li key={e.id ?? e.key}>
              <Card>
                <p className="whitespace-pre-wrap text-sm text-pc-text">{e.content}</p>
                {e.timestamp && <p className="mt-2 text-xs text-pc-text-faint">{formatRelative(e.timestamp)}</p>}
              </Card>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
