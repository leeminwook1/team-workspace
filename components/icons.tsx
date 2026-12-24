import type { ReactNode } from "react";

export type IconName =
  | "calendar" | "resources" | "admin" | "logout" | "plus" | "chevronL" | "chevronR"
  | "check" | "clock" | "mapPin" | "userLine" | "inbox" | "filter" | "board" | "home" | "search" | "bell" | "users" | "gear"
  | "megaphone" | "chat" | "menu" | "book" | "camera" | "chart" | "trophy" | "link" | "grid" | "sns" | "heart" | "files" | "slides"
  | "dateCheck" | "image" | "film" | "pencil" | "doc" | "clipboard" | "swap" | "bulb";

const PATHS: Record<IconName, ReactNode> = {
  dateCheck: <path d="M6.5 4.5h11A3.5 3.5 0 0 1 21 8v9.5a3.5 3.5 0 0 1-3.5 3.5h-11A3.5 3.5 0 0 1 3 17.5V8a3.5 3.5 0 0 1 3.5-3.5zM3 9.5h18M8 2.5v4M16 2.5v4M8.8 15.2l2.3 2.3 4.2-4.6" />,
  image: <path d="M6.5 4h11A2.5 2.5 0 0 1 20 6.5v11a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 17.5v-11A2.5 2.5 0 0 1 6.5 4zM4.5 17l4.7-4.7 3.3 3.3 2.7-2.7 4.3 4.3M15.5 8.5h.01" />,
  film: <path d="M5.5 5h13A2.5 2.5 0 0 1 21 7.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 16.5v-9A2.5 2.5 0 0 1 5.5 5zM10 9v6l5-3z" />,
  pencil: <path d="M4 20l1.2-4.8L16.4 4a2 2 0 0 1 2.8 0l.8.8a2 2 0 0 1 0 2.8L8.8 18.8 4 20zM14 6.4l3.6 3.6" />,
  doc: <path d="M7 3h7l5 5v10.5a2.5 2.5 0 0 1-2.5 2.5h-9A2.5 2.5 0 0 1 5 18.5v-13A2.5 2.5 0 0 1 7 3zM14 3v5h5M8.5 13h7M8.5 16.5h5" />,
  clipboard: <path d="M8.5 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-1.5M9.5 3h5a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM8.8 14l2.2 2.2 4.2-4.6" />,
  swap: <path d="M4 8.5h15M15 4.5l4 4-4 4M20 15.5H5M9 11.5l-4 4 4 4" />,
  bulb: <path d="M9 17.5h6M10 21h4M12 3a6.5 6.5 0 0 0-3.9 11.7c.6.5.9 1.1.9 1.8v1h6v-1c0-.7.3-1.3.9-1.8A6.5 6.5 0 0 0 12 3z" />,
  files: <path d="M8.5 3.5h7l4 4v8a1.5 1.5 0 0 1-1.5 1.5H8.5A1.5 1.5 0 0 1 7 15.5V5a1.5 1.5 0 0 1 1.5-1.5zM15 3.5V8h4.5M4 8v11a1.5 1.5 0 0 0 1.5 1.5H15" />,
  slides: <path d="M3.5 4.5h17M5 4.5v10a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5v-10M12 16v2.5M8.5 21l3.5-2.5 3.5 2.5M10.3 7.8v4.6l3.8-2.3z" />,
  sns: <path d="M8 3.5h8A4.5 4.5 0 0 1 20.5 8v8a4.5 4.5 0 0 1-4.5 4.5H8A4.5 4.5 0 0 1 3.5 16V8A4.5 4.5 0 0 1 8 3.5zM12 8.3a3.7 3.7 0 1 0 0 7.4 3.7 3.7 0 0 0 0-7.4zM16.8 7.2h.01" />,
  heart: <path d="M12 20.3S3.8 15.4 3.8 9.4A4.5 4.5 0 0 1 12 6.8a4.5 4.5 0 0 1 8.2 2.6c0 6-8.2 10.9-8.2 10.9z" />,
  calendar: (
    <>
      <rect x="3" y="4.5" width="18" height="16.5" rx="3.5" />
      <path d="M3 9.5h18M8 2.5v4M16 2.5v4" />
    </>
  ),
  resources: (
    <>
      <path d="M12 2.8l8.2 4.6v9.2L12 21.2 3.8 16.6V7.4L12 2.8z" />
      <path d="M3.8 7.4 12 12l8.2-4.6M12 12v9.2" />
    </>
  ),
  admin: (
    <>
      <path d="M5 7h8M19 7h0M5 12h0M11 12h8M5 17h8M19 17h0" />
      <circle cx="16" cy="7" r="2.2" />
      <circle cx="8" cy="12" r="2.2" />
      <circle cx="16" cy="17" r="2.2" />
    </>
  ),
  logout: (
    <>
      <path d="M9 21H6a2.5 2.5 0 0 1-2.5-2.5v-13A2.5 2.5 0 0 1 6 3h3" />
      <path d="M16 16.5 20.5 12 16 7.5M20.5 12H9.5" />
    </>
  ),
  plus: <path d="M12 5.5v13M5.5 12h13" />,
  chevronL: <path d="M15 5l-7 7 7 7" />,
  chevronR: <path d="M9 5l7 7-7 7" />,
  check: <path d="M4.5 12.5l5 5 10-11" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5.2l3.4 2" />
    </>
  ),
  mapPin: (
    <>
      <path d="M12 21s7-6.3 7-11a7 7 0 1 0-14 0c0 4.7 7 11 7 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  userLine: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4.5 20a7.5 7.5 0 0 1 15 0" />
    </>
  ),
  inbox: (
    <>
      <rect x="3.5" y="4" width="17" height="16" rx="3" />
      <path d="M12 7.5v6M12 13.5l-2.6-2.6M12 13.5l2.6-2.6" />
    </>
  ),
  filter: <path d="M4 5.5h16l-6.2 7.2v5.3l-3.6 1.8v-7.1L4 5.5z" />,
  board: (
    <>
      <rect x="3.5" y="4.5" width="4.5" height="15" rx="1.5" />
      <rect x="9.75" y="4.5" width="4.5" height="11" rx="1.5" />
      <rect x="16" y="4.5" width="4.5" height="14" rx="1.5" />
    </>
  ),
  home: (
    <>
      <path d="M3.5 10.5 12 3.5l8.5 7" />
      <path d="M5.5 9v10.5a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9" />
      <path d="M9.5 20.5v-6h5v6" />
    </>
  ),
  bell: (
    <>
      <path d="M18 15.5v-5a6 6 0 10-12 0v5L4.5 18h15L18 15.5z" />
      <path d="M10 21a2.2 2.2 0 004 0" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="M16.5 16.5 21 21" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8.5" r="3.5" />
      <path d="M3 20a6 6 0 0 1 12 0" />
      <path d="M16 5.5a3.5 3.5 0 0 1 0 6.5" />
      <path d="M17.5 14.5a6 6 0 0 1 3.5 5.5" />
    </>
  ),
  gear: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8h3l1.6-2.4A1.5 1.5 0 0 1 9.9 5h4.2a1.5 1.5 0 0 1 1.3.6L17 8h3a1 1 0 0 1 1 1v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5V9a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13.5" r="3.5" />
    </>
  ),
  megaphone: (
    <>
      <path d="M3.5 10v4a1.5 1.5 0 0 0 1.5 1.5h2L18.5 20V4L7 8.5H5A1.5 1.5 0 0 0 3.5 10z" />
      <path d="M8.5 16l1 4.5h2.5l-1-4.3" />
      <path d="M21 10v4" />
    </>
  ),
  chat: (
    <>
      <path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v8a2.5 2.5 0 0 1-2.5 2.5H12l-4.5 3.5V17h-1A2.5 2.5 0 0 1 4 14.5v-8z" />
      <path d="M8.5 9.5h7M8.5 12.5h4.5" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  chart: <path d="M4.5 19.5h15M7.5 16v-4.5M12 16V7.5M16.5 16v-7" />,
  // 협업 요청 — 이어진 고리
  link: <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" />,
  // 한눈 보기 — 네 칸
  grid: (
    <>
      <rect x="4" y="4" width="7" height="7" rx="1.8" />
      <rect x="13" y="4" width="7" height="7" rx="1.8" />
      <rect x="4" y="13" width="7" height="7" rx="1.8" />
      <rect x="13" y="13" width="7" height="7" rx="1.8" />
    </>
  ),
  trophy: (
    <>
      <path d="M7.5 4.5h9v5a4.5 4.5 0 0 1-9 0v-5z" />
      <path d="M7.5 6.5H4.8a.8.8 0 0 0-.8.9 4 4 0 0 0 3.7 3.4M16.5 6.5h2.7a.8.8 0 0 1 .8.9 4 4 0 0 1-3.7 3.4" />
      <path d="M12 14v3.5M8.5 20h7M9.5 20l.5-2.5h4l.5 2.5" />
    </>
  ),
  book: (
    <>
      <path d="M4 5a2 2 0 0 1 2-2h6.5v16H6a2 2 0 0 0-2 2V5z" />
      <path d="M20 5a2 2 0 0 0-2-2h-5.5v16H18a2 2 0 0 1 2 2V5z" />
    </>
  ),
};

export function Icon({ name, size = 22, strokeWidth = 1.8 }: { name: IconName; size?: number; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      style={{ flex: "none" }}
    >
      {PATHS[name]}
    </svg>
  );
}
