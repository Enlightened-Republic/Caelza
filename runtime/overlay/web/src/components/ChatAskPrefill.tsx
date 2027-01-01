// Stores asks the agent to buy something by opening Chat with `?ask=` and a
// session draft. The composer is the chat page's; this fills it once it is on
// screen, then leaves the owner to send.
import { useEffect } from "react";
import { useLocation } from "react-router-dom";

const KEY = "caelza-buy-draft";

function fill(text: string): boolean {
  const boxes = Array.from(document.querySelectorAll("textarea"));
  const box = boxes.find((el) => el.offsetParent !== null) ?? boxes[0];
  if (!(box instanceof HTMLTextAreaElement)) return false;
  if (box.value.trim()) return true;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(box, text);
  box.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}

export function ChatAskPrefill() {
  const location = useLocation();
  useEffect(() => {
    if (!location.pathname.startsWith("/agent")) return;
    const ask = new URLSearchParams(location.search).get("ask") || sessionStorage.getItem(KEY);
    if (!ask) return;
    let tries = 0;
    const tick = () => {
      tries += 1;
      if (fill(ask) || tries > 20) {
        try {
          sessionStorage.removeItem(KEY);
        } catch {
          /* private mode */
        }
        return;
      }
      timer = window.setTimeout(tick, 150);
    };
    let timer = window.setTimeout(tick, 50);
    return () => window.clearTimeout(timer);
  }, [location.pathname, location.search]);
  return null;
}
