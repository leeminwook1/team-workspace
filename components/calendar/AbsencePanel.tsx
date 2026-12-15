"use client";

// 부재·휴가 — 달력 위 "🏖 부재" 버튼과 이 달 부재 줄, 등록·수정·삭제 창.
// 등록하면 과 아침 브리핑(텔레그램)·일정 담당자 지정 경고·업무현황 양식지에 반영된다.
// 권한은 API(canManageAbsence)가 최종 판단 — 여기서는 버튼을 보일지만 정한다.
import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { ModalClose } from "@/components/ModalClose";
import { DateField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { ABSENCE_LABEL, HALF_DAY_TYPES, type AbsenceType } from "@/lib/absenceTypes";
import "./absence.css";

export type AbsenceItem = {
  id: string; user: { id: string; name: string } | null; team: { id: string; name: string; color: string } | null;
  type: AbsenceType; typeLabel: string; startDate: string; endDate: string; note: string;
};
type Me = { id: string; name: string; role: string; teamId: string | null };

const ORG = ["admin", "manager", "deputy", "secretary"];
const LEAD = ["leader", "vice_leader"];
const TYPE_EMOJI: Record<AbsenceType, string> = { vacation: "🏖", half_am: "🌅", half_pm: "🌇", business: "🚗", training: "📚", etc: "📌" };
const ymd = (iso: string) => iso.slice(0, 10);
const md = (iso: string) => { const d = new Date(iso); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };
const span = (a: AbsenceItem) => (ymd(a.startDate) === ymd(a.endDate) ? md(a.startDate) : `${md(a.startDate)}~${md(a.endDate)}`);
const todayKst = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

function useMe(): Me | null {
  const { data } = useSession();
  const u = data?.user as any;
  return u?.id ? { id: String(u.id), name: u.name ?? "", role: u.role ?? "", teamId: u.teamId ?? null } : null;
}
const canManage = (me: Me | null, a: AbsenceItem) =>
  !!me && (a.user?.id === me.id || ORG.includes(me.role) || (LEAD.includes(me.role) && !!me.teamId && a.team?.id === me.teamId));

/** 달력에 보이는 기간의 부재 — 범위가 바뀌거나 누가 등록·수정하면 다시 불러온다 */
export function useAbsences(range: { from: string; to: string } | null) {
  const [list, setList] = useState<AbsenceItem[]>([]);
  const [loaded, setLoaded] = useState(false); // 처음 불러오기 전엔 "없음"이라고 말하지 않기
  const load = useCallback(async () => {
    if (!range) return;
    try {
      const r = await fetch(`/api/absences?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`);
      if (r.ok) { setList((await r.json()).absences ?? []); setLoaded(true); }
    } catch { /* 달력은 그대로 — 부재 줄만 빈다 */ }
  }, [range]);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["absence"]);
  return { list, loaded, reload: load };
}

/** 달력 위 한 줄 — 이 달에 부재가 있으면 이름·종류·날짜를 보여 주고, 누르면 부재 창 */
export function AbsenceStrip({ list, loaded, monthDate, onOpen }: { list: AbsenceItem[]; loaded: boolean; monthDate: Date | null; onOpen: () => void }) {
  const inMonth = useMemo(() => {
    if (!monthDate) return [];
    const y = monthDate.getFullYear(), m = monthDate.getMonth();
    const first = `${y}-${String(m + 1).padStart(2, "0")}-01`;
    const last = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
    return list.filter((a) => ymd(a.startDate) <= last && ymd(a.endDate) >= first);
  }, [list, monthDate]);
  // 비어 있으면 PC는 숨김(툴바의 🏖 부재 버튼), 모바일은 툴바가 좁아 이 줄이 등록 입구 (CSS)
  if (inMonth.length === 0) return !loaded ? null : (
    <button type="button" className="abs-strip empty" onClick={onOpen}>
      <span className="abs-strip-head">🏖 이 달 부재 없음</span>
      <span className="abs-strip-list">연차·출장 등록하기 ›</span>
    </button>
  );
  const shown = inMonth.slice(0, 4);
  return (
    <button type="button" className="abs-strip" onClick={onOpen} title="부재·휴가 보기·등록">
      <span className="abs-strip-head">🏖 이 달 부재 <b>{inMonth.length}</b></span>
      <span className="abs-strip-list">
        {shown.map((a) => (
          <span key={a.id} className="abs-strip-item"><b>{a.user?.name ?? "?"}</b> {a.typeLabel} {span(a)}</span>
        ))}
        {inMonth.length > shown.length && <span className="abs-strip-item">외 {inMonth.length - shown.length}건</span>}
      </span>
    </button>
  );
}

