"use client";
import { ModalClose } from "@/components/ModalClose";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmProvider";
import { ColorPicker, PRESET_COLORS } from "@/components/admin/ColorPicker";
import { guessShoot } from "@/lib/pipeline";
import { cleanSteps } from "@/lib/workSteps";

type CatRow = { id: string; name: string; color: string; isActive: boolean; teamId: string | null; isShoot?: boolean; steps?: string[] };
type Dept = { id: string; name: string; color: string };

function ShootSwitch({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="field">
      <div className="switch-row">
        <span style={{ fontSize: 14, fontWeight: 700, color: "var(--ink-soft)" }}>
          📸 촬영 분류 <em style={{ fontStyle: "normal", fontWeight: 500, color: "var(--ink-faint)", fontSize: 12.5 }}>켜면 촬영 진행 자동 켜기·담당자 없이 올릴 때 촬영 가능 여부 묻기·촬영 목록·통계에 들어가요 (예: 촬영·중계·스케치)</em>
        </span>
        <button type="button" role="switch" aria-checked={on} aria-label="촬영 분류" className={`toggle${on ? " on" : ""}`} onClick={() => onChange(!on)}>
          <span className="toggle-knob" />
        </button>
      </div>
    </div>
  );
}

function StepsField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const steps = cleanSteps(value);
  return (
    <div className="field">
      <label>작업 단계 <em style={{ fontStyle: "normal", fontWeight: 500, color: "var(--ink-faint)", fontSize: 12.5 }}>선택 · 이 분류 일정마다 단계 체크가 생겨요 (촬영 진행과 별개)</em></label>
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder="예: 시안, 검토, 수정, 확정, 납품" maxLength={200} />
      {steps.length > 0 && <p className="wk-preview">{steps.map((s, i) => <span key={i}>{i > 0 && " → "}{s}</span>)}</p>}
    </div>
  );
}

/** 분류 대상 — 전체 공통 또는 과 전용 */
function ScopeSelect({ value, onChange, depts }: { value: string; onChange: (v: string) => void; depts: Dept[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">전체 과 공통</option>
      {depts.map((d) => <option key={d.id} value={d.id}>{d.name} 전용</option>)}
    </select>
  );
}

export default function CategoryManager({ initial, depts = [], lockedDept = null }: {
  initial: CatRow[]; depts?: Dept[];
  lockedDept?: string | null; // 과장·부과장 — 자기 과 분류만 추가·수정, 공통 분류는 읽기만
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const [form, setForm] = useState({ name: "", color: PRESET_COLORS[0], teamId: lockedDept ?? "" });
  // 📸 촬영 분류 — 직접 고르기 전엔 이름으로 짐작 (촬영·중계·스케치·녹화)
  const [shootPick, setShootPick] = useState<boolean | null>(null);
  const shootOn = shootPick ?? guessShoot(form.name);
  const [stepsText, setStepsText] = useState(""); // 작업 단계
  const canEdit = (c: CatRow) => !lockedDept || c.teamId === lockedDept;
  const deptName = lockedDept ? depts.find((d) => d.id === lockedDept)?.name ?? "우리 과" : "";
  const [scope, setScope] = useState("all"); // all | common | 과 id
  const shown = initial.filter((c) => scope === "all" || (scope === "common" ? !c.teamId : c.teamId === scope));
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState<CatRow | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setErr(""); setLoading(true);
    try {
      const res = await fetch("/api/categories", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...form, isShoot: shootOn, steps: cleanSteps(stepsText), teamId: lockedDept ?? (form.teamId || null) }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "등록 실패"); return; }
      setForm({ ...form, name: "", color: PRESET_COLORS[0] });
      setShootPick(null); setStepsText("");
      router.refresh();
    } catch {
      setErr("네트워크 오류로 등록하지 못했어요.");
    } finally {
      setLoading(false);
    }
  }

  async function remove(c: CatRow) {
    const ok = await confirm({
      title: "카테고리 삭제",
      message: `"${c.name}" 카테고리를 삭제할까요?\n이 카테고리를 쓰던 업무는 '분류 없음'이 됩니다.`,
      confirmText: "삭제", danger: true,
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/categories/${c.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "삭제 실패"); return; }
      router.refresh();
    } catch {
      setErr("네트워크 오류로 삭제하지 못했어요.");
    }
  }

  return (
    <div style={{ maxWidth: 640 }}>
      <div className="card" style={{ padding: 22 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: "0 0 14px" }}>{lockedDept ? `${deptName} 새 카테고리` : "새 카테고리"}</h2>
        {lockedDept && (
          <p className="page-sub" style={{ margin: "-6px 0 14px" }}>
            {deptName} 일정 등록 창에만 보여요. 공통 카테고리는 관리자·부장단이 관리해요.
          </p>
        )}
        <form onSubmit={create}>
          <div className="field">
            <label>이름</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="예: 회의 · 촬영 · 중계 · 편집 · 행사" required />
          </div>
          <ShootSwitch on={shootOn} onChange={setShootPick} />
          <StepsField value={stepsText} onChange={setStepsText} />
          <div className="field">
            <label>색상</label>
            <ColorPicker value={form.color} onChange={(c) => setForm({ ...form, color: c })} />
          </div>
          {!lockedDept && depts.length > 1 && (
            <div className="field">
              <label>쓰는 과</label>
              <ScopeSelect value={form.teamId} onChange={(v) => setForm({ ...form, teamId: v })} depts={depts} />
            </div>
          )}
          {err && <p className="err-msg">{err}</p>}
          <button className="btn btn-primary" disabled={loading}>{loading ? "등록 중…" : "카테고리 추가"}</button>
        </form>
      </div>

      <div className="admin-section-title">카테고리 {shown.length}개</div>
      {(depts.length > 1 || lockedDept) && (
        <div className="dept-tabs">
          {[{ id: "all", name: "전체" }, { id: "common", name: "공통" }, ...depts].map((d) => (
            <button key={d.id} type="button" className={`chip chip-btn${scope === d.id ? " sel" : ""}`} onClick={() => setScope(d.id)}>{d.name}</button>
          ))}
        </div>
      )}
      <div className="admin-list">
        {shown.map((c) => (
          <div className={`admin-item${c.isActive ? "" : " off"}`} key={c.id}>
            <div className="admin-item-main">
              <span className="dot" style={{ background: c.color, width: 12, height: 12 }} />
              <span className="admin-item-title">{c.name}</span>
              {c.isShoot && <span className="dept-badge" title="촬영 분류">📸 촬영</span>}
              {(c.steps?.length ?? 0) > 0 && <span className="dept-badge" title={c.steps!.join(" → ")}>🧩 단계 {c.steps!.length}</span>}
              {(depts.length > 1 || lockedDept) && (c.teamId
                ? <span className="dept-badge">{depts.find((d) => d.id === c.teamId)?.name ?? "?"}</span>
                : <span className="dept-badge">공통</span>)}
              {!c.isActive && <span className="status-pill pill-off">비활성</span>}
            </div>
            {canEdit(c) ? (
              <div className="admin-item-actions">
                <button className="btn btn-line btn-sm" onClick={() => setEditing(c)}>수정</button>
                <button className="btn btn-danger btn-sm" onClick={() => remove(c)}>삭제</button>
              </div>
            ) : (
              <span className="admin-item-sub">관리자 관리</span>
            )}
          </div>
        ))}
        {initial.length === 0 && (
          <div className="card" style={{ padding: 30, textAlign: "center", color: "var(--ink-faint)" }}>등록된 카테고리가 없습니다.</div>
        )}
      </div>

      {editing && <EditModal cat={editing} depts={lockedDept ? [] : depts} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); router.refresh(); }} />}
    </div>
  );
}

