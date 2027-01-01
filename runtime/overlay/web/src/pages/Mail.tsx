// Mail: the agent's check-in notes and a way into the chat.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { getMapKeys } from "@/lib/api";
import { getCheckInMessages } from "@/lib/checkIn";
import type { CheckInNote } from "@/lib/checkIn.logic";
import { existingAgent } from "@/pages/setup/meet.logic";

export default function Mail() {
  const [notes, setNotes] = useState<CheckInNote[]>([]);
  const [alias, setAlias] = useState<string | null>(null);

  useEffect(() => {
    void getMapKeys("agents")
      .then(async (r) => {
        const mine = existingAgent(r.keys);
        setAlias(mine);
        if (!mine) return;
        const got = await getCheckInMessages(mine, 20);
        setNotes(got.messages ?? []);
      })
      .catch(() => undefined);
  }, []);

  return (
    <div className="eh-page">
      {notes.length === 0 ? (
        <p className="eh-pet-role">No mail yet. Check-ins from your agent land here.</p>
      ) : (
        <ul className="eh-mail-list">
          {notes.map((n) => (
            <li key={n.id} className="eh-card">
              <strong>{n.name}</strong>
              <p>{n.text}</p>
            </li>
          ))}
        </ul>
      )}
      {alias && (
        <Link to={`/agent/${encodeURIComponent(alias)}`} className="eh-primary-btn">
          Open Messages
        </Link>
      )}
    </div>
  );
}
