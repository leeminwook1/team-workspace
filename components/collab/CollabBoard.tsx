"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ModalClose } from "@/components/ModalClose";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { useAutoRefresh } from "@/components/useAutoRefresh";

type Dept = { id: string; name: string; color: string };
type Req = {
  id: string; from: { id: string; name: string }; to: { id: string; name: string };
  title: string; description: string; location: string; startDate: string; endDate: string; allDay: boolean;
  status: "pending" | "accepted" | "declined" | "done" | "cancelled";
  requestedBy: { id: string; name: string } | null; respondedBy: { id: string; name: string } | null;
  responseNote: string; taskId: string | null; createdAt: string;
  canRespond: boolean; canCancel: boolean; canDone: boolean;
};

const STATUS: Record<Req["status"], [string, string]> = {
  pending: ["답변 대기", "wait"], accepted: ["수락됨", "ok"], declined: ["거절됨", "no"], done: ["완료", "done"], cancelled: ["취소됨", "off"],
};
const KST = 9 * 3600_000;
const pad = (n: number) => String(n).padStart(2, "0");
function when(r: { startDate: string; endDate: string; allDay: boolean }) {
  const f = (iso: string) => { const k = new Date(new Date(iso).getTime() + KST); return { d: `${k.getUTCMonth() + 1}/${k.getUTCDate()}(${"일월화수목금토"[k.getUTCDay()]})`, t: `${pad(k.getUTCHours())}:${pad(k.getUTCMinutes())}` }; };
  const s = f(r.startDate), e = f(r.endDate);
  if (r.allDay) return s.d === e.d ? `${s.d} 종일` : `${s.d}~${e.d}`;
  return s.d === e.d ? `${s.d} ${s.t}–${e.t}` : `${s.d} ${s.t} ~ ${e.d} ${e.t}`;
}

