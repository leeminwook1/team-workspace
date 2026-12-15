"use client";

import { useState } from "react";

// 후보 날짜 고르기 — 달력에서 날짜를 누르면 바로 들어가고, 다시 누르면 빠진다 (여러 날 한 번에)
const WD = ["일", "월", "화", "수", "목", "금", "토"];
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export default function DayPicker({ selected, onToggle, full }: { selected: string[]; onToggle: (day: string) => void; full?: boolean }) {
  const today = ymd(new Date());
  const [month, setMonth] = useState(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1); });
  const y = month.getFullYear(), m = month.getMonth();
  const offset = new Date(y, m, 1).getDay();
  const weeks = Math.ceil((offset + new Date(y, m + 1, 0).getDate()) / 7);
  const cells = Array.from({ length: weeks * 7 }, (_, i) => new Date(y, m, i - offset + 1));
  const thisMonth = new Date(); thisMonth.setDate(1); thisMonth.setHours(0, 0, 0, 0);
  const sel = new Set(selected);

  return (
    <div className="dp-pick">
      <div className="dp-pick-head">
        <button type="button" className="dp-pick-nav" aria-label="이전 달" disabled={month <= thisMonth} onClick={() => setMonth(new Date(y, m - 1, 1))}>‹</button>
        <b>{y}년 {m + 1}월</b>
        <button type="button" className="dp-pick-nav" aria-label="다음 달" onClick={() => setMonth(new Date(y, m + 1, 1))}>›</button>
      </div>
      <div className="dp-pick-grid" role="group" aria-label="후보 날짜 고르기">
        {WD.map((w, i) => <span key={w} className={`dp-pick-wd${i === 0 ? " sun" : i === 6 ? " sat" : ""}`}>{w}</span>)}
        {cells.map((d) => {
          const k = ymd(d);
          const past = k < today;
          const on = sel.has(k);
          const out = d.getMonth() !== m;
          return (
            <button
              type="button" key={k}
              className={`dp-pick-day${on ? " on" : ""}${out ? " out" : ""}${k === today ? " today" : ""}${d.getDay() === 0 ? " sun" : d.getDay() === 6 ? " sat" : ""}`}
              disabled={past || (!on && !!full)} aria-pressed={on}
              aria-label={`${d.getMonth() + 1}월 ${d.getDate()}일 ${WD[d.getDay()]}요일${on ? " (후보)" : ""}`}
              onClick={() => onToggle(k)}
            >{d.getDate()}</button>
          );
        })}
      </div>
    </div>
  );
}
