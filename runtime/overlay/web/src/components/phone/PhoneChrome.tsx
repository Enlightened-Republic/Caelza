// Phone OS chrome around every dashboard page: Home keeps the cream canvas and
// the dock; every other app gets a back header that returns to the Home grid.
import { Link, useLocation } from "react-router-dom";
import type { ReactNode } from "react";

import { isPhoneHome, phoneTitle, PHONE_DOCK } from "@/lib/phone.logic";
import { MindKeeper } from "@/components/MindKeeper";
import { TownLookSync } from "@/components/TownLookSync";
import { HelpButton } from "@/guide/HelpButton";
import { PhoneIcon } from "./PhoneIcons";

export function PhoneChrome({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const home = isPhoneHome(pathname);
  return (
    <div className="eh-phone" data-phone-os={home ? "home" : "app"}>
      {!home && (
        <header className="eh-appbar">
          <Link to="/" className="eh-back" aria-label="Back to Home">
            <span aria-hidden="true">‹</span> Home
          </Link>
          <h1 className="eh-appbar-title">{phoneTitle(pathname)}</h1>
          <span className="eh-appbar-spacer">
            <HelpButton />
          </span>
        </header>
      )}
      <div className={home ? "eh-phone-body eh-phone-home" : "eh-phone-body"}>{children}</div>
      {/* Drawing nothing, as in the top bar this replaces: looks reach the town, a new agent gets its Mind. */}
      <TownLookSync />
      <MindKeeper />
      <nav className="eh-dock" aria-label="Phone dock">
        {PHONE_DOCK.map((item) => {
          const on = item.to === "/" ? home : pathname === item.to || pathname.startsWith(item.to + "/");
          return (
            <Link
              key={item.id}
              to={item.to}
              className={item.id === "talk" ? "eh-dock-talk" : on ? "eh-dock-item is-on" : "eh-dock-item"}
              aria-current={on ? "page" : undefined}
            >
              <PhoneIcon name={item.icon} size={item.id === "talk" ? 22 : 18} />
              {item.id !== "talk" && <span>{item.label}</span>}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}

export default PhoneChrome;
