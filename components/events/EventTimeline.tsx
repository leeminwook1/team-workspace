"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";

// 행사 간트 — 행 = 행사(세부 행사는 들여쓰기), 열 = 날짜. 연간(월 단위)·3개월·1개월·2주(일 단위)로 확대.
//  · 옅은 막대: 준비 기간 / 진한 막대·★: 행사 기간·행사일 / ◆: 마일스톤(유형 색·회차·시간) / 빨간 세로선: 오늘
//  · 행사 기간이 겹치는 날은 머리줄이 빨갛게 — 같은 날 행사 두 개 이상 (예: 12/19)
//  · 상시·보류 프로젝트는 아래쪽에 따로
type Team = { id: string; name: string; color: string };
type Ms = { title: string; date: string; time: string; round: string; mtype: string; done: boolean };
type Row = {
  id: string; title: string; parentId: string | null; start: string | null; end: string | null; prep: string | null; prepAuto: boolean;
  teams: Team[]; done: number; total: number; closed: boolean; color: string; ongoing: boolean; onHold: boolean; milestones: Ms[];
};
type Zoom = "year" | "q" | "month" | "2w";

const KST = 9 * 3600_000;
const DAY = 86_400_000;
const kDay = (t: number) => { const k = new Date(t + KST); return Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - KST; };
const MT: Record<string, { label: string; color: string }> = {
  check: { label: "점검", color: "#f0466e" }, rehearsal: { label: "리허설", color: "#7c5cff" },
  meeting: { label: "회의", color: "#12b3a6" }, deadline: { label: "마감", color: "#e8951b" },
};
const DOW = "일월화수목금토";

/** 보기 범위 — 기준일(anchor)을 포함하는 연·분기·월·2주 */
function rangeOf(zoom: Zoom, anchor: number): [number, number] {
  const k = new Date(anchor + KST), y = k.getUTCFullYear(), m = k.getUTCMonth();
  if (zoom === "year") return [Date.UTC(y, 0, 1) - KST, Date.UTC(y + 1, 0, 1) - KST];
  if (zoom === "q") return [Date.UTC(y, m - 1, 1) - KST, Date.UTC(y, m + 2, 1) - KST]; // 지난달~다다음달
  if (zoom === "month") return [Date.UTC(y, m, 1) - KST, Date.UTC(y, m + 1, 1) - KST];
  const d0 = kDay(anchor), dow = (new Date(d0 + KST).getUTCDay() + 6) % 7;
  const s = d0 - dow * DAY;
  return [s, s + 14 * DAY]; // 이번 주 월요일부터 2주
}
function shift(zoom: Zoom, anchor: number, dir: 1 | -1) {
  const k = new Date(anchor + KST);
  if (zoom === "year") return Date.UTC(k.getUTCFullYear() + dir, k.getUTCMonth(), 1) - KST;
  if (zoom === "q") return Date.UTC(k.getUTCFullYear(), k.getUTCMonth() + 3 * dir, 1) - KST;
  if (zoom === "month") return Date.UTC(k.getUTCFullYear(), k.getUTCMonth() + dir, 1) - KST;
  return anchor + 14 * DAY * dir;
}

