// Calendar: the agent's regular checks and the town's events, using the
// existing Cron page plus a link to Town events.
import { Link } from "react-router-dom";
import Cron from "@/pages/Cron";

export default function Calendar() {
  return (
    <div className="eh-page">
      <p className="eh-pet-role">
        Regular checks and reminders. Town events live in{" "}
        <Link to="/town" className="eh-inline-link">
          Town
        </Link>
        .
      </p>
      <Cron />
    </div>
  );
}
