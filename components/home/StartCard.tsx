"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export type StartItem = { key: string; label: string; desc: string; href: string; done: boolean };

/** 홈 — 시작하기 체크리스트 (처음 쓰는 과장·과원). 한 번 보여 주면 그걸로 끝 — 다음 접속부터는 안 뜬다 (도움말의 "화면 안내 처음부터 다시 보기"로 다시) */
export default function StartCard({ title, items }: { title: string; items: StartItem[] }) {
  const [hidden, setHidden] = useState(false);
  const done = items.filter((i) => i.done).length;
  // 보여 준 순간 닫은 것으로 저장 — 이번 화면에서는 그대로 보이고, 다음부터는 안 뜬다
  useEffect(() => {
    if (done === items.length) return;
    fetch("/api/me/guide", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startDone: true }) }).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (hidden || done === items.length) return null;
  const close = () => {
    setHidden(true);
    fetch("/api/me/guide", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ startDone: true }) }).catch(() => {});
  };
  return (
    <section className="start-card" data-tip="start-card" aria-label={title}>
      <div className="start-head">
        <b>🚀 {title}</b>
        <span className="start-bar" aria-hidden><span style={{ width: `${Math.round((done / items.length) * 100)}%` }} /></span>
        <span className="start-n">{done}/{items.length}</span>
      </div>
      <p className="start-sub">하나씩 눌러서 해 보세요. 한 것은 저절로 체크돼요.</p>
      <ul className="start-list">
        {items.map((it) => (
          <li key={it.key}>
            <Link href={it.href} className={`start-item${it.done ? " done" : ""}`}>
              <span className="start-check" aria-hidden>{it.done ? "✓" : ""}</span>
              <span><span className="start-label">{it.label}</span><span className="start-desc">{it.desc}</span></span>
              {!it.done && <span className="start-go">하러 가기 →</span>}
            </Link>
          </li>
        ))}
      </ul>
      <button type="button" className="start-close" onClick={close}>닫기 ✕</button>
    </section>
  );
}