export default function CollabBoard({ depts, myTeamId, isOrg }: { depts: Dept[]; myTeamId: string | null; isOrg: boolean }) {
  const [list, setList] = useState<Req[] | null>(null);
  const [tab, setTab] = useState<"in" | "out" | "all">(isOrg ? "all" : "in");
  const [creating, setCreating] = useState(false);
  const [accepting, setAccepting] = useState<Req | null>(null);
  const [err, setErr] = useState("");
  const confirm = useConfirm();

  const load = useCallback(async () => {
    const r = await fetch("/api/collab").then((x) => (x.ok ? x.json() : null)).catch(() => null);
    setList(r?.requests ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["collab"]);

  const shown = (list ?? []).filter((r) => tab === "all" || (tab === "in" ? r.to.id === myTeamId : r.from.id === myTeamId));
  const pendingIn = (list ?? []).filter((r) => r.status === "pending" && (isOrg || r.to.id === myTeamId)).length;

  async function act(r: Req, action: string, extra?: Record<string, unknown>) {
    setErr("");
    const res = await fetch(`/api/collab/${r.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
    const d = await res.json().catch(() => ({} as any));
    if (!res.ok) { setErr(d.error ?? "처리하지 못했어요."); return false; }
    await load();
    return true;
  }
  async function decline(r: Req) {
    const note = window.prompt("거절 사유를 적어주세요 (요청한 사람에게 전달돼요)", "");
    if (note === null) return;
    await act(r, "decline", { note });
  }
  async function cancel(r: Req) {
    const ok = await confirm({ title: "요청 취소", message: r.status === "accepted" ? "이미 수락된 요청이에요. 취소하면 만들어진 일정도 휴지통으로 가요. 취소할까요?" : "이 협업 요청을 취소할까요?", confirmText: "요청 취소", danger: true });
    if (ok) await act(r, "cancel");
  }

  return (
    <div className="cb-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">협업 요청</h1>
          <p className="page-sub">다른 과에 일을 부탁해요 (예: 디자인 → 행사 포스터, 음향 → 마이크 지원). 받은 과 과장·부과장이 수락하면 두 과 달력에 일정이 함께 생겨요.</p>
        </div>
        <button className="btn btn-primary" onClick={() => setCreating(true)}>+ 요청 보내기</button>
      </div>

      <div className="seg cb-tabs" role="tablist">
        {!isOrg && <button type="button" className={tab === "in" ? "on" : ""} onClick={() => setTab("in")}>받은 요청{pendingIn > 0 && <b className="cb-badge">{pendingIn}</b>}</button>}
        {!isOrg && <button type="button" className={tab === "out" ? "on" : ""} onClick={() => setTab("out")}>보낸 요청</button>}
        <button type="button" className={tab === "all" ? "on" : ""} onClick={() => setTab("all")}>전체{isOrg && pendingIn > 0 && <b className="cb-badge">{pendingIn}</b>}</button>
      </div>
      {err && <p className="err-msg">{err}</p>}

      {list === null ? <p className="muted-note">불러오는 중…</p> : shown.length === 0 ? (
        <p className="muted-note">{tab === "in" ? "아직 받은 요청이 없어요. 다른 과가 우리 과에 부탁하면 여기에 보여요. 우리가 부탁할 일은 ‘＋ 요청 보내기’로 보내요." : tab === "out" ? "보낸 요청이 없어요. 다른 과의 도움이 필요하면 [+ 요청 보내기]를 눌러주세요." : "협업 요청이 없어요."}</p>
      ) : (
        <div className="cb-list">
          {shown.map((r) => (
            <article key={r.id} className={`card cb-card st-${STATUS[r.status][1]}`}>
              <div className="cb-head">
                <span className="cb-route">{r.from.name} <span aria-hidden>→</span> {r.to.name}</span>
                <span className={`cb-status ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span>
              </div>
              <h3 className="cb-title">{r.title}</h3>
              <p className="cb-meta">🗓 {when(r)}{r.location && ` · 📍 ${r.location}`}{r.requestedBy && ` · 요청 ${r.requestedBy.name}`}</p>
              {r.description && <p className="cb-desc">{r.description}</p>}
              {r.responseNote && <p className="cb-note">{r.status === "declined" ? "거절 사유" : "전달"}: {r.responseNote}{r.respondedBy && ` — ${r.respondedBy.name}`}</p>}
              <div className="cb-actions">
                {r.taskId && r.status !== "cancelled" && <Link className="btn btn-line btn-sm" href={`/calendar?task=${r.taskId}`}>일정 보기</Link>}
                {r.canRespond && <button className="btn btn-primary btn-sm" onClick={() => setAccepting(r)}>수락</button>}
                {r.canRespond && <button className="btn btn-line btn-sm" onClick={() => decline(r)}>거절</button>}
                {r.canDone && <button className="btn btn-line btn-sm" onClick={() => act(r, "done")}>완료</button>}
                {r.canCancel && <button className="btn btn-danger btn-sm" onClick={() => cancel(r)}>요청 취소</button>}
              </div>
            </article>
          ))}
        </div>
      )}

      {creating && <CreateModal depts={depts} myTeamId={myTeamId} isOrg={isOrg} onClose={() => setCreating(false)} onSaved={() => { setCreating(false); setTab(isOrg ? "all" : "out"); load(); }} />}
      {accepting && <AcceptModal r={accepting} onClose={() => setAccepting(null)} onAccept={async (assignees, note) => { if (await act(accepting, "accept", { assignees, note })) setAccepting(null); }} />}
    </div>
  );
}

