"use client";
import { FIELDS, FIELD_KEYS, fieldLabel, fieldsForDeptName, type FieldKey } from "@/lib/fields";
import { NAV_DEFS } from "@/lib/nav";
import { PIPELINE_STEPS, normalizeSteps, type StepKey } from "@/lib/pipeline";
import { ModalClose } from "@/components/ModalClose";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmProvider";
import { ColorPicker, PRESET_COLORS } from "@/components/admin/ColorPicker";

type Features = { pipeline: boolean; assignments: boolean; eventPositions: boolean; stats: boolean; contests: boolean };
type TeamRow = {
  id: string; name: string; slug: string; color: string; isActive: boolean;
  telegramChatId: string; features: Features; contestFields: FieldKey[]; hiddenNav: string[]; members: number;
  partners: string[]; // 협력 과 id (양쪽에 함께 저장)
  pipelineSteps: StepKey[]; // 촬영 진행 단계
};

// 과별 기능 — lib/dept.ts FEATURE_LABEL과 같은 순서
const SHOOT_KEYS: (keyof Features)[] = ["pipeline", "assignments", "eventPositions", "stats"]; // 촬영 과(사진·영상) 전용
const FEATURES: { key: keyof Features; label: string; desc: string }[] = [
  { key: "pipeline", label: "촬영 진행", desc: "촬영 → 백업 → 셀렉 → 보정 → 보고 단계 관리" },
  { key: "assignments", label: "과제·베스트 컷", desc: "레퍼런스 촬영 과제 출제·제출·베스트 컷" },
  { key: "eventPositions", label: "행사 포지션", desc: "행사 당일 서는 위치(중앙·상수·하수…) 배치" },
  { key: "stats", label: "촬영 통계", desc: "월별 촬영·사람별 촬영·장비 가동률" },
  { key: "contests", label: "공모전·전시", desc: "과 관심 분야의 공모전과 서울 전시 모아 보기 · 새로 생기면 아침 알림" },
];
const NO_FEATURES: Features = { pipeline: false, assignments: false, eventPositions: false, stats: false, contests: false };

/** 이름으로 slug 자동 생성 (한글이면 임의 영문) */
function makeSlug(name: string) {
  const ascii = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return ascii || `dept-${Math.random().toString(36).slice(2, 7)}`;
}

