"use client";

import { useEffect, useMemo, useState } from "react";
import { DateField } from "@/components/DateTimePicker";
import { ModalClose } from "@/components/ModalClose";
import { useConfirm } from "@/components/ConfirmProvider";
import { EVENT_STAGES, EVENT_TEMPLATES, EVENT_TYPES, type EventStage, type EventType } from "@/lib/eventTemplates";

// 행사 = 프로젝트 — 단계·마일스톤·과별 진행·총괄 책임자·과별 할 일 보기 (EventKanban에서 쓴다)

type Team = { id: string; name: string; color: string };
type Item = { id: string; title: string; status: "todo" | "doing" | "hold" | "review" | "done"; teamId?: string | null; assignee: { id: string; name: string } | null; dueDate: string | null; note: string; ownerId?: string | null; visibility?: "all" | "leads" | "me" };
export type Milestone = { id: string; title: string; offset: number | null; date: string | null; done: boolean; time?: string; round?: string; mtype?: "" | "check" | "rehearsal" | "meeting" | "deadline"; visibility?: "all" | "leads" | "me"; teamId?: string | null; assignee?: { id: string; name: string } | null };
export const MTYPE: Record<string, { label: string; color: string }> = {
  check: { label: "점검", color: "#f0466e" }, rehearsal: { label: "리허설", color: "#7c5cff" },
  meeting: { label: "회의", color: "#12b3a6" }, deadline: { label: "마감", color: "#e8951b" },
};
const ROUNDS = ["", "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧"];