function CreateModal({ depts, myTeamId, isOrg, onClose, onSaved }: { depts: Dept[]; myTeamId: string | null; isOrg: boolean; onClose: () => void; onSaved: () => void }) {
  const today = (() => { const k = new Date(Date.now() + KST); return `${k.getUTCFullYear()}-${pad(k.getUTCMonth() + 1)}-${pad(k.getUTCDate())}`; })();
  const [fromTeamId, setFrom] = useState(myTeamId ?? depts[0]?.id ?? "");
  const [toTeamId, setTo] = useState("");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [allDay, setAllDay] = useState(true);
  const [start, setStart] = useState("10:00");
  const [end, setEnd] = useState("12:00");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const targets = depts.filter((d) => d.id !== fromTeamId);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!toTeamId) { setErr("요청할 과를 골라주세요."); return; }
    if (allDay && endDate < date) { setErr("끝나는 날이 시작보다 빨라요."); return; }
    if (!allDay && end <= start) { setErr("끝나는 시각이 시작보다 빨라요."); return; }
    setBusy(true);
    const when = allDay
      ? { startDate: date, endDate, allDay: true }
      : { startDate: new Date(`${date}T${start}`).toISOString(), endDate: new Date(`${date}T${end}`).toISOString(), allDay: false };
    const res = await fetch("/api/collab", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fromTeamId, toTeamId, title, location, description, ...when }) });
    const d = await res.json().catch(() => ({} as any));
    setBusy(false);
    if (!res.ok) { setErr(d.error ?? "보내지 못했어요."); return; }
    onSaved();
  }

  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>협업 요청 보내기</h2>
        <form onSubmit={submit}>
          {isOrg && (
            <div className="field"><label>보내는 과</label>
              <select value={fromTeamId} onChange={(e) => { setFrom(e.target.value); if (e.target.value === toTeamId) setTo(""); }}>
                {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
          )}
          <div className="field"><label>요청할 과</label>
            <div className="tf-chips">
              {targets.map((d) => (
                <button key={d.id} type="button" className={`chip chip-btn${toTeamId === d.id ? " sel" : ""}`} onClick={() => setTo(d.id)}>
                  <span className="dot" style={{ background: d.color }} />{d.name}
                </button>
              ))}
            </div>
          </div>
          <div className="field"><label>무엇을 부탁하나요</label><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="예: 연말행사 포스터 / 무선 마이크 2개 지원" required /></div>
          <div className="tf-when">
            <div className="switch-row">
              <span style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-soft)" }}>하루 종일</span>
              <button type="button" role="switch" aria-checked={allDay} className={`toggle${allDay ? " on" : ""}`} onClick={() => setAllDay(!allDay)}><span className="toggle-knob" /></button>
            </div>
            {allDay ? (
              <div className="form-grid-2">
                <div className="field"><label>시작일</label><DateField value={date} onChange={(v) => { setDate(v); if (endDate < v) setEndDate(v); }} /></div>
                <div className="field"><label>마감·종료일</label><DateField value={endDate} min={date} onChange={setEndDate} /></div>
              </div>
            ) : (
              <>
                <div className="field"><label>날짜</label><DateField value={date} onChange={setDate} /></div>
                <div className="form-grid-2">
                  <div className="field"><label>시작</label><TimeField value={start} onChange={setStart} /></div>
                  <div className="field"><label>끝</label><TimeField value={end} onChange={setEnd} /></div>
                </div>
              </>
            )}
          </div>
          <div className="field"><label>장소 (선택)</label><input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} /></div>
          <div className="field"><label>자세한 내용 (선택)</label><textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} placeholder="크기·수량·참고 자료·연락처 등" /></div>
          {err && <p className="err-msg">{err}</p>}
          <div className="modal-actions"><button className="btn btn-primary" disabled={busy}>{busy ? "보내는 중…" : "요청 보내기"}</button></div>
        </form>
      </div>
    </div>
  );
}

function AcceptModal({ r, onClose, onAccept }: { r: Req; onClose: () => void; onAccept: (assignees: string[], note: string) => Promise<void> }) {
  const [members, setMembers] = useState<{ id: string; name: string }[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch(`/api/users?team=${r.to.id}`).then((x) => (x.ok ? x.json() : { users: [] })).then((d) => setMembers((d.users ?? []).filter((u: any) => ["leader", "vice_leader", "member"].includes(u.role)))).catch(() => setMembers([]));
  }, [r.to.id]);
  const toggle = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>요청 수락</h2>
        <p className="page-sub" style={{ margin: "-8px 0 14px" }}><b>{r.title}</b> — {r.from.name} · {when(r)}<br />수락하면 {r.to.name}·{r.from.name} 달력에 일정이 함께 생겨요.</p>
        <div className="field"><label>맡을 사람 ({r.to.name})</label>
          {members === null ? <div className="tf-loading">불러오는 중…</div> : (
            <div className="tf-chips">{members.map((m) => <button key={m.id} type="button" className={`chip chip-btn${picked.has(m.id) ? " sel" : ""}`} onClick={() => toggle(m.id)}>{m.name}</button>)}</div>
          )}
        </div>
        <div className="field"><label>전달할 말 (선택)</label><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="예: 시안은 12/10까지 보내드릴게요" /></div>
        <div className="modal-actions"><button className="btn btn-primary" disabled={busy} onClick={async () => { setBusy(true); await onAccept(Array.from(picked), note); setBusy(false); }}>{busy ? "처리 중…" : "수락하고 일정 만들기"}</button></div>
      </div>
    </div>
  );
}
