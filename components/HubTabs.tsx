"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { NavItem } from "./NavLinks";
import "./hubTabs.css";

/** 한 메뉴에 모인 화면끼리 오가는 탭 (lib/nav.ts HUBS) — 그 화면의 첫 쪽에서만 보인다 */
export default function HubTabs({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const hub = items.find((i) => (i.tabs?.length ?? 0) > 1 && i.tabs!.some((t) => t.href === pathname));
  if (!hub) return null;
  return (
    <nav className="hub-tabs" aria-label={`${hub.label} 안의 화면`}>
      {hub.tabs!.map((t) => (
        <Link key={t.href} href={t.href} className={t.href === pathname ? "on" : undefined} aria-current={t.href === pathname ? "page" : undefined}>
          {t.label}{!!t.badge && <span className="nav-badge">{t.badge > 99 ? "99+" : t.badge}</span>}
        </Link>
      ))}
    </nav>
  );
}