const KST = 9 * 3600_000;
const ymd = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + KST).toISOString().slice(0, 10) : "");
const md = (iso: string) => { const d = new Date(new Date(iso).getTime() + KST); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${"일월화수목금토"[d.getUTCDay()]})`; };
const today0 = () => { const t = new Date(); t.setHours(0, 0, 0, 0); return t.getTime(); };
const daysTo = (iso: string) => { const d = new Date(iso); d.setHours(0, 0, 0, 0); return Math.round((d.getTime() - today0()) / 86_400_000); };
export const isLate = (it: Item) => it.status !== "done" && !!it.dueDate && daysTo(it.dueDate) < 0;
const teamOfItem = (it: Item, teams: Team[]) => it.teamId ?? teams[0]?.id ?? "";

/* ── 단계 막대 — 기획 → 준비 → 리허설 → 당일 → 마무리 (관리 권한이면 눌러서 바꾸기) ── */
export function StageBar({ stage, closed, canEdit, onChange }: { stage: EventStage; closed: boolean; canEdit: boolean; onChange: (s: EventStage) => void }) {
  const cur = EVENT_STAGES.findIndex((s) => s.key === stage);
  return (
    <div className={`evp-stages${closed ? " closed" : ""}`} role="list" aria-label="행사 단계">
      {EVENT_STAGES.map((s, i) => (
        <button key={s.key} type="button" role="listitem" disabled={!canEdit} aria-current={i === cur ? "step" : undefined}
          className={`evp-stage${i < cur ? " past" : ""}${i === cur ? " now" : ""}`} onClick={() => canEdit && onChange(s.key)}
          title={canEdit ? `${s.label} 단계로 바꾸기` : s.label}>
          <span className="evp-stage-dot" />{s.label}
        </button>
      ))}
      {closed && <span className="evp-stage-end">종료</span>}
    </div>
  );
}

/* ── 과별 진행 — 전체 % + 과마다 막대·남은 수·지연 수 ── */
export function TeamProgress({ teams, items, onPick }: { teams: Team[]; items: Item[]; onPick?: (teamId: string) => void }) {
  const total = items.length, done = items.filter((i) => i.status === "done").length;
  const late = items.filter(isLate).length;
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="evp-prog">
      <div className="evp-prog-all">
        <b>{total ? `${pct}%` : "할 일 없음"}</b>
        {total > 0 && <span>{done}/{total} 완료</span>}
        {late > 0 && <span className="evp-late">⚠ 지연 {late}</span>}
      </div>
      {/* 과가 하나면 전체 진행과 같은 숫자라 과별 줄은 뺀다 */}
      {teams.length > 1 && total > 0 && (
        <div className="evp-prog-teams">
          {teams.map((t) => {
            const mine = items.filter((i) => teamOfItem(i, teams) === t.id);
            const d = mine.filter((i) => i.status === "done").length;
            const p = mine.length ? Math.round((d / mine.length) * 100) : 0;
            const l = mine.filter(isLate).length;
            return (
              <button type="button" key={t.id} className="evp-prog-team" onClick={() => onPick?.(t.id)} title={`${t.name} 할 일 보기`}>
                <span className="evp-prog-name"><span className="dot" style={{ background: t.color }} />{t.name}</span>
                <span className="evp-prog-bar"><span style={{ width: `${p}%`, background: t.color }} /></span>
                <span className="evp-prog-n">{mine.length ? `${d}/${mine.length}` : "—"}{l > 0 && <em> · 지연 {l}</em>}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ── 마일스톤 — 행사 흐름의 중간 목표 (행사일 기준 D-n이면 행사일을 옮기면 같이 움직인다) ── */
export function MilestonesCard({ milestones, eventDate, type, canEdit, onSave, onTemplate, teams = [], canAssign = false, myId = "" }: {
  milestones: Milestone[]; eventDate: string | null; type: string; canEdit: boolean;
  teams?: { id: string; name: string; color?: string }[]; canAssign?: boolean; myId?: string; // 담당 과·담당자 (담당자 = 그 사람의 TODO)
  onSave: (rows: Milestone[]) => void; onTemplate: (t: EventType) => void;
}) {
  const [open, setOpen] = useState(false);
  const [tplOpen, setTplOpen] = useState(false);
  const next = milestones.find((m) => !m.done && m.date && daysTo(m.date) >= 0);
  return (
    <section className={`card evd-card evp-ms${milestones.length ? "" : " empty"}`}>
      <div className="evd-card-head">
        <h2>◆ 마일스톤{milestones.length > 0 && <span className="evd-count">{milestones.filter((m) => m.done).length}/{milestones.length}</span>}</h2>
        {canEdit && <button className="evd-link" onClick={() => setOpen(true)}>{milestones.length ? "편집" : "+ 만들기"}</button>}
      </div>
      {milestones.length === 0 ? (
        <div className="evd-empty">
          기획안 확정·섭외 완료·리허설처럼 행사까지의 중간 목표를 정해 두면 흐름이 한눈에 보여요.
          {canEdit && (
            <div style={{ marginTop: 8 }}>
              {tplOpen ? (
                <div className="tf-chips">
                  {EVENT_TYPES.map((t) => (
                    <button key={t} type="button" className="chip chip-btn" onClick={() => { setTplOpen(false); onTemplate(t); }}>{EVENT_TEMPLATES[t].emoji} {EVENT_TEMPLATES[t].label}</button>
                  ))}
                </div>
              ) : (
                <button type="button" className="btn btn-line btn-xs" onClick={() => (type && type in EVENT_TEMPLATES ? onTemplate(type as EventType) : setTplOpen(true))}>
                  📋 {type && type in EVENT_TEMPLATES ? `${EVENT_TEMPLATES[type as EventType].label} 템플릿으로 채우기` : "템플릿으로 채우기"}
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <ol className="evp-ms-list">
          {milestones.map((m) => {
            const dd = m.date ? daysTo(m.date) : null;
            const late = !m.done && dd !== null && dd < 0;
            return (
              <li key={m.id} className={`evp-ms-row${m.done ? " done" : ""}${late ? " late" : ""}${next?.id === m.id ? " next" : ""}`}>
                <button type="button" className="evp-ms-check" disabled={!canEdit} aria-pressed={m.done} title={m.done ? "완료 취소" : "완료"}
                  onClick={() => canEdit && onSave(milestones.map((x) => (x.id === m.id ? { ...x, done: !x.done } : x)))}>{m.done ? "✓" : "◆"}</button>
                <span className="evp-ms-title">
                  {m.round && <b className="evp-ms-round">{m.round}</b>}{m.title}
                  {m.visibility && m.visibility !== "all" && <em className="evp-vis">{m.visibility === "me" ? "🔒" : "👔"}</em>}
                  {m.mtype && MTYPE[m.mtype] && <em className="evp-ms-type" style={{ color: MTYPE[m.mtype].color, background: `color-mix(in srgb, ${MTYPE[m.mtype].color} 12%, transparent)` }}>{MTYPE[m.mtype].label}</em>}
                  {(m.assignee || m.teamId) && (
                    <em className="evp-ms-who" title={m.assignee ? "담당자의 TODO에도 들어 있어요" : undefined}>
                      {m.assignee ? `👤 ${m.assignee.name}` : ""}{m.assignee && m.teamId ? " · " : ""}{m.teamId ? teams.find((t) => t.id === m.teamId)?.name ?? "" : ""}
                    </em>
                  )}
                </span>
                <span className="evp-ms-when">
                  {m.date ? md(m.date) : "날짜 미정"}{m.time ? ` ${m.time}` : ""}
                  {/* 행사일 기준 거리는 "행사 n일 전", 오늘 기준은 D-day로 따로 (D-30이 오늘 기준처럼 읽히던 것, QA 12/11) */}
                  {m.offset !== null && <em>{m.offset === 0 ? "행사 당일" : `행사 ${Math.abs(m.offset)}일 ${m.offset < 0 ? "전" : "후"}`}</em>}
                  {!m.done && dd !== null && (late ? <b className="evp-late"> {-dd}일 지남</b> : <b className="evp-dday">{dd === 0 ? "오늘" : `D-${dd}`}</b>)}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {!eventDate && milestones.some((m) => m.offset !== null) && <p className="evp-hint">행사일을 정하면 D-n 마일스톤의 날짜가 정해져요.</p>}
      {open && <MilestonesModal initial={milestones} eventDate={eventDate} teams={teams} canAssign={canAssign} myId={myId} onClose={() => setOpen(false)} onSave={(rows) => { setOpen(false); onSave(rows); }} />}
    </section>
  );
}

function MilestonesModal({ initial, eventDate, onClose, onSave, teams, canAssign, myId }: {
  initial: Milestone[]; eventDate: string | null; onClose: () => void; onSave: (rows: Milestone[]) => void;
  teams: { id: string; name: string }[]; canAssign: boolean; myId: string;
}) {
  // 담당자 후보 — 과를 고르면 그 과 사람, 안 고르면 행사에 들어온 과 전체 + 부장단 (과별로 한 번만 불러온다)
  // group = 어느 과 사람인지 (과 id, 부장단은 "board") — 과를 안 골랐을 때 과별로 묶어 보여 주고, 고르면 담당 과를 채운다
  const [people, setPeople] = useState<Record<string, { id: string; name: string; group: string }[]>>({});
  const loadPeople = (key: string) => {
    if (people[key]) return;
    setPeople((p) => ({ ...p, [key]: [] }));
    const get = (u: string) => fetch(u).then((r) => (r.ok ? r.json() : { users: [] })).then((d) => (d.users ?? []) as any[]).catch(() => [] as any[]);
    const urls = key === "" ? [...teams.map((t) => `/api/users?team=${t.id}`), "/api/users?board=1"] : [`/api/users?team=${key}`];
    const groups = key === "" ? [...teams.map((t) => t.id), "board"] : [key];
    Promise.all(urls.map(get)).then((ls) => {
      const seen = new Set<string>();
      const list = ls.flatMap((us, gi) => us.map((u: any) => ({ ...u, group: groups[gi] })))
        .filter((u) => u.role !== "admin" && !seen.has(u.id) && seen.add(u.id))
        .map((u) => ({ id: u.id as string, name: u.name as string, group: u.group as string }));
      setPeople((p) => ({ ...p, [key]: list }));
    });
  };
  useEffect(() => { loadPeople(""); initial.forEach((m) => m.teamId && loadPeople(m.teamId)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const [rows, setRows] = useState<Milestone[]>(initial.length ? initial : [{ id: "", title: "", offset: eventDate ? -7 : null, date: null, done: false }]);
  const [err, setErr] = useState("");
  const set = (i: number, p: Partial<Milestone>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...p } : r)));
  function save() {
    const clean = rows.filter((r) => r.title.trim());
    if (clean.some((r) => r.offset === null && !r.date)) { setErr("날짜가 없는 마일스톤이 있어요. D-n이나 날짜를 정해 주세요."); return; }
    onSave(clean.map((r) => ({ ...r, title: r.title.trim() })));
  }
  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>◆ 마일스톤</h2>
        <p className="page-sub" style={{ marginTop: -6 }}>{eventDate ? "D-n으로 적으면 행사일을 옮길 때 같이 움직여요. 날짜를 직접 정해도 돼요." : "행사일이 아직 없어서 날짜를 직접 정하거나, D-n으로 적어 두고 행사일을 나중에 정하세요."}</p>
        {rows.map((r, i) => (
          <div className="evp-ms-edit" key={r.id || `n${i}`}>
            <input value={r.title} onChange={(e) => set(i, { title: e.target.value })} placeholder="예: 기획안 확정" maxLength={100} />
            <div className="seg evp-ms-mode">
              <button type="button" className={r.offset !== null ? "on" : ""} onClick={() => set(i, { offset: r.offset ?? -7, date: null })}>D-n</button>
              <button type="button" className={r.offset === null ? "on" : ""} onClick={() => set(i, { offset: null, date: r.date ?? (eventDate ?? new Date().toISOString()) })}>날짜</button>
            </div>
            {r.offset !== null ? (
              <span className="evp-ms-off">
                <select value={r.offset < 0 ? "before" : r.offset > 0 ? "after" : "day"} onChange={(e) => {
                  const n = Math.abs(r.offset ?? 0) || 7;
                  set(i, { offset: e.target.value === "day" ? 0 : e.target.value === "before" ? -n : n });
                }}>
                  <option value="before">행사 전</option><option value="day">행사 당일</option><option value="after">행사 후</option>
                </select>
                {r.offset !== 0 && <><input type="number" min={1} max={365} value={Math.abs(r.offset)} onChange={(e) => { const n = Math.max(1, Math.min(365, Number(e.target.value) || 1)); set(i, { offset: (r.offset ?? 0) < 0 ? -n : n }); }} />일</>}
              </span>
            ) : (
              <DateField value={ymd(r.date)} onChange={(v) => set(i, { date: v ? new Date(`${v}T00:00:00+09:00`).toISOString() : null })} />
            )}
            <button type="button" className="wb-del" aria-label="지우기" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))}>✕</button>
            <div className="evp-ms-extra">
              <select value={r.round ?? ""} onChange={(e) => set(i, { round: e.target.value })} aria-label="회차">
                {ROUNDS.map((x) => <option key={x} value={x}>{x || "회차 없음"}</option>)}
              </select>
              <input value={r.time ?? ""} onChange={(e) => set(i, { time: e.target.value })} placeholder="시간 (예: 14-18)" maxLength={20} />
              <select value={r.mtype ?? ""} onChange={(e) => set(i, { mtype: e.target.value as Milestone["mtype"] })} aria-label="유형">
                <option value="">유형 없음</option>
                {Object.entries(MTYPE).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select>
              <select value={r.visibility ?? "all"} onChange={(e) => set(i, { visibility: e.target.value as Milestone["visibility"] })} aria-label="공개 범위">
                <option value="all">👀 전체</option><option value="leads">👔 과장까지</option><option value="me">🔒 나만</option>
              </select>
            </div>
            <div className="evp-ms-extra evp-ms-assign">
              {teams.length > 0 && (
                <select value={r.teamId ?? ""} aria-label="담당 과" onChange={(e) => {
                  const t = e.target.value || null;
                  if (t) loadPeople(t);
                  set(i, { teamId: t, assignee: null }); // 과를 바꾸면 담당자는 다시 고른다
                }}>
                  <option value="">담당 과 없음</option>
                  {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              )}
              <select value={r.assignee?.id ?? ""} aria-label="담당자" onChange={(e) => {
                const u = (people[r.teamId ?? ""] ?? []).find((x) => x.id === e.target.value);
                // 과를 안 고르고 사람을 고르면 담당 과는 그 사람의 과로 (부장단은 비워 둠)
                const fill = !r.teamId && u && u.group !== "board" ? { teamId: u.group } : {};
                if (fill.teamId) setPeople((p) => (p[fill.teamId!] ? p : { ...p, [fill.teamId!]: (p[""] ?? []).filter((x) => x.group === fill.teamId) }));
                set(i, { assignee: u ? { id: u.id, name: u.name } : null, ...fill });
              }}>
                <option value="">{r.teamId ? "👤 담당자 없음" : "👤 담당자 없음 (과를 먼저 고르면 그 과 사람만)"}</option>
                {(() => {
                  const list = (people[r.teamId ?? ""] ?? []).filter((u) => canAssign || u.id === myId || u.id === r.assignee?.id);
                  if (r.teamId) return list.map((u) => <option key={u.id} value={u.id}>{u.name}</option>);
                  // 과를 안 골랐으면 과별로 묶어서 — 사람이 많아도 찾기 쉽게
                  const groupName = (g: string) => (g === "board" ? "부장단" : teams.find((t) => t.id === g)?.name ?? "");
                  const order = [...teams.map((t) => t.id), "board"];
                  return order.map((g) => {
                    const us = list.filter((u) => u.group === g);
                    return us.length ? <optgroup key={g} label={groupName(g)}>{us.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</optgroup> : null;
                  });
                })()}
                {r.assignee && !(people[r.teamId ?? ""] ?? []).some((u) => u.id === r.assignee!.id) && <option value={r.assignee.id}>{r.assignee.name}</option>}
              </select>
            </div>
          </div>
        ))}
        {rows.length < 40 && <button type="button" className="pe-more" onClick={() => setRows((rs) => [...rs, { id: "", title: "", offset: eventDate ? -7 : null, date: eventDate ? null : new Date().toISOString(), done: false }])}>+ 마일스톤 추가</button>}
        <p className="evp-hint" style={{ marginTop: 8 }}>👤 담당자를 정하면 그 사람의 <b>TODO</b>에 들어가고 알림이 가요 (마감 = 마일스톤 날짜). TODO를 끝내면 마일스톤도 ✓, 마일스톤을 ✓ 하면 TODO도 끝나요.</p>
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-line" onClick={onClose}>취소</button>
          <button type="button" className="btn btn-primary" onClick={save}>저장</button>
        </div>
      </div>
    </div>
  );
}

/* ── 총괄 책임자 고르기 ── */
export function ManagerPicker({ current, onClose, onPick }: { current: string | null; onClose: () => void; onPick: (id: string) => void }) {
  const [users, setUsers] = useState<{ id: string; name: string; role: string; team?: string }[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    fetch("/api/users").then((r) => (r.ok ? r.json() : { users: [] })).then((d) => setUsers((d.users ?? []).filter((u: any) => u.role !== "admin").map((u: any) => ({ id: u.id, name: u.name, role: u.role, team: u.team?.name ?? u.teamName ?? "" })))).catch(() => setUsers([]));
  }, []);
  const shown = useMemo(() => (users ?? []).filter((u) => !q.trim() || u.name.includes(q.trim()) || (u.team ?? "").includes(q.trim())).slice(0, 60), [users, q]);
  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>총괄 책임자</h2>
        <p className="page-sub" style={{ marginTop: -6 }}>행사 전체 진행을 챙기는 사람이에요.</p>
        <input className="evp-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름·과 검색" autoFocus />
        <div className="evp-pick-list">
          {users === null ? <p className="muted-note">불러오는 중…</p> : shown.map((u) => (
            <button type="button" key={u.id} className={`evp-pick${u.id === current ? " on" : ""}`} onClick={() => onPick(u.id)}>
              <b>{u.name}</b><span>{u.team}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── 과별 할 일 보기 — 과마다 묶어서 (남은 일 먼저, 마감 가까운 순) ── */
export function TeamItemsView({ teams, items, myTeamId, canAddFor, canEdit, onOpen, onAdd, onToggle }: {
  teams: Team[]; items: Item[]; myTeamId: string | null;
  canAddFor: (teamId: string) => boolean; canEdit: (it: Item) => boolean;
  onOpen: (it: Item) => void; onAdd: (teamId: string) => void; onToggle: (it: Item) => void;
}) {
  const order = [...teams].sort((a, b) => (a.id === myTeamId ? -1 : b.id === myTeamId ? 1 : 0));
  const sort = (a: Item, b: Item) => (a.status === "done") === (b.status === "done")
    ? (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9")
    : a.status === "done" ? 1 : -1;
  const ST: Record<Item["status"], string> = { todo: "할 일", doing: "진행중", hold: "보류", review: "🔎 점검 대기", done: "완료" };
  return (
    <div className="evp-teams">
      {order.map((t) => {
        const list = items.filter((i) => teamOfItem(i, teams) === t.id).sort(sort);
        const done = list.filter((i) => i.status === "done").length;
        return (
          <section key={t.id} className="card evp-team">
            <div className="evp-team-head">
              <b><span className="dot" style={{ background: t.color }} />{t.name}{t.id === myTeamId && <em> 우리 과</em>}</b>
              <span className="evp-team-n">{list.length ? `${done}/${list.length}` : "할 일 없음"}</span>
            </div>
            {list.length === 0 && <p className="evd-empty">아직 이 과 할 일이 없어요.</p>}
            <ul className="evp-items">
              {list.map((it) => {
                const late = isLate(it);
                const editable = canEdit(it);
                return (
                  <li key={it.id} className={`evp-item st-${it.status}${late ? " late" : ""}`}>
                    <button type="button" className="evp-item-check" disabled={!editable} aria-pressed={it.status === "done"} title={it.status === "done" ? "완료 취소" : "완료"} onClick={() => editable && onToggle(it)}>{it.status === "done" ? "✓" : ""}</button>
                    <button type="button" className="evp-item-body" disabled={!editable} onClick={() => editable && onOpen(it)}>
                      <span className="evp-item-title">{it.visibility && it.visibility !== "all" && <em className="evp-vis">{it.visibility === "me" ? "🔒" : "👔"}</em>}{it.title}</span>
                      <span className="evp-item-meta">
                        {it.status !== "todo" && it.status !== "done" && <em className={`evp-st st-${it.status}`}>{ST[it.status]}</em>}
                        {it.assignee && <span>👤 {it.assignee.name}</span>}
                        {it.dueDate && <span className={late ? "evp-late" : ""}>⏰ {md(it.dueDate)}{late ? " 지남" : ""}</span>}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {canAddFor(t.id) && <button type="button" className="kb-add" onClick={() => onAdd(t.id)}>+ {t.name} 할 일 추가</button>}
          </section>
        );
      })}
    </div>
  );
}

/** 템플릿 적용 확인 */
export function useTemplateConfirm() {
  const confirm = useConfirm();
  return (t: EventType) => confirm({
    title: `${EVENT_TEMPLATES[t].label} 템플릿`,
    message: `마일스톤 ${EVENT_TEMPLATES[t].milestones.length}개와 기본 할 일 ${EVENT_TEMPLATES[t].items.length}개를 더할까요? 이미 있는 이름은 건너뛰어요. 할 일은 우리 과로 들어가요.`,
    confirmText: "더하기",
  });
}
