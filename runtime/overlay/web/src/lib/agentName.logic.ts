// What an agent is called while its name is being read, re-read, or cannot be
// read, with nothing React in it.
// `node --experimental-strip-types --test src/lib/agentName.logic.test.ts`.
//
// While Cael, the guide, answered, the other agent's chat tab was relabelled
// "main". Every time Cael replies the dashboard asks the files for the names
// again (he may have just given the owner's agent its name), and it used to do
// that by forgetting every name first: the tab fell back to the raw alias and
// nothing asked again until the tab was tapped. A read that failed was also
// kept as the name. The rules now:
// - a name that is known stays on screen while it is asked for again, and is
//   replaced only by an answer;
// - a read that fails changes nothing and is tried again the next time;
// - before any answer, the owner's agent is "Your agent" and the guide is
//   "Cael", never the alias `main`.

/** What to show before the name is known. */
export function fallbackName(alias: string): string {
  if (alias === "cael") return "Cael";
  if (alias === "main") return "Your agent";
  return alias;
}

export interface NameCache {
  /** The name to show now: the known one, else the fallback. */
  get(alias: string): string;
  /** Whether a read has answered for this alias. */
  has(alias: string): boolean;
  /** Read the name unless it is known or being read; resolves to what to show. */
  load(alias: string): Promise<string>;
  /** After a rename: the new name, at once. */
  remember(alias: string, name: string): void;
  /** An agent that is gone. */
  forget(alias: string): void;
  /** Ask again for every name that was asked for; the known ones stay until the answers come. */
  refreshAll(): Promise<void>;
  subscribe(listener: () => void): () => void;
}

/**
 * `read` answers the agent's name, or null when its file has no name; it rejects when the file
 * could not be read.
 */
export function createNameCache(read: (alias: string) => Promise<string | null>): NameCache {
  const names = new Map<string, string>();
  const pending = new Map<string, Promise<string>>();
  const asked = new Set<string>();
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const l of listeners) l();
  };
  const get = (alias: string) => names.get(alias) ?? fallbackName(alias);

  const fetchInto = (alias: string): Promise<string> => {
    const p = read(alias)
      .then((name) => {
        // A newer read for the same alias has taken over: its answer is the one that counts.
        if (pending.get(alias) !== p) return get(alias);
        pending.delete(alias);
        const next = name ?? fallbackName(alias);
        const changed = names.get(alias) !== next;
        names.set(alias, next);
        if (changed) notify();
        return next;
      })
      .catch(() => {
        // Not read: what is on screen stays, and the next ask tries again.
        if (pending.get(alias) === p) pending.delete(alias);
        return get(alias);
      });
    pending.set(alias, p);
    return p;
  };

  return {
    get,
    has: (alias) => names.has(alias),
    load(alias) {
      asked.add(alias);
      if (names.has(alias)) return Promise.resolve(names.get(alias)!);
      return pending.get(alias) ?? fetchInto(alias);
    },
    remember(alias, name) {
      asked.add(alias);
      names.set(alias, name);
      pending.delete(alias);
      notify();
    },
    forget(alias) {
      asked.delete(alias);
      names.delete(alias);
      pending.delete(alias);
      notify();
    },
    refreshAll() {
      return Promise.all([...asked].map((alias) => fetchInto(alias))).then(() => undefined);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
