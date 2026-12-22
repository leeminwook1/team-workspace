"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useEffect, useState } from "react";
import { Icon, type IconName } from "./icons";

export type NavItem = { href: string; label: string; icon: IconName; badge?: number; group?: string; desc?: string; external?: string }; // desc: 마우스를 올리면 보이는 메뉴 설명 · group: 메뉴 묶음 이름 (lib/nav.ts, 빈 값 = 머리말 없음)

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(href + "/");
}

// 모바일 하단 탭에 고정할 핵심 메뉴 (나머지는 '더보기' 시트로) — 이 순서대로 표시
const PRIMARY_HREFS = ["/home", "/personal", "/calendar", "/assignments", "/pipeline"];
// 과에서 쓰지 않는 기능(과제·촬영 진행)이 빠지면 이 순서로 채운다
const FALLBACK_HREFS = ["/resources", "/events", "/directives", "/notices"];

/** 데스크톱 좌측 세로 네비게이션 */
export default function NavLinks({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav className="nav" data-tip="nav">
      {items.map((item, i) => (
        <Fragment key={item.href}>
          {/* 묶음이 바뀌는 곳에 머리말 (첫 묶음·이름 없는 묶음은 구분선만) */}
          {i > 0 && item.group !== items[i - 1].group && (item.group ? <div className="nav-group">{item.group}</div> : <div className="nav-sep" />)}
          <Link href={item.external ?? item.href} {...(item.external ? { target: "_blank", rel: "noopener noreferrer" } : {})} className={isActive(pathname, item.href) ? "on" : undefined} title={item.desc ? `${item.label} — ${item.desc}` : undefined}>
            <Icon name={item.icon} size={20} />
            <span>{item.label}</span>
            {!!item.badge && <span className="nav-badge">{item.badge > 99 ? "99+" : item.badge}</span>}
          </Link>
        </Fragment>
      ))}
    </nav>
  );
}

