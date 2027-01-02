"use client";
import "./eventBoard.css";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { openBackClose } from "@/components/backClose";
import { EVENT_STAGES, EVENT_TEMPLATES, isEventType } from "@/lib/eventTemplates";

// 행사 한눈에 보기 — 모든 행사를 화이트보드 같은 큰 판에 놓는다. 카드를 잡아 자유롭게 옮기고, 빈 곳을 끌어 판을 옮기고, 휠·두 손가락으로 확대·축소.
//  · 처음엔 화면에 맞게 모아 놓고, 하나라도 옮기면 그때부터 놓은 자리를 이 기기에 기억한다 (과를 고른 화면마다 따로)
//  · 배율과 상관없이 늘 전체 내용을 그대로 보여 준다 (요약하거나 줄이지 않는다)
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

const MIN = 0.05, MAX = 2, GAP = 48;
const GRAB = 0.6; // 이보다 멀리서 볼 때는 카드 어디를 잡아도 옮겨지고, 가까이서는 제목 쪽을 잡아야 (읽으면서 판을 끌 수 있게)
type Pos = Record<string, [number, number]>;
const STATUS: Record<string, string> = { doing: "진행중", hold: "보류", review: "점검 대기" };
const ymd = (d: string | number | Date) => new Date(new Date(d).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
const md = (d: string | null) => (d ? new Date(d).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short" }) : "");
const gap = (d: string) => Math.round((Date.parse(ymd(d)) - Date.parse(ymd(Date.now()))) / 86_400_000);
const dday = (d: string | null) => { if (!d) return ""; const n = gap(d); return n === 0 ? "D-DAY" : n > 0 ? `D-${n}` : `D+${-n}`; };
const late = (d: string | null) => !!d && gap(d) < 0;
const lateCount = (e: Ev) => e.items.filter((i) => late(i.due)).length + e.milestones.filter((m) => !m.done && late(m.date)).length;

/** 날짜 칸 — 달력 한 장처럼 */
function DateBox({ ev }: { ev: Ev }) {
  if (!ev.eventDate) return <div className="eb-date none">{ev.ongoing ? "상시" : <>날짜<br />미정</>}</div>;
  const d = ymd(ev.eventDate), wd = new Date(`${d}T00:00:00Z`).getUTCDay(), y = d.slice(0, 4);
  return (
    <div className="eb-date">
      <span>{y === ymd(Date.now()).slice(0, 4) ? "" : `${y.slice(2)}년 `}{Number(d.slice(5, 7))}월</span>
      <b>{Number(d.slice(8))}</b>
      <small className={wd === 0 ? "sun" : wd === 6 ? "sat" : ""}>{"일월화수목금토"[wd]}요일</small>
    </div>
  );
}

const Frame = memo(function Frame({ ev, kids, meId, xy, onFocus }: { xy?: [number, number]; ev: Ev; kids: Ev[]; meId: string; onFocus: (id: string) => void }) {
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
    <article className={`eb-frame${ev.onHold ? " held" : ""}`} data-ev={ev.id} style={{ ["--ec" as string]: color, ...(xy ? { left: xy[0], top: xy[1] } : { visibility: "hidden" }) }} onClick={(e) => { if (!(e.target as HTMLElement).closest("a")) onFocus(ev.id); }}>
      <div className="eb-near">
        <header data-grab>
          <div className="eb-h">
            <DateBox ev={ev} />
            <div className="eb-ht">
              <h2>{name}</h2>
              <p>{[ev.endDate && `${md(ev.endDate)}까지`, ev.location, (ev.meetTime || ev.meetPlace) && `집합 ${[ev.meetTime, ev.meetPlace].filter(Boolean).join(" ")}`, ev.manager && `총괄 ${ev.manager}`].filter(Boolean).join(" · ")}</p>
            </div>
            {ev.eventDate && <span className={`eb-dday${Math.abs(gap(ev.eventDate)) <= 3 ? " hot" : ""}`}>{dday(ev.eventDate)}</span>}
            <Link href={`/events/${ev.id}`} className="btn btn-line btn-sm" draggable={false}>열기</Link>
          </div>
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
                  {c.list.map((i) => (
                    <div key={i.id} className={`eb-note${late(i.due) ? " late" : ""}${i.who?.id === meId ? " me" : ""}`}>
                      <b>{i.title}</b>
                      <small>{[i.who?.name ?? "담당 없음", i.due && `${md(i.due)}까지`, STATUS[i.status]].filter(Boolean).join(" · ")}</small>
                    </div>
                  ))}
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
                <ul className="eb-pos">{ev.program.map((p) => <li key={p.id}><b>{p.time || "–"}</b><span>{p.must ? "⭐ " : ""}{p.title}</span></li>)}</ul>
              </section>
            )}
          </div>
        )}
        {kids.length > 0 && (
          <section>
            <h3>세부 프로젝트</h3>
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
  const [pos, setPos] = useState<Pos>({});
  const [saved, setSaved] = useState(false); // 내가 옮겨 놓은 배치인가
  const [undo, setUndo] = useState<Pos | null>(null); // 정렬 직전 배치
  const posRef = useRef<Pos>({}), top = useRef(1);
  const key = `eb-pos:${meId}:${team || "all"}`;
  const box = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null);
  const view = useRef({ x: 0, y: 0, z: 1 });
  const still = useRef<ReturnType<typeof setTimeout> | null>(null);
  const grabbing = useRef(false);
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

  const teams = useMemo(() => Array.from(new Map((events ?? []).flatMap((e) => e.teams).map((t) => [t.id, t])).values()).sort((a, b) => a.name.localeCompare(b.name, "ko")), [events]);
  const { shown, kidsOf } = useMemo(() => {
    const all = events ?? [], ids = new Set(all.map((e) => e.id));
    const kids = new Map<string, Ev[]>();
    for (const e of all) if (e.parentId && ids.has(e.parentId)) kids.set(e.parentId, [...(kids.get(e.parentId) ?? []), e]);
    const has = (e: Ev) => !team || e.teams.some((t) => t.id === team);
    const top = all.filter((e) => !(e.parentId && ids.has(e.parentId)) && (has(e) || (kids.get(e.id) ?? []).some(has)));
    // 다가오는 순 → 날짜 미정·상시 → 보류 → 지난 행사
    const rank = (e: Ev) => (e.onHold ? 3 : !e.eventDate ? (e.ongoing ? 2 : 1) : gap(e.endDate ?? e.eventDate) < 0 ? 4 : 0);
    return { shown: top.sort((a, b) => rank(a) - rank(b) || (a.eventDate ?? "").localeCompare(b.eventDate ?? "")), kidsOf: kids };
  }, [events, team]);
  const NONE = useMemo<Ev[]>(() => [], []);

  /* ── 놓기 ── */
  const store = useCallback((p: Pos | null) => { try { if (p) localStorage.setItem(key, JSON.stringify(p)); else localStorage.removeItem(key); } catch { /* 저장 못 해도 옮기기는 된다 */ } }, [key]);
  const put = useCallback((p: Pos) => { posRef.current = p; setPos(p); }, []);
  const cards = () => Array.from(world.current?.querySelectorAll<HTMLElement>("[data-ev]") ?? []);
  /** 카드들이 차지한 네모 (판 좌표) */
  const bounds = useCallback(() => {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const el of cards()) { const p = posRef.current[el.dataset.ev!]; if (!p) continue; l = Math.min(l, p[0]); t = Math.min(t, p[1]); r = Math.max(r, p[0] + el.offsetWidth); b = Math.max(b, p[1] + el.offsetHeight); }
    return l === Infinity ? null : { l, t, w: r - l, h: b - t };
  }, []);
  /** 기억해 둔 자리가 있으면 그대로(새 행사는 맨 아래에), 없으면 화면에 가장 크게 들어오는 줄 수로 모아 놓기 */
  const arrange = useCallback(() => {
    const box0 = box.current, els = cards(); if (!box0 || !els.length) return;
    const W = els[0].offsetWidth;
    let mem: Pos = {};
    try { const v = JSON.parse(localStorage.getItem(key) ?? "{}"); for (const el of els) { const p = v?.[el.dataset.ev!]; if (Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)) mem[el.dataset.ev!] = [p[0], p[1]]; } } catch { mem = {}; }
    const known = els.filter((el) => mem[el.dataset.ev!]);
    setSaved(known.length > 0);
    if (known.length) {
      const left = Math.min(...known.map((el) => mem[el.dataset.ev!][0])), low = Math.max(...known.map((el) => mem[el.dataset.ev!][1] + el.offsetHeight));
      els.filter((el) => !mem[el.dataset.ev!]).forEach((el, i) => { mem[el.dataset.ev!] = [left + i * (W + GAP), low + GAP]; });
      put(mem); return;
    }
    let best: Pos = {}, bestZ = 0;
    for (let n = 1; n <= els.length; n++) {
      const h = Array<number>(n).fill(0), p: Pos = {};
      for (const el of els) { const c = h.indexOf(Math.min(...h)); p[el.dataset.ev!] = [c * (W + GAP), h[c]]; h[c] += el.offsetHeight + GAP; }
      const z = Math.min(1, (box0.clientWidth - 48) / (n * (W + GAP) - GAP), (box0.clientHeight - 48) / (Math.max(...h) - GAP));
      if (z > bestZ) { bestZ = z; best = p; }
    }
    put(best);
  }, [key, put]);

  /* ── 움직이기 ── */
  const paint = useCallback((smooth = false) => {
    const w = world.current; if (!w) return;
    const { x, y, z } = view.current;
    w.classList.toggle("eb-smooth", smooth);
    w.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
    // 움직이는 동안은 판을 그림 한 장처럼 다루고, 멈추면 또렷하게 다시 그린다
    w.style.willChange = "transform";
    if (still.current) clearTimeout(still.current);
    still.current = setTimeout(() => { w.style.willChange = ""; }, 320);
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
    const b = box.current, r = bounds(); if (!b || !r) return;
    const z = Math.min(1, Math.max(MIN, Math.min((b.clientWidth - 48) / r.w, (b.clientHeight - 48) / r.h)));
    view.current = { z, x: (b.clientWidth - r.w * z) / 2 - r.l * z, y: Math.max(24, (b.clientHeight - r.h * z) / 2) - r.t * z };
    fitted.current = true;
    paint(smooth);
  }, [paint, bounds]);
  const focusOn = useCallback((id: string, smooth = true) => {
    const b = box.current, f = world.current?.querySelector<HTMLElement>(`[data-ev="${id}"]`); if (!b || !f) return false;
    // 폭에 맞추되, 휴대폰에서도 글씨가 읽히는 배율 아래로는 내려가지 않는다
    const z = Math.min(1.1, Math.max(0.55, (b.clientWidth - 24) / f.offsetWidth));
    view.current = { z, x: Math.max(12, (b.clientWidth - f.offsetWidth * z) / 2) - (posRef.current[id]?.[0] ?? 0) * z, y: 16 - (posRef.current[id]?.[1] ?? 0) * z };
    fitted.current = false;
    paint(smooth);
    return true;
  }, [paint]);
  // 글씨를 읽기 어려운 배율에서만 — 이미 가까우면 눌러도 화면이 튀지 않게
  const onFocus = useCallback((id: string) => { if (view.current.z < 0.5) focusOn(id); }, [focusOn]);

  useLayoutEffect(() => { if (grabbing.current) return; arrange(); if (placed.current && fitted.current) fit(false); }, [shown, arrange, fit]);
  useEffect(() => { let on = true; document.fonts?.ready.then(() => { if (on && !grabbing.current) { arrange(); if (fitted.current) fit(false); } }); return () => { on = false; }; }, [arrange, fit]); // 글꼴이 늦게 오면 카드 높이가 달라진다
  useEffect(() => {
    if (!events || placed.current || !world.current) return;
    placed.current = true;
    if (!(focus && focusOn(focus, false))) fit(false);
  }, [events, focus, fit, focusOn]);
  useEffect(() => { setUndo(null); if (placed.current) fit(); }, [team, fit]);
  useEffect(() => {
    const b = box.current; if (!b) return;
    const ro = new ResizeObserver(() => { if (placed.current && fitted.current) { arrange(); fit(false); } });
    ro.observe(b);
    return () => ro.disconnect();
  }, [events, fit, arrange]);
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
    let card: HTMLElement | null = null; // 잡은 카드
    const drop = () => { // 놓은 자리를 기억
      if (!card) return;
      const el = card; card = null; grabbing.current = false; el.classList.remove("grab");
      if (!moved) return;
      const p = { ...posRef.current, [el.dataset.ev!]: [Math.round(parseFloat(el.style.left)), Math.round(parseFloat(el.style.top))] as [number, number] };
      put(p); store(p); setSaved(true); setUndo(null); fitted.current = false;
      if (cards().some((x) => !p[x.dataset.ev!])) arrange(); // 옮기는 사이에 새로 생긴 행사
    };
    let moved = false, start = { x: 0, y: 0 };
    const at = (e: PointerEvent | WheelEvent) => { const r = b.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const down = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button > 1) return;
      if (e.isPrimary) { drop(); pts.clear(); } // 뗀 신호를 놓친 손가락이 남아 있지 않게
      pts.set(e.pointerId, at(e));
      if (pts.size === 1) {
        moved = false; start = at(e);
        const t = e.target as HTMLElement, el = t.closest<HTMLElement>("[data-ev]");
        if (el && e.button === 0 && !t.closest("a") && (view.current.z < GRAB || t.closest("[data-grab]"))) { card = el; grabbing.current = true; }
      } else if (moved) drop(); // 두 번째 손가락 — 옮기던 카드는 그 자리에
      else { card = null; grabbing.current = false; }
    };
    const move = (e: PointerEvent) => {
      const p = pts.get(e.pointerId); if (!p) return;
      const n = at(e);
      if (!moved && pts.size === 1 && Math.hypot(n.x - start.x, n.y - start.y) < 6) return; // 살짝 떨린 것은 누르기로
      if (!moved) { moved = true; b.classList.add("drag"); if (card) { card.classList.add("grab"); card.style.zIndex = String(++top.current); } for (const k of Array.from(pts.keys())) try { b.setPointerCapture(k); } catch { /* 이미 뗀 손가락 */ } }
      if (pts.size === 1 && card) {
        const z = view.current.z;
        card.style.left = `${parseFloat(card.style.left) + (n.x - p.x) / z}px`; card.style.top = `${parseFloat(card.style.top) + (n.y - p.y) / z}px`;
        pts.set(e.pointerId, n); return;
      }
      if (pts.size === 1) { view.current.x += n.x - p.x; view.current.y += n.y - p.y; fitted.current = false; pts.set(e.pointerId, n); paint(); return; }
      const o = Array.from(pts).find(([k]) => k !== e.pointerId)![1];
      const d0 = Math.hypot(p.x - o.x, p.y - o.y) || 1, d1 = Math.hypot(n.x - o.x, n.y - o.y);
      view.current.x += (n.x - p.x) / 2; view.current.y += (n.y - p.y) / 2;
      pts.set(e.pointerId, n);
      zoomAt(view.current.z * (d1 / d0), (n.x + o.x) / 2, (n.y + o.y) / 2);
    };
    const up = (e: PointerEvent) => { pts.delete(e.pointerId); drop(); if (pts.size === 0) b.classList.remove("drag"); };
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
  }, [events === null, paint, zoomAt, put, store, arrange]); // eslint-disable-line react-hooks/exhaustive-deps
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

  const tidy = () => { // 정렬 ↔ 정렬 취소
    if (undo) { store(undo); put(undo); setSaved(true); setUndo(null); }
    else { setUndo(posRef.current); store(null); arrange(); }
    requestAnimationFrame(() => fit());
  };
  return (
    <div className={`eb${full ? " full" : ""}`}>
      <div className="eb-top">
        <Link href="/events" className="eb-back">← 프로젝트</Link>
        <h1>한눈에 보기</h1>
        <div className="eb-tools">
          {shown.length > 0 && (
            <select aria-label="프로젝트로 이동" value="" onChange={(e) => focusOn(e.target.value)}>
              <option value="">프로젝트로 이동</option>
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
        <div className="eb-box" ref={box} tabIndex={0} role="region" aria-label="프로젝트 한눈에 보기 판 — 화살표로 옮기고 + - 로 확대·축소, 0은 전체 보기" onKeyDown={onKey} onDragStart={(e) => e.preventDefault()}>
          {shown.length === 0 ? <p className="eb-none">{team ? "이 과가 합류한 프로젝트가 없어요." : "진행 중인 프로젝트가 없어요."}</p> : (
            <div className={`eb-world${mine ? " mine" : ""}`} ref={world}>
              {shown.map((e) => <Frame key={e.id} ev={e} xy={pos[e.id]} kids={kidsOf.get(e.id) ?? NONE} meId={meId} onFocus={onFocus} />)}
            </div>
          )}
          <div className="eb-zoom">
            <button type="button" aria-label="축소" onClick={() => zoomAt(view.current.z / 1.35, undefined, undefined, true)}>−</button>
            <span aria-live="off">{pct}%</span>
            <button type="button" aria-label="확대" onClick={() => zoomAt(view.current.z * 1.35, undefined, undefined, true)}>+</button>
            <button type="button" className="wide" onClick={() => fit()}>전체</button>
            {(saved || undo) && <button type="button" className="wide" onClick={tidy}>{undo ? "정렬 취소" : "정렬"}</button>}
            <button type="button" className="wide" onClick={() => setFull((v) => !v)}>{full ? "작게" : "크게"}</button>
          </div>
        </div>
      )}
      <p className="eb-hint"><span className="pc">카드를 끌면 그 카드가, 빈 곳을 끌면 판이 움직여요. 휠로 확대하고, 확대한 뒤에는 카드의 제목 쪽을 잡아 옮겨요.</span><span className="mo">카드를 끌면 옮겨지고, 두 손가락으로 확대해요. 확대한 뒤에는 제목 쪽을 잡아 옮겨요.</span></p>
    </div>
  );
}
