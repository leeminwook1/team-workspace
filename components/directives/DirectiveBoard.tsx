"use client";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { ModalClose } from "@/components/ModalClose";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { Icon } from "@/components/icons";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";

type Team = { id: string; name: string; color: string };
type Person = { id: string; name: string } | null;
type Assignment = { id: string; user: Person; note: string; done: boolean; doneAt: string | null; readAt: string | null; taskId: string | null; personal: boolean };
type Directive = {
  id: string;
  title: string;
  body: string;
  team: Team | null;
  createdBy: Person;
  dueDate: string | null;
  priority: string;
  status: "todo" | "in_progress" | "review" | "done" | "hold";
  kind?: "delegate" | "self"; // 지시·감독 / 직접 할 일
  reviewNote?: string; // 다시 요청할 때 남긴 말
  assignments: Assignment[];
  converted: boolean;
  convertedPersonal: boolean; // 과장 개인 일정으로 등록됨
  createdAt: string;
  doneAt: string | null; // 완료 시각
};

const STATUS: Record<Directive["status"], [string, string]> = {
  todo: ["대기", "var(--st-todo)"],
  in_progress: ["진행중", "var(--st-prog)"],
  review: ["점검 대기", "var(--primary)"],
  done: ["완료", "var(--st-done)"],
  hold: ["보류", "var(--ink-faint)"],
};
const PRIO: Record<string, { label: string; color: string; show: boolean }> = {
  low: { label: "낮음", color: "var(--ink-faint)", show: false },
  normal: { label: "보통", color: "var(--ink-faint)", show: false },
  high: { label: "높음", color: "var(--st-prog)", show: true },
  urgent: { label: "긴급", color: "var(--danger)", show: true },
};

function fmtDue(iso: string | null) {
  if (!iso) return null;
  return new Date(iso).toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
}
function relTime(iso: string) {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  return new Date(iso).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });
}
function daysSince(iso: string) {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86400_000);
}