/** 부재 창 — 위: 등록(또는 고르면 수정) / 아래: 이 기간 부재 목록 */
export default function AbsencePanel({ list, loaded, onClose, onChanged }: { list: AbsenceItem[]; loaded: boolean; onClose: () => void; onChanged: () => void }) {
  const me = useMe();
  const confirm = useConfirm();
  const forOthers = !!me && (ORG.includes(me.role) || (LEAD.includes(me.role) && !!me.teamId));
  const [people, setPeople] = useState<{ id: string; name: string; team?: string }[]>([]);
  const [whoQ, setWhoQ] = useState(""); // 누구 목록 좁히기 (부장단)
  const [edit, setEdit] = useState<AbsenceItem | null>(null);
  const blank = { userId: "", type: "vacation" as AbsenceType, startDate: todayKst(), endDate: todayKst(), note: "" };
  const [form, setForm] = useState(blank);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const half = HALF_DAY_TYPES.includes(form.type);

  // 과장·부과장은 우리 과 사람, 부장단·관리자는 모든 사람 중에서 고를 수 있다 (기본은 나)
  useEffect(() => {
    if (!forOthers || !me) return;
    const url = ORG.includes(me.role) ? "/api/users" : `/api/users?team=${me.teamId}`;
    fetch(url).then((r) => (r.ok ? r.json() : null)).then((d) => {
      setPeople((d?.users ?? []).filter((u: any) => u.id !== me.id && u.role !== "admin").map((u: any) => ({ id: u.id, name: u.name, team: u.team })));
    }).catch(() => {});
  }, [forOthers, me?.id, me?.role, me?.teamId]); // eslint-disable-line react-hooks/exhaustive-deps

  function startEdit(a: AbsenceItem) {
    setEdit(a); setErr(""); setMsg("");
    setForm({ userId: a.user?.id ?? "", type: a.type, startDate: ymd(a.startDate), endDate: ymd(a.endDate), note: a.note ?? "" });
  }
  function reset() { setEdit(null); setForm(blank); setErr(""); }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!me) return;
    setErr(""); setMsg("");
    const endDate = half ? form.startDate : form.endDate;
    if (endDate < form.startDate) { setErr("끝나는 날이 시작보다 빨라요."); return; }
    setBusy(true);
    const payload = { type: form.type, startDate: form.startDate, endDate, note: form.note.trim() };
    const res = await fetch(edit ? `/api/absences/${edit.id}` : "/api/absences", {
      method: edit ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(edit ? payload : { ...payload, userId: form.userId || me.id }),
    }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) { setErr(d?.error ?? "저장하지 못했어요."); return; }
    const who = edit ? edit.user?.name : form.userId ? people.find((p) => p.id === form.userId)?.name : "내";
    const when = endDate === form.startDate ? form.startDate.slice(5).replace("-", "/") : `${form.startDate.slice(5).replace("-", "/")}~${endDate.slice(5).replace("-", "/")}`;
    setMsg(`${edit ? "고쳤어요" : "등록했어요"} — ${who === "내" ? "내" : `${who}님`} ${ABSENCE_LABEL[form.type]} ${when.replace(/(^|~)0/g, "$1")}`);
    reset();
    onChanged();
  }

  async function remove(a: AbsenceItem) {
    if (!(await confirm({ title: "부재 지우기", message: `${a.user?.name ?? "?"} ${a.typeLabel} (${span(a)})을 지울까요?`, confirmText: "지우기", danger: true }))) return;
    const res = await fetch(`/api/absences/${a.id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) { if (edit?.id === a.id) reset(); onChanged(); }
    else await confirm({ title: "알림", message: "지우지 못했어요.", confirmText: "확인", alert: true });
  }

  const sorted = [...list].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const mine = sorted.filter((a) => a.user?.id === me?.id);
  const others = sorted.filter((a) => a.user?.id !== me?.id);

  return (
    <div className="modal-overlay">
      <div className="modal abs-modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>🏖 부재·휴가</h2>
        <p className="abs-intro">연차·반차·출장처럼 자리에 없는 날을 적어 두면 <b>과 아침 브리핑</b>에 나오고, 그날 일정 담당자로 지정할 때 경고가 떠요.</p>

        <form className="abs-form" onSubmit={submit}>
          <div className="abs-form-head">
            <b>{edit ? `${edit.user?.name ?? ""} 부재 고치기` : "부재 등록"}</b>
            {edit && <button type="button" className="btn btn-ghost btn-xs" onClick={reset}>새로 등록하기</button>}
          </div>
          {forOthers && !edit && (
            <div className="field">
              <label>누구 {people.length === 0 && <em className="tf-label-sub">사람 목록 불러오는 중…</em>}</label>
              {/* 부장단은 전체 사람이라 목록이 길다 — 이름·과로 먼저 좁힌다 */}
              {people.length > 30 && (
                <input className="abs-who-q" value={whoQ} onChange={(e) => setWhoQ(e.target.value)} placeholder="이름·과로 좁히기" />
              )}
              <select value={form.userId} onChange={(e) => setForm({ ...form, userId: e.target.value })}>
                <option value="">나 ({me?.name})</option>
                {people.filter((p) => p.id === form.userId || !whoQ.trim() || p.name.includes(whoQ.trim()) || (p.team ?? "").includes(whoQ.trim()))
                  .map((p) => <option key={p.id} value={p.id}>{p.name}{p.team && ORG.includes(me?.role ?? "") ? ` · ${p.team}` : ""}</option>)}
              </select>
            </div>
          )}
          <div className="field">
            <label>종류</label>
            <div className="tf-chips">
              {(Object.keys(ABSENCE_LABEL) as AbsenceType[]).map((t) => (
                <button type="button" key={t} className={`chip chip-btn${form.type === t ? " sel" : ""}`} aria-pressed={form.type === t}
                  onClick={() => setForm({ ...form, type: t })}>{TYPE_EMOJI[t]} {ABSENCE_LABEL[t]}</button>
              ))}
            </div>
          </div>
          <div className="form-grid-2">
            <div className="field">
              <label>{half ? "날짜" : "첫날"}</label>
              <DateField value={form.startDate} onChange={(v) => setForm((f) => ({ ...f, startDate: v, endDate: f.endDate < v ? v : f.endDate }))} />
            </div>
            {!half && (
              <div className="field">
                <label>마지막 날 <em className="tf-label-sub">하루면 그대로</em></label>
                <DateField value={form.endDate} min={form.startDate} onChange={(v) => setForm({ ...form, endDate: v })} />
              </div>
            )}
          </div>
          <div className="field">
            <label>메모 <em className="tf-label-sub">선택</em></label>
            <input value={form.note} maxLength={200} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="예: 가족 여행 · 지방 출장" />
          </div>
          {err && <p className="err-msg">{err}</p>}
          {msg && <p className="abs-ok">✅ {msg}</p>}
          <div className="modal-actions">
            <button className="btn btn-primary" disabled={busy || !me}>{busy ? "저장 중…" : edit ? "고친 내용 저장" : "등록"}</button>
          </div>
        </form>

        <div className="abs-sec-label">이 달력 기간의 부재 {sorted.length > 0 && <b>{sorted.length}</b>}</div>
        {sorted.length === 0 ? (
          <p className="muted-note abs-empty">{loaded ? "아직 등록된 부재가 없어요." : "불러오는 중…"}</p>
        ) : (
          <div className="abs-list">
            {[...mine, ...others].map((a) => (
              <div className={`abs-row${edit?.id === a.id ? " editing" : ""}`} key={a.id}>
                <span className="abs-name">{a.user?.id === me?.id ? "나" : a.user?.name ?? "?"}</span>
                <span className={`abs-type t-${a.type}`}>{a.typeLabel}</span>
                <span className="abs-period">{span(a)}</span>
                {a.note && <span className="abs-note">· {a.note}</span>}
                {canManage(me, a) && (
                  <span className="abs-acts">
                    <button type="button" className="btn btn-ghost btn-xs" onClick={() => startEdit(a)}>수정</button>
                    <button type="button" className="btn btn-ghost btn-xs" onClick={() => remove(a)}>지우기</button>
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
        <p className="abs-tip">💡 텔레그램에서도 <code>/부재 연차 12/24-12/26</code>처럼 바로 등록할 수 있어요.</p>
      </div>
    </div>
  );
}