export default function EventTimeline({ teams }: { teams: Team[] }) {
  const [zoom, setZoom] = useState<Zoom>("q");
  const [anchor, setAnchor] = useState(() => Date.now());
  const [rows, setRows] = useState<Row[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [team, setTeam] = useState("");
  const [r0, r1] = rangeOf(zoom, anchor);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/events/timeline?from=${new Date(r0).toISOString()}&to=${new Date(r1).toISOString()}`);
      if (!res.ok) throw new Error();
      setRows((await res.json()).rows ?? []); setLoadErr(false);
    } catch { setLoadErr(true); }
  }, [r0, r1]);
  useEffect(() => { setRows(null); load(); }, [load]);
  useAutoRefresh(load, ["event"]);

  const pos = (t: number | string) => Math.min(1, Math.max(0, ((typeof t === "number" ? t : Date.parse(t)) - r0) / (r1 - r0)));
  const daily = zoom !== "year";
  const days = useMemo(() => {
    const out: number[] = [];
    for (let t = r0; t < r1; t += DAY) out.push(t);
    return out;
  }, [r0, r1]);
  // 머리줄 — 연간은 월, 그 외는 날짜(월 경계에 월 이름)
  const months = useMemo(() => {
    const out: { t: number; label: string }[] = [];
    const k = new Date(r0 + KST);
    for (let i = 0; ; i++) {
      const t = Date.UTC(k.getUTCFullYear(), k.getUTCMonth() + i, 1) - KST;
      if (t >= r1) break;
      out.push({ t: Math.max(t, r0), label: `${new Date(t + KST).getUTCMonth() + 1}월` });
    }
    return out;
  }, [r0, r1]);
  const now = Date.now();
  const todayPos = now >= r0 && now < r1 ? pos(now) : null;

  // 큰 행사 → 세부 행사 순, 상시·보류는 따로
  const { ordered, extra } = useMemo(() => {
    if (!rows) return { ordered: [], extra: [] as Row[] };
    const has = (r: Row) => !team || r.teams.some((t) => t.id === team);
    const kids = new Map<string, Row[]>();
    for (const r of rows) if (r.parentId) kids.set(r.parentId, [...(kids.get(r.parentId) ?? []), r]);
    // 큰 행사가 날짜 없는(상시·보류) 프로젝트면 날짜 있는 세부 행사를 맨 위 줄로 올려 보여 준다
    const byId = new Map(rows.map((r) => [r.id, r]));
    const tops = rows.filter((r) => r.start && (!r.parentId || !byId.get(r.parentId)?.start))
      .sort((a, b) => Date.parse(a.prep ?? a.start!) - Date.parse(b.prep ?? b.start!));
    const out: { row: Row; child: boolean }[] = [];
    for (const t of tops) {
      const ch = (kids.get(t.id) ?? []).filter((c) => c.start).sort((a, b) => Date.parse(a.start!) - Date.parse(b.start!));
      if (!has(t) && !ch.some(has)) continue;
      out.push({ row: t, child: false });
      for (const c of ch) if (has(c) || has(t)) out.push({ row: c, child: true });
    }
    return { ordered: out, extra: rows.filter((r) => !r.start && (r.ongoing || r.onHold) && has(r)) };
  }, [rows, team]);

  // 날짜 겹침 — 큰 행사들의 행사 기간이 겹치는 날 (종료·보류 제외)
  const overlap = useMemo(() => {
    const m = new Map<number, string[]>();
    for (const { row: r, child } of ordered) {
      if (child || r.closed || r.onHold || !r.start) continue;
      for (let t = kDay(Date.parse(r.start)); t <= kDay(Date.parse(r.end ?? r.start)); t += DAY) m.set(t, [...(m.get(t) ?? []), r.title]);
    }
    return new Map(Array.from(m.entries()).filter(([, v]) => v.length >= 2));
  }, [ordered]);

  const fmt = (iso: string) => { const k = new Date(Date.parse(iso) + KST); return `${k.getUTCMonth() + 1}/${k.getUTCDate()}`; };
  const rangeLabel = (() => {
    const a = new Date(r0 + KST), b = new Date(r1 - 1 + KST);
    if (zoom === "year") return `${a.getUTCFullYear()}년`;
    if (zoom === "month") return `${a.getUTCFullYear()}년 ${a.getUTCMonth() + 1}월`;
    return `${a.getUTCMonth() + 1}/${a.getUTCDate()} ~ ${b.getUTCMonth() + 1}/${b.getUTCDate()}`;
  })();
  const minW = zoom === "2w" ? 14 * 56 : zoom === "month" ? days.length * 34 : zoom === "q" ? days.length * 13 : 0;

  return (
    <div className="tl">
      <div className="tl-bar">
        <div className="seg" role="tablist" aria-label="보기 범위">
          {([["year", "연간"], ["q", "3개월"], ["month", "1개월"], ["2w", "2주"]] as [Zoom, string][]).map(([z, l]) => (
            <button key={z} className={zoom === z ? "on" : ""} onClick={() => setZoom(z)}>{l}</button>
          ))}
        </div>
        <div className="seg">
          <button onClick={() => setAnchor(shift(zoom, anchor, -1))} aria-label="이전">‹</button>
          <button className="on" onClick={() => setAnchor(Date.now())} title="오늘로">{rangeLabel}</button>
          <button onClick={() => setAnchor(shift(zoom, anchor, 1))} aria-label="다음">›</button>
        </div>
        {teams.length > 1 && (
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="과">
            <option value="">모든 과</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
        <span className="tl-legend"><i className="tl-lg-prep" />준비 <i className="tl-lg-ev" />프로젝트 <b className="tl-lg-ms">◆</b>마일스톤 <i className="tl-lg-today" />오늘{overlap.size > 0 && <><i className="tl-lg-over" />날짜 겹침</>}</span>
      </div>

      {overlap.size > 0 && (
        <p className="tl-over-note">⚠ 행사 날짜가 겹치는 날: {Array.from(overlap.entries()).slice(0, 6).map(([t, v]) => `${fmt(new Date(t).toISOString())} (${v.join(", ")})`).join(" · ")}</p>
      )}

      {loadErr ? <LoadError onRetry={load} /> : !rows ? <p className="muted-note">불러오는 중…</p> : (
        <div className="tl-scroll">
          <div className="tl-grid" style={minW ? { minWidth: minW + 220 } : undefined}>
            <div className="tl-head tl-name">프로젝트</div>
            <div className={`tl-head tl-track${daily ? " daily" : ""}`}>
              {months.map((m, i) => (
                <span key={m.t} className="tl-month" style={{ left: `${pos(m.t) * 100}%`, width: `${((months[i + 1] ? pos(months[i + 1].t) : 1) - pos(m.t)) * 100}%` }}>{m.label}</span>
              ))}
              {daily && days.map((t) => {
                const k = new Date(t + KST), wd = k.getUTCDay(), over = overlap.get(t);
                return (
                  <span key={t} className={`tl-day${wd === 0 ? " sun" : wd === 6 ? " sat" : ""}${over ? " over" : ""}${kDay(now) === t ? " today" : ""}`}
                    style={{ left: `${pos(t) * 100}%`, width: `${(DAY / (r1 - r0)) * 100}%` }} title={over ? `겹침: ${over.join(", ")}` : undefined}>
                    {zoom === "q" ? (k.getUTCDate() % 5 === 1 || k.getUTCDate() === 1 ? k.getUTCDate() : "") : <>{k.getUTCDate()}{zoom === "2w" && <em>{DOW[wd]}</em>}</>}
                  </span>
                );
              })}
            </div>

            {ordered.length === 0 && extra.length === 0 && <p className="muted-note tl-empty">이 기간에 날짜가 정해진 프로젝트가 없어요.</p>}

            {ordered.map(({ row: r, child }) => {
              const s = pos(r.start!), e = pos(Date.parse(r.end ?? r.start!) + DAY);
              const p = r.prep ? pos(r.prep) : null;
              const oneDay = fmt(r.start!) === fmt(r.end ?? r.start!);
              const color = r.color || r.teams[0]?.color || "var(--primary)";
              const tip = `${r.title}\n${r.prep ? `준비 ${fmt(r.prep)}${r.prepAuto ? "(할 일 마감)" : ""} → ` : ""}프로젝트 ${fmt(r.start!)}${oneDay ? "" : `~${fmt(r.end!)}`}${r.teams.length ? `\n${r.teams.map((t) => t.name).join("·")}` : ""}${r.total ? `\n할 일 ${r.done}/${r.total}` : ""}`;
              return (
                <Link key={r.id} href={`/events/${r.id}`} className={`tl-row${child ? " child" : ""}${r.closed ? " closed" : ""}${r.onHold ? " held" : ""}`} title={tip}>
                  <span className="tl-name">
                    <span className="tl-dots">{r.color ? <i style={{ background: r.color }} /> : r.teams.slice(0, 4).map((t) => <i key={t.id} style={{ background: t.color }} />)}</span>
                    <span className="tl-title">{child ? "└ " : ""}{r.onHold ? "⏸ " : ""}{r.title}</span>
                    <span className="tl-date">{fmt(r.start!)}{oneDay ? "" : `~${fmt(r.end!)}`}</span>
                  </span>
                  <span className="tl-track">
                    {months.map((m) => <i key={m.t} className="tl-vline" style={{ left: `${pos(m.t) * 100}%` }} />)}
                    {daily && Array.from(overlap.keys()).filter((t) => t >= r0 && t < r1).map((t) => <i key={t} className="tl-overband" style={{ left: `${pos(t) * 100}%`, width: `${(DAY / (r1 - r0)) * 100}%` }} />)}
                    {p != null && p < s && <span className="tl-prep" style={{ left: `${p * 100}%`, width: `${(s - p) * 100}%`, background: color }} />}
                    {oneDay
                      ? <span className="tl-dot star" style={{ left: `${(s + (daily ? DAY / (r1 - r0) / 2 : 0)) * 100}%`, color }}>★</span>
                      : <span className="tl-ev" style={{ left: `${s * 100}%`, width: `${Math.max(e - s, 0.004) * 100}%`, background: color }} />}
                    {r.milestones.filter((m) => { const t = Date.parse(m.date); return t >= r0 && t < r1; }).map((m, i) => {
                      const c = MT[m.mtype]?.color ?? "#7c5cff";
                      return (
                        <span key={i} className={`tl-ms${m.done ? " done" : ""}`} style={{ left: `${(pos(kDay(Date.parse(m.date))) + (daily ? DAY / (r1 - r0) / 2 : 0)) * 100}%`, color: c }}
                          title={`◆ ${m.round ? `${m.round} ` : ""}${m.title}${MT[m.mtype] ? ` [${MT[m.mtype].label}]` : ""}\n${fmt(m.date)}${m.time ? ` ${m.time}` : ""}${m.done ? " · 완료" : ""}`}>
                          {m.mtype === "check" ? "●" : "◆"}{zoom === "2w" && <em>{m.round}{m.title.slice(0, 6)}</em>}
                        </span>
                      );
                    })}
                    {todayPos != null && <i className="tl-today" style={{ left: `${todayPos * 100}%` }} />}
                  </span>
                </Link>
              );
            })}

            {extra.length > 0 && <div className="tl-section">상시 · 보류 프로젝트</div>}
            {extra.map((r) => (
              <Link key={r.id} href={`/events/${r.id}`} className={`tl-row${r.onHold ? " held" : ""}`} title={r.title}>
                <span className="tl-name">
                  <span className="tl-dots"><i style={{ background: r.color || r.teams[0]?.color || "var(--primary)" }} /></span>
                  <span className="tl-title">{r.onHold ? "⏸ " : "∞ "}{r.title}</span>
                  <span className="tl-date">{r.onHold ? "보류" : "상시"}</span>
                </span>
                <span className="tl-track">
                  <span className={`tl-always${r.onHold ? " held" : ""}`} style={{ background: r.color || r.teams[0]?.color || "var(--primary)" }} />
                  {r.milestones.filter((m) => { const t = Date.parse(m.date); return t >= r0 && t < r1; }).map((m, i) => (
                    <span key={i} className={`tl-ms${m.done ? " done" : ""}`} style={{ left: `${pos(kDay(Date.parse(m.date))) * 100}%`, color: MT[m.mtype]?.color ?? "#7c5cff" }} title={`${m.title} ${fmt(m.date)} ${m.time}`}>◆</span>
                  ))}
                  {todayPos != null && <i className="tl-today" style={{ left: `${todayPos * 100}%` }} />}
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}
      <p className="tl-note">프로젝트를 누르면 열려요. 막대에 마우스를 올리면 준비·행사 기간이, ◆에 올리면 마일스톤(회차·시간·유형)이 보여요. ● = 점검.</p>
    </div>
  );
}
