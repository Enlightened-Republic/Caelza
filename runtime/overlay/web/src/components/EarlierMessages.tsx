// The chat opens on its newest messages and keeps the earlier ones one tap
// away: a quiet "Show 40 earlier messages" line above the first bubble. The
// rules (how many show, the words) are lib/chatHistory.logic.ts; this is the
// React side the chat page uses.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { earlierCount, earlierLabel, shownCount } from '@/lib/chatHistory.logic';

export interface Earlier<T> {
  /** The messages on screen: the newest ones, oldest first. */
  shown: T[];
  /** How many earlier ones are folded away above them. */
  hidden: number;
  /** Show the next page of earlier ones. */
  more: () => void;
}

/** `conversation` is the conversation's id: switching to another one starts from its newest messages again. */
export function useEarlierMessages<T>(messages: T[], conversation: string): Earlier<T> {
  const [pages, setPages] = useState(0);
  useEffect(() => {
    setPages(0);
  }, [conversation]);
  const more = useCallback(() => setPages((p) => p + 1), []);
  return useMemo(() => {
    const count = shownCount(messages.length, pages);
    return {
      shown: count === messages.length ? messages : messages.slice(messages.length - count),
      hidden: earlierCount(messages.length, pages),
      more,
    };
  }, [messages, pages, more]);
}

export function EarlierMessages({ hidden, onMore }: { hidden: number; onMore: () => void }) {
  if (hidden <= 0) return null;
  return (
    <div className="flex justify-center" data-earlier-messages>
      <button
        type="button"
        onClick={onMore}
        className="min-h-[44px] px-4 rounded-[var(--radius-md)] border border-pc-border text-xs text-pc-text-secondary hover:bg-[var(--pc-hover)] hover:text-pc-text"
      >
        {earlierLabel(hidden)}
      </button>
    </div>
  );
}
