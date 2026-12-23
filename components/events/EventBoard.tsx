"use client";
import "./eventBoard.css";

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { openBackClose } from "@/components/backClose";
import { EVENT_STAGES, EVENT_TEMPLATES, isEventType } from "@/lib/eventTemplates";

// 행사 한눈에 보기 — 모든 행사를 큰 판(캔버스)에 펼친다. 끌어서 옮기고, 휠·두 손가락으로 확대·축소.
//  · 멀리서: 행사마다 제목·D-day·진행률만 크게  · 가까이서: 마일스톤·과별 할 일·포지션·식순까지
//  · 위치·배율은 React 상태가 아니라 ref에 두고 style만 바꾼다 (움직일 때마다 전체를 다시 그리지 않게)

type Who = { id: string; name: string };
type Ev = {
  id: string; title: string; type: string; stage: string; color: string; ongoing: boolean; onHold: boolean; parentId: string | null;
  teams: { id: string; name: string; color: string }[]; eventDate: string | null; endDate: string | null; location: string; meetTime: string; meetPlace: string; manager: string;
  itemsTotal: number; itemsDone: number; doneBy: Record<string, number>;
  items: { id: string; title: string; status: string; teamId: string; who: Who | null; due: string | null }[];
  milestones: { id: string; title: string; done: boolean; date: string | null; who: Who[] }[];
  positions: { id: string; name: string; who: Who[] }[];
  program: { id: string; time: string; title: string; must: boolean }[];
  docs: number; files: number;
};

