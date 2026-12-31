// Settings: Brain & Credits, connections, the light/dark toggle, and Advanced
// tucked behind one entry so the engine stays out of the way.
import { useSearchParams, Link } from "react-router-dom";

import { LayoutSwitch } from "@/components/LayoutSwitch";
import { SimpleDashboard } from "@/components/SimpleDashboard";
import { setLayoutMode } from "@/lib/simple";
import { useTheme } from "@/hooks/useTheme";
import Connections from "@/pages/connections/Connections";

export default function PhoneSettings() {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") ?? "brain";
  const { theme, setTheme } = useTheme();
  const dark = theme === "dark" || theme === "oled";

  return (
    <div className="eh-page eh-settings">
      <div className="eh-settings-tabs" role="tablist" aria-label="Settings">
        {[
          ["brain", "Brain & Credits"],
          ["connections", "Connections"],
          ["look", "Look"],
        ].map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "is-on" : ""}
            onClick={() => setParams({ tab: id ?? "brain" }, { replace: true })}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "brain" && (
        <section>
          <h2 className="eh-greeting">Brain & Credits</h2>
          <p className="eh-pet-role">Choose how your agent thinks and talks.</p>
          <SimpleDashboard />
          <p>
            <Link to="/bank" className="eh-inline-link">
              Open Bank ›
            </Link>
          </p>
        </section>
      )}

      {tab === "connections" && <Connections />}

      {tab === "look" && (
        <section className="eh-card">
          <h2 className="eh-greeting">Look</h2>
          <p className="eh-pet-role">Warm light is the default. Soft dark keeps the same tactile feel.</p>
          <button
            type="button"
            className="eh-primary-btn"
            onClick={() => setTheme(dark ? "light" : "dark")}
          >
            {dark ? "Switch to warm light" : "Switch to soft dark"}
          </button>
        </section>
      )}

      <section className="eh-card">
        <h2 className="eh-app-label">Advanced</h2>
        <p className="eh-pet-role">Every page and setting, for people who like the details.</p>
        <LayoutSwitch compact />
        <button
          type="button"
          className="eh-inline-link"
          onClick={() => {
            setLayoutMode("advanced");
          }}
        >
          Open the Advanced drawer
        </button>
      </section>
    </div>
  );
}
