"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ModalClose } from "@/components/ModalClose";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import DayPicker from "./DayPicker";
import "./polls.css";

type Pick = "y" | "n" | "m" | "";
type Poll = {
  id: string; title: string; location: string; locationUrl: string; note: string; durationMin: number;
  candidates: { start: string; allDay: boolean; label: string }[];
  status: "open" | "decided" | "cancelled"; decidedIdx: number | null; taskId: string | null;
  deadline: string | null; createdBy: { id: string; name: string }; createdAt: string;
  tally: { y: number; n: number; m: number; none: number }[];
  people: { id: string; name: string; picks: Pick[]; answered: boolean; busy: number[] }[];
  mine: Pick[] | null; canManage: boolean;
};
type Act = (p: Poll, body: object, ok?: string) => Promise<any>;

const KST = 9 * 3600_000;
const DAY = 86_400_000;
const kstDay = (t: number) => Math.floor((t + KST) / DAY);
const md = (iso: string) => { const d = new Date(new Date(iso).getTime() + KST); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
const PICKS = [["y", "✅", "가능"], ["m", "🤔", "미정"], ["n", "❌", "불가"]] as const;

/** 마감 표시 — 오늘 마감 / D-2 / 마감 지남 */
function deadlineInfo(iso: string | null) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (t < Date.now()) return { text: "마감 지남", cls: "late", passed: true };
  const d = kstDay(t) - kstDay(Date.now());
  return { text: d === 0 ? "오늘 마감" : `${md(iso)}까지 · D-${d}`, cls: d <= 1 ? "soon" : "", passed: false };
}

/** 가장 많이 되는 후보 — 가능 많은 순, 같으면 미정 많은 순·불가 적은 순. 모두 같으면 고르지 않는다 */
function bestOf(p: Poll): number[] {
  const key = (i: number) => p.tally[i].y * 10000 + p.tally[i].m * 100 - p.tally[i].n;
  const keys = p.candidates.map((_, i) => key(i));
  const top = Math.max(...keys);
  const idx = keys.map((k, i) => (k === top ? i : -1)).filter((i) => i >= 0);
  if (p.tally[idx[0]]?.y === 0 || idx.length === p.candidates.length) return [];
  return idx;
}

/** 내가 누른 걸 바로 화면에 (서버와 같은 규칙: 같은 걸 다시 누르면 지움) */
function applyPick(p: Poll, meId: string, idx: number, v: Pick): Poll {
  if (!p.mine) return p;
  const mine = [...p.mine];
  mine[idx] = mine[idx] === v ? "" : v;
  const people = p.people.map((x) => (x.id === meId ? { ...x, picks: mine, answered: mine.some((m) => m) } : x));
  const tally = p.candidates.map((_, i) => {
    let y = 0, n = 0, m = 0;
    for (const x of people) { const c = x.picks[i]; if (c === "y") y++; else if (c === "n") n++; else if (c === "m") m++; }
    return { y, n, m, none: people.length - y - n - m };
  });
  return { ...p, mine, people, tally };
}