/** 모바일 하단 탭바 (Toss 스타일) — 핵심 5개 + 더보기 시트. 사람마다 더보기 → ✏️ 하단 메뉴 바꾸기로 고른다 */
export function BottomNav({ items, mine = [] }: { items: NavItem[]; mine?: string[] }) {
  const pathname = usePathname();
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<string[] | null>(null); // 고르는 중인 메뉴 (순서대로)
  const [saving, setSaving] = useState(false);
  const [full, setFull] = useState(false); // 5개가 찼는데 또 누름 — 안내
  const goSheet = (href: string, external?: string) => { setSheetOpen(false); if (external) window.open(external, "_blank", "noopener,noreferrer"); else router.push(href); };

  const own = mine.filter((h) => items.some((i) => i.href === h)).slice(0, 5); // 지금 쓸 수 없는 메뉴는 빼고
  const primaryHrefs = own.length ? own : [...PRIMARY_HREFS, ...FALLBACK_HREFS].filter((h) => items.some((i) => i.href === h)).slice(0, PRIMARY_HREFS.length);
  async function saveNav(next: string[]) {
    setSaving(true);
    await fetch("/api/me", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mobileNav: next }) }).catch(() => {});
    setSaving(false); setEditing(null); setSheetOpen(false); router.refresh();
  }
  const primary = primaryHrefs.map((h) => items.find((i) => i.href === h)!) as NavItem[];
  const more = items.filter((i) => !primaryHrefs.includes(i.href));
  const moreBadge = more.reduce((sum, i) => sum + (i.badge ?? 0), 0);
  const moreActive = more.some((i) => isActive(pathname, i.href));

  // 자주 쓰는 메뉴 — 이 기기에서 들어간 횟수를 세어 더보기 맨 위에 4개 (메뉴가 많을 때만)
  const [often, setOften] = useState<NavItem[]>([]);
  useEffect(() => {
    try {
      const use: Record<string, number> = JSON.parse(localStorage.getItem("navUse") || "{}");
      const hit = items.find((i) => !i.external && isActive(pathname, i.href));
      if (hit) { use[hit.href] = (use[hit.href] ?? 0) + 1; localStorage.setItem("navUse", JSON.stringify(use)); }
      const top = more.filter((i) => (use[i.href] ?? 0) >= 3).sort((a, b) => use[b.href] - use[a.href]).slice(0, 4);
      setOften(more.length > 8 && top.length >= 2 ? top : []);
    } catch { /* 저장소를 못 쓰면 그냥 없이 */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, items.length, primaryHrefs.join(",")]);

  // 라우트 이동 시 시트 닫기 + 열렸을 때 배경 스크롤 잠금
  useEffect(() => { setSheetOpen(false); setEditing(null); }, [pathname]);
  useEffect(() => {
    if (!sheetOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = prev; };
  }, [sheetOpen]);

  return (
    <>
      <nav className="bottom-nav">
        {primary.map((item) => (
          <Link key={item.href} href={item.external ?? item.href} {...(item.external ? { target: "_blank", rel: "noopener noreferrer" } : {})} className={isActive(pathname, item.href) ? "on" : undefined}>
            <span className="bn-icon">
              <Icon name={item.icon} size={23} strokeWidth={2} />
              {!!item.badge && <span className="nav-badge bn-badge">{item.badge > 9 ? "9+" : item.badge}</span>}
            </span>
            <span>{item.label}</span>
          </Link>
        ))}
        <button
          type="button"
          className={`bn-more-btn${sheetOpen || moreActive ? " on" : ""}`}
          aria-label="더보기"
          aria-expanded={sheetOpen}
          onClick={() => setSheetOpen((v) => !v)}
        >
          <span className="bn-icon">
            <Icon name="menu" size={23} strokeWidth={2} />
            {moreBadge > 0 && <span className="nav-badge bn-badge">{moreBadge > 9 ? "9+" : moreBadge}</span>}
          </span>
          <span>더보기</span>
        </button>
      </nav>

      {sheetOpen && (
        <div className="bn-sheet-overlay" onClick={() => setSheetOpen(false)}>
          <div className="bn-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="bn-sheet-grab" aria-hidden />
            {editing ? (
              <div className="bn-edit">
                <div className="bn-edit-head">
                  <b>하단 메뉴 고르기</b>
                  <span className={full ? "bn-edit-full" : ""}>{full ? "5개가 다 찼어요 — 먼저 하나를 빼 주세요" : `${editing.length}/5 · 누른 순서대로 놓여요`}</span>
                </div>
                <div className="bn-sheet-grid">
                  {items.map((item) => {
                    const n = editing.indexOf(item.href);
                    return (
                      <button type="button" key={item.href} className={`bn-sheet-item${n >= 0 ? " on" : ""}`}
                        onClick={() => {
                          const cur = editing!;
                          if (!cur.includes(item.href) && cur.length >= 5) { setFull(true); return; } // 꽉 찼으면 아무 반응이 없던 것 (QA 12/11)
                          setFull(false);
                          setEditing(cur.includes(item.href) ? cur.filter((h) => h !== item.href) : [...cur, item.href]);
                        }}>
                        <span className="bn-sheet-ico">
                          <Icon name={item.icon} size={22} />
                          {n >= 0 && <span className="bn-edit-no">{n + 1}</span>}
                        </span>
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="bn-edit-actions">
                  <button type="button" className="btn btn-ghost btn-sm" disabled={saving} onClick={() => saveNav([])}>기본으로</button>
                  <button type="button" className="btn btn-line btn-sm" onClick={() => setEditing(null)}>취소</button>
                  <button type="button" className="btn btn-primary btn-sm" disabled={saving || editing.length === 0} onClick={() => saveNav(editing)}>{saving ? "저장 중…" : "저장"}</button>
                </div>
              </div>
            ) : (
            <div className="bn-sheet-grid">
              {often.length > 0 && (
                <>
                  <div className="bn-sheet-group">자주 쓰는 메뉴</div>
                  {often.map((item) => (
                    <button key={`o${item.href}`} type="button" className={`bn-sheet-item bn-often${isActive(pathname, item.href) ? " on" : ""}`} onClick={() => goSheet(item.href, item.external)}>
                      <span className="bn-sheet-ico">
                        <Icon name={item.icon} size={22} />
                        {!!item.badge && <span className="nav-badge bn-badge">{item.badge > 9 ? "9+" : item.badge}</span>}
                      </span>
                      <span>{item.label}</span>
                    </button>
                  ))}
                </>
              )}
              {more.map((item, i) => (
                <Fragment key={item.href}>
                  {item.group && item.group !== more[i - 1]?.group && <div className="bn-sheet-group">{item.group}</div>}
                  <button type="button" className={`bn-sheet-item${isActive(pathname, item.href) ? " on" : ""}`} onClick={() => goSheet(item.href, item.external)}>
                    <span className="bn-sheet-ico">
                      <Icon name={item.icon} size={22} />
                      {!!item.badge && <span className="nav-badge bn-badge">{item.badge > 9 ? "9+" : item.badge}</span>}
                    </span>
                    <span>{item.label}</span>
                  </button>
                </Fragment>
              ))}
              <div className="bn-sheet-group" />
              <button type="button" className={`bn-sheet-item${isActive(pathname, "/help") ? " on" : ""}`} onClick={() => goSheet("/help")}>
                <span className="bn-sheet-ico"><Icon name="book" size={22} /></span>
                <span>사용 안내</span>
              </button>
              <button type="button" className={`bn-sheet-item${isActive(pathname, "/settings") ? " on" : ""}`} onClick={() => goSheet("/settings")}>
                <span className="bn-sheet-ico"><Icon name="gear" size={22} /></span>
                <span>내 계정</span>
              </button>
              <button type="button" className="bn-sheet-item" onClick={() => setEditing(primaryHrefs)}>
                <span className="bn-sheet-ico"><Icon name="menu" size={22} /></span>
                <span>메뉴 바꾸기</span>
              </button>
            </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
