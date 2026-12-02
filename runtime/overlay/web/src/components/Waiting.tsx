// The chat's "the reply has not started yet" bubble: the dots, then a line that counts the
// seconds, then (for a model on this device) why it is slow and the way to faster answers, so a
// phone working through its first prompt never looks frozen. Stop stays in the input bar.
import { useEffect, useState } from "react";
import { waiting } from "@/lib/waiting.logic";

export default function Waiting({ model, name }: { model: string | null | undefined; name: string }) {
  const [start] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const w = waiting((now - start) / 1000, model, name);
  return (
    <div
      className="rounded-[var(--radius-lg)] px-4 py-3 border border-pc-border bg-pc-elevated max-w-[75%]"
      role="status"
      aria-live="polite"
      data-chat-waiting
    >
      <div className="flex items-center gap-1.5">
        <span className="bounce-dot w-1.5 h-1.5 rounded-full bg-pc-accent" />
        <span className="bounce-dot w-1.5 h-1.5 rounded-full bg-pc-accent" />
        <span className="bounce-dot w-1.5 h-1.5 rounded-full bg-pc-accent" />
        {w.line ? <span className="ml-2 text-xs text-pc-text-muted">{w.line}</span> : null}
      </div>
      {w.why ? <p className="mt-2 text-xs text-pc-text-muted" data-chat-waiting-why>{w.why}</p> : null}
      {w.faster ? <p className="mt-1 text-xs text-pc-text-muted" data-chat-waiting-faster>{w.faster}</p> : null}
    </div>
  );
}