export default function DirectiveBoard({ teams, canCreate, board = false }: { teams: Team[]; canCreate: boolean; board?: boolean }) {
  const { data: session } = useSession();
  const user = session?.user;
  const [items, setItems] = useState<Directive[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>("all"); // 상태 필터 칩 ("late" = 마감 지남)
  const [kindF, setKindF] = useState<"all" | "self" | "delegate">("all"); // 직접 할 일 / 지시·감독
  const [person, setPerson] = useState(""); // 받는 사람 필터
  const [teamF, setTeamF] = useState(""); // 과 필터 (여러 과를 볼 때)
  const [sort, setSort] = useState<"recent" | "due">("recent");

  // 전역 검색에서 TODO를 고르면 ?q=제목 으로 들어옴 — 제목으로 필터
  const searchParams = useSearchParams();
  const [q, setQ] = useState("");
  useEffect(() => { setQ(searchParams.get("q") ?? ""); }, [searchParams]);

  const [loadErr, setLoadErr] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/directives");
      if (!res.ok) throw new Error(String(res.status));
      setItems((await res.json()).directives ?? []);
      setLoadErr(false);
    } catch {
      setLoadErr(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["directive"]); // 새 TODO·상태 변경 자동 반영

  const canManage = (d: Directive) =>
    user?.role === "admin" || (board && d.createdBy?.id === user?.id) || ((user?.role === "leader" || user?.role === "vice_leader") && !!d.team && user?.teamId === d.team.id);
  const canDelete = (d: Directive) => user?.role === "admin" || d.createdBy?.id === user?.id;

  // 마감 지남 — 완료·보류가 아니고 마감일(그날 끝)이 지난 것
  const isLate = (d: Directive) => {
    if (!d.dueDate || d.status === "done" || d.status === "hold") return false;
    // 받은 사람 — 내 몫을 완료했으면 나에게는 '마감 지남'이 아니다 (다른 사람이 아직이어도)
    if (d.createdBy?.id !== user?.id && d.assignments.some((a) => a.user?.id === user?.id && a.done)) return false;
    const due = new Date(d.dueDate);
    return Date.now() > Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate(), 15); // KST 자정
  };
  // 사람·과·검색으로 먼저 거르고, 상태 칩 숫자는 그 결과 기준으로
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const kindOf = (d: Directive) => (d.kind === "self" ? "self" : "delegate");
  const base = items.filter((d) =>
    (kindF === "all" || kindOf(d) === kindF) &&
    (!person || d.assignments.some((a) => a.user?.id === person)) &&
    (!teamF || d.team?.id === teamF) &&
    words.every((w) => `${d.title} ${d.body} ${d.assignments.map((a) => `${a.user?.name ?? ""} ${a.note}`).join(" ")}`.toLowerCase().includes(w))
  );
  const byStatus = (d: Directive) => statusFilter === "all" || (statusFilter === "late" ? isLate(d) : d.status === statusFilter);
  const dueKey = (d: Directive) => (d.dueDate ? new Date(d.dueDate).getTime() : Infinity);
  const shown = base.filter(byStatus).sort((a, b) =>
    sort === "due" ? dueKey(a) - dueKey(b) || b.createdAt.localeCompare(a.createdAt) : b.createdAt.localeCompare(a.createdAt)
  );
  const countOf = (s: string) => base.filter((d) => d.status === s).length;
  const lateN = base.filter(isLate).length;
  // 받는 사람 목록 (TODO 수 포함) — 과장 화면에서만 의미가 있다
  const people = Array.from(
    items.flatMap((d) => d.assignments.map((a) => a.user).filter((u): u is { id: string; name: string } => !!u))
      .reduce((m, u) => m.set(u.id, { ...u, n: (m.get(u.id)?.n ?? 0) + 1 }), new Map<string, { id: string; name: string; n: number }>())
      .values()
  ).sort((a, b) => a.name.localeCompare(b.name, "ko"));
  const teamOpts = Array.from(new Map(items.filter((d) => d.team).map((d) => [d.team!.id, d.team!])).values());

  return (
    <div className="directives">
      <div className="page-head">
        <div>
          <h1 className="page-title">TODO</h1>
          <p className="page-sub">
            {canCreate ? "내가 직접 할 일과 지시한 일을 함께 관리해요. 지시한 일은 받은 사람이 다 하면 ‘점검 대기’로 돌아와요." : "과장이 보낸 TODO예요. 다 하면 ‘완료’를 눌러주세요."}
          </p>
        </div>
        {canCreate && (
          <button className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size={16} strokeWidth={2.4} /> TODO 추가
          </button>
        )}
      </div>

      {loading ? (
        <p className="muted-note">불러오는 중…</p>
      ) : loadErr ? (
        <LoadError onRetry={() => { setLoading(true); load(); }} />
      ) : items.length === 0 ? (
        <p className="muted-note">{canCreate ? "아직 보낸 TODO가 없어요." : "받은 TODO가 없어요."}</p>
      ) : (
        <>
          {/* 검색·사람·과·정렬 */}
          <div className="dir-tools">
            <input className="ct-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목·내용·사람 검색" aria-label="TODO 검색" />
            {people.length > 1 && (
              <select className="ct-sort" value={person} onChange={(e) => setPerson(e.target.value)} aria-label="받는 사람">
                <option value="">모든 사람</option>
                {people.map((u) => <option key={u.id} value={u.id}>{u.name} ({u.n})</option>)}
              </select>
            )}
            {teamOpts.length > 1 && (
              <select className="ct-sort" value={teamF} onChange={(e) => setTeamF(e.target.value)} aria-label="과">
                <option value="">모든 과</option>
                {teamOpts.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            )}
            <select className="ct-sort" value={sort} onChange={(e) => setSort(e.target.value as "recent" | "due")} aria-label="정렬">
              <option value="recent">최근 보낸 순</option>
              <option value="due">마감 빠른 순</option>
            </select>
          </div>
          {/* 직접 / 지시·감독 — 건수 요약 (내가 만든 것 기준) */}
          {canCreate && (
            <div className="dir-kinds" role="tablist" aria-label="직접·지시">
              {([["all", "전체"], ["self", "🙋 직접"], ["delegate", "📤 지시·감독"]] as const).map(([k, l]) => {
                const n = items.filter((d) => k === "all" || kindOf(d) === k).filter((d) => d.status !== "done").length;
                return <button key={k} className={`dir-kind${kindF === k ? " on" : ""}`} onClick={() => setKindF(k)}>{l} <b>{n}</b></button>;
              })}
              {(() => {
                const rv = items.filter((d) => d.status === "review" && d.createdBy?.id === user?.id).length;
                return rv > 0 ? <button className="dir-kind review" onClick={() => { setKindF("delegate"); setStatusFilter("review"); }}>🔎 점검 대기 <b>{rv}</b></button> : null;
              })()}
            </div>
          )}
          {/* 상태 필터 칩 */}
          <div className="dir-filters">
            <button className={`chip chip-btn${statusFilter === "all" ? " sel" : ""}`} onClick={() => setStatusFilter("all")}>
              전체 <b className="dir-chip-n">{base.length}</b>
            </button>
            {lateN > 0 && (
              <button className={`chip chip-btn dir-chip-late${statusFilter === "late" ? " sel" : ""}`} onClick={() => setStatusFilter("late")}>
                <span className="dot" style={{ background: "var(--danger)" }} />마감 지남 <b className="dir-chip-n">{lateN}</b>
              </button>
            )}
            {Object.entries(STATUS).map(([key, [label, color]]) => {
              const n = countOf(key);
              if (n === 0) return null;
              return (
                <button key={key} className={`chip chip-btn${statusFilter === key ? " sel" : ""}`} onClick={() => setStatusFilter(key)}>
                  <span className="dot" style={{ background: color }} />{label} <b className="dir-chip-n">{n}</b>
                </button>
              );
            })}
          </div>

          {shown.length === 0 ? (
            <p className="muted-note">조건에 맞는 TODO가 없습니다.</p>
          ) : (
            <div className="dir-list dir-grid">
              {shown.map((d) => (
                <DirectiveCard
                  key={d.id}
                  dir={d}
                  canManage={canManage(d)}
                  canDelete={canDelete(d)}
                  meId={user?.id ?? ""}
                  late={isLate(d)}
                  onChanged={load}
                />
              ))}
            </div>
          )}
        </>
      )}

      {createOpen && (
        <CreateModal teams={teams} onClose={() => setCreateOpen(false)} onSaved={() => { setCreateOpen(false); load(); }} />
      )}
    </div>
  );
}

function DirectiveCard({
  dir, canManage, canDelete, meId, late, onChanged,
}: {
  dir: Directive; canManage: boolean; canDelete: boolean; meId: string; late?: boolean; onChanged: () => void;
}) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  // 일정으로 등록 — 과 일정 / 개인 일정 고르기 (assignmentId 없음 = TODO 전체)
  const [pick, setPick] = useState<{ assignmentId?: string; name?: string } | null>(null);
  const [stLabel, stColor] = STATUS[dir.status];
  const prio = PRIO[dir.priority] ?? PRIO.normal;
  const due = fmtDue(dir.dueDate);

  async function setStatus(status: string) {
    setBusy(true);
    const res = await fetch(`/api/directives/${dir.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      await confirm({ title: "상태 변경 실패", message: data.error ?? "상태를 변경하지 못했어요. 잠시 후 다시 시도해주세요.", confirmText: "확인", alert: true });
    }
    onChanged();
  }
  async function review(kind: "approve" | "reject") {
    let reviewNote = "";
    if (kind === "reject") {
      const t = window.prompt("무엇을 다시 해야 하는지 적어 주세요 (선택)", "");
      if (t === null) return;
      reviewNote = t;
    }
    setBusy(true);
    const res = await fetch(`/api/directives/${dir.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ review: kind, reviewNote }) });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      await confirm({ title: "알림", message: data.error ?? "처리하지 못했어요.", confirmText: "확인", alert: true });
    }
    onChanged();
  }
  async function setMyDone(done: boolean) {
    setBusy(true);
    const res = await fetch(`/api/directives/${dir.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ myDone: done }),
    });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      await confirm({ title: "알림", message: data.error ?? "저장하지 못했어요. 잠시 후 다시 시도해주세요.", confirmText: "확인", alert: true });
    }
    onChanged();
  }
  const doneN = dir.assignments.filter((a) => a.done).length;
  async function convert(assignmentId: string | undefined, target: "team" | "personal", whose?: string) {
    if (busy) return; // 중복 클릭 방지
    setPick(null);
    setBusy(true);
    const res = await fetch(`/api/directives/${dir.id}/convert`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(assignmentId ? { assignmentId } : {}), target }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    onChanged();
    if (res.ok) {
      const message = target === "team" ? "달력에 과 일정으로 등록되었습니다." : whose ? `${whose}님의 내 캘린더에 등록했어요.` : "내 캘린더에 등록했어요.";
      await confirm({ title: "등록 완료", message, confirmText: "확인", alert: true });
    } else {
      await confirm({ title: "알림", message: data.error ?? "일정 등록에 실패했습니다.", confirmText: "확인", alert: true });
    }
  }
  async function remove() {
    const ok = await confirm({ title: "TODO 삭제", message: "이 TODO를 삭제할까요?", confirmText: "삭제", danger: true });
    if (!ok) return;
    setBusy(true);
    await fetch(`/api/directives/${dir.id}`, { method: "DELETE" });
    onChanged();
  }

  return (
    <div className={`dir-card${dir.status === "done" ? " done" : ""}${late ? " late" : ""}`}>
      <div className="dir-top">
        <span className={`dir-kind-badge${dir.kind === "self" ? " self" : ""}`}>{dir.kind === "self" ? "🙋 직접" : "📤 지시"}</span>
        <span className="badge" style={{ background: `color-mix(in srgb, ${stColor} 14%, transparent)`, color: stColor }}>
          <span className="badge-dot" style={{ background: stColor }} />{stLabel}
        </span>
        {prio.show && (
          <span className="badge" style={{ background: `color-mix(in srgb, ${prio.color} 14%, transparent)`, color: prio.color }}>{prio.label}</span>
        )}
        {due && <span className={`dir-due${late ? " late" : ""}`}>{late ? "마감 지남 · " : "마감 "}{due}</span>}
        {dir.assignments.length > 0 && (
          <span className={`dir-read ${doneN === dir.assignments.length ? "ok" : "prog"}`}>
            완료 {doneN}/{dir.assignments.length}
          </span>
        )}
        <span className="dir-meta-r">{dir.createdBy?.name ?? "?"} · {relTime(dir.createdAt)}</span>
      </div>

      <h3 className="dir-title">{dir.title}</h3>
      {dir.status === "review" && dir.createdBy?.id === meId && (
        <div className="dir-review">
          <span>🔎 받은 사람이 모두 완료했어요. 확인해 주세요.</span>
          <button className="btn btn-primary btn-xs" disabled={busy} onClick={() => review("approve")}>✅ 확인 완료</button>
          <button className="btn btn-line btn-xs" disabled={busy} onClick={() => review("reject")}>↩ 다시 요청</button>
        </div>
      )}
      {dir.status === "review" && dir.createdBy?.id !== meId && <p className="dir-review-wait">🔎 {dir.createdBy?.name ?? "지시한 사람"}님이 점검 중이에요.</p>}
      {dir.reviewNote && dir.status !== "done" && dir.status !== "review" && <p className="dir-review-note">↩ 다시 요청: {dir.reviewNote}</p>}
      {dir.body && <p className="dir-body dir-clamp" title={dir.body}>{dir.body}</p>}

      {dir.assignments.length > 0 && dir.kind !== "self" && (
        <div className="dir-assigns">
          {dir.assignments.map((a) => (
            <div className={`dir-assign${a.done ? " done" : ""}`} key={a.id}>
              <span className="avatar sm" aria-hidden>{a.user?.name?.slice(0, 1) ?? "?"}</span>
              <div className="dir-assign-body">
                <b>{a.user?.name ?? "알 수 없음"}</b>
                {a.note && <span className="dir-assign-note">{a.note}</span>}
              </div>
              {canManage && !a.done && (
                a.readAt ? (
                  <span className="dir-read ok" title={new Date(a.readAt).toLocaleString("ko-KR")}>읽음</span>
                ) : (
                  <span className="dir-read no">안 읽음{daysSince(dir.createdAt) >= 1 ? ` ${daysSince(dir.createdAt)}일째` : ""}</span>
                )
              )}
              {a.user?.id === meId ? (
                <button className={`btn btn-xs ${a.done ? "btn-line" : "btn-primary"}`} disabled={busy} onClick={() => setMyDone(!a.done)}>
                  {a.done ? "완료 취소" : "완료"}
                </button>
              ) : a.done ? (
                <span className="dir-conv-done" title={a.doneAt ? new Date(a.doneAt).toLocaleString("ko-KR") : undefined}>
                  <Icon name="check" size={13} strokeWidth={2.6} /> 완료
                </span>
              ) : null}
              {a.taskId && <span className="dir-conv-done"><Icon name="check" size={13} strokeWidth={2.6} /> 일정 등록됨</span>}
              {a.personal && <span className="dir-conv-done"><Icon name="check" size={13} strokeWidth={2.6} /> 내 캘린더</span>}
              {!a.done && !(a.taskId && a.personal) && (
                canManage ? (
                  <button className="btn btn-line btn-xs" disabled={busy} onClick={() => setPick({ assignmentId: a.id, name: a.user?.name })}>일정으로 등록</button>
                ) : a.user?.id === meId && !a.personal ? (
                  <button className="btn btn-line btn-xs" disabled={busy} onClick={() => convert(a.id, "personal")}>내 캘린더에 추가</button>
                ) : null
              )}
            </div>
          ))}
        </div>
      )}

      {dir.kind === "self" && dir.assignments[0]?.user?.id === meId && (
        <div className="dir-actions">
          <button className={`btn btn-xs ${dir.assignments[0].done ? "btn-line" : "btn-primary"}`} disabled={busy} onClick={() => setMyDone(!dir.assignments[0].done)}>
            {dir.assignments[0].done ? "완료 취소" : "✓ 완료"}
          </button>
        </div>
      )}
      {(canManage || canDelete) && (
        <div className="dir-actions">
          {canManage && (
            <>
              <select className="dir-status-select" value={dir.status} disabled={busy} onChange={(e) => setStatus(e.target.value)} aria-label="상태 변경">
                {Object.entries(STATUS).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
              </select>
              <button className="btn btn-line btn-xs" onClick={() => setAssignOpen(true)}>
                <Icon name="userLine" size={13} /> 받는 사람
              </button>
              {dir.assignments.length === 0 && (
                <>
                  {dir.converted && <span className="dir-conv-done"><Icon name="check" size={13} strokeWidth={2.6} /> 일정 등록됨</span>}
                  {dir.convertedPersonal && <span className="dir-conv-done"><Icon name="check" size={13} strokeWidth={2.6} /> 내 캘린더</span>}
                  {!(dir.converted && dir.convertedPersonal) && (
                    <button className="btn btn-ghost btn-xs" disabled={busy} onClick={() => setPick({})}>일정으로 등록</button>
                  )}
                </>
              )}
            </>
          )}
          {canDelete && (
            <button className="btn btn-line btn-xs" disabled={busy} onClick={() => setEditOpen(true)}>수정</button>
          )}
          {canDelete && (
            <button className="btn btn-danger btn-xs dir-del" disabled={busy} onClick={remove}>삭제</button>
          )}
        </div>
      )}

      {assignOpen && dir.team && (
        <AssignModal dir={dir} teamId={dir.team.id} onClose={() => setAssignOpen(false)} onSaved={() => { setAssignOpen(false); onChanged(); }} />
      )}
      {editOpen && (
        <EditModal dir={dir} onClose={() => setEditOpen(false)} onSaved={() => { setEditOpen(false); onChanged(); }} />
      )}
      {pick && (() => {
        const a = pick.assignmentId ? dir.assignments.find((x) => x.id === pick.assignmentId) : null;
        const teamDone = a ? !!a.taskId : dir.converted;
        const personalDone = a ? a.personal : dir.convertedPersonal;
        const forOther = a && a.user?.id !== meId ? a.user?.name : undefined;
        return (
          <div className="modal-overlay">
            <div className="modal dir-pick" onClick={(e) => e.stopPropagation()}>
              <ModalClose onClose={() => setPick(null)} />
              <h2>일정으로 등록</h2>
              <p className="page-sub" style={{ marginTop: -4 }}>{dir.dueDate ? `마감일(${due})` : "오늘"} 하루 종일 일정으로 등록해요.</p>
              <div className="dir-pick-opts">
                <button type="button" className="dir-pick-opt" disabled={busy || teamDone} onClick={() => convert(pick.assignmentId, "team")}>
                  <b>📅 과 일정</b>
                  <span>{teamDone ? "이미 등록됨" : `달력에 올라가 과원 모두가 봐요${a ? ` · 담당 ${a.user?.name ?? ""}` : ""}`}</span>
                </button>
                <button type="button" className="dir-pick-opt" disabled={busy || personalDone} onClick={() => convert(pick.assignmentId, "personal", forOther)}>
                  <b>👤 개인 일정</b>
                  <span>{personalDone ? "이미 등록됨" : forOther ? `${forOther}님의 내 캘린더에 넣어요 (알림이 가요)` : "내 캘린더에만 넣어요"}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

type PickRows = Record<string, { on: boolean; note: string }>;
const DEPT_ROLES = ["leader", "vice_leader", "member"];
const BOARD = ["manager", "deputy", "secretary"]; // 부장단 — TODO는 과장에게

type Member = { id: string; name: string; team?: string };

/** 모든 과의 과장 — 부장단이 여러 과 과장에게 한 번에 보낼 때 (과 이름 포함) */
function useAllHeads(on: boolean) {
  const [members, setMembers] = useState<Member[] | null>(null);
  useEffect(() => {
    if (!on) return;
    fetch("/api/users?heads=1").then((r) => (r.ok ? r.json() : { users: [] })).then((d) => setMembers(d.users ?? [])).catch(() => setMembers([]));
  }, [on]);
  return members;
}

/** 과원 목록 (과장·부과장·과원) — 받는 사람 고르기용. headsOnly: 부장단은 과장에게만 보낸다 */
function useDeptMembers(teamId: string, headsOnly = false) {
  const [members, setMembers] = useState<Member[] | null>(null);
  useEffect(() => {
    if (!teamId) { setMembers([]); return; }
    fetch(`/api/users?team=${teamId}`)
      .then((r) => (r.ok ? r.json() : { users: [] }))
      // 과 사람(과장·부과장·과원) — 관리자가 '부장단'을 고르면 부장단 직급 사람들
      .then((d) => setMembers((d.users ?? []).filter((u: any) => (headsOnly ? u.role === "leader" : DEPT_ROLES.includes(u.role) || BOARD.includes(u.role)))))
      .catch(() => setMembers([]));
  }, [teamId, headsOnly]);
  return members;
}

/** 받는 사람 고르기 — 한 줄에 체크+이름(과), 고른 사람만 담당 내용 칸. 위쪽에 고른 사람 칩·이름 검색 */
function MemberPicker({ members, rows, setRows, meId, emptyText, showTeam = false }: {
  members: Member[] | null; rows: PickRows; setRows: (f: (p: PickRows) => PickRows) => void; meId?: string;
  emptyText?: string; showTeam?: boolean;
}) {
  const [q, setQ] = useState("");
  if (members == null) return <p className="muted-note">{emptyText ?? "불러오는 중…"}</p>;
  if (members.length === 0) return <p className="muted-note">받을 수 있는 사람이 없어요.</p>;
  const others = members.filter((m) => m.id !== meId);
  const allOn = others.length > 0 && others.every((m) => rows[m.id]?.on);
  const picked = members.filter((m) => rows[m.id]?.on);
  const word = q.trim();
  const shown = word ? members.filter((m) => m.name.includes(word) || (m.team ?? "").includes(word)) : members;
  const toggle = (m: Member) => setRows((p) => ({ ...p, [m.id]: { on: !p[m.id]?.on, note: p[m.id]?.note ?? "" } }));
  return (
    <>
      <div className="assign-head">
        <span>받는 사람 <b>{picked.length}</b>명</span>
        {others.length > 1 && (
          <button type="button" className="btn btn-ghost btn-xs" onClick={() => setRows((p) => {
            const next = { ...p };
            others.forEach((m) => { next[m.id] = { on: !allOn, note: p[m.id]?.note ?? "" }; });
            return next;
          })}>{allOn ? "전체 해제" : `전체 선택 (${others.length}명)`}</button>
        )}
      </div>
      {picked.length > 0 && (
        <div className="assign-picked">
          {picked.map((m) => <button type="button" key={m.id} className="chip chip-btn sel" onClick={() => toggle(m)} title="빼기">{m.name}{showTeam && m.team ? ` · ${m.team}` : ""} ×</button>)}
        </div>
      )}
      {members.length > 6 && <input className="assign-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={showTeam ? "이름·과 검색" : "이름 검색"} />}
      <div className="assign-rows compact">
        {shown.map((m) => {
          const row = rows[m.id] ?? { on: false, note: "" };
          return (
            <div className={`assign-row${row.on ? " on" : ""}`} key={m.id}>
              <label className="assign-line">
                <button type="button" className={`assign-check${row.on ? " on" : ""}`} onClick={() => toggle(m)} aria-label={`${m.name} 고르기`}>
                  {row.on && <Icon name="check" size={13} strokeWidth={2.8} />}
                </button>
                <span className="assign-name" onClick={() => toggle(m)}>{m.name}{showTeam && m.team && <em className="assign-team">{m.team}</em>}</span>
              </label>
              {row.on && (
                <input className="assign-note" placeholder="담당 내용 (선택, 예: 자료 정리)" value={row.note}
                  onChange={(e) => setRows((p) => ({ ...p, [m.id]: { ...row, note: e.target.value } }))} />
              )}
            </div>
          );
        })}
        {shown.length === 0 && <p className="muted-note">‘{word}’과(와) 맞는 사람이 없어요.</p>}
      </div>
    </>
  );
}

function CreateModal({ teams, onClose, onSaved }: { teams: Team[]; onClose: () => void; onSaved: () => void }) {
  const { data: session } = useSession();
  // 부장단 — 과를 고르지 않고 모든 과의 과장 중에서 여러 명을 고른다 (서버가 과마다 하나씩 만든다)
  const boardSender = BOARD.includes(session?.user?.role ?? "");
  const heads = useAllHeads(boardSender);
  // 관리자처럼 과가 여럿이면 받을 과를 직접 고른다 — 첫 과(사진과)로 잘못 보내지 않게
  const [teamId, setTeamId] = useState(teams.length === 1 ? teams[0].id : "");
  const deptMembers = useDeptMembers(boardSender ? "" : teamId);
  const members = boardSender ? heads : teamId ? deptMembers : null;
  const [rows, setRows] = useState<PickRows>({});
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [priority, setPriority] = useState("normal");
  const [kind, setKind] = useState<"delegate" | "self">("delegate"); // 지시 / 직접 할 일
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    const assignments = (members ?? []).filter((m) => rows[m.id]?.on).map((m) => ({ userId: m.id, note: rows[m.id]?.note ?? "" }));
    if (kind === "delegate") {
      if (!boardSender && !teamId) { setErr("어느 과에 보낼지 골라주세요."); return; }
      if (assignments.length === 0) { setErr("받을 사람을 1명 이상 골라주세요."); return; }
    }
    setBusy(true);
    try {
      const res = await fetch("/api/directives", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(kind === "self"
          ? { title, body, dueDate: dueDate || null, priority, kind: "self", assignments: [] }
          : { title, body, dueDate: dueDate || null, priority, assignments, ...(boardSender ? {} : { teamId }) }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "등록 실패"); return; }
      onSaved();
    } catch {
      setErr("네트워크 오류로 등록하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>TODO 추가</h2>
        <form onSubmit={submit}>
          <div className="seg" role="radiogroup" aria-label="구분" style={{ marginBottom: 10 }}>
            <button type="button" role="radio" aria-checked={kind === "delegate"} className={kind === "delegate" ? "on" : ""} onClick={() => setKind("delegate")}>📤 지시·감독</button>
            <button type="button" role="radio" aria-checked={kind === "self"} className={kind === "self" ? "on" : ""} onClick={() => setKind("self")}>🙋 직접 할 일</button>
          </div>
          <p className="rsv-form-hint" style={{ marginTop: -2 }}>{kind === "self" ? "내가 직접 할 일이에요. 다른 사람에게 알림이 가지 않아요." : "고른 사람에게 알림이 가고, 모두 완료하면 ‘점검 대기’로 나에게 돌아와요. 확인하면 완료돼요."}</p>
          <div className="field">
            <label>제목</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 지난주 행사 결과물 정리" required />
          </div>
          <div className="field">
            <label>내용 (선택)</label>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="세부 내용" />
          </div>
          <div className="form-grid-2">
            <div className="field">
              <label>마감일 (선택)</label>
              <DateField value={dueDate} onChange={(v) => setDueDate(v)} clearable placeholder="마감일 없음" />
            </div>
            <div className="field">
              <label>우선순위</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="low">낮음</option>
                <option value="normal">보통</option>
                <option value="high">높음</option>
                <option value="urgent">긴급</option>
              </select>
            </div>
          </div>
          {kind === "delegate" && !boardSender && teams.length > 1 && (
            <div className="field">
              <label>과</label>
              <div className="tf-chips" role="radiogroup" aria-label="과">
                {teams.map((t) => (
                  <button type="button" role="radio" key={t.id} aria-checked={teamId === t.id} className={`chip chip-btn${teamId === t.id ? " sel" : ""}`}
                    onClick={() => { setTeamId(t.id); setRows({}); }}>
                    <span className="dot" style={{ background: t.color }} />{t.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {kind === "delegate" && (
            <div className="field">
              {boardSender && <p className="rsv-form-hint" style={{ marginTop: 0 }}>여러 과 과장을 함께 고르면 과마다 따로 보내져요.</p>}
              <MemberPicker members={members} rows={rows} setRows={setRows} meId={session?.user?.id} showTeam={boardSender}
                emptyText={!boardSender && !teamId ? "먼저 받을 과를 골라 주세요." : undefined} />
            </div>
          )}
          {err && <p className="err-msg">{err}</p>}
          <div className="modal-actions">
            <button className="btn btn-primary" disabled={busy}>{busy ? "저장 중…" : kind === "self" ? "할 일 추가" : "TODO 보내기"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function EditModal({ dir, onClose, onSaved }: { dir: Directive; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(dir.title);
  const [body, setBody] = useState(dir.body ?? "");
  // dueDate는 UTC 자정으로 저장돼 slice(0,10)이 원래 yyyy-mm-dd로 왕복 — KST 어긋남 없음
  const [dueDate, setDueDate] = useState(dir.dueDate ? new Date(dir.dueDate).toISOString().slice(0, 10) : "");
  const [priority, setPriority] = useState(dir.priority || "normal");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!title.trim()) { setErr("제목을 입력하세요."); return; }
    setBusy(true);
    const res = await fetch(`/api/directives/${dir.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: title.trim(), body, dueDate: dueDate || null, priority }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(data.error ?? "수정 실패"); return; }
    onSaved();
  }

  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>TODO 수정</h2>
        <form onSubmit={submit}>
          <div className="field">
            <label>제목</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} required />
          </div>
          <div className="field">
            <label>TODO 내용 (선택)</label>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="세부 내용" />
          </div>
          <div className="form-grid-2">
            <div className="field">
              <label>마감일 (선택)</label>
              <DateField value={dueDate} onChange={(v) => setDueDate(v)} clearable placeholder="마감일 없음" />
            </div>
            <div className="field">
              <label>우선순위</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="low">낮음</option>
                <option value="normal">보통</option>
                <option value="high">높음</option>
                <option value="urgent">긴급</option>
              </select>
            </div>
          </div>
          {err && <p className="err-msg">{err}</p>}
          <div className="modal-actions">
            <button className="btn btn-primary" disabled={busy}>{busy ? "저장 중…" : "수정 저장"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

function AssignModal({
  dir, teamId, onClose, onSaved,
}: {
  dir: Directive; teamId: string; onClose: () => void; onSaved: () => void;
}) {
  const { data: session } = useSession();
  const members = useDeptMembers(teamId, BOARD.includes(useSession().data?.user?.role ?? "")); // 부장단은 과장에게만
  const [rows, setRows] = useState<PickRows>(() => {
    const init: PickRows = {};
    dir.assignments.forEach((a) => { if (a.user?.id) init[a.user.id] = { on: true, note: a.note ?? "" }; });
    return init;
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function save() {
    setErr("");
    const assignments = (members ?? [])
      .filter((m) => rows[m.id]?.on)
      .map((m) => ({ userId: m.id, note: rows[m.id]?.note ?? "" }));
    if (assignments.length === 0) { setErr("받을 사람을 1명 이상 골라주세요."); return; }
    setBusy(true);
    const res = await fetch(`/api/directives/${dir.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ assignments }),
    });
    setBusy(false);
    if (!res.ok) { const d = await res.json().catch(() => ({})); setErr(d.error ?? "저장 실패"); return; }
    onSaved();
  }

  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>받는 사람</h2>
        <p className="page-sub" style={{ marginTop: -4 }}>새로 추가한 과원에게는 알림이 가요. 이미 완료한 기록은 그대로 남아요.</p>
        <MemberPicker members={members} rows={rows} setRows={setRows} meId={session?.user?.id} />
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions">
          <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "저장 중…" : "저장"}</button>
        </div>
      </div>
    </div>
  );
}