function EditModal({ cat, depts, onClose, onSaved }: { cat: CatRow; depts: Dept[]; onClose: () => void; onSaved: () => void }) {
  const [teamId, setTeamId] = useState(cat.teamId ?? "");
  const [name, setName] = useState(cat.name);
  const [color, setColor] = useState(cat.color);
  const [active, setActive] = useState(cat.isActive);
  const [shoot, setShoot] = useState(!!cat.isShoot);
  const [stepsText, setStepsText] = useState((cat.steps ?? []).join(", "));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr("");
    try {
      const res = await fetch(`/api/categories/${cat.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, color, isActive: active, isShoot: shoot, steps: cleanSteps(stepsText), teamId: teamId || null }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "저장 실패"); return; }
      onSaved();
    } catch {
      setErr("네트워크 오류로 저장하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>카테고리 수정</h2>
        <form onSubmit={save}>
          <div className="field">
            <label>이름</label>
            <input value={name} onChange={(e) => setName(e.target.value)} required />
          </div>
          <div className="field">
            <label>색상</label>
            <ColorPicker value={color} onChange={setColor} />
          </div>
          {depts.length > 1 && (
            <div className="field">
              <label>쓰는 과</label>
              <ScopeSelect value={teamId} onChange={setTeamId} depts={depts} />
            </div>
          )}
          <ShootSwitch on={shoot} onChange={setShoot} />
          <StepsField value={stepsText} onChange={setStepsText} />
          <div className="field">
            <div className="switch-row">
              <span style={{ fontSize: 14, fontWeight: 700, color: "var(--ink-soft)" }}>활성 (달력·업무에서 선택 가능)</span>
              <button type="button" role="switch" aria-checked={active} className={`toggle${active ? " on" : ""}`} onClick={() => setActive(!active)}>
                <span className="toggle-knob" />
              </button>
            </div>
          </div>
          {err && <p className="err-msg">{err}</p>}
          <div className="modal-actions">
            <button className="btn btn-primary" disabled={busy}>{busy ? "저장 중…" : "저장"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
