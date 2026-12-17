"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ModalClose } from "@/components/ModalClose";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { Icon } from "@/components/icons";

type Person = { id: string; name: string };
type Plan = {
  id: string; createdBy: Person; members: Person[]; startAt: string; endAt: string;
  place: string; placeUrl: string; ownGear: boolean; gearNote: string; staff: string;
  ownConcept: boolean; concept: string; taskId: string | null;
  equipment: { id: string; name: string; pending: boolean }[]; canEdit: boolean;
};
type Res = { id: string; name: string; status?: string; category: { id: string; name: string } | null; ownerTeam?: { id: string; name?: string } | null };

const KST = 9 * 3600_000;
const pad = (n: number) => String(n).padStart(2, "0");
const k = (iso: string) => new Date(new Date(iso).getTime() + KST);
function whenText(s: string, e: string) {
  const a = k(s), b = k(e);
  return `${a.getUTCMonth() + 1}/${a.getUTCDate()}(${"일월화수목금토"[a.getUTCDay()]}) ${pad(a.getUTCHours())}:${pad(a.getUTCMinutes())}–${pad(b.getUTCHours())}:${pad(b.getUTCMinutes())}`;
}

/** 과제 → 출사 계획 (올리면 과 달력에 출사 일정 + 장비 예약, 과장에게 알림) */
export default function ShootPlans({ assignmentId, teamId, closed, meId, onChanged }: { assignmentId: string; teamId: string; closed: boolean; meId: string; onChanged?: () => void }) {
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [canPlan, setCanPlan] = useState(false);
  const [editing, setEditing] = useState<Plan | "new" | null>(null);
  const [err, setErr] = useState("");
  const confirm = useConfirm();

  const load = useCallback(async () => {
    const r = await fetch(`/api/assignments/${assignmentId}/plans`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    setPlans(r?.plans ?? []);
    setCanPlan(!!r?.canPlan);
  }, [assignmentId]);
  useEffect(() => { load(); }, [load]);

  async function remove(p: Plan) {
    if (!(await confirm({ title: "출사 계획 지우기", message: "출사 계획을 지울까요? 과 달력의 출사 일정과 장비 예약도 함께 취소돼요.", confirmText: "지우기", danger: true }))) return;
    const r = await fetch(`/api/assignments/${assignmentId}/plans/${p.id}`, { method: "DELETE" });
    if (!r.ok) { setErr((await r.json().catch(() => ({}))).error ?? "지우지 못했어요."); return; }
    load(); onChanged?.();
  }

  if (!plans) return null;
  if (plans.length === 0 && (!canPlan || closed)) return null;
  return (
    <section className="card sp-card">
      <div className="sp-head">
        <h2><Icon name="camera" size={16} /> 출사 계획 {plans.length > 0 && <span>{plans.length}</span>}</h2>
        {canPlan && !closed && <button className="btn btn-primary btn-sm" onClick={() => setEditing("new")}>+ 출사 계획 올리기</button>}
      </div>
      {plans.length === 0 && <p className="sp-empty">과제 사진을 내기 전에 출사 계획부터 올려 주세요. 올리면 과 달력에 출사 일정이 생기고 장비도 함께 예약돼요.</p>}
      {err && <p className="err-msg">{err}</p>}
      {plans.map((p) => (
        <div className="sp-item" key={p.id}>
          <div className="sp-item-head">
            <b>{whenText(p.startAt, p.endAt)}</b>
            {(p.place || p.placeUrl) && (p.placeUrl
              ? <a className="mt-place-link" href={p.placeUrl} target="_blank" rel="noopener noreferrer">📍 {p.place || "장소 보기"} ↗</a>
              : <span className="sp-place">📍 {p.place}</span>)}
          </div>
          <div className="sp-rows">
            <div><em>같이 가는 사람</em>{p.members.map((m) => m.name).join(", ")}</div>
            {(p.equipment.length > 0 || p.ownGear) && (
              <div><em>장비</em>
                {p.equipment.map((e) => `${e.name}${e.pending ? "(승인 대기)" : ""}`).join(", ")}
                {p.ownGear && `${p.equipment.length ? " · " : ""}개인 장비${p.gearNote ? `: ${p.gearNote}` : ""}`}
              </div>
            )}
            {p.staff && <div><em>섭외 인원</em>{p.staff}</div>}
            {p.ownConcept && p.concept && <div><em>촬영 컨셉</em><span className="sp-concept">{p.concept}</span></div>}
          </div>
          <div className="sp-actions">
            {p.taskId && <Link className="btn btn-line btn-xs" href={`/calendar?task=${p.taskId}`}>달력에서 보기</Link>}
            {p.canEdit && !closed && <button className="btn btn-line btn-xs" onClick={() => setEditing(p)}>고치기</button>}
            {p.canEdit && <button className="btn btn-ghost btn-xs" onClick={() => remove(p)}>지우기</button>}
          </div>
        </div>
      ))}
      {editing && (
        <PlanModal assignmentId={assignmentId} teamId={teamId} meId={meId} plan={editing === "new" ? null : editing}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); onChanged?.(); }} />
      )}
    </section>
  );
}