const MIN = 0.08, MAX = 2, FAR = 0.42; // FAR보다 작으면 '멀리서' 모습
const PER_TEAM = 7, PER_PROGRAM = 10;
const STATUS: Record<string, string> = { doing: "진행중", hold: "보류", review: "점검 대기" };
const ymd = (d: string | number | Date) => new Date(new Date(d).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
const md = (d: string | null) => (d ? new Date(d).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short" }) : "");
const gap = (d: string) => Math.round((Date.parse(ymd(d)) - Date.parse(ymd(Date.now()))) / 86_400_000);
const dday = (d: string | null) => { if (!d) return ""; const n = gap(d); return n === 0 ? "D-DAY" : n > 0 ? `D-${n}` : `D+${-n}`; };
const late = (d: string | null) => !!d && gap(d) < 0;
const lateCount = (e: Ev) => e.items.filter((i) => late(i.due)).length + e.milestones.filter((m) => !m.done && late(m.date)).length;

const Frame = memo(function Frame({ ev, kids, meId, onFocus }: { ev: Ev; kids: Ev[]; meId: string; onFocus: (id: string) => void }) {
  const pct = ev.itemsTotal ? Math.round((ev.itemsDone / ev.itemsTotal) * 100) : 0;
  const lates = lateCount(ev);
  const stage = EVENT_STAGES.findIndex((s) => s.key === ev.stage);
  const name = `${isEventType(ev.type) ? `${EVENT_TEMPLATES[ev.type].emoji} ` : ""}${ev.title}`;
  const color = ev.color || ev.teams[0]?.color || "#8b95a1";
  // 할 일은 과마다 한 줄 — 늦은 것, 마감 빠른 것 먼저
  const teamIds = Array.from(new Set([...ev.items.map((i) => i.teamId), ...Object.keys(ev.doneBy)]));
  const cols = teamIds.map((t) => ({
    team: ev.teams.find((x) => x.id === t) ?? { id: t, name: "기타", color: "#8b95a1" },
    list: ev.items.filter((i) => i.teamId === t).sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9")),
    done: ev.doneBy[t] ?? 0,
  }));
  const next = ev.milestones.find((m) => !m.done);
  return (
    <article className={`eb-frame${ev.onHold ? " held" : ""}`} data-ev={ev.id} style={{ ["--ec" as string]: color }} onClick={(e) => { if (!(e.target as HTMLElement).closest("a")) onFocus(ev.id); }}>
      {/* 멀리서 */}
      <button type="button" className="eb-far" aria-label={`${ev.title} 확대`}>
        <b>{name}</b>
        <span>{[ev.eventDate ? dday(ev.eventDate) : ev.ongoing ? "상시" : "날짜 미정", ev.itemsTotal ? `${pct}%` : ""].filter(Boolean).join(" · ")}</span>
        {lates > 0 && <em>늦음 {lates}</em>}
        <i aria-hidden><i style={{ width: `${pct}%` }} /></i>
      </button>

      {/* 가까이서 */}
      <div className="eb-near">
        <header>
          <div className="eb-h">
            <h2>{name}</h2>
            {ev.eventDate && <span className={`eb-dday${Math.abs(gap(ev.eventDate)) <= 3 ? " hot" : ""}`}>{dday(ev.eventDate)}</span>}
            <Link href={`/events/${ev.id}`} className="btn btn-line btn-sm" draggable={false}>열기</Link>
          </div>
          <p>{[ev.eventDate ? `${md(ev.eventDate)}${ev.endDate ? ` ~ ${md(ev.endDate)}` : ""}` : ev.ongoing ? "상시 프로젝트" : "날짜 미정", ev.location, (ev.meetTime || ev.meetPlace) && `집합 ${[ev.meetTime, ev.meetPlace].filter(Boolean).join(" ")}`, ev.manager && `총괄 ${ev.manager}`].filter(Boolean).join(" · ")}</p>
          <div className="eb-teams">{ev.teams.map((t) => <span key={t.id}><i style={{ background: t.color }} />{t.name}</span>)}{ev.onHold && <span>보류</span>}</div>
          <ol className="eb-stage">{EVENT_STAGES.map((s, i) => <li key={s.key} className={i < stage ? "past" : i === stage ? "now" : ""}>{s.label}</li>)}</ol>
          <div className="eb-prog"><i><i style={{ width: `${pct}%` }} /></i><span>할 일 {ev.itemsDone}/{ev.itemsTotal}{lates > 0 && <em> · 늦음 {lates}</em>}</span></div>
        </header>

        {ev.milestones.length > 0 && (
          <section>
            <h3>마일스톤</h3>
            <ol className="eb-ms">
              {ev.milestones.map((m) => (
                <li key={m.id} className={`${m.done ? "done" : late(m.date) ? "late" : m === next ? "next" : ""}${m.who.some((w) => w.id === meId) ? " me" : ""}`}>
                  <b>{m.done ? "✓ " : ""}{m.title}</b><small>{[md(m.date), m.who.map((w) => w.name).join(", ")].filter(Boolean).join(" · ")}</small>
                </li>
              ))}
            </ol>
          </section>
        )}
        {cols.length > 0 && (
          <section>
            <h3>과별 할 일</h3>
            <div className="eb-cols">
              {cols.map((c) => (
                <div key={c.team.id} style={{ ["--tc" as string]: c.team.color }}>
                  <h4><i />{c.team.name}<span>{c.done}/{c.done + c.list.length}</span></h4>
                  {c.list.slice(0, PER_TEAM).map((i) => (
                    <div key={i.id} className={`eb-note${late(i.due) ? " late" : ""}${i.who?.id === meId ? " me" : ""}`}>
                      <b>{i.title}</b>
                      <small>{[i.who?.name ?? "담당 없음", i.due && `${md(i.due)}까지`, STATUS[i.status]].filter(Boolean).join(" · ")}</small>
                    </div>
                  ))}
                  {c.list.length > PER_TEAM && <Link href={`/events/${ev.id}`} className="eb-more" draggable={false}>외 {c.list.length - PER_TEAM}개 더 보기</Link>}
                  {c.list.length === 0 && <p className="eb-ok">✓ 모두 끝</p>}
                </div>
              ))}
            </div>
          </section>
        )}
        {(ev.positions.length > 0 || ev.program.length > 0) && (
          <div className="eb-two">
            {ev.positions.length > 0 && (
              <section>
                <h3>포지션</h3>
                <ul className="eb-pos">{ev.positions.map((p) => <li key={p.id} className={p.who.some((w) => w.id === meId) ? "me" : ""}><b>{p.name}</b><span className={p.who.length ? "" : "none"}>{p.who.map((w) => w.name).join(", ") || "비어 있음"}</span></li>)}</ul>
              </section>
            )}
            {ev.program.length > 0 && (
              <section>
                <h3>식순</h3>
                <ul className="eb-pos">{ev.program.slice(0, PER_PROGRAM).map((p) => <li key={p.id}><b>{p.time || "–"}</b><span>{p.must ? "⭐ " : ""}{p.title}</span></li>)}</ul>
                {ev.program.length > PER_PROGRAM && <Link href={`/events/${ev.id}`} className="eb-more" draggable={false}>외 {ev.program.length - PER_PROGRAM}개 더 보기</Link>}
              </section>
            )}
          </div>
        )}
        {kids.length > 0 && (
          <section>
            <h3>세부 행사</h3>
            <div className="eb-kids">{kids.map((k) => <Link key={k.id} href={`/events/${k.id}`} draggable={false}><b>{k.title}</b><small>{[k.eventDate ? `${md(k.eventDate)} ${dday(k.eventDate)}` : "날짜 미정", k.itemsTotal ? `할 일 ${k.itemsDone}/${k.itemsTotal}` : ""].filter(Boolean).join(" · ")}</small></Link>)}</div>
          </section>
        )}
        {ev.docs + ev.files > 0 && <p className="eb-files">{[ev.docs && `문서 ${ev.docs}`, ev.files && `자료 ${ev.files}`].filter(Boolean).join(" · ")}</p>}
        {ev.itemsTotal === 0 && ev.milestones.length === 0 && ev.positions.length === 0 && ev.program.length === 0 && <p className="eb-ok">아직 적힌 내용이 없어요.</p>}
      </div>
    </article>
  );
});

export default function EventBoard({ meId, myTeam, focus }: { meId: string; myTeam: string; focus: string }) {
  const [events, setEvents] = useState<Ev[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [team, setTeam] = useState("");
  const [mine, setMine] = useState(false);
  const [full, setFull] = useState(false);
  const [pct, setPct] = useState(100);
  const box = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null);
  const view = useRef({ x: 0, y: 0, z: 1 });
  const shownZ = useRef(0.0001), still = useRef<ReturnType<typeof setTimeout> | null>(null);
  const placed = useRef(false); // 처음 자리 잡기를 했나
  const fitted = useRef(true); // 전체 보기 상태 — 창 크기가 바뀌면 다시 맞춘다

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/events/board");
      if (!res.ok) throw new Error();
      setEvents((await res.json()).events ?? []);
      setLoadErr(false);
    } catch { setLoadErr(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["event"]);

  /* ── 놓기 — 달마다 한 줄(세로), 왼쪽에서 오른쪽으로 ── */
  const teams = useMemo(() => Array.from(new Map((events ?? []).flatMap((e) => e.teams).map((t) => [t.id, t])).values()).sort((a, b) => a.name.localeCompare(b.name, "ko")), [events]);
  const { columns, kidsOf } = useMemo(() => {
    const all = events ?? [], ids = new Set(all.map((e) => e.id));
    const kids = new Map<string, Ev[]>();
    for (const e of all) if (e.parentId && ids.has(e.parentId)) kids.set(e.parentId, [...(kids.get(e.parentId) ?? []), e]);
    const has = (e: Ev) => !team || e.teams.some((t) => t.id === team);
    const top = all.filter((e) => !(e.parentId && ids.has(e.parentId)) && (has(e) || (kids.get(e.id) ?? []).some(has)));
    const thisYear = ymd(Date.now()).slice(0, 4);
    const map = new Map<string, { key: string; label: string; list: Ev[] }>();
    for (const e of top) {
      const d = e.eventDate ? ymd(e.eventDate) : "";
      const past = !!d && gap(e.endDate ?? e.eventDate!) < 0;
      const [key, label] = e.onHold ? ["9z", "보류"] : !d ? (e.ongoing ? ["9b", "상시"] : ["9a", "날짜 미정"]) : past ? ["0", "지난 행사"] : [d.slice(0, 7), `${d.slice(0, 4) === thisYear ? "" : `${d.slice(0, 4)}년 `}${Number(d.slice(5, 7))}월`];
      if (!map.has(key)) map.set(key, { key, label, list: [] });
      map.get(key)!.list.push(e);
    }
    return { columns: Array.from(map.values()).sort((a, b) => a.key.localeCompare(b.key)), kidsOf: kids };
  }, [events, team]);
  const NONE = useMemo<Ev[]>(() => [], []);

  /* ── 움직이기 ── */
  const paint = useCallback((smooth = false) => {
    const w = world.current; if (!w) return;
    const { x, y, z } = view.current;
    w.classList.toggle("eb-smooth", smooth);
    w.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
    // 글자 크기 기준(--z)은 배율이 두 배쯤 달라졌을 때나 멈춘 뒤에만 — 조금씩 바뀔 때마다 모든 글자를 다시 재면 느리다
    if (Math.abs(Math.log(z / shownZ.current)) > 0.7 || fitted.current) { shownZ.current = z; w.style.setProperty("--z", z.toFixed(3)); }
    // 움직이는 동안은 판을 그림 한 장처럼 다루고, 멈추면 또렷하게 다시 그린다
    w.style.willChange = "transform";
    if (still.current) clearTimeout(still.current);
    still.current = setTimeout(() => { w.style.willChange = ""; if (shownZ.current !== view.current.z) { shownZ.current = view.current.z; w.style.setProperty("--z", view.current.z.toFixed(3)); } }, 320);
    w.classList.toggle("far", z < FAR);
    setPct(Math.round(z * 100));
  }, []);
  const zoomAt = useCallback((z: number, cx?: number, cy?: number, smooth = false) => {
    const b = box.current; if (!b) return;
    const v = view.current, nz = Math.min(MAX, Math.max(MIN, z));
    const px = cx ?? b.clientWidth / 2, py = cy ?? b.clientHeight / 2;
    view.current = { x: px - ((px - v.x) / v.z) * nz, y: py - ((py - v.y) / v.z) * nz, z: nz };
    fitted.current = false;
    paint(smooth);
  }, [paint]);
  const fit = useCallback((smooth = true) => {
    const b = box.current, w = world.current; if (!b || !w || !w.offsetWidth) return;
    const z = Math.min(1, Math.max(MIN, Math.min((b.clientWidth - 24) / w.offsetWidth, (b.clientHeight - 24) / w.offsetHeight)));
    view.current = { z, x: (b.clientWidth - w.offsetWidth * z) / 2, y: 12 };
    fitted.current = true;
    paint(smooth);
  }, [paint]);
  const focusOn = useCallback((id: string, smooth = true) => {
    const b = box.current, f = world.current?.querySelector<HTMLElement>(`[data-ev="${id}"]`); if (!b || !f) return false;
    // 폭에 맞추되, 휴대폰에서도 글씨가 읽히는 배율 아래로는 내려가지 않는다
    const z = Math.min(1.1, Math.max(0.55, (b.clientWidth - 24) / f.offsetWidth));
    view.current = { z, x: Math.max(12, (b.clientWidth - f.offsetWidth * z) / 2) - f.offsetLeft * z, y: 16 - f.offsetTop * z };
    fitted.current = false;
    paint(smooth);
    return true;
  }, [paint]);
  // 글씨를 읽기 어려운 배율에서만 — 이미 가까우면 눌러도 화면이 튀지 않게
  const onFocus = useCallback((id: string) => { if (view.current.z < 0.5) focusOn(id); }, [focusOn]);

  useEffect(() => {
    if (!events || placed.current || !world.current) return;
    placed.current = true;
    if (!(focus && focusOn(focus, false))) fit(false);
  }, [events, focus, fit, focusOn]);
  useEffect(() => { if (placed.current) fit(); }, [team, fit]);
  useEffect(() => {
    const b = box.current; if (!b) return;
    const ro = new ResizeObserver(() => { if (placed.current && fitted.current) fit(false); });
    ro.observe(b);
    return () => ro.disconnect();
  }, [events, fit]);
  useEffect(() => { // 크게 보기 — 뒤로 가기·ESC로 나온다
    if (!full) return;
    const back = openBackClose(() => setFull(false));
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && back.isTop()) setFull(false); };
    window.addEventListener("keydown", key);
    return () => { window.removeEventListener("keydown", key); back.release(); };
  }, [full]);

  // 끌기·두 손가락·휠
  useEffect(() => {
    const b = box.current; if (!b) return;
    const pts = new Map<number, { x: number; y: number }>();
    let moved = false, start = { x: 0, y: 0 };
    const at = (e: PointerEvent | WheelEvent) => { const r = b.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button > 1) return;
      if (e.isPrimary) pts.clear(); // 뗀 신호를 놓친 손가락이 남아 있지 않게
      pts.set(e.pointerId, at(e));
      if (pts.size === 1) { moved = false; start = at(e); }
    };
    const move = (e: PointerEvent) => {
      const p = pts.get(e.pointerId); if (!p) return;
      const n = at(e);
      if (!moved && pts.size === 1 && Math.hypot(n.x - start.x, n.y - start.y) < 6) return; // 살짝 떨린 것은 누르기로
      if (!moved) { moved = true; b.classList.add("drag"); for (const k of Array.from(pts.keys())) try { b.setPointerCapture(k); } catch { /* 이미 뗀 손가락 */ } }
      if (pts.size === 1) { view.current.x += n.x - p.x; view.current.y += n.y - p.y; fitted.current = false; pts.set(e.pointerId, n); paint(); return; }
      const o = Array.from(pts).find(([k]) => k !== e.pointerId)![1];
      const d0 = Math.hypot(p.x - o.x, p.y - o.y) || 1, d1 = Math.hypot(n.x - o.x, n.y - o.y);
      view.current.x += (n.x - p.x) / 2; view.current.y += (n.y - p.y) / 2;
      pts.set(e.pointerId, n);
      zoomAt(view.current.z * (d1 / d0), (n.x + o.x) / 2, (n.y + o.y) / 2);
    };
    const up = (e: PointerEvent) => { pts.delete(e.pointerId); if (pts.size === 0) b.classList.remove("drag"); };
    const click = (e: MouseEvent) => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }; // 끌고 나서 놓은 것은 누르기가 아니다
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.shiftKey) { view.current.x -= e.deltaY || e.deltaX; fitted.current = false; paint(); return; }
      const step = Math.max(-120, Math.min(120, e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY)); const p = at(e);
      zoomAt(view.current.z * Math.exp(-step * (e.ctrlKey ? 0.008 : 0.0016)), p.x, p.y);
    };
    const unscroll = () => { b.scrollTop = 0; b.scrollLeft = 0; }; // 탭 키로 옮겨 다닐 때 브라우저가 판을 밀지 않게
    b.addEventListener("pointerdown", down); b.addEventListener("pointermove", move);
    b.addEventListener("pointerup", up); b.addEventListener("pointercancel", up);
    b.addEventListener("click", click, true); b.addEventListener("wheel", wheel, { passive: false }); b.addEventListener("scroll", unscroll);
    return () => {
      b.removeEventListener("pointerdown", down); b.removeEventListener("pointermove", move);
      b.removeEventListener("pointerup", up); b.removeEventListener("pointercancel", up);
      b.removeEventListener("click", click, true); b.removeEventListener("wheel", wheel); b.removeEventListener("scroll", unscroll);
    };
  }, [events === null, paint, zoomAt]); // eslint-disable-line react-hooks/exhaustive-deps
  const onKey = (e: React.KeyboardEvent) => {
    if (e.target !== box.current) return;
    const m: Record<string, [number, number]> = { ArrowLeft: [80, 0], ArrowRight: [-80, 0], ArrowUp: [0, 80], ArrowDown: [0, -80] };
    if (m[e.key]) { view.current.x += m[e.key][0]; view.current.y += m[e.key][1]; fitted.current = false; paint(true); }
    else if (e.key === "+" || e.key === "=") zoomAt(view.current.z * 1.25, undefined, undefined, true);
    else if (e.key === "-") zoomAt(view.current.z / 1.25, undefined, undefined, true);
    else if (e.key === "0") fit();
    else return;
    e.preventDefault();
  };

  const shown = columns.flatMap((c) => c.list);
  return (
    <div className={`eb${full ? " full" : ""}`}>
      <div className="eb-top">
        <Link href="/events" className="eb-back">← 행사 관리</Link>
        <h1>한눈에 보기</h1>
        <div className="eb-tools">
          {shown.length > 0 && (
            <select aria-label="행사로 이동" value="" onChange={(e) => focusOn(e.target.value)}>
              <option value="">행사로 이동</option>
              {shown.map((e) => <option key={e.id} value={e.id}>{e.title}{e.eventDate ? ` (${dday(e.eventDate)})` : ""}</option>)}
            </select>
          )}
          {teams.length > 1 && (
            <select aria-label="과" value={team} onChange={(e) => setTeam(e.target.value)}>
              <option value="">모든 과</option>
              {teams.map((t) => <option key={t.id} value={t.id}>{t.id === myTeam ? `우리 과 (${t.name})` : t.name}</option>)}
            </select>
          )}
          <button type="button" className={`chip chip-btn${mine ? " sel" : ""}`} aria-pressed={mine} onClick={() => setMine((v) => !v)}>내 일 강조</button>
        </div>
      </div>

      {loadErr && !events ? <LoadError onRetry={load} /> : !events ? <p className="muted-note">불러오는 중…</p> : (
        <div className="eb-box" ref={box} tabIndex={0} role="region" aria-label="행사 한눈에 보기 판 — 화살표로 옮기고 + - 로 확대·축소, 0은 전체 보기" onKeyDown={onKey} onDragStart={(e) => e.preventDefault()}>
          {shown.length === 0 ? <p className="eb-none">{team ? "이 과가 합류한 행사가 없어요." : "진행 중인 행사가 없어요."}</p> : (
            <div className={`eb-world${mine ? " mine" : ""}`} ref={world}>
              {columns.map((c) => (
                <div className="eb-col" key={c.key}>
                  <div className="eb-month">{c.label} <span>{c.list.length}</span></div>
                  {c.list.map((e) => <Frame key={e.id} ev={e} kids={kidsOf.get(e.id) ?? NONE} meId={meId} onFocus={onFocus} />)}
                </div>
              ))}
            </div>
          )}
          <div className="eb-zoom">
            <button type="button" aria-label="축소" onClick={() => zoomAt(view.current.z / 1.35, undefined, undefined, true)}>−</button>
            <span aria-live="off">{pct}%</span>
            <button type="button" aria-label="확대" onClick={() => zoomAt(view.current.z * 1.35, undefined, undefined, true)}>+</button>
            <button type="button" className="wide" onClick={() => fit()}>전체</button>
            <button type="button" className="wide" onClick={() => setFull((v) => !v)}>{full ? "작게" : "크게"}</button>
          </div>
        </div>
      )}
      <p className="eb-hint"><span className="pc">끌어서 옮기고, 휠로 확대·축소해요. 행사를 누르면 그 행사로 확대돼요.</span><span className="mo">한 손가락으로 옮기고, 두 손가락으로 확대해요. 행사를 누르면 가까이 보여요.</span></p>
    </div>
  );
}
