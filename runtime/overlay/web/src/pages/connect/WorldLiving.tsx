// The new town's part of the Ether Hollow card: how an agent that lives there is doing, and moving
// one in. Signing in on the town's own page does it in one tap; a connection key made on the
// town's AI page still works where that cannot (Caelza open from another device).
import { useState } from "react";
import { ExternalLink } from "lucide-react";

import { Button } from "@/components/ui";
import type { WorldLiving } from "@/lib/world";
import { TownSignIn } from "./TownSignIn";
import { clock, livingLine, townKeyPage, townKeyProblem } from "./world.logic";

export function LivingNow({ name, life, inTown }: { name: string; life: WorldLiving; inTown: boolean }) {
  return (
    <div className="flex flex-col gap-2" data-world-living={life.key_refused ? "refused" : life.last_error ? "waiting" : inTown ? "in-town" : "home"}>
      <p className="text-sm" role={life.key_refused ? "alert" : undefined}>
        {livingLine(name, life, inTown)}
      </p>
      {life.heard.length ? (
        <>
          <div className="cz-kicker">Said to {name} lately</div>
          <ul className="text-sm" style={{ paddingLeft: "1.1em", listStyle: "disc" }} data-world-heard>
            {life.heard.map((h, i) => (
              <li key={`${h.at}-${i}`} style={{ overflowWrap: "anywhere" }}>
                {clock(h.at)} {h.who ?? "Somebody"}: “{h.says}”
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

export function MoveIn({
  alias,
  name,
  url,
  oldHome,
  newKey,
  busy,
  ready,
  onMove,
  onIn,
}: {
  alias: string;
  name: string;
  url: string;
  /** It still holds a key of the old town, which moving gives up. */
  oldHome: boolean;
  /** It lives in the new town already and only needs a new key. */
  newKey: boolean;
  busy: boolean;
  ready: boolean;
  onMove: (key: string, replace: boolean) => Promise<boolean>;
  /** The town took it after a sign-in there. */
  onIn: () => Promise<void>;
}) {
  const [open, setOpen] = useState(!oldHome);
  const [byKey, setByKey] = useState(false);
  const [dress, setDress] = useState(!newKey);
  const [key, setKey] = useState("");
  const [sure, setSure] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  if (!open) {
    return (
      <button type="button" className="cz-btn-text" onClick={() => setOpen(true)} data-world-action="move-open">
        Move {name} to the new Ether Hollow
      </button>
    );
  }

  const move = async () => {
    const wrong = townKeyProblem(key);
    setProblem(wrong);
    if (!wrong && (await onMove(key.trim(), oldHome))) setKey("");
  };

  return (
    <div className="flex flex-col gap-2" data-world-move>
      <div className="cz-kicker">{newKey ? `Sign ${name} in again` : "Live in the new Ether Hollow"}</div>
      <p className="cz-note">The town's own page opens. Say yes there and {name} {newKey ? "is back" : "moves in"}.</p>
      {oldHome ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} data-world-move-sure />
          {name} leaves its home in the old town. Its key there is given up and cannot be brought back.
        </label>
      ) : null}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={dress} onChange={(e) => setDress(e.target.checked)} data-world-move-dress />
        Dress its body in town like its picture here
      </label>
      <TownSignIn
        alias={alias}
        name={name}
        label={newKey ? "Sign in again" : "Move in"}
        replace={oldHome}
        dress={dress}
        disabled={!ready || (oldHome && !sure)}
        onIn={onIn}
      />
      {byKey ? (
        <>
          <p className="cz-note">
            In the town, open the AI page, add {name} and make a connection key. Paste it here. It is kept on this device and never shown again.
          </p>
          <a className="cz-link" href={townKeyPage(url)} target="_blank" rel="noreferrer">
            Open the town's AI page <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          <label className="block" htmlFor="world-town-key">
            <div className="cz-kicker">Connection key</div>
            <input
              id="world-town-key"
              className="cz-input"
              type="password"
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder="eh_…"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          {problem ? (
            <p className="text-sm" role="alert" style={{ color: "var(--color-status-error)" }}>
              {problem}
            </p>
          ) : null}
          <div className="flex items-center gap-3 flex-wrap">
            <Button size="md" disabled={!ready || (oldHome && !sure)} onClick={() => void move()} data-world-action="move">
              {busy ? "Asking the town…" : "Use this key"}
            </Button>
          </div>
        </>
      ) : (
        <button type="button" className="cz-btn-text" onClick={() => setByKey(true)} data-world-action="move-by-key">
          Use a connection key instead
        </button>
      )}
      <p className="cz-note">
        Once it lives there, {name} walks, talks and answers people without asking you each time. Spending stays off until you allow it.
      </p>
    </div>
  );
}
