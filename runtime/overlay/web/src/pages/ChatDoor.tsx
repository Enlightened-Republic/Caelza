// "Chat" in the menu: straight to the chat with the owner's agent
// (lib/chatDoor.logic.ts). The address `/agent` used to forward to the Agents
// list; the list itself is still at `/agents`, in the Advanced menu.
import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { getMapKeys } from '@/lib/api';
import { chatDoorPath } from '@/lib/chatDoor.logic';

export default function ChatDoor() {
  const [to, setTo] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    getMapKeys('agents')
      .then((r) => chatDoorPath(r.keys))
      .catch(() => chatDoorPath(null))
      .then((path) => {
        if (live) setTo(path);
      });
    return () => {
      live = false;
    };
  }, []);
  if (to) return <Navigate to={to} replace />;
  return (
    <div className="min-h-[60vh] flex items-center justify-center text-sm text-pc-text-muted" role="status">
      Opening the chat...
    </div>
  );
}
