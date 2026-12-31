// Stores: Style (Looks, Shop, Make) plus Skills, the phone's shop floor.
import { Style } from "@/pages/Place";
import { Link } from "react-router-dom";

export default function Stores() {
  return (
    <div>
      <div className="eh-page" style={{ paddingBottom: 0 }}>
        <Link to="/skills" className="eh-inline-link">
          Skills ›
        </Link>
      </div>
      <Style />
    </div>
  );
}
