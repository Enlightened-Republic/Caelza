// One tap into the new town. The town's own page opens, the owner says yes there, and the town
// tells the gateway (api_world_link.rs); this button waits and asks how it went. In the phone's
// app that page is the phone's own browser, so nothing here depends on it coming back.
import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";

import { apiOrigin, basePath } from "@/lib/basePath";
import { getTownLink, startTownLink } from "@/lib/world";
import { bodyFor, reason } from "./townMove";
import { townPageOk } from "./world.logic";

const ASK_MS = 2_000;

/** Inside the phone's app a web address leaves for the browser by itself; an empty new window would blank the app. */
function inApp(): boolean {
  return typeof window !== "undefined" && "caelzaShell" in window;
}

export function TownSignIn({
  alias,
  name,
  label,
  replace = false,
  dress = false,
  disabled = false,
  onIn,
}: {
  alias: string;
  name: string;
  label: string;
  /** It gives up its home in the old town for this. */
  replace?: boolean;
  /** Its body in town takes the look it has here. */
  dress?: boolean;
  disabled?: boolean;
  /** The town took it. Shown as still busy until this settles; what it throws is shown here. */
  onIn: () => Promise<void>;
}) {
  const [step, setStep] = useState<"idle" | "opening" | "waiting" | "settling">("idle");
  const [page, setPage] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const arrived = useRef(onIn);
  arrived.current = onIn;

  // The page was left and came back (a phone drops the app while its browser is open): pick the wait up again.
  useEffect(() => {
    let gone = false;
    getTownLink(alias)
      .then((l) => {
        if (!gone && l.state === "waiting") setStep((s) => (s === "idle" ? "waiting" : s));
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [alias]);

  useEffect(() => {
    if (step !== "waiting") return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async () => {
      let how;
      try {
        how = await getTownLink(alias);
      } catch {
        how = null; // Caelza did not answer just now: ask again.
      }
      if (gone) return;
      if (how === null || how.state === "waiting") {
        timer = setTimeout(() => void ask(), ASK_MS);
        return;
      }
      setPage(null);
      if (how.state !== "done") {
        setStep("idle");
        setProblem(how.why ?? "The sign-in ran out of time. Tap to try again.");
        return;
      }
      setStep("settling");
      try {
        await arrived.current();
      } catch (e) {
        setProblem(reason(e));
      }
      setStep("idle");
    };
    void ask();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [step, alias]);

  const start = async () => {
    setProblem(null);
    setStep("opening");
    // Opened now, while the tap still counts as one: a browser blocks a window that opens later.
    const tab = inApp() ? null : window.open("", "_blank");
    if (tab) tab.opener = null;
    try {
      const look = dress ? await bodyFor(alias) : null;
      const { url } = await startTownLink({ page: (apiOrigin || window.location.origin) + basePath, name: name.trim() || undefined, replace, look: look ?? undefined }, alias);
      if (!townPageOk(url)) throw new Error("The town gave no page to open.");
      setPage(url);
      setStep("waiting");
      if (tab) tab.location.replace(url);
      else if (inApp()) window.location.assign(url);
    } catch (e) {
      tab?.close();
      setStep("idle");
      setProblem(reason(e));
    }
  };

  return (
    <div className="flex flex-col gap-2" data-town-signin={step}>
      <button type="button" className="cz-btn cz-btn-primary" disabled={disabled || step !== "idle"} onClick={() => void start()} data-town-signin-start>
        {step === "opening" ? "Opening the town…" : step === "waiting" ? "Waiting for your yes in town…" : step === "settling" ? "Moving in…" : label}
      </button>
      {step === "waiting" ? (
        <div className="flex items-center gap-3 flex-wrap" aria-live="polite">
          {page ? (
            <a className="cz-link" href={page} target={inApp() ? undefined : "_blank"} rel="noreferrer" data-town-signin-page>
              Open the town's page <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          ) : null}
          <button type="button" className="cz-btn-text" onClick={() => setStep("idle")} data-town-signin-stop>
            Stop waiting
          </button>
        </div>
      ) : null}
      {problem ? (
        <p className="text-sm" role="alert" style={{ color: "var(--color-status-error)" }}>
          {problem}
        </p>
      ) : null}
    </div>
  );
}
