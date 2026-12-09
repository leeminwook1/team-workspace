"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";

// 연간 행사 흐름 — 1~12월 간트차트. 한 줄 = 행사 하나 (세부 행사는 큰 행사 아래 들여쓰기)
//  · 옅은 막대: 준비 기간 (준비 시작일, 없으면 가장 이른 할 일 마감부터)
//  · 진한 막대/점: 행사 기간 (하루 행사는 점)
//  · 세로 선: 오늘
type Team = { id: string; name: string; color: string };
type Row = { id: string; title: string; parentId: string | null; start: string; end: string; prep: string | null; prepAuto: boolean; teams: Team[]; done: number; total: number; closed: boolean };

const MONTHS = Array.from({ length: 12 }, (_, i) => `${i + 1}월`);
const kstYear = () => new Date(Date.now() + 9 * 3600_000).getUTCFullYear();

export default function EventTimeline({ teams }: { teams: Team[] }) {
  const [year, setYear] = useState(kstYear());
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [team, setTeam] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/events/timeline?year=${year}`);
      if (!res.ok) throw new Error();
      setRows((await res.json()).rows ?? []); setLoadErr(false);
    } catch { setLoadErr(true); }
  }, [year]);
  useEffect(() => { setRows(null); load(); }, [load]);
  useAutoRefresh(load, ["event"]);

  // 연도 안의 위치(0~1) — 한국 시간 기준
  const y0 = Date.parse(`${year}-01-01T00:00:00+09:00`), y1 = Date.parse(`${year + 1}-01-01T00:00:00+09:00`);
  const pos = (iso: string | number) => Math.min(1, Math.max(0, ((typeof iso === "number" ? iso : Date.parse(iso)) - y0) / (y1 - y0)));
  const monthStarts = Array.from({ length: 12 }, (_, m) => pos(Date.parse(`${year}-${String(m + 1).padStart(2, "0")}-01T00:00:00+09:00`)));
  const now = Date.now();
  const todayPos = now >= y0 && now < y1 ? pos(now) : null;

  // 큰 행사 → 그 아래 세부 행사 순서로. 과 필터는 행사 또는 세부 행사 중 하나라도 그 과가 합류했으면 보인다
  const ordered = useMemo(() => {
    if (!rows) return [];
    const has = (r: Row) => !team || r.teams.some((t) => t.id === team);
    const kids = new Map<string, Row[]>();
    for (const r of rows) if (r.parentId) kids.set(r.parentId, [...(kids.get(r.parentId) ?? []), r]);
    const tops = rows.filter((r) => !r.parentId || !rows.some((p) => p.id === r.parentId)).sort((a, b) => Date.parse(a.prep ?? a.start) - Date.parse(b.prep ?? b.start));
    const out: { row: Row; child: boolean }[] = [];
    for (const t of tops) {
      const ch = (kids.get(t.id) ?? []).sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
      if (!has(t) && !ch.some(has)) continue;
      out.push({ row: t, child: false });
      for (const c of ch) if (has(c) || has(t)) out.push({ row: c, child: true });
    }
    return out;
  }, [rows, team]);

  // 월별 행사 수 (행사일 기준, 세부 행사 제외)
  const perMonth = useMemo(() => {
    const n = Array(12).fill(0);
    for (const { row, child } of ordered) {
      if (child) continue;
      const k = new Date(Date.parse(row.start) + 9 * 3600_000);
      if (k.getUTCFullYear() === year) n[k.getUTCMonth()]++;
    }
    return n;
  }, [ordered, year]);
  const fmt = (iso: string) => { const k = new Date(Date.parse(iso) + 9 * 3600_000); return `${k.getUTCMonth() + 1}/${k.getUTCDate()}`; };

  return (
    <div className="tl">
      <div className="tl-bar">
        <div className="seg">
          <button onClick={() => setYear(year - 1)} aria-label="이전 해">‹</button>
          <button className="on">{year}년</button>
          <button onClick={() => setYear(year + 1)} aria-label="다음 해">›</button>
        </div>
        {teams.length > 1 && (
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="과">
            <option value="">모든 과</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <span className="tl-legend"><i className="tl-lg-prep" />준비 <i className="tl-lg-ev" />행사 <i className="tl-lg-today" />오늘</span>
      </div>

      {loadErr ? <LoadError onRetry={load} /> : !rows ? <p className="muted-note">불러오는 중…</p> : (
        <div className="tl-scroll">
          <div className="tl-grid">
            {/* 머리줄 — 월 + 행사 수 */}
            <div className="tl-head tl-name">행사</div>
            <div className="tl-head tl-track">
              {MONTHS.map((m, i) => (
                <span key={m} className="tl-month" style={{ left: `${monthStarts[i] * 100}%`, width: `${((monthStarts[i + 1] ?? 1) - monthStarts[i]) * 100}%` }}>
                  {m}{perMonth[i] > 0 && <em>{perMonth[i]}</em>}
                </span>
              ))}
            </div>

            {ordered.length === 0 && <p className="muted-note tl-empty">{year}년에 날짜가 정해진 행사가 없어요. 행사에 행사일을 넣으면 여기 나타나요.</p>}

            {ordered.map(({ row: r, child }) => {
              const s = pos(r.start), e = pos(Date.parse(r.end) + 86400_000); // 끝날 하루 전체
              const p = r.prep ? pos(r.prep) : null;
              const oneDay = fmt(r.start) === fmt(r.end);
              const color = r.teams[0]?.color ?? "var(--primary)";
              const tip = `${r.title}\n${r.prep ? `준비 ${fmt(r.prep)}${r.prepAuto ? "(할 일 마감)" : ""} → ` : ""}행사 ${fmt(r.start)}${oneDay ? "" : `~${fmt(r.end)}`}${r.teams.length ? `\n${r.teams.map((t) => t.name).join("·")}` : ""}${r.total ? `\n할 일 ${r.done}/${r.total}` : ""}`;
              return (
                <Link key={r.id} href={`/events/${r.id}`} className={`tl-row${child ? " child" : ""}${r.closed ? " closed" : ""}`} title={tip}>
                  <span className="tl-name">
                    <span className="tl-dots">{r.teams.slice(0, 4).map((t) => <i key={t.id} style={{ background: t.color }} />)}</span>
                    <span className="tl-title">{child ? "└ " : ""}{r.title}</span>
                    <span className="tl-date">{fmt(r.start)}{oneDay ? "" : `~${fmt(r.end)}`}</span>
                  </span>
                  <span className="tl-track">
                    {monthStarts.map((m, i) => <i key={i} className="tl-vline" style={{ left: `${m * 100}%` }} />)}
                    {p != null && p < s && <span className="tl-prep" style={{ left: `${p * 100}%`, width: `${(s - p) * 100}%`, background: color }} />}
                    {oneDay
                      ? <span className="tl-dot" style={{ left: `${s * 100}%`, background: color }} />
                      : <span className="tl-ev" style={{ left: `${s * 100}%`, width: `${Math.max(e - s, 0.004) * 100}%`, background: color }} />}
                    {todayPos != null && <i className="tl-today" style={{ left: `${todayPos * 100}%` }} />}
                  </span>
                </Link>
              );
            })}
          </div>
        </div>
      )}
      <p className="tl-note">행사를 누르면 열려요. 준비 막대는 행사의 ‘준비 시작’ 날짜(없으면 가장 이른 할 일 마감)부터 그려요.</p>
    </div>
  );
}