export default function TeamManager({ initialTeams }: { initialTeams: TeamRow[] }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [editing, setEditing] = useState<TeamRow | "new" | null>(null);
  const [err, setErr] = useState("");

  async function remove(t: TeamRow) {
    const ok = await confirm({
      title: "과 삭제",
      message: `"${t.name}"을(를) 삭제할까요?\n소속 인원이나 일정이 있으면 삭제되지 않아요. 그럴 땐 '사용 안 함'으로 꺼 두세요.`,
      confirmText: "삭제", danger: true,
    });
    if (!ok) return;
    const res = await fetch(`/api/teams/${t.id}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({} as any));
    if (!res.ok) { setErr(data.error ?? "삭제 실패"); return; }
    router.refresh();
  }

  const active = initialTeams.filter((t) => t.isActive);
  const inactive = initialTeams.filter((t) => !t.isActive);

  return (
    <div style={{ maxWidth: 760 }}>
      <div className="page-head" style={{ marginBottom: 12 }}>
        <div>
          <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>과 관리</h2>
          <p className="page-sub">과마다 쓰는 기능을 켜고 끌 수 있어요. 사용 중인 과만 메뉴·가입 화면에 나와요.</p>
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => setEditing("new")}>+ 과 추가</button>
      </div>
      {err && <p className="err-msg">{err}</p>}

      <div className="dept-grid">
        {active.map((t) => <DeptCard key={t.id} t={t} all={initialTeams} onEdit={() => setEditing(t)} onRemove={() => remove(t)} />)}
        {active.length === 0 && <p className="muted-note">사용 중인 과가 없어요.</p>}
      </div>

      {inactive.length > 0 && (
        <>
          <div className="admin-section-title">사용 안 함 {inactive.length}개</div>
          <div className="dept-grid">
            {inactive.map((t) => <DeptCard key={t.id} t={t} all={initialTeams} onEdit={() => setEditing(t)} onRemove={() => remove(t)} />)}
          </div>
        </>
      )}

      {editing && (
        <EditModal
          all={active}
          team={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); router.refresh(); }}
        />
      )}
    </div>
  );
}

function DeptCard({ t, all, onEdit, onRemove }: { t: TeamRow; all: TeamRow[]; onEdit: () => void; onRemove: () => void }) {
  const on = FEATURES.filter((f) => t.features[f.key]);
  const partnerNames = t.partners.map((id) => all.find((x) => x.id === id && x.isActive)?.name).filter(Boolean);
  return (
    <div className={`dept-card${t.isActive ? "" : " off"}`}>
      <div className="dept-card-head">
        <span className="dot" style={{ background: t.color, width: 12, height: 12 }} />
        <b>{t.name}</b>
        <span className="dept-card-n">{t.members}명</span>
        {!t.isActive && <span className="status-pill pill-off">사용 안 함</span>}
      </div>
      <div className="dept-card-feats">
        {on.length === 0 ? <span className="dept-feat none">기본 기능만 (일정·장비·행사·TODO·공지)</span>
          : on.map((f) => <span key={f.key} className="dept-feat">{f.key === "contests" ? `공모전·전시 (${fieldLabel(t.contestFields)})` : f.label}</span>)}
      </div>
      {partnerNames.length > 0 && <p className="dept-card-tg">🤝 협력 과: {partnerNames.join(", ")}</p>}
      {t.telegramChatId && <p className="dept-card-tg">📣 단체방 브리핑 연결됨</p>}
      {t.hiddenNav.length > 0 && <p className="dept-card-tg">🙈 메뉴 {t.hiddenNav.length}개 숨김</p>}
      <div className="dept-card-actions">
        <button className="btn btn-line btn-sm" onClick={onEdit}>설정</button>
        <button className="btn btn-ghost btn-sm" onClick={onRemove}>삭제</button>
      </div>
    </div>
  );
}

function EditModal({ team, all, onClose, onSaved }: { team: TeamRow | null; all: TeamRow[]; onClose: () => void; onSaved: () => void }) {
  const isNew = !team;
  const [partners, setPartners] = useState<string[]>(team?.partners ?? []);
  const [steps, setSteps] = useState<StepKey[]>(team?.pipelineSteps ?? normalizeSteps(null, team?.name ?? ""));
  const partnerChoices = all.filter((t) => t.id !== team?.id);
  const [name, setName] = useState(team?.name ?? "");
  const [color, setColor] = useState(team?.color ?? PRESET_COLORS[1] ?? PRESET_COLORS[0]);
  const [active, setActive] = useState(team?.isActive ?? true);
  const [features, setFeatures] = useState<Features>({ ...NO_FEATURES, ...(team?.features ?? {}) });
  const [tgChatId, setTgChatId] = useState(team?.telegramChatId ?? "");
  // 관심 분야 — 새 과는 이름으로 짐작(영상과 → 영상 …), 직접 고르면 그대로
  const [fieldsPicked, setFields] = useState<FieldKey[] | null>(team?.contestFields ?? null);
  const fields = fieldsPicked ?? fieldsForDeptName(name.trim());
  const [hiddenNav, setHiddenNav] = useState<string[]>(team?.hiddenNav ?? []);
  // 촬영 기능(촬영 진행·과제·행사 포지션·촬영 통계)은 사진과·영상과만 — 다른 과는 이미 켜 둔 게 있을 때만 보인다.
  // 다른 과에 맞는 기능이 생기면 그때 그 과에 보이게 추가한다
  const shootDept = /^(사진|영상)/.test(name.trim()) || SHOOT_KEYS.some((k) => team?.features?.[k]);
  const visibleFeatures = FEATURES.filter((f) => shootDept || !SHOOT_KEYS.includes(f.key));
  // 과 메뉴 — 이 과에서 쓰는 메뉴 (꺼진 기능의 메뉴·부장단 전용·항상 표시 메뉴는 빼고)
  const FEATURE_MENU: Record<string, boolean> = {
    "/pipeline": features.pipeline, "/shoots": features.pipeline,
    "/assignments": features.assignments, "/stats": features.stats, "/contests": features.contests,
  };
  const menuChoices = NAV_DEFS.filter((d) => !d.fixed && (FEATURE_MENU[d.href] ?? true));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setErr("과 이름을 입력하세요."); return; }
    if (features.contests && fields.length === 0) { setErr("공모전·전시 관심 분야를 하나 이상 고르세요."); return; }
    setBusy(true); setErr("");
    try {
      const res = await fetch(isNew ? "/api/teams" : `/api/teams/${team!.id}`, {
        method: isNew ? "POST" : "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(), slug: team?.slug ?? makeSlug(name.trim()), color, isActive: active,
          telegramChatId: tgChatId.trim(), features, contestFields: fields,
          ...(isNew ? {} : { partners, pipelineSteps: steps }),
        }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "저장 실패"); return; }
      // 과 메뉴 (숨긴 메뉴) — 따로 저장
      const id = isNew ? data.id : team!.id;
      if (id) {
        const m = await fetch(`/api/teams/${id}/menu`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hiddenNav }) });
        if (!m.ok) { setErr("과 메뉴를 저장하지 못했어요."); return; }
      }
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
        <h2>{isNew ? "새 과 추가" : `${team!.name} 설정`}</h2>
        <form onSubmit={save}>
          <div className="field">
            <label>과 이름</label>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 영상과" required maxLength={30} />
          </div>
          <div className="field">
            <label>대표 색상</label>
            <ColorPicker value={color} onChange={setColor} />
          </div>
          <div className="field">
            <label>쓰는 기능</label>
            <p className="rsv-form-hint" style={{ margin: "0 0 8px" }}>일정·장비 예약·행사·TODO·회의록·업무 보고·공지는 모든 과가 기본으로 써요.{!shootDept && " 촬영 관련 기능은 사진과·영상과에만 있어요."}</p>
            <div className="dept-feat-list">
              {visibleFeatures.map((f) => (
                <div className="switch-row dept-feat-row" key={f.key}>
                  <span>
                    <b>{f.label}</b>
                    <em>{f.desc}</em>
                  </span>
                  <button type="button" role="switch" aria-checked={features[f.key]} aria-label={f.label}
                    className={`toggle${features[f.key] ? " on" : ""}`}
                    onClick={() => setFeatures((p) => ({ ...p, [f.key]: !p[f.key] }))}>
                    <span className="toggle-knob" />
                  </button>
                  {f.key === "pipeline" && features.pipeline && !isNew && (
                    <div className="dept-fields" role="group" aria-label="촬영 진행 단계">
                      <span className="dept-fields-label">단계</span>
                      {PIPELINE_STEPS.map((s) => {
                        const fixed = s.key === "shoot" || s.key === "report";
                        const on = steps.includes(s.key as StepKey);
                        return (
                          <button type="button" key={s.key} aria-pressed={on} disabled={fixed} className={`chip chip-btn${on ? " sel" : ""}`}
                            onClick={() => setSteps((p) => normalizeSteps(on ? p.filter((x) => x !== s.key) : [...p, s.key as StepKey]))}>
                            {s.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {f.key === "contests" && features.contests && (
                    <div className="dept-fields" role="group" aria-label="공모전·전시 관심 분야">
                      <span className="dept-fields-label">우리 과 분야 (처음 보이는 분야·새 소식 알림)</span>
                      {FIELD_KEYS.map((k) => {
                        const on = fields.includes(k);
                        return (
                          <button type="button" key={k} aria-pressed={on} className={`chip chip-btn${on ? " sel" : ""}`}
                            onClick={() => setFields(on ? fields.filter((x) => x !== k) : [...fields, k])}>
                            {FIELDS[k].emoji} {FIELDS[k].label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
          <div className="field">
            <label>협력 과</label>
            <p className="rsv-form-hint" style={{ margin: "0 0 8px" }}>
              행사 촬영처럼 자주 같이 하는 과를 골라요. 일정을 등록할 때 「○○과와 같이」로 두 과 공동 일정을 만들고, 두 과 사람을 담당자로 함께 배치하고,
              상대 과 장비를 바로 대여 요청(그 과 과장 승인)할 수 있어요. 양쪽 과에 함께 적용돼요.
            </p>
            {isNew ? (
              <p className="muted-note" style={{ padding: 0 }}>과를 추가한 뒤 설정에서 고를 수 있어요.</p>
            ) : partnerChoices.length === 0 ? (
              <p className="muted-note" style={{ padding: 0 }}>다른 과가 없어요.</p>
            ) : (
              <div className="tf-chips" role="group" aria-label="협력 과">
                {partnerChoices.map((t) => {
                  const on = partners.includes(t.id);
                  return (
                    <button type="button" key={t.id} aria-pressed={on} className={`chip chip-btn${on ? " sel" : ""}`}
                      onClick={() => setPartners((p) => (on ? p.filter((x) => x !== t.id) : [...p, t.id]))}>
                      <span className="dot" style={{ background: t.color }} />{on ? "🤝 " : ""}{t.name}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="field">
            <label>과 메뉴</label>
            <p className="rsv-form-hint" style={{ margin: "0 0 8px" }}>이 과에서 안 쓰는 메뉴를 끄면 과 사람 모두의 사이드바에서 숨겨져요. (과장·부과장은 내 계정에서도 바꿀 수 있어요)</p>
            <div className="tf-chips" role="group" aria-label="과 메뉴">
              {menuChoices.map((d) => {
                const on = !hiddenNav.includes(d.href);
                return (
                  <button type="button" key={d.href} aria-pressed={on} className={`chip chip-btn${on ? " sel" : ""}`}
                    onClick={() => setHiddenNav((p) => (on ? [...p, d.href] : p.filter((h) => h !== d.href)))}>
                    {on ? "✓ " : ""}{d.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="field">
            <label>텔레그램 단체방 챗 ID (선택)</label>
            <input value={tgChatId} onChange={(e) => setTgChatId(e.target.value)} placeholder="예: -1001234567890 (비우면 브리핑 끔)" maxLength={32} />
            <p style={{ fontSize: 12, color: "var(--ink-faint)", margin: "6px 0 0", lineHeight: 1.5 }}>
              봇을 과 단체방에 초대하고 그 방에서 <b>/챗아이디</b>를 보내면 ID를 알려줘요.
              등록하면 <b>매일 아침 9시</b> 그 방으로 오늘 일정·장비 대여 브리핑이 가요.
            </p>
          </div>
          <div className="field">
            <div className="switch-row">
              <span style={{ fontSize: 14, fontWeight: 700, color: "var(--ink-soft)" }}>사용 중</span>
              <button type="button" role="switch" aria-checked={active} className={`toggle${active ? " on" : ""}`} onClick={() => setActive(!active)}>
                <span className="toggle-knob" />
              </button>
            </div>
          </div>
          {err && <p className="err-msg">{err}</p>}
          <div className="modal-actions">
            <button className="btn btn-primary" disabled={busy}>{busy ? "저장 중…" : isNew ? "과 추가" : "저장"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