function PlanModal({ assignmentId, teamId, meId, plan, onClose, onSaved }: {
  assignmentId: string; teamId: string; meId: string; plan: Plan | null; onClose: () => void; onSaved: () => void;
}) {
  const ymd = (iso: string) => k(iso).toISOString().slice(0, 10);
  const hm = (iso: string) => { const d = k(iso); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
  const [day, setDay] = useState(plan ? ymd(plan.startAt) : "");
  const [start, setStart] = useState(plan ? hm(plan.startAt) : "14:00");
  const [end, setEnd] = useState(plan ? hm(plan.endAt) : "17:00");
  const [place, setPlace] = useState(plan?.place ?? "");
  const [placeUrl, setPlaceUrl] = useState(plan?.placeUrl ?? "");
  const [members, setMembers] = useState<string[]>(plan ? plan.members.map((m) => m.id).filter((id) => id !== plan.createdBy.id) : []);
  const [people, setPeople] = useState<Person[]>([]);
  const [resources, setResources] = useState<Res[]>([]);
  const [sets, setSets] = useState<{ id: string; name: string; resources: { id: string }[] }[]>([]);
  const [picked, setPicked] = useState<string[]>(plan?.equipment.map((e) => e.id) ?? []);
  const [q, setQ] = useState("");
  const [equipOpen, setEquipOpen] = useState(false);
  const [ownGear, setOwnGear] = useState(plan?.ownGear ?? false);
  const [gearNote, setGearNote] = useState(plan?.gearNote ?? "");
  const [staff, setStaff] = useState(plan?.staff ?? "");
  const [ownConcept, setOwnConcept] = useState(plan?.ownConcept ?? false);
  const [concept, setConcept] = useState(plan?.concept ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    fetch(`/api/users?team=${teamId}`).then((r) => (r.ok ? r.json() : { users: [] }))
      .then((d) => setPeople((d.users ?? []).filter((u: any) => ["leader", "vice_leader", "member"].includes(u.role) && u.id !== (plan?.createdBy.id ?? meId))))
      .catch(() => {});
    fetch(`/api/resources?team=${teamId}&partners=1`).then((r) => (r.ok ? r.json() : null))
      .then((d) => setResources((d?.resources ?? []).filter((r: any) => (r.status ?? "available") === "available")))
      .catch(() => {});
    fetch(`/api/resource-sets?team=${teamId}`).then((r) => (r.ok ? r.json() : null)).then((d) => setSets(d?.sets ?? [])).catch(() => {});
  }, [teamId, meId, plan]);

  const foreign = (r: Res) => !!r.ownerTeam && r.ownerTeam.id !== teamId;
  // 다른 과 장비(승인 필요)는 평소엔 접어 둔다 — 검색하면 다 보인다
  const [otherOpen, setOtherOpen] = useState(false);
  const otherCount = resources.filter(foreign).length;
  const shown = useMemo(() => {
    const w = q.trim().toLowerCase();
    if (w) return resources.filter((r) => r.name.toLowerCase().includes(w));
    return otherOpen ? resources : resources.filter((r) => !foreign(r));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resources, q, otherOpen, teamId]);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  async function save() {
    setErr("");
    if (!day) { setErr("날짜를 골라 주세요."); return; }
    if (end <= start) { setErr("끝나는 시간이 시작보다 빨라요."); return; }
    if (ownConcept && !concept.trim()) { setErr("촬영 컨셉을 적어 주세요."); return; }
    setBusy(true);
    const body = {
      startAt: new Date(`${day}T${start}:00+09:00`).toISOString(), endAt: new Date(`${day}T${end}:00+09:00`).toISOString(),
      place, placeUrl, memberIds: members, resourceIds: picked, ownGear, gearNote, staff, ownConcept, concept,
    };
    const r = await fetch(plan ? `/api/assignments/${assignmentId}/plans/${plan.id}` : `/api/assignments/${assignmentId}/plans`, {
      method: plan ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => ({} as any));
    setBusy(false);
    if (!r.ok) { setErr(d.error ?? "저장하지 못했어요."); return; }
    onSaved();
  }

  const pickedRes = resources.filter((r) => picked.includes(r.id));
  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{plan ? "출사 계획 고치기" : "출사 계획 올리기"}</h2>
        <p className="page-sub" style={{ margin: "-8px 0 12px" }}>올리면 과 달력에 출사 일정이 생기고, 고른 장비가 그 시간에 예약돼요. 과장에게 알림이 가요.</p>

        <div className="field"><label>날짜</label><DateField value={day} onChange={setDay} /></div>
        <div className="form-grid-2">
          <div className="field"><label>시작</label><TimeField value={start} onChange={setStart} /></div>
          <div className="field"><label>끝</label><TimeField value={end} onChange={setEnd} /></div>
        </div>
        <div className="form-grid-2">
          <div className="field"><label>장소</label><input value={place} onChange={(e) => setPlace(e.target.value)} maxLength={120} placeholder="예: 서울숲, 을지로" /></div>
          <div className="field"><label>장소 링크 (선택)</label><input type="url" inputMode="url" value={placeUrl} onChange={(e) => setPlaceUrl(e.target.value)} maxLength={500} placeholder="https://naver.me/…" /></div>
        </div>

        <div className="field">
          <label>같이 가는 사람 <em className="tf-label-sub">태그하면 그 사람 일정에도 들어가요</em></label>
          <div className="tf-chips">
            {people.map((u) => (
              <button key={u.id} type="button" className={`chip chip-btn${members.includes(u.id) ? " sel" : ""}`}
                onClick={() => setMembers((p) => (p.includes(u.id) ? p.filter((x) => x !== u.id) : [...p, u.id]))}>{u.name}</button>
            ))}
            {people.length === 0 && <span className="muted-note" style={{ padding: 0 }}>혼자 가요</span>}
          </div>
        </div>

        <div className="field">
          <label>사용할 장비</label>
          {pickedRes.length > 0 && (
            <div className="tf-chips" style={{ marginBottom: 6 }}>
              {pickedRes.map((r) => <button key={r.id} type="button" className="chip chip-btn sel" onClick={() => toggle(r.id)}>{r.name}{foreign(r) ? " (승인 필요)" : ""} ✕</button>)}
            </div>
          )}
          {sets.length > 0 && (
            <div className="set-chips" aria-label="장비 세트">
              <span className="set-chips-label">세트</span>
              {sets.map((st) => {
                const ids = st.resources.map((x) => x.id).filter((id) => resources.some((r) => r.id === id));
                const on = ids.length > 0 && ids.every((id) => picked.includes(id));
                return (
                  <button type="button" key={st.id} className={`set-chip${on ? " on" : ""}`} disabled={ids.length === 0}
                    onClick={() => setPicked((p) => (on ? p.filter((x) => !ids.includes(x)) : Array.from(new Set([...p, ...ids]))))}>
                    📦 {st.name} <span>{ids.length}</span>
                  </button>
                );
              })}
            </div>
          )}
          <button type="button" className="equip-toggle" aria-expanded={equipOpen} onClick={() => setEquipOpen((v) => !v)}>
            {equipOpen ? "장비 목록 접기 ▲" : "장비 하나씩 고르기 ▼"}
          </button>
          {equipOpen && (
            <div className="sp-equip">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="장비 이름 검색" aria-label="장비 검색" />
              <div className="tf-chips">
                {shown.map((r) => (
                  <button key={r.id} type="button" className={`chip chip-btn${picked.includes(r.id) ? " sel" : ""}`} onClick={() => toggle(r.id)}>
                    {r.name}{foreign(r) ? ` · ${r.ownerTeam?.name ?? ""} 승인 필요` : ""}
                  </button>
                ))}
              </div>
              {otherCount > 0 && !q.trim() && (
                <button type="button" className="equip-toggle" aria-expanded={otherOpen} onClick={() => setOtherOpen((v) => !v)}>
                  {otherOpen ? "다른 과 장비 접기 ▲" : `다른 과 장비도 보기 (${otherCount}개 · 그 과 과장 승인 필요) ▼`}
                </button>
              )}
            </div>
          )}
          <label className="sp-check"><input type="checkbox" checked={ownGear} onChange={(e) => setOwnGear(e.target.checked)} /> 개인 장비도 써요</label>
          {ownGear && <input value={gearNote} onChange={(e) => setGearNote(e.target.value)} maxLength={300} placeholder="예: 소니 A7M4 + 35mm, 조명 1개" />}
        </div>

        <div className="field"><label>섭외한 인원 (선택)</label><input value={staff} onChange={(e) => setStaff(e.target.value)} maxLength={300} placeholder="예: 모델 2명 (김○○, 이○○)" /></div>

        <div className="field">
          <label className="sp-check"><input type="checkbox" checked={ownConcept} onChange={(e) => setOwnConcept(e.target.checked)} /> 과제 레퍼런스와 다른 컨셉으로 찍어요</label>
          {ownConcept && <textarea value={concept} onChange={(e) => setConcept(e.target.value)} maxLength={1000} rows={3} placeholder="어떤 컨셉으로, 무엇을 참고해서 찍을지" />}
        </div>

        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions"><button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "저장 중…" : plan ? "저장" : "올리기"}</button></div>
      </div>
    </div>
  );
}
