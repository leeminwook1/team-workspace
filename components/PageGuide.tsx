"use client";

import { usePathname } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { GUIDES, type Guide, type GuideWho } from "@/lib/guides";

// 화면별 첫 방문 안내 (lib/guides.ts) — 가리킬 요소에 테두리를 두르고 옆에 짧은 설명 카드.
// 화면을 가리지 않는다(클릭 막는 덮개 없음). 한 번 뜨면 바로 본 것으로 저장한다 — 닫지 않고 다른 화면으로 가거나
// 로그아웃해도 다시 안 뜬다. [안내 끄기]면 모두 끄기.

type Rect = { top: number; left: number; width: number; height: number };

async function saveGuide(body: Record<string, unknown>) {
  await fetch("/api/me/guide", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => {});
}

function findTip(tip?: string): HTMLElement | null {
  if (!tip) return null;
  const list = Array.from(document.querySelectorAll<HTMLElement>(`[data-tip="${tip}"]`));
  // 화면에 실제로 보이는 것만 (모바일에서 숨긴 사이드바 등 제외)
  return list.find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; }) ?? null;
}

export default function PageGuide({ who, initialSeen, off }: { who: GuideWho | "board"; initialSeen: string[]; off: boolean }) {
  const pathname = usePathname();
  const [seen, setSeen] = useState<Set<string>>(() => new Set(initialSeen));
  const [disabled, setDisabled] = useState(off);
  const [active, setActive] = useState<Guide | null>(null);
  const [step, setStep] = useState(0);
  const [rect, setRect] = useState<Rect | null>(null);
  const activeRef = useRef<Guide | null>(null);
  activeRef.current = active;

  const allowed = useCallback((g: Guide) => {
    const w = g.who ?? "all";
    return w === "all" || w === who;
  }, [who]);

  // 띄우는 순간 본 것으로 저장 (닫기를 안 눌러도 다음에 다시 안 뜨게)
  const show = useCallback((g: Guide) => {
    setActive(g); setStep(0);
    saveGuide({ seen: g.id });
  }, []);

  const finish = useCallback((g: Guide, turnOff: boolean) => {
    setActive(null); setRect(null);
    if (turnOff) { setDisabled(true); saveGuide({ off: true }); return; }
    setSeen((prev) => new Set(prev).add(g.id));
    saveGuide({ seen: g.id });
  }, []);

  // 화면 주소 안내 — 들어오고 조금 뒤(화면이 그려진 뒤)에
  useEffect(() => {
    if (disabled) return;
    const g = GUIDES.find((x) => x.path === pathname && !seen.has(x.id) && allowed(x));
    if (!g) return;
    const t = setTimeout(() => { if (!activeRef.current) show(g); }, 1200);
    return () => clearTimeout(t);
  }, [pathname, disabled, seen, allowed, show]);

  // 다른 화면으로 가면 화면 안내는 닫는다 (이미 본 것으로 저장돼 있다) — 안 닫으면 그 화면 안내가 못 뜬다
  useEffect(() => {
    const a = activeRef.current;
    if (a?.path && a.path !== pathname) finish(a, false);
  }, [pathname, finish]);

  // 창 안내 (일정 등록 창 등) — 그 요소가 나타나면. 화면 안내가 떠 있으면 그건 본 것으로 하고 창 안내로 바꾼다
  useEffect(() => {
    if (disabled) return;
    const triggers = GUIDES.filter((g) => g.trigger && !seen.has(g.id) && allowed(g));
    if (triggers.length === 0) return;
    const iv = setInterval(() => {
      const g = triggers.find((x) => findTip(x.trigger));
      if (!g || activeRef.current?.id === g.id) return;
      if (activeRef.current) finish(activeRef.current, false);
      show(g);
    }, 700);
    return () => clearInterval(iv);
  }, [disabled, seen, allowed, finish, show]);

  // 가리킬 요소 위치 따라가기 (스크롤·창 크기·늦게 그려지는 것까지) — 창 안내는 창이 닫히면 끝
  const cur = active?.steps[step];
  useEffect(() => {
    if (!active || !cur) return;
    let first = true;
    const tick = () => {
      if (active.trigger && !findTip(active.trigger)) { finish(active, false); return; }
      const el = findTip(cur.tip);
      if (!el) {
        // 화면에 없으면 — 건너뛰어도 되는 단계는 다음으로(마지막이면 끝), 아니면 아래 가운데 카드로
        if (cur.optional) { if (step < active.steps.length - 1) setStep(step + 1); else finish(active, false); return; }
        setRect(null); return;
      }
      if (first) {
        first = false;
        const r0 = el.getBoundingClientRect();
        if (r0.top < 60 || r0.bottom > window.innerHeight - 40) el.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      const r = el.getBoundingClientRect();
      setRect((p) => (p && p.top === r.top && p.left === r.left && p.width === r.width && p.height === r.height ? p : { top: r.top, left: r.left, width: r.width, height: r.height }));
    };
    tick();
    const iv = setInterval(tick, 250);
    return () => clearInterval(iv);
  }, [active, cur, step, finish]);

  // Esc = 닫기
  useEffect(() => {
    if (!active) return;
    // 안내가 먼저 받는다 — 일정 등록 창 위 안내에서 Esc를 눌러도 창은 안 닫히게
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); e.preventDefault(); finish(active, false); } };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, finish]);

  if (!active || !cur) return null;
  const last = step >= active.steps.length - 1;
  const total = active.steps.length;

  // 카드 위치 — 가리킨 요소 아래(공간 없으면 위), 화면 밖으로 안 나가게. 가리킬 게 없으면 아래 가운데
  const W = Math.min(320, window.innerWidth - 24);
  let cardStyle: React.CSSProperties;
  if (rect) {
    const below = rect.top + rect.height + 12;
    const fitsBelow = below + 170 < window.innerHeight;
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - W - 12));
    cardStyle = fitsBelow ? { top: below, left, width: W } : { top: Math.max(12, rect.top - 12), left, width: W, transform: "translateY(-100%)" };
  } else {
    cardStyle = { bottom: 84, left: "50%", width: W, transform: "translateX(-50%)" };
  }

  return (
    <>
      {rect && <div className="pg-ring" aria-hidden style={{ top: rect.top - 5, left: rect.left - 5, width: rect.width + 10, height: rect.height + 10 }} />}
      <div className="pg-card" role="dialog" aria-label={cur.title} style={cardStyle}>
        <div className="pg-head">
          <b>{cur.title}</b>
          {total > 1 && <span className="pg-count">{step + 1}/{total}</span>}
        </div>
        <p>{cur.text}</p>
        <div className="pg-actions">
          <button type="button" className="pg-off" onClick={() => finish(active, true)}>안내 끄기</button>
          <span className="pg-spacer" />
          {step > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setStep(step - 1)}>이전</button>}
          {last
            ? <button type="button" className="btn btn-primary btn-sm" onClick={() => finish(active, false)}>알겠어요</button>
            : <button type="button" className="btn btn-primary btn-sm" onClick={() => setStep(step + 1)}>다음</button>}
        </div>
        <button type="button" className="pg-close" aria-label="안내 닫기" onClick={() => finish(active, false)}>✕</button>
      </div>
    </>
  );
}
