// Phone: voice calls with the agent. The chat already reads replies aloud;
// this page is the call surface — start a spoken turn, pick the voice, hang up
// back to Home.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { getMapKeys } from "@/lib/api";
import { useAgentName } from "@/lib/agentName";
import { existingAgent } from "@/pages/setup/meet.logic";
import { AgentLook } from "@/looks/Look";
import VoiceCard from "@/pages/VoiceCard";

export default function PhoneApp() {
  const [alias, setAlias] = useState<string | null>(null);
  const [note, setNote] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const name = useAgentName(alias ?? "");

  useEffect(() => {
    void getMapKeys("agents")
      .then((r) => setAlias(existingAgent(r.keys)))
      .catch(() => setAlias(null));
  }, []);

  return (
    <div className="eh-page eh-call">
      <div className="eh-call-face">
        {alias ? <AgentLook alias={alias} size={120} decorative /> : null}
      </div>
      <h2 className="eh-greeting">{name || "Your agent"}</h2>
      <p className="eh-pet-role">Voice call · replies can be read aloud</p>
      {alias && (
        <Link to={`/agent/${encodeURIComponent(alias)}`} className="eh-primary-btn">
          Start a call
        </Link>
      )}
      {alias && <VoiceCard alias={alias} onNote={setNote} />}
      {note && <p className="eh-pet-role">{note.text}</p>}
    </div>
  );
}