export default function PollBoard() {
  const [polls, setPolls] = useState<Poll[] | null>(null);
  const [canCreate, setCanCreate] = useState(false);
  const [teamSize, setTeamSize] = useState(0);
  const [meId, setMeId] = useState("");
  const [loadErr, setLoadErr] = useState(false);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<Poll | null>(null);
  const [showPast, setShowPast] = useState(false);
  const [focusId, setFocusId] = useState("");
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const confirm = useConfirm();
  // 응답은 누른 차례대로 저장 — 저장 중에는 새로고침 결과로 화면을 덮지 않는다
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  // 처음 봤을 때 내가 아직 안 알려 준 것 — 순서를 그때 정해 두고, 누르는 동안 카드가 자리를 바꾸지 않게
  const firstSeen = useRef(new Map<string, boolean>());
  const [saving, setSaving] = useState(0);
  // 저장 중에 창을 닫으면 마지막 응답이 빠질 수 있어 한 번 묻는다
  useEffect(() => {
    if (!saving) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saving]);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/polls");
      if (!r.ok) throw new Error();
      const d = await r.json();
      if (pending.current > 0) return;
      for (const p of (d.polls ?? []) as Poll[]) if (!firstSeen.current.has(p.id)) firstSeen.current.set(p.id, !!p.mine && !p.people.find((x) => x.id === d.meId)?.answered);
      setPolls(d.polls ?? []);
      setCanCreate(!!d.canCreate);
      setTeamSize(d.teamSize ?? 0);
      setMeId(d.meId ?? "");
      setLoadErr(false);
    } catch { setLoadErr(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["poll"]);

  // 알림·텔레그램에서 /polls?id=… 로 들어오면 그 모임으로
  const searchParams = useSearchParams();
  useEffect(() => { const id = searchParams.get("id"); if (id) setFocusId(id); }, [searchParams]);
  useEffect(() => {
    if (!focusId || !polls) return;
    const p = polls.find((x) => x.id === focusId);
    if (p && p.status !== "open") setShowPast(true);
    const t = setTimeout(() => document.getElementById(`poll-${focusId}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 100);
    return () => clearTimeout(t);
  }, [focusId, polls]);

  function flash(m: string) { setMsg(m); setTimeout(() => setMsg((x) => (x === m ? "" : x)), 4000); }

  const act: Act = async (p, body, okMsg) => {
    setErr(""); setMsg("");
    const r = await fetch(`/api/polls/${p.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({} as any));
    if (!r.ok) { setErr(d.error ?? "처리하지 못했어요."); await load(); return null; }
    if (okMsg) flash(okMsg);
    await load();
    return d;
  };

  function pick(p: Poll, idx: number, v: Pick) {
    setErr("");
    setPolls((list) => list?.map((x) => (x.id === p.id ? applyPick(x, meId, idx, v) : x)) ?? list);
    pending.current++;
    setSaving((n) => n + 1);
    queue.current = queue.current.then(async () => {
      try {
        const r = await fetch(`/api/polls/${p.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "pick", idx, v }) });
        if (!r.ok) { const d = await r.json().catch(() => ({} as any)); setErr(d.error ?? "응답을 저장하지 못했어요. 다시 눌러 주세요."); }
      } catch { setErr("응답을 저장하지 못했어요. 인터넷 연결을 확인해 주세요."); }
      pending.current--;
      if (pending.current === 0) await load();
      setSaving((n) => n - 1);
    });
  }

  async function remove(p: Poll) {
    const ok = await confirm({
      title: "날짜 정하기 지우기",
      message: p.status === "decided" ? `"${p.title}"을(를) 목록에서 지울까요?\n달력에 생긴 모임 일정은 그대로 남아요.` : `"${p.title}"을(를) 지울까요?\n고른 응답도 함께 지워져요.`,
      confirmText: "지우기", danger: true,
    });
    if (!ok) return;
    setErr("");
    const r = await fetch(`/api/polls/${p.id}`, { method: "DELETE" });
    if (!r.ok) { const d = await r.json().catch(() => ({} as any)); setErr(d.error ?? "지우지 못했어요."); return; }
    flash("지웠어요.");
    load();
  }

  if (loadErr && !polls) return <LoadError onRetry={load} />;
  if (!polls) return <p className="muted-note">불러오는 중…</p>;
  // 내가 아직 안 알려 준 것부터
  const open = polls.filter((p) => p.status === "open")
    .sort((a, b) => Number(!!firstSeen.current.get(b.id)) - Number(!!firstSeen.current.get(a.id)));
  const past = polls.filter((p) => p.status !== "open");

  return (
    <div className="dp-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">모임 날짜</h1>
          <p className="page-sub">후보 날짜를 올리면 과원들이 되는 날을 골라요. 가장 많이 되는 날로 정하면 과 달력에 들어가요.</p>
        </div>
        {canCreate && <button className="btn btn-primary" onClick={() => setCreating(true)}>+ 날짜 정하기</button>}
      </div>
      {err && <p className="err-msg">{err}</p>}
      {msg && <p className="ok-msg">{msg}</p>}

      {open.length === 0 && (
        <div className="card dp-empty">
          <b>진행 중인 날짜 정하기가 없어요</b>
          <ol className="dp-steps">
            <li><span>1</span>후보 날짜 몇 개를 고르면</li>
            <li><span>2</span>과원들이 날짜마다 가능·불가를 누르고</li>
            <li><span>3</span>가장 많이 되는 날로 정하면 과 달력에 모임이 생겨요</li>
          </ol>
          {canCreate
            ? <button className="btn btn-primary" onClick={() => setCreating(true)}>+ 날짜 정하기</button>
            : <p className="dp-hint">과에 속한 사람만 만들 수 있어요.</p>}
        </div>
      )}
      {open.map((p) => (
        <PollCard key={p.id} p={p} meId={meId} saving={saving > 0} focused={p.id === focusId} act={act} pick={pick} confirm={confirm}
          onEdit={() => setEditing(p)} onRemove={() => remove(p)} />
      ))}

      {past.length > 0 && (
        <div className="dp-past-wrap">
          <button type="button" className="dp-past-toggle" aria-expanded={showPast} onClick={() => setShowPast((v) => !v)}>
            지난 날짜 정하기 {past.length}개 <span aria-hidden>{showPast ? "▴" : "▾"}</span>
          </button>
          {showPast && past.map((p) => (
            <div className={`card dp-past${p.id === focusId ? " focus" : ""}`} id={`poll-${p.id}`} key={p.id}>
              <div className="dp-past-main">
                <b>{p.title}</b>
                {p.status === "decided" && p.decidedIdx !== null
                  ? <span className="dp-tag ok">📅 {p.candidates[p.decidedIdx].label}로 정했어요</span>
                  : <span className="dp-tag off">취소됨</span>}
              </div>
              <div className="dp-past-actions">
                {p.taskId && <Link className="btn btn-line btn-xs" href={`/calendar?task=${p.taskId}`}>달력에서 보기</Link>}
                {p.canManage && <button type="button" className="btn btn-ghost btn-xs" onClick={() => remove(p)}>지우기</button>}
              </div>
            </div>
          ))}
        </div>
      )}

      {creating && <CreateModal teamSize={teamSize} onClose={() => setCreating(false)} onDone={(id) => { setCreating(false); setFocusId(id); flash("과원들에게 물어봤어요. 나도 되는 날을 눌러 주세요."); load(); }} />}
      {editing && <EditModal p={editing} act={act} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PollCard({ p, meId, saving, focused, act, pick, confirm, onEdit, onRemove }: {
  p: Poll; meId: string; saving: boolean; focused: boolean; act: Act; pick: (p: Poll, idx: number, v: Pick) => void;
  confirm: ReturnType<typeof useConfirm>; onEdit: () => void; onRemove: () => void;
}) {
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  const best = bestOf(p);
  const waiting = p.people.filter((x) => !x.answered);
  const total = p.people.length;
  const dl = deadlineInfo(p.deadline);
  const me = p.people.find((x) => x.id === meId);
  const meAnswered = !!p.mine && !!me?.answered; // 일정 있어 미리 채운 '불가'는 응답으로 치지 않는다
  const myBusy = me?.busy ?? [];

  async function decide(i: number) {
    const c = p.candidates[i];
    const t = p.tally[i];
    if (await confirm({
      title: "이 날로 정하기",
      message: `${c.label} (가능 ${t.y}명${t.n ? ` · 불가 ${t.n}명` : ""})로 정할까요?\n과 달력에 "${p.title}" 모임이 생기고, 가능이라고 한 사람은 참석으로 채워져요. 아직 답 안 한 사람에게는 참석 확인이 가요.`,
      confirmText: "정하기",
    })) {
      await act(p, { action: "decide", idx: i }, `${c.label}로 정했어요. 과 달력에 모임이 생겼어요.`);
    }
  }

  return (
    <section className={`card dp-card${focused ? " focus" : ""}`} id={`poll-${p.id}`}>
      <div className="dp-head">
        <div className="dp-head-main">
          <h2 className="dp-title">{p.title}</h2>
          <p className="dp-meta">
            <span>{p.createdBy.name}</span>
            {(p.location || p.locationUrl) && (p.locationUrl
              ? <a className="mt-place-link" href={p.locationUrl} target="_blank" rel="noopener noreferrer">📍 {p.location || "장소 보기"} ↗</a>
              : <span>📍 {p.location}</span>)}
            {dl && <span className={`dp-due ${dl.cls}`}>⏰ {dl.text}</span>}
          </p>
          {p.note && <p className="dp-note">{p.note}</p>}
        </div>
        {p.canManage && (
          <div className="dp-menu" ref={menuRef}>
            <button type="button" className="btn btn-ghost btn-xs dp-menu-btn" aria-haspopup="menu" aria-expanded={menu} aria-label="관리" onClick={() => setMenu((v) => !v)}>⋯</button>
            {menu && (
              <div className="dp-menu-pop" role="menu">
                <button type="button" role="menuitem" onClick={() => { setMenu(false); onEdit(); }}>✏️ 고치기</button>
                <button type="button" role="menuitem" onClick={async () => {
                  setMenu(false);
                  if (await confirm({ title: "날짜 정하기 취소", message: `"${p.title}" 날짜 정하기를 취소할까요?\n응답한 사람에게 취소됐다고 알려요.`, confirmText: "취소하기", cancelText: "닫기", danger: true })) act(p, { action: "cancel" }, "취소했어요.");
                }}>🚫 날짜 정하기 취소</button>
                <button type="button" role="menuitem" className="danger" onClick={() => { setMenu(false); onRemove(); }}>🗑 지우기</button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 응답 현황 */}
      <div className="dp-progress">
        <div className="dp-bar" aria-hidden><i style={{ width: `${total ? ((total - waiting.length) / total) * 100 : 0}%` }} /></div>
        <span>응답 <b>{total - waiting.length}</b>/{total}명</span>
      </div>

      {/* 내 차례 안내 */}
      {p.mine && (
        <p className={`dp-prompt${meAnswered ? " done" : ""}`}>
          {meAnswered ? (saving ? "저장 중…" : "✓ 응답했어요. 바꾸려면 다시 누르면 돼요.") : "👇 날짜마다 되는지 눌러 주세요."}
          {!meAnswered && myBusy.length > 0 && <span className="dp-prompt-sub"> 내 일정이 있는 날은 &lsquo;불가&rsquo;로 미리 표시해 뒀어요.</span>}
        </p>
      )}
      {p.canManage && dl?.passed && <p className="dp-prompt late">⏰ 응답 마감이 지났어요. 날짜를 정해 주세요.</p>}

      <div className="dp-list">
        {p.candidates.map((c, i) => {
          const t = p.tally[i];
          const yes = p.people.filter((x) => x.picks[i] === "y");
          const maybe = p.people.filter((x) => x.picks[i] === "m");
          const no = p.people.filter((x) => x.picks[i] === "n");
          const mine = p.mine?.[i] ?? "";
          const top = best.includes(i);
          return (
            <div className={`dp-cand${top ? " top" : ""}`} key={i}>
              <div className="dp-cand-head">
                <b className="dp-cand-label">{c.label}</b>
                {top && <span className="dp-tag ok">👑 {best.length > 1 ? "공동 1위" : "가장 많이 돼요"}</span>}
                <span className="dp-count"><b>{t.y}</b>/{total}명 가능</span>
              </div>
              <div className="dp-stack" aria-hidden>
                {total > 0 && <>
                  <i className="y" style={{ width: `${(t.y / total) * 100}%` }} />
                  <i className="m" style={{ width: `${(t.m / total) * 100}%` }} />
                  <i className="n" style={{ width: `${(t.n / total) * 100}%` }} />
                </>}
              </div>
              {(yes.length + maybe.length + no.length > 0) && (
                <div className="dp-names">
                  {yes.map((x) => <span key={x.id} className="dp-name y">{x.name}</span>)}
                  {maybe.map((x) => <span key={x.id} className="dp-name m">{x.name}?</span>)}
                  {no.map((x) => <span key={x.id} className="dp-name n" title={x.busy.includes(i) && !x.answered ? "그 시간에 일정이 있어요 (자동)" : undefined}>{x.name}{x.busy.includes(i) && !x.answered ? " 🗓" : ""}</span>)}
                </div>
              )}
              {(p.mine || p.canManage) && (
                <div className="dp-cand-actions">
                  {p.mine && (
                    <div className="dp-picks" role="radiogroup" aria-label={`${c.label} 내 응답`}>
                      {PICKS.map(([v, ico, lab]) => (
                        <button key={v} type="button" role="radio" aria-checked={mine === v} className={`dp-pick-btn ${v}${mine === v ? " on" : ""}`}
                          onClick={() => pick(p, i, v)}>
                          <span aria-hidden>{ico}</span> {lab}
                        </button>
                      ))}
                    </div>
                  )}
                  {p.canManage && (
                    <button type="button" className={`btn btn-xs dp-decide ${top ? "btn-primary" : "btn-line"}`} onClick={() => decide(i)}>이 날로 정하기</button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {waiting.length > 0 && (
        <div className="dp-waiting">
          <span className="dp-waiting-label">아직 안 알려 줌 {waiting.length}명</span>
          {waiting.map((x) => <span key={x.id} className="dp-name w">{x.name}</span>)}
          {p.canManage && waiting.some((x) => x.id !== meId) && (
            <button type="button" className="btn btn-line btn-xs dp-remind" onClick={() => act(p, { action: "remind" }, "아직 안 알려 준 사람에게 다시 물어봤어요.")}>🔔 다시 묻기</button>
          )}
        </div>
      )}
    </section>
  );
}

const ymdLabel = (d: string) => { const x = new Date(`${d}T00:00`); return `${x.getMonth() + 1}/${x.getDate()}(${"일월화수목금토"[x.getDay()]})`; };

function CreateModal({ teamSize, onClose, onDone }: { teamSize: number; onClose: () => void; onDone: (id: string) => void }) {
  const [title, setTitle] = useState("");
  const [days, setDays] = useState<{ day: string; time: string | null }[]>([]); // time = 이 날만 다른 시각
  const [allDay, setAllDay] = useState(false);
  const [time, setTime] = useState("19:00");
  const [duration, setDuration] = useState(120);
  const [more, setMore] = useState(false);
  const [location, setLocation] = useState("");
  const [locationUrl, setLocationUrl] = useState("");
  const [note, setNote] = useState("");
  const [deadline, setDeadline] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  const toggle = (day: string) => setDays((p) => (p.some((x) => x.day === day) ? p.filter((x) => x.day !== day) : p.length >= 10 ? p : [...p, { day, time: null }]));
  const ready = !!title.trim() && days.length >= 2;
  const today = new Date(); const todayYmd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;

  async function submit() {
    setErr("");
    if (!title.trim()) { setErr("모임 이름을 적어 주세요."); return; }
    if (days.length < 2) { setErr("후보 날짜를 2개 이상 골라 주세요."); return; }
    const candidates = sorted.map((d) => ({ start: new Date(`${d.day}T${allDay ? "00:00" : d.time ?? time}:00+09:00`).toISOString(), allDay }));
    if (!allDay && candidates.some((c) => new Date(c.start).getTime() < Date.now())) { setErr("이미 지난 시각이 있어요. 시간을 바꿔 주세요."); return; }
    setBusy(true);
    const r = await fetch("/api/polls", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, location, locationUrl, note, durationMin: duration, candidates, deadline: deadline ? new Date(`${deadline}T23:59:00+09:00`).toISOString() : null }),
    });
    const d = await r.json().catch(() => ({} as any));
    setBusy(false);
    if (!r.ok) { setErr(d.error ?? "만들지 못했어요."); return; }
    onDone(d.id ?? "");
  }

  return (
    <div className="modal-overlay">
      <div className="modal dp-modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>모임 날짜 정하기</h2>
        <div className="field"><label htmlFor="dp-title">모임 이름</label><input id="dp-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="예: 12월 과 회식, 송년 모임" autoFocus /></div>

        <div className="field">
          <label>후보 날짜 <em className="tf-label-sub">되는 날을 모두 눌러 주세요 · 2~10개</em></label>
          <DayPicker selected={days.map((d) => d.day)} onToggle={toggle} full={days.length >= 10} />
          <div className="dp-timerow">
            <div className="seg dp-kind" role="radiogroup" aria-label="시간">
              <button type="button" role="radio" aria-checked={!allDay} className={!allDay ? "on" : ""} onClick={() => setAllDay(false)}>시간 정해서</button>
              <button type="button" role="radio" aria-checked={allDay} className={allDay ? "on" : ""} onClick={() => setAllDay(true)}>하루 종일</button>
            </div>
            {!allDay && <>
              <TimeField value={time} onChange={(v) => setTime(v || "19:00")} aria-label="시작 시각" variant="inline" />
              <select className="dp-dur" value={duration} onChange={(e) => setDuration(Number(e.target.value))} aria-label="모임 길이">
                {[60, 90, 120, 180, 240].map((n) => <option key={n} value={n}>{Math.floor(n / 60)}시간{n % 60 ? " 반" : ""}</option>)}
              </select>
            </>}
          </div>
          {sorted.length > 0 ? (
            <div className="dp-chosen">
              {sorted.map((d) => (
                <span key={d.day} className="chip sel dp-chosen-chip">
                  {ymdLabel(d.day)}
                  {allDay ? " 종일" : (
                    <TimeField value={d.time ?? time} onChange={(v) => setDays((p) => p.map((x) => (x.day === d.day ? { ...x, time: v && v !== time ? v : null } : x)))}
                      aria-label={`${ymdLabel(d.day)} 시각`} variant="inline" className="dp-chip-time" />
                  )}
                  <button type="button" className="dp-chip-x" aria-label={`${ymdLabel(d.day)} 빼기`} onClick={() => toggle(d.day)}>✕</button>
                </span>
              ))}
            </div>
          ) : <p className="dp-hint">달력에서 날짜를 누르면 후보에 들어가요. 시각은 날짜마다 바꿀 수 있어요.</p>}
        </div>

        {!more ? (
          <button type="button" className="dp-more" onClick={() => setMore(true)}>+ 장소·응답 마감·하고 싶은 말 (선택)</button>
        ) : (
          <>
            <div className="form-grid-2">
              <div className="field"><label htmlFor="dp-loc">장소</label><input id="dp-loc" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} placeholder="예: 홍대 ○○" /></div>
              <div className="field"><label>응답 마감</label><DateField value={deadline} onChange={setDeadline} min={todayYmd} max={sorted[0]?.day} clearable placeholder="없음" /></div>
            </div>
            <div className="field"><label htmlFor="dp-url">장소 링크 <em className="tf-label-sub">네이버·카카오 지도, 가게 페이지</em></label>
              <input id="dp-url" type="url" inputMode="url" value={locationUrl} onChange={(e) => setLocationUrl(e.target.value)} maxLength={500} placeholder="https://naver.me/…" />
            </div>
            <div className="field"><label htmlFor="dp-note">하고 싶은 말</label><textarea id="dp-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} placeholder="예: 회비 2만원, 장소는 날짜 정해지면 예약할게요" /></div>
          </>
        )}
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions dp-foot">
          <span className="dp-foot-info">
            {days.length < 2 ? `후보 날짜 ${days.length}/2개 이상` : `후보 ${days.length}개`}{teamSize > 0 && ` · 우리 과 ${teamSize}명에게 물어봐요`}
          </span>
          <button className="btn btn-primary" disabled={busy || !ready} onClick={submit}>{busy ? "보내는 중…" : "과원들에게 물어보기"}</button>
        </div>
      </div>
    </div>
  );
}

function EditModal({ p, act, onClose }: { p: Poll; act: Act; onClose: () => void }) {
  const toYmd = (iso: string | null) => { if (!iso) return ""; const d = new Date(new Date(iso).getTime() + KST); return d.toISOString().slice(0, 10); };
  const [title, setTitle] = useState(p.title);
  const [location, setLocation] = useState(p.location);
  const [locationUrl, setLocationUrl] = useState(p.locationUrl);
  const [note, setNote] = useState(p.note);
  const [deadline, setDeadline] = useState(toYmd(p.deadline));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // 후보 날짜 — 원래 후보는 그대로 두고, 달력에서 날짜를 더하거나 뺀다 (뺀 날짜의 응답은 사라진다)
  const kYmd = (iso: string) => new Date(new Date(iso).getTime() + KST).toISOString().slice(0, 10);
  const kHm = (iso: string) => new Date(new Date(iso).getTime() + KST).toISOString().slice(11, 16);
  const pollAllDay = p.candidates.every((c) => c.allDay);
  const firstTimed = p.candidates.find((c) => !c.allDay);
  const baseTime = firstTimed ? kHm(firstTimed.start) : "19:00";
  const [cands, setCands] = useState(() => p.candidates.map((c) => ({ start: c.start, allDay: c.allDay, old: true })));
  const answeredOn = (iso: string) => { const i = p.candidates.findIndex((c) => c.start === iso); return i < 0 ? 0 : p.people.filter((x) => x.answered && x.picks[i]).length; };
  const sortedC = [...cands].sort((a, b) => +new Date(a.start) - +new Date(b.start));
  const toggleDay = (day: string) => setCands((list) => {
    if (list.some((c) => kYmd(c.start) === day)) return list.filter((c) => kYmd(c.start) !== day);
    if (list.length >= 10) return list;
    return [...list, { start: new Date(`${day}T${pollAllDay ? "00:00" : baseTime}:00+09:00`).toISOString(), allDay: pollAllDay, old: false }];
  });
  const setNewTime = (iso: string, hm: string) => setCands((list) => list.map((c) => (c.start === iso && !c.old ? { ...c, start: new Date(`${kYmd(iso)}T${hm}:00+09:00`).toISOString() } : c)));
  const candChanged = cands.length !== p.candidates.length || cands.some((c) => !c.old);
  const lostAnswers = p.candidates.filter((c) => !cands.some((x) => x.start === c.start)).reduce((n, c) => n + answeredOn(c.start), 0);

  async function save() {
    setErr("");
    if (cands.length < 2) { setErr("후보 날짜를 2개 이상 남겨 주세요."); return; }
    if (cands.some((c) => !c.old && !c.allDay && +new Date(c.start) < Date.now())) { setErr("이미 지난 시각이 있어요. 시간을 바꿔 주세요."); return; }
    setBusy(true);
    const ok = await act(p, {
      action: "edit", title, location, locationUrl, note,
      ...(candChanged ? { candidates: sortedC.map((c) => ({ start: c.start, allDay: c.allDay })) } : {}),
      deadline: deadline ? new Date(`${deadline}T23:59:00+09:00`).toISOString() : null,
    }, "고쳤어요.");
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <div className="modal-overlay">
      <div className="modal dp-modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>날짜 정하기 고치기</h2>
        <div className="field"><label htmlFor="dpe-title">모임 이름</label><input id="dpe-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} /></div>
        <div className="field">
          <label>후보 날짜 <em className="tf-label-sub">달력에서 눌러 더하거나 빼요 · 2~10개</em></label>
          <DayPicker selected={cands.map((c) => kYmd(c.start))} onToggle={toggleDay} full={cands.length >= 10} />
          <div className="dp-chosen">
            {sortedC.map((c) => (
              <span key={c.start} className="chip sel dp-chosen-chip">
                {ymdLabel(kYmd(c.start))}{" "}
                {c.allDay ? "종일" : c.old ? kHm(c.start) : (
                  <TimeField value={kHm(c.start)} onChange={(v) => v && setNewTime(c.start, v)} aria-label={`${ymdLabel(kYmd(c.start))} 시각`} variant="inline" className="dp-chip-time" />
                )}
                {!c.old && <em className="tf-label-sub"> 새로</em>}
                <button type="button" className="dp-chip-x" aria-label={`${ymdLabel(kYmd(c.start))} 빼기`} onClick={() => setCands((l) => l.filter((x) => x.start !== c.start))}>✕</button>
              </span>
            ))}
          </div>
          {lostAnswers > 0 && <p className="dp-hint">⚠️ 뺀 날짜에 들어온 응답 {lostAnswers}개는 사라져요.</p>}
          {cands.some((c) => !c.old) && <p className="dp-hint">이미 응답한 사람에게 새 날짜에도 답해 달라고 알려 드려요.</p>}
        </div>
        <div className="form-grid-2">
          <div className="field"><label htmlFor="dpe-loc">장소</label><input id="dpe-loc" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} placeholder="예: 홍대 ○○" /></div>
          <div className="field"><label>응답 마감</label><DateField value={deadline} onChange={setDeadline} min={toYmd(new Date().toISOString())} clearable placeholder="없음" /></div>
        </div>
        <div className="field"><label htmlFor="dpe-url">장소 링크</label><input id="dpe-url" type="url" inputMode="url" value={locationUrl} onChange={(e) => setLocationUrl(e.target.value)} maxLength={500} placeholder="https://naver.me/…" /></div>
        <div className="field"><label htmlFor="dpe-note">하고 싶은 말</label><textarea id="dpe-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} /></div>
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>닫기</button>
          <button className="btn btn-primary" disabled={busy || !title.trim() || cands.length < 2} onClick={save}>{busy ? "저장 중…" : "저장"}</button>
        </div>
      </div>
    </div>
  );
}
