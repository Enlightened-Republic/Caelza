// One look everywhere, on the World card: the resident's passport photo (the
// sheet the town has, its first frame), what the town wears now, and the
// owner's switch. The look is the one on the Looks page; this only says
// whether it reaches the town.
import { useEffect, useState } from "react";

import { t } from "@/lib/i18n";
import { getTownLook, setTownLookShare, syncAllTownLooks, townLookChanged, townLookSheetUrl } from "@/lib/townLook";
import { SYNC_EVENT, townLookStatus, type TownLookState } from "@/looks/townSheet.logic";
import { fill } from "../setup/setup.logic";

const MUTED = { color: "var(--cz-muted, #8b8aa3)" } as const;

function when(at: number | null): string {
  return at ? new Date(at * 1000).toLocaleString() : "";
}

export default function WorldLook({ agent, disabled }: { agent: string; disabled: boolean }) {
  const [state, setState] = useState<TownLookState | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      const s = await getTownLook(agent);
      setState(s);
      const url = s.has_sheet ? await townLookSheetUrl(agent) : null;
      setPhoto((old) => {
        if (old) URL.revokeObjectURL(old);
        return url;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void load();
    const on = () => setTimeout(() => void load(), 1500);
    window.addEventListener(SYNC_EVENT, on);
    return () => window.removeEventListener(SYNC_EVENT, on);
  }, [agent]);

  const toggle = async () => {
    if (!state || busy) return;
    setBusy(true);
    setError(null);
    try {
      setState(await setTownLookShare(agent, !state.share));
      townLookChanged(agent);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      void load();
    }
  };

  const sendNow = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await syncAllTownLooks(agent);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
      void load();
    }
  };

  const status = townLookStatus(state);
  return (
    <div className="flex items-start gap-3" data-world-look={status ?? "loading"}>
      <div
        aria-hidden="true"
        style={{ width: 56, height: 62, flex: "none", borderRadius: 6, border: "1px solid var(--cz-line, #3a3950)", overflow: "hidden", background: "var(--cz-card-2, #1c1b2b)" }}
      >
        {photo && state?.share ? (
          <div
            style={{
              width: "100%",
              height: "100%",
              backgroundImage: `url(${photo})`,
              backgroundRepeat: "no-repeat",
              backgroundSize: `${Math.max(1, state.frames) * 100}% 100%`,
              backgroundPosition: "0 0",
              imageRendering: "pixelated",
            }}
          />
        ) : null}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-sm">{t("world.look_title")}</div>
        <p className="text-xs" style={MUTED}>
          {status === "in_town"
            ? fill(t("world.look_in_town"), { when: when(state?.sent_at ?? null) })
            : status === "waiting"
              ? t("world.look_waiting")
              : status === "error"
                ? fill(t("world.look_error"), { reason: state?.last_error ?? "" })
                : status === "off"
                  ? t("world.look_off")
                  : status === "not_registered"
                    ? t("world.look_not_registered")
                    : ""}
        </p>
        {error ? (
          <p className="text-xs" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex items-center gap-2 mt-1">
          <label className="text-xs flex items-center gap-1">
            <input type="checkbox" checked={state?.share ?? true} disabled={disabled || busy || !state} onChange={() => void toggle()} data-world-look-share />
            {t("world.look_share")}
          </label>
          {state?.share && state.registered && state.stale ? (
            <button type="button" className="text-xs underline" disabled={disabled || busy} onClick={() => void sendNow()}>
              {busy ? t("world.look_sending") : t("world.look_send")}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
