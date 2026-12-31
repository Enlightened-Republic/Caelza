// Drawn SVG icons for the Ether Hollow Phone grid and dock. One stroke weight,
// no emoji, sized for the rounded-square tiles.
import type { ReactElement, ReactNode } from "react";

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function Svg({ children, size = 22 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  );
}

export function PhoneIcon({ name, size = 22 }: { name: string; size?: number }): ReactElement {
  switch (name) {
    case "messages":
      return (
        <Svg size={size}>
          <path {...stroke} d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6A2.5 2.5 0 0 1 16.5 15H11l-4 3.5V15H7.5A2.5 2.5 0 0 1 5 12.5z" />
        </Svg>
      );
    case "phone":
      return (
        <Svg size={size}>
          <path {...stroke} d="M7.5 4.5h3l1 3-1.8 1.2a11 11 0 0 0 5.6 5.6L16.5 12.5l3 1v3A1.5 1.5 0 0 1 18 18 13.5 13.5 0 0 1 6 6a1.5 1.5 0 0 1 1.5-1.5z" />
        </Svg>
      );
    case "town":
      return (
        <Svg size={size}>
          <path {...stroke} d="M4 19V10l8-6 8 6v9" />
          <path {...stroke} d="M9 19v-6h6v6" />
        </Svg>
      );
    case "diary":
      return (
        <Svg size={size}>
          <path {...stroke} d="M7 4h9a2 2 0 0 1 2 2v14l-3-1.5L12 20l-3-1.5L6 20V6a2 2 0 0 1 2-2z" />
          <path {...stroke} d="M9 8h6M9 12h6" />
        </Svg>
      );
    case "bank":
      return (
        <Svg size={size}>
          <path {...stroke} d="M4 10h16L12 4 4 10z" />
          <path {...stroke} d="M6 10v7M10 10v7M14 10v7M18 10v7M4 19h16" />
        </Svg>
      );
    case "stores":
      return (
        <Svg size={size}>
          <path {...stroke} d="M4 9h16l-1.2 10.2A2 2 0 0 1 16.8 21H7.2a2 2 0 0 1-2-1.8L4 9z" />
          <path {...stroke} d="M8 9V7a4 4 0 0 1 8 0v2" />
        </Svg>
      );
    case "findmy":
      return (
        <Svg size={size}>
          <path {...stroke} d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z" />
          <circle {...stroke} cx="12" cy="11" r="2.2" />
        </Svg>
      );
    case "jobs":
      return (
        <Svg size={size}>
          <rect {...stroke} x="4" y="8" width="16" height="11" rx="2" />
          <path {...stroke} d="M9 8V6.5A1.5 1.5 0 0 1 10.5 5h3A1.5 1.5 0 0 1 15 6.5V8" />
        </Svg>
      );
    case "calendar":
      return (
        <Svg size={size}>
          <rect {...stroke} x="4" y="6" width="16" height="14" rx="2" />
          <path {...stroke} d="M8 4v4M16 4v4M4 11h16" />
        </Svg>
      );
    case "mail":
      return (
        <Svg size={size}>
          <rect {...stroke} x="4" y="6" width="16" height="12" rx="2" />
          <path {...stroke} d="m5 8 7 5 7-5" />
        </Svg>
      );
    case "brain":
      return (
        <Svg size={size}>
          <path {...stroke} d="M12 4.5c-2 0-3.2 1.4-3.4 3.1A3 3 0 0 0 6 10.5c0 1.2.6 2.2 1.5 2.8-.2.5-.3 1-.3 1.5A3.2 3.2 0 0 0 12 18a3.2 3.2 0 0 0 4.8-3.2c0-.5-.1-1-.3-1.5A3.2 3.2 0 0 0 18 10.5a3 3 0 0 0-2.6-2.9C15.2 5.9 14 4.5 12 4.5z" />
        </Svg>
      );
    case "settings":
      return (
        <Svg size={size}>
          <circle {...stroke} cx="12" cy="12" r="3" />
          <path {...stroke} d="M12 3.5v2.2M12 18.3v2.2M4.8 7.2l1.9 1.1M17.3 15.7l1.9 1.1M4.8 16.8l1.9-1.1M17.3 8.3l1.9-1.1" />
        </Svg>
      );
    case "home":
      return (
        <Svg size={size}>
          <path {...stroke} d="M4 11.5 12 5l8 6.5V20H4z" />
        </Svg>
      );
    default:
      return (
        <Svg size={size}>
          <circle {...stroke} cx="12" cy="12" r="7" />
        </Svg>
      );
  }
}
