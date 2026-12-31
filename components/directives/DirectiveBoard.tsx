"use client";
import { DateField } from "@/components/DateTimePicker";
import { ModalClose } from "@/components/ModalClose";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { Icon } from "@/components/icons";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import "./directives.css";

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

const PRIO: Record<string, { label: string; color: string; show: boolean }> = {
  low: { label: "낮음", color: "var(--ink-faint)", show: false },
  normal: { label: "보통", color: "var(--ink-faint)", show: false },
  high: { label: "높음", color: "var(--st-prog)", show: true },
  urgent: { label: "긴급", color: "var(--danger)", show: true },
};

// ── 날짜 (마감일은 UTC 자정으로 저장된 '날짜' — 오늘은 KST 기준) ──
const DAY = 86400_000;
function todayKey() {
  const k = new Date(Date.now() + 9 * 3600_000);
  return Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate());
}
/** 마감까지 남은 날 (오늘 = 0, 어제 = -1). 마감 없음 = null */
function dueDiff(iso: string | null) {
  if (!iso) return null;
  const d = new Date(iso);
  return Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - todayKey()) / DAY);
}
function fmtDue(iso: string) {
  return new Date(iso).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric", weekday: "short", timeZone: "UTC" });
}
function dueText(iso: string | null): { text: string; tone: "late" | "soon" | "" } | null {
  const n = dueDiff(iso);
  if (n == null || !iso) return null;
  const date = fmtDue(iso);
  if (n < 0) return { text: `${-n}일 지남 · ${date}`, tone: "late" };
  if (n === 0) return { text: `오늘까지 · ${date}`, tone: "soon" };
  if (n === 1) return { text: `내일까지 · ${date}`, tone: "soon" };
  if (n < 7) return { text: `${n}일 남음 · ${date}`, tone: "" };
  return { text: `${date}까지`, tone: "" };
}
function daysSince(iso: string) {
  return Math.floor((Date.now() - new Date(iso).getTime()) / DAY);
}
/** yyyy-mm-dd (KST 오늘에서 n일 뒤) */
function ymd(addDays: number) {
  return new Date(todayKey() + addDays * DAY).toISOString().slice(0, 10);
}

type GroupKey = "review" | "late" | "week" | "later" | "hold" | "done";
const GROUPS: { key: GroupKey; label: string; hint?: string }[] = [
  { key: "review", label: "🔎 점검 대기", hint: "받은 사람이 다 했어요. 확인하면 완료돼요." },
  { key: "late", label: "마감 지남" },
  { key: "week", label: "이번 주" },
  { key: "later", label: "나중에 · 마감 없음" },
  { key: "hold", label: "보류" },
  { key: "done", label: "완료" },
];

type Toast = { msg: string; undo?: () => void } | null;
const PAGE = 12; // 묶음마다 처음에 보이는 수

export default function DirectiveBoard({ teams, canCreate, board = false }: { teams: Team[]; canCreate: boolean; board?: boolean }) {
  const { data: session } = useSession();
  const user = session?.user;
  const meId = user?.id ?? "";
  const confirm = useConfirm();
  const [items, setItems] = useState<Directive[]>([]);
  const [doneTotal, setDoneTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [kindF, setKindF] = useState<"all" | "self" | "delegate">("all"); // 직접 할 일 / 지시·감독
  const [person, setPerson] = useState(""); // 받는 사람 필터
  const [teamF, setTeamF] = useState(""); // 과 필터 (여러 과를 볼 때)
  const [doneOpen, setDoneOpen] = useState(false); // 완료 묶음 펼치기
  const [showAll, setShowAll] = useState<Partial<Record<GroupKey, boolean>>>({}); // 묶음마다 12개 넘으면 접어 둔다
  const [toolsOpen, setToolsOpen] = useState(false); // 검색·필터 줄 — 평소엔 접어 둔다
  const [selecting, setSelecting] = useState(false); // 정리하기 (여러 개 골라 완료·삭제)
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [toast, setToast] = useState<Toast>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((t: Toast) => {
    setToast(t);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), t?.undo ? 8000 : 4000); // 되돌리기가 있으면 조금 더 길게
  }, []);

  // 전역 검색·알림에서 들어오면 ?q=제목 — 제목으로 거르고, 끝난 TODO라도 보이게 완료 묶음을 편다
  const searchParams = useSearchParams();
  const [q, setQ] = useState("");
  useEffect(() => {
    const v = searchParams.get("q") ?? "";
    setQ(v);
    if (v) setDoneOpen(true);
  }, [searchParams]);

  const [loadErr, setLoadErr] = useState(false);
  // 저장 중인 변경 수 — 그동안 들어온 목록(자동 반영)은 버린다. 안 그러면 방금 누른 완료가 잠깐 되돌아가 보인다
  const pending = useRef(0);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/directives");
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      if (pending.current > 0) return; // 저장이 끝나면 다시 불러온다
      setItems(data.directives ?? []);
      setDoneTotal(data.doneTotal ?? 0);
      setLoadErr(false);
    } catch {
      setLoadErr(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["directive"]); // 새 TODO·상태 변경 자동 반영
  const patchLocal = useCallback((id: string, f: (d: Directive) => Directive) => setItems((xs) => xs.map((x) => (x.id === id ? f(x) : x))), []);
  const track = useCallback(async <T,>(p: Promise<T>): Promise<T> => {
    pending.current++;
    try { return await p; } finally { pending.current--; }
  }, []);

  const isAdmin = user?.role === "admin";
  const canManage = (d: Directive) =>
    isAdmin || (board && d.createdBy?.id === meId) || ((user?.role === "leader" || user?.role === "vice_leader") && !!d.team && user?.teamId === d.team.id);
  const canDelete = (d: Directive) => isAdmin || d.createdBy?.id === meId;
  const mineOf = (d: Directive) => d.assignments.find((a) => a.user?.id === meId);
  // 상태(완료 처리·보류)를 바꿀 사람 — 받은 TODO(부장단이 과장에게 보낸 것 등)는 받은 사람이 '완료'로 답하고, 닫는 건 보낸 사람
  const canStatus = (d: Directive) => canManage(d) && (isAdmin || d.createdBy?.id === meId || !mineOf(d));

  // 나에게 끝난 일 — 전체 완료이거나, 받은 사람으로서 내 몫을 끝낸 것
  const doneForMe = (d: Directive) => {
    if (d.status === "done") return true;
    const mine = mineOf(d);
    return !!mine?.done && d.createdBy?.id !== meId;
  };
  const groupOf = (d: Directive): GroupKey => {
    if (doneForMe(d)) return "done";
    if (d.status === "review" && (d.createdBy?.id === meId || isAdmin)) return "review";
    if (d.status === "hold") return "hold";
    const n = dueDiff(d.dueDate);
    if (n != null && n < 0) return "late";
    if (n != null && n < 7) return "week";
    return "later";
  };

  // 사람·과·검색으로 거르기
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const kindOf = (d: Directive) => (d.kind === "self" ? "self" : "delegate");
  const shown = items.filter((d) =>
    (kindF === "all" || kindOf(d) === kindF) &&
    (!person || d.assignments.some((a) => a.user?.id === person)) &&
    (!teamF || d.team?.id === teamF) &&
    words.every((w) => `${d.title} ${d.body} ${d.assignments.map((a) => `${a.user?.name ?? ""} ${a.note}`).join(" ")}`.toLowerCase().includes(w))
  );
  const filtering = kindF !== "all" || !!person || !!teamF || words.length > 0;
  const dueKey = (d: Directive) => (d.dueDate ? new Date(d.dueDate).getTime() : Infinity);
  const grouped = new Map<GroupKey, Directive[]>(GROUPS.map((g) => [g.key, []]));
  shown.forEach((d) => grouped.get(groupOf(d))!.push(d));
  grouped.forEach((list, k) => list.sort(k === "done"
    ? (a, b) => (b.doneAt ?? b.createdAt).localeCompare(a.doneAt ?? a.createdAt)
    : (a, b) => dueKey(a) - dueKey(b) || b.createdAt.localeCompare(a.createdAt)));
  const openN = shown.length - grouped.get("done")!.length;

  // 받는 사람 목록 (보낸 사람 화면에서만 의미가 있다)
  const people = Array.from(
    items.filter((d) => d.kind !== "self").flatMap((d) => d.assignments.map((a) => a.user).filter((u): u is { id: string; name: string } => !!u && u.id !== meId))
      .reduce((m, u) => m.set(u.id, { ...u, n: (m.get(u.id)?.n ?? 0) + 1 }), new Map<string, { id: string; name: string; n: number }>())
      .values()
  ).sort((a, b) => a.name.localeCompare(b.name, "ko"));
  const teamOpts = Array.from(new Map(items.filter((d) => d.team).map((d) => [d.team!.id, d.team!])).values());
  const kindCount = (k: "self" | "delegate") => items.filter((d) => kindOf(d) === k && !doneForMe(d)).length;
  const showKinds = canCreate && kindCount("self") > 0 && items.some((d) => kindOf(d) === "delegate");

  // 보낸 사람 — 막힌 곳 한눈에 (내가 관리하는 지시 중 안 끝난 것)
  const watching = items.filter((d) => d.kind !== "self" && canStatus(d) && d.status !== "done" && d.status !== "hold");
  const stuck = {
    late: watching.filter((d) => groupOf(d) === "late").length,
    unread: watching.reduce((n, d) => n + d.assignments.filter((a) => !a.done && !a.readAt && a.user?.id !== meId).length, 0),
    review: items.filter((d) => groupOf(d) === "review").length,
  };

  // 같이 보낸 TODO — 여러 과에 한 번에 보내면 과마다 따로 만들어진다. 보낸 사람에게는 "몇 곳 중 몇 곳 완료"를 한 줄로
  const togetherOf = (d: Directive) => {
    if (d.kind === "self" || d.createdBy?.id !== meId) return null;
    const t = new Date(d.createdAt).getTime();
    const sibs = items.filter((x) => x.kind !== "self" && x.title === d.title && x.createdBy?.id === meId && Math.abs(new Date(x.createdAt).getTime() - t) < 2 * 60_000);
    return sibs.length > 1 ? { n: sibs.length, done: sibs.filter((x) => x.status === "done").length } : null;
  };

  // 정리하기 — 고를 수 있는 것: 완료 처리(상태 권한) 또는 삭제(보낸 사람)
  const selectable = (d: Directive) => canStatus(d) || canDelete(d);
  const anySelectable = items.some((d) => selectable(d) && d.status !== "done");
  const toggleSel = (id: string) => setSel((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  function startSelect(preset?: Directive[]) {
    setSelecting(true);
    setSel(new Set((preset ?? []).filter(selectable).map((d) => d.id)));
  }
  function stopSelect() { setSelecting(false); setSel(new Set()); }
  const picked = items.filter((d) => sel.has(d.id));
  const closable = picked.filter((d) => canStatus(d) && d.status !== "done");
  // 재촉 — 맡긴 일 중 아직 안 끝낸 사람이 있는 것 / 미루기 — 내가 보낸 것(기한은 보낸 사람만 바꾼다)
  const nudgeable = picked.filter((d) => d.kind !== "self" && canStatus(d) && d.status !== "done" && d.assignments.some((a) => !a.done && a.user?.id !== meId));
  const postponable = picked.filter((d) => canDelete(d) && d.status !== "done");

  async function bulkMore(action: "nudge" | "postpone") {
    const targets = action === "nudge" ? nudgeable : postponable;
    if (targets.length === 0) return;
    const people = new Set(targets.flatMap((d) => d.assignments.filter((a) => !a.done && a.user?.id !== meId).map((a) => a.user?.id)));
    const ok = await confirm(action === "nudge"
      ? { title: "재촉하기", message: `${targets.length}개에서 아직 안 끝낸 ${people.size}명에게 다시 알릴까요?\n같은 TODO는 12시간에 한 번만 재촉할 수 있어요.`, confirmText: "재촉하기" }
      : { title: "기한 일주일 미루기", message: `${targets.length}개의 기한을 일주일 뒤로 미룰까요?\n이미 지난 것은 오늘부터 일주일 뒤로 잡아요. 받은 사람에게 바뀐 기한을 알려요.`, confirmText: "미루기" });
    if (!ok) return;
    setBulkBusy(true);
    stopSelect();
    showToast({ msg: action === "nudge" ? "알리는 중…" : "미루는 중…" });
    let fail = 0, recent = 0;
    const queue = [...targets];
    await track(Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (let d = queue.shift(); d; d = queue.shift()) {
        const body = action === "nudge" ? { nudge: true } : { dueDate: ymd(Math.max(0, dueDiff(d.dueDate) ?? 0) + 7) };
        const res = await fetch(`/api/directives/${d.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
        if (res?.status === 429) recent++; else if (!res?.ok) fail++;
      }
    })));
    setBulkBusy(false);
    await load();
    const done = targets.length - fail - recent;
    showToast({ msg: action === "nudge"
      ? `${done}개를 재촉했어요${recent ? ` · ${recent}개는 조금 전에 재촉해서 건너뛰었어요` : ""}${fail ? ` · ${fail}개 실패` : ""}`
      : `${done}개의 기한을 일주일 미뤘어요${fail ? ` · ${fail}개 실패` : ""}` });
  }
  const deletable = picked.filter(canDelete);

  async function bulk(action: "done" | "delete") {
    const targets = action === "done" ? closable : deletable;
    if (targets.length === 0) return;
    const skipped = picked.length - targets.length;
    const ok = await confirm(action === "done"
      ? { title: "완료로 정리", message: `${targets.length}개를 완료로 닫을까요?${skipped ? `\n(권한이 없는 ${skipped}개는 그대로 둬요)` : ""}\n받은 사람이 아직 안 했어도 완료로 바뀌어요.`, confirmText: `${targets.length}개 완료` }
      : { title: "TODO 삭제", message: `${targets.length}개를 삭제할까요? 되돌릴 수 없어요.${skipped ? `\n(내가 보내지 않은 ${skipped}개는 그대로 둬요)` : ""}`, confirmText: `${targets.length}개 삭제`, danger: true });
    if (!ok) return;
    setBulkBusy(true);
    stopSelect();
    showToast({ msg: action === "done" ? "정리하는 중…" : "지우는 중…" });
    let fail = 0;
    // 바로 화면에서 치우고(완료 묶음으로·삭제), 4개씩 나눠 저장
    const ids = new Set(targets.map((d) => d.id));
    setItems((xs) => action === "done" ? xs.map((x) => (ids.has(x.id) ? { ...x, status: "done" as const } : x)) : xs.filter((x) => !ids.has(x.id)));
    const queue = [...targets];
    await track(Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (let d = queue.shift(); d; d = queue.shift()) {
        const res = await fetch(`/api/directives/${d.id}`, action === "done"
          ? { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "done" }) }
          : { method: "DELETE" }).catch(() => null);
        if (!res?.ok) fail++;
      }
    })));
    setBulkBusy(false);
    await load();
    showToast({ msg: fail ? `${targets.length - fail}개 처리했어요 · ${fail}개는 실패했어요` : action === "done" ? `${targets.length}개를 완료로 정리했어요` : `${targets.length}개를 삭제했어요` });
  }

  const scrollTo = (k: GroupKey) => document.getElementById(`dir-g-${k}`)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <div className="directives">
      <div className="page-head">
        <div>
          <h1 className="page-title">TODO</h1>
          <p className="page-sub">
            {canCreate ? "내가 할 일과 맡긴 일을 한곳에서 챙겨요." : "받은 TODO와 내가 적은 할 일이에요. 다 하면 동그라미를 눌러 완료해 주세요."}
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
        <div className="dir-empty card">
          <div className="dir-empty-ico" aria-hidden>{canCreate ? "📝" : "📭"}</div>
          <b>{canCreate ? "아직 TODO가 없어요" : "받은 TODO가 없어요"}</b>
          <p>{canCreate ? "내가 할 일을 적어 두거나, 과원에게 할 일을 보내 보세요." : "과장이 TODO를 보내면 여기에 모여요. 내가 할 일은 아래 칸에 바로 적을 수 있어요."}</p>
          {!!user?.teamId && <QuickAdd onAdded={load} />}
        </div>
      ) : (
        <>
          {!!user?.teamId && <QuickAdd onAdded={load} />}

          {/* 보낸 사람 — 막힌 곳 요약 */}
          {canCreate && (stuck.late > 0 || stuck.review > 0 || stuck.unread > 0) && (
            <div className="dir-stuck" aria-label="확인할 것">
              {stuck.review > 0 && <button type="button" className="dir-stuck-item review" onClick={() => scrollTo("review")}>점검할 것 <b>{stuck.review}</b></button>}
              {stuck.late > 0 && <button type="button" className="dir-stuck-item late" onClick={() => scrollTo("late")}>마감 지남 <b>{stuck.late}</b></button>}
              {stuck.late > 1 && !selecting && <button type="button" className="dir-stuck-item" onClick={() => { startSelect(watching.filter((d) => groupOf(d) === "late")); scrollTo("late"); }}>지난 것 한 번에 재촉·미루기</button>}
              {stuck.unread > 0 && <span className="dir-stuck-item">안 읽은 사람 <b>{stuck.unread}</b></span>}
            </div>
          )}

          {/* 종류 탭 + 검색·필터 여닫기 (평소엔 접어서 목록이 바로 보이게) */}
          {(showKinds || items.length > 5 || !!q || !!person || !!teamF) && <div className="dir-bar">
          {showKinds ? (
            <div className="seg dir-kind-seg" role="radiogroup" aria-label="직접·지시">
              {([["all", "전체"], ["self", "직접 할 일"], ["delegate", "맡긴 일"]] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={kindF === k} className={kindF === k ? "on" : ""} onClick={() => setKindF(k)}>
                  {l}{k !== "all" && <b className="dir-seg-n">{kindCount(k)}</b>}
                </button>
              ))}
            </div>
          ) : <span />}
            <button type="button" className={`dir-bar-btn${toolsOpen || q || person || teamF ? " on" : ""}`} aria-expanded={toolsOpen} onClick={() => setToolsOpen((v) => !v)}>
              <Icon name="search" size={16} /> 검색·필터{(q || person || teamF) ? <i aria-hidden /> : null}
            </button>
          </div>}
          {(toolsOpen || !!q || !!person || !!teamF) && (<div className="dir-tools">
            <input className="ct-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목·내용·사람 검색" aria-label="TODO 검색" />
            {canCreate && people.length > 1 && (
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
            {canCreate && anySelectable && !selecting && (
              <button type="button" className="btn btn-line btn-sm dir-tidy-btn" onClick={() => startSelect()}>정리하기</button>
            )}
          </div>)}

          {selecting && (
            <p className="dir-tidy-hint">정리할 TODO를 골라 주세요. 묶음 제목 옆 ‘모두 고르기’로 한 번에 고를 수 있어요.</p>
          )}

          {shown.length === 0 ? (
            <div className="dir-empty card">
              <b>조건에 맞는 TODO가 없어요</b>
              <button className="btn btn-line btn-sm" onClick={() => { setQ(""); setPerson(""); setTeamF(""); setKindF("all"); }}>필터 지우기</button>
            </div>
          ) : (
            <>
              {openN === 0 && (
                <div className="dir-empty card dir-empty-done">
                  <div className="dir-empty-ico" aria-hidden>🎉</div>
                  <b>{filtering ? "남은 TODO가 없어요" : "남은 할 일이 없어요"}</b>
                  <p>다 끝냈어요. 수고했어요!</p>
                </div>
              )}
              {GROUPS.map((g) => {
                const list = grouped.get(g.key)!;
                if (list.length === 0) return null;
                const isDone = g.key === "done";
                const collapsed = isDone && !doneOpen;
                const selIn = list.filter(selectable);
                const allSel = selIn.length > 0 && selIn.every((d) => sel.has(d.id));
                const more = isDone && doneTotal > list.length && !filtering ? doneTotal - list.length : 0;
                return (
                  <section key={g.key} id={`dir-g-${g.key}`} className={`dir-group g-${g.key}`}>
                    <div className="dir-group-head">
                      {isDone ? (
                        <button type="button" className="dir-group-toggle" onClick={() => setDoneOpen((v) => !v)} aria-expanded={doneOpen}>
                          <h2>{g.label} <span className="dir-group-n">{list.length}</span></h2>
                          <span className="dir-group-chev">{doneOpen ? "접기" : "펼치기"}</span>
                        </button>
                      ) : (
                        <h2>{g.label} <span className="dir-group-n">{list.length}</span></h2>
                      )}
                      {selecting && !collapsed && selIn.length > 0 ? (
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => setSel((s) => {
                          const n = new Set(s);
                          selIn.forEach((d) => (allSel ? n.delete(d.id) : n.add(d.id)));
                          return n;
                        })}>{allSel ? "모두 빼기" : "모두 고르기"}</button>
                      ) : !selecting && g.key === "late" && canCreate && list.filter((d) => canStatus(d)).length > 1 ? (
                        <button type="button" className="btn btn-ghost btn-xs" onClick={() => startSelect(list)}>한꺼번에 정리</button>
                      ) : null}
                    </div>
                    {g.hint && <p className="dir-group-hint">{g.hint}</p>}
                    {!collapsed && (
                      <div className="dir-rows">
                        {(showAll[g.key] || words.length > 0 ? list : list.slice(0, PAGE)).map((d) => (
                          <DirectiveCard
                            key={d.id}
                            dir={d}
                            meId={meId}
                            canManage={canManage(d)}
                            canStatus={canStatus(d)}
                            canReview={isAdmin || d.createdBy?.id === meId}
                            canDelete={canDelete(d)}
                            showTeam={teamOpts.length > 1}
                            together={togetherOf(d)}
                            onTogether={() => { setQ(d.title); setToolsOpen(true); }}
                            done={isDone}
                            selecting={selecting}
                            selectable={selectable(d)}
                            selected={sel.has(d.id)}
                            onSelect={() => toggleSel(d.id)}
                            onChanged={load}
                            patchLocal={patchLocal}
                            toast={showToast}
                            track={track}
                          />
                        ))}
                        {list.length > PAGE && !showAll[g.key] && words.length === 0 && (
                          <button type="button" className="btn btn-ghost btn-sm dir-group-all" onClick={() => setShowAll((m) => ({ ...m, [g.key]: true }))}>{list.length - PAGE}개 더 보기</button>
                        )}
                        {more > 0 && <p className="dir-group-more">최근 완료 {list.length}개까지 보여요.</p>}
                      </div>
                    )}
                  </section>
                );
              })}
            </>
          )}
        </>
      )}

      {selecting && (
        <div className="dir-bulkbar" role="toolbar" aria-label="정리하기">
          <span className="dir-bulkbar-n"><b>{sel.size}</b>개 고름</span>
          <button className="btn btn-primary btn-sm" disabled={bulkBusy || closable.length === 0} onClick={() => bulk("done")}>
            <Icon name="check" size={14} strokeWidth={2.6} /> 완료{closable.length ? ` ${closable.length}` : ""}
          </button>
          <button className="btn btn-line btn-sm" disabled={bulkBusy || nudgeable.length === 0} onClick={() => bulkMore("nudge")}>재촉{nudgeable.length ? ` ${nudgeable.length}` : ""}</button>
          <button className="btn btn-line btn-sm" disabled={bulkBusy || postponable.length === 0} onClick={() => bulkMore("postpone")}>일주일 미루기{postponable.length ? ` ${postponable.length}` : ""}</button>
          <button className="btn btn-danger btn-sm" disabled={bulkBusy || deletable.length === 0} onClick={() => bulk("delete")}>삭제{deletable.length ? ` ${deletable.length}` : ""}</button>
          <button className="btn btn-ghost btn-sm" disabled={bulkBusy} onClick={stopSelect}>취소</button>
        </div>
      )}

      {toast && !selecting && (
        <div className="dir-toast" role="status">
          <span>{toast.msg}</span>
          {toast.undo && <button type="button" onClick={() => { const u = toast.undo; setToast(null); u?.(); }}>되돌리기</button>}
        </div>
      )}

      {createOpen && (
        <CreateModal teams={teams} onClose={() => setCreateOpen(false)} onSaved={() => { setCreateOpen(false); load(); showToast({ msg: "TODO를 추가했어요" }); }} />
      )}
    </div>
  );
}

/** 빠른 추가 — 제목만 적고 Enter = 내가 직접 할 일 (받는 사람에게 보내려면 'TODO 추가') */
function QuickAdd({ onAdded }: { onAdded: () => void }) {
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function add(e: React.FormEvent) {
    e.preventDefault();
    const t = title.trim();
    if (!t || busy) return;
    setBusy(true); setErr("");
    const res = await fetch("/api/directives", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: t, kind: "self", dueDate: due || null, assignments: [] }),
    }).catch(() => null);
    setBusy(false);
    if (!res?.ok) { const d = await res?.json().catch(() => ({})); setErr(d?.error ?? "추가하지 못했어요."); return; }
    setTitle(""); setDue("");
    onAdded();
  }
  const dues: [string, string][] = [["", "마감 없음"], [ymd(0), "오늘"], [ymd(1), "내일"], [ymd(7), "일주일 뒤"]];
  return (
    <form className="dir-quick" onSubmit={add}>
      <span className="dir-quick-ico" aria-hidden><Icon name="plus" size={16} strokeWidth={2.4} /></span>
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="내가 할 일 바로 적기 (Enter)" aria-label="내가 할 일 빠르게 추가" maxLength={200} />
      {title.trim() && (
        <>
          <select className="dir-quick-due" value={due} onChange={(e) => setDue(e.target.value)} aria-label="마감">
            {dues.map(([v, l]) => <option key={l} value={v}>{l}</option>)}
          </select>
          <button className="btn btn-primary btn-xs" disabled={busy}>{busy ? "추가 중…" : "추가"}</button>
        </>
      )}
      {err && <span className="err-msg dir-quick-err">{err}</span>}
    </form>
  );
}

/** ⋯ 더보기 메뉴 — 자주 안 쓰는 동작을 카드에서 치운다 */
function MoreMenu({ items }: { items: { label: string; onClick: () => void; danger?: boolean }[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [open]);
  if (items.length === 0) return null;
  return (
    <div className="dir-more" ref={ref}>
      <button type="button" className="dir-more-btn" aria-label="더보기" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden><circle cx="5" cy="12" r="1.8" fill="currentColor" /><circle cx="12" cy="12" r="1.8" fill="currentColor" /><circle cx="19" cy="12" r="1.8" fill="currentColor" /></svg>
      </button>
      {open && (
        <div className="dir-more-pop" role="menu">
          {items.map((it) => (
            <button type="button" role="menuitem" key={it.label} className={it.danger ? "danger" : ""} onClick={() => { setOpen(false); it.onClick(); }}>{it.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function DirectiveCard({
  dir, meId, canManage, canStatus, canReview, canDelete, showTeam, together, onTogether, done, selecting, selectable, selected, onSelect, onChanged, patchLocal, toast, track,
}: {
  dir: Directive; meId: string; canManage: boolean; canStatus: boolean; canReview: boolean; canDelete: boolean; showTeam: boolean; done: boolean;
  together?: { n: number; done: number } | null; onTogether?: () => void;
  selecting: boolean; selectable: boolean; selected: boolean; onSelect: () => void;
  onChanged: () => void; patchLocal: (id: string, f: (d: Directive) => Directive) => void; toast: (t: Toast) => void;
  track: <T>(p: Promise<T>) => Promise<T>;
}) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [pickOpen, setPickOpen] = useState(false); // 일정으로 등록
  const prio = PRIO[dir.priority] ?? PRIO.normal;
  const due = dueText(dir.dueDate);
  const self = dir.kind === "self";
  const mine = dir.assignments.find((a) => a.user?.id === meId);
  const isOwner = dir.createdBy?.id === meId;
  const others = dir.assignments.filter((a) => a.user?.id !== meId); // 내 몫은 동그라미로 보여서 이름표에서 뺀다
  const doneN = dir.assignments.filter((a) => a.done).length;
  const late = !done && due?.tone === "late" && dir.status !== "hold";

  async function call(url: string, init: RequestInit, failTitle = "알림") {
    setBusy(true);
    const res = await track(fetch(url, init).catch(() => null));
    setBusy(false);
    if (!res?.ok) {
      const data = await res?.json().catch(() => ({}));
      await confirm({ title: failTitle, message: data?.error ?? "처리하지 못했어요. 잠시 후 다시 시도해 주세요.", confirmText: "확인", alert: true });
      onChanged();
      return false;
    }
    onChanged();
    return true;
  }
  const patch = (body: any, failTitle?: string) =>
    call(`/api/directives/${dir.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, failTitle);

  // ── 동그라미 한 번 = 완료 ──
  // 받은 사람(직접 할 일 포함): 내 몫 완료 / 보낸 사람: 점검 대기면 확인 완료, 아니면 완료로 닫기
  // 점검(확인 완료·다시 요청)은 보낸 사람·관리자만 — 서버 규칙과 같게 (같은 과 과장이라도 부과장이 보낸 건 부과장이 점검)
  const mode: "mine" | "approve" | "close" | null = mine ? "mine" : dir.status === "review" ? (canReview ? "approve" : null) : canStatus ? "close" : null;
  const checked = mode === "mine" ? !!mine?.done : dir.status === "done";

  async function setMyDone(v: boolean) {
    patchLocal(dir.id, (d) => ({ ...d, assignments: d.assignments.map((a) => (a.id === mine!.id ? { ...a, done: v } : a)), ...(self ? { status: (v ? "done" : "in_progress") as Directive["status"] } : {}) }));
    const ok = await patch({ myDone: v });
    if (ok && v) toast({ msg: self ? "완료했어요" : isOwner ? "내 몫을 완료했어요" : `완료했어요 · ${dir.createdBy?.name ?? "보낸 사람"}님에게 알렸어요`, undo: () => { setMyDoneSilently(false); } });
  }
  async function setMyDoneSilently(v: boolean) {
    patchLocal(dir.id, (d) => ({ ...d, assignments: d.assignments.map((a) => (a.id === mine!.id ? { ...a, done: v } : a)) }));
    await patch({ myDone: v });
  }
  async function setStatus(status: Directive["status"], undoTo?: Directive["status"]) {
    patchLocal(dir.id, (d) => ({ ...d, status }));
    const ok = await patch({ status }, "상태 변경 실패");
    if (ok && status === "done") toast({ msg: "완료로 닫았어요", undo: undoTo ? () => { patchLocal(dir.id, (d) => ({ ...d, status: undoTo })); patch({ status: undoTo }); } : undefined });
  }
  async function review(kind: "approve" | "reject") {
    let reviewNote = "";
    if (kind === "reject") {
      const t = window.prompt("무엇을 다시 해야 하는지 적어 주세요 (선택)", "");
      if (t === null) return;
      reviewNote = t;
    } else patchLocal(dir.id, (d) => ({ ...d, status: "done" }));
    const ok = await patch({ review: kind, reviewNote });
    if (ok) toast({ msg: kind === "approve" ? "확인 완료했어요 · 받은 사람에게 알렸어요" : "다시 요청했어요" });
  }
  async function onCheck() {
    if (busy) return;
    if (mode === "mine") return setMyDone(!mine!.done);
    if (mode === "approve") return review("approve");
    if (mode === "close") {
      if (dir.status === "done") return setStatus(doneN > 0 ? "in_progress" : "todo");
      const left = dir.assignments.filter((a) => !a.done && a.user?.id !== meId);
      if (left.length > 0) {
        const ok = await confirm({ title: "완료로 닫기", message: `아직 안 한 사람이 있어요: ${left.map((a) => a.user?.name ?? "?").join(", ")}\n그래도 완료로 닫을까요?`, confirmText: "완료로 닫기" });
        if (!ok) return;
      }
      return setStatus("done", dir.status);
    }
  }
  async function convert(assignmentId: string | undefined, target: "team" | "personal", whose?: string) {
    if (busy) return;
    setBusy(true);
    const res = await track(fetch(`/api/directives/${dir.id}/convert`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...(assignmentId ? { assignmentId } : {}), target }),
    }).catch(() => null));
    const data = await res?.json().catch(() => ({}));
    setBusy(false);
    onChanged();
    if (res?.ok) toast({ msg: target === "team" ? "달력에 과 일정으로 등록했어요" : whose ? `${whose}님의 내 캘린더에 등록했어요` : "내 캘린더에 등록했어요" });
    else await confirm({ title: "알림", message: data?.error ?? "일정 등록에 실패했어요.", confirmText: "확인", alert: true });
  }
  async function remove() {
    const ok = await confirm({ title: "TODO 삭제", message: "이 TODO를 삭제할까요?", confirmText: "삭제", danger: true });
    if (!ok) return;
    await call(`/api/directives/${dir.id}`, { method: "DELETE" });
  }

  // ⋯ 메뉴
  const menu: { label: string; onClick: () => void; danger?: boolean }[] = [];
  if (canStatus && dir.status !== "done" && dir.status !== "review") {
    if (dir.status === "hold") menu.push({ label: "보류 풀기", onClick: () => setStatus(doneN > 0 ? "in_progress" : "todo") });
    else menu.push({ label: "보류로 두기", onClick: () => setStatus("hold") });
  }
  if (canManage && !self && dir.team) menu.push({ label: "받는 사람 바꾸기", onClick: () => setAssignOpen(true) });
  if (!done && (canManage ? (!self || mine) : mine && !mine.personal)) {
    menu.push(canManage || !mine ? { label: "일정으로 등록", onClick: () => setPickOpen(true) } : { label: "내 캘린더에 추가", onClick: () => convert(mine.id, "personal") });
  }
  if (canDelete) menu.push({ label: "수정", onClick: () => setEditOpen(true) });
  if (canDelete) menu.push({ label: "삭제", onClick: remove, danger: true });

  const from = !isOwner && dir.createdBy?.name ? dir.createdBy.name : "";
  const checkLabel = mode === "approve" ? "확인 완료" : checked ? "완료 취소" : mode === "close" ? "완료로 닫기" : "완료";

  return (
    <div className={`dir-card dir-row${done ? " done" : ""}${late ? " late" : ""}${selecting && selected ? " picked" : ""}`}
      onClick={selecting && selectable ? onSelect : undefined}>
      {selecting ? (
        <span className={`dir-selbox${selected ? " on" : ""}${selectable ? "" : " off"}`} aria-hidden>{selected && <Icon name="check" size={13} strokeWidth={2.8} />}</span>
      ) : mode ? (
        <button type="button" className={`dir-check${checked ? " on" : ""}${mode === "approve" ? " approve" : ""}`} disabled={busy} onClick={onCheck}
          aria-label={`${dir.title} ${checkLabel}`} title={checkLabel}>
          <Icon name="check" size={15} strokeWidth={2.8} />
        </button>
      ) : (
        <span className="dir-check ph" aria-hidden />
      )}

      <div className="dir-row-body">
        <div className="dir-row-head">
          <h3 className="dir-title">{dir.title}</h3>
          {!selecting && <MoreMenu items={menu} />}
        </div>
        <div className="dir-meta">
          {done ? (
            (mine?.doneAt ?? dir.doneAt) && <span className="dir-due">{new Date((mine?.doneAt ?? dir.doneAt)!).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric", timeZone: "Asia/Seoul" })} 완료</span>
          ) : due && <span className={`dir-due ${due.tone}`}>{due.text}</span>}
          {prio.show && <span className="dir-prio" style={{ color: prio.color }}>{prio.label}</span>}
          {dir.status === "hold" && <span className="dir-tag">보류</span>}
          {dir.status === "review" && !done && !canReview && <span className="dir-tag review">점검 대기</span>}
          {!self && others.length > 0 && (
            <span className={`dir-prog${doneN === dir.assignments.length ? " ok" : ""}`}>📤 {doneN}/{dir.assignments.length} 완료</span>
          )}
          {self && <span className="dir-tag self">🙋 직접</span>}
          {showTeam && dir.team && <span className="dir-team"><span className="dot" style={{ background: dir.team.color }} />{dir.team.name}</span>}
          {together && <button type="button" className="dir-together" onClick={onTogether} title="같이 보낸 TODO만 모아 보기">🔗 {together.n}곳에 같이 보냄 · 완료 {together.done}/{together.n}</button>}
          {from && <span className="dir-from">{from}님이 보냄</span>}
        </div>

        {dir.status === "review" && canReview && !done && (
          <div className="dir-review">
            <span>🔎 받은 사람이 모두 완료했어요. 확인해 주세요.</span>
            <button className="btn btn-primary btn-xs" disabled={busy} onClick={() => review("approve")}>확인 완료</button>
            <button className="btn btn-line btn-xs" disabled={busy} onClick={() => review("reject")}>↩ 다시 요청</button>
          </div>
        )}
        {dir.status === "review" && !canReview && mine?.done && <p className="dir-review-wait">🔎 {dir.createdBy?.name ?? "보낸 사람"}님이 확인하고 있어요.</p>}
        {dir.reviewNote && dir.status !== "done" && dir.status !== "review" && <p className="dir-review-note">↩ 다시 요청: {dir.reviewNote}</p>}
        {dir.body && <p className="dir-body dir-clamp" title={dir.body}>{dir.body}</p>}
        {mine?.note && !self && <p className="dir-mynote">👉 내 담당: {mine.note}</p>}

        {!self && others.length > 0 && (
          <div className="dir-who-list">
            {others.map((a) => {
              const me = a.user?.id === meId;
              const unread = canManage && !done && !a.done && !a.readAt && !me;
              return (
                <span key={a.id} className={`dir-who${a.done ? " done" : ""}${unread ? " unread" : ""}`}
                  title={a.done && a.doneAt ? `${new Date(a.doneAt).toLocaleString("ko-KR")} 완료` : a.readAt ? `${new Date(a.readAt).toLocaleString("ko-KR")} 읽음` : undefined}>
                  {a.done && <Icon name="check" size={12} strokeWidth={3} />}
                  {me ? "나" : a.user?.name ?? "알 수 없음"}
                  {a.note && !me && <em>{a.note}</em>}
                  {unread && <i>안 읽음{daysSince(dir.createdAt) >= 1 ? ` ${daysSince(dir.createdAt)}일째` : ""}</i>}
                  {(a.taskId || a.personal) && <i className="cal" title="일정으로 등록됨">📅</i>}
                </span>
              );
            })}
          </div>
        )}
        {(dir.converted || dir.convertedPersonal || (self && (mine?.taskId || mine?.personal))) && (
          <p className="dir-cal-note">📅 {dir.converted || mine?.taskId ? "과 일정" : "내 캘린더"}에 등록됨</p>
        )}
      </div>

      {assignOpen && dir.team && (
        <AssignModal dir={dir} teamId={dir.team.id} onClose={() => setAssignOpen(false)} onSaved={() => { setAssignOpen(false); onChanged(); }} />
      )}
      {editOpen && (
        <EditModal dir={dir} onClose={() => setEditOpen(false)} onSaved={() => { setEditOpen(false); onChanged(); }} />
      )}
      {pickOpen && (
        <PickModal dir={dir} meId={meId} canManage={canManage} busy={busy} onClose={() => setPickOpen(false)}
          onPick={(aid, target, whose) => { setPickOpen(false); convert(aid, target, whose); }} />
      )}
    </div>
  );
}

/** 일정으로 등록 — 과 일정 / 개인 일정 고르기. 받은 사람이 여럿이면 사람마다 */
function PickModal({ dir, meId, canManage, busy, onClose, onPick }: {
  dir: Directive; meId: string; canManage: boolean; busy: boolean; onClose: () => void;
  onPick: (assignmentId: string | undefined, target: "team" | "personal", whose?: string) => void;
}) {
  const when = dir.dueDate ? `마감일(${fmtDue(dir.dueDate)})` : "오늘";
  // 대상: 받은 사람(안 끝난 것) / 받은 사람이 없으면 TODO 전체
  type Row = { id: string | undefined; name: string; note: string; teamDone: boolean; personalDone: boolean; whose: string | undefined };
  const rows: Row[] = dir.assignments.length
    ? dir.assignments.filter((a) => !a.done && (canManage || a.user?.id === meId)).map((a) => ({
        id: a.id, name: a.user?.id === meId ? "나" : a.user?.name ?? "?", note: a.note,
        teamDone: !!a.taskId, personalDone: a.personal, whose: a.user?.id !== meId ? a.user?.name : undefined,
      }))
    : [{ id: undefined, name: "", note: "", teamDone: dir.converted, personalDone: dir.convertedPersonal, whose: undefined }];
  const single = rows.length === 1;
  return (
    <div className="modal-overlay">
      <div className="modal dir-pick" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>일정으로 등록</h2>
        <p className="page-sub" style={{ marginTop: -4 }}>{when} 하루 종일 일정으로 등록해요.</p>
        {rows.length === 0 && <p className="muted-note">모두 완료해서 등록할 일정이 없어요.</p>}
        {single && rows[0] ? (
          <div className="dir-pick-opts">
            {canManage && (
              <button type="button" className="dir-pick-opt" disabled={busy || rows[0].teamDone} onClick={() => onPick(rows[0].id, "team")}>
                <b>📅 과 일정</b>
                <span>{rows[0].teamDone ? "이미 등록됨" : `달력에 올라가 과원 모두가 봐요${rows[0].whose ? ` · 담당 ${rows[0].whose}` : ""}`}</span>
              </button>
            )}
            <button type="button" className="dir-pick-opt" disabled={busy || rows[0].personalDone} onClick={() => onPick(rows[0].id, "personal", rows[0].whose)}>
              <b>👤 개인 일정</b>
              <span>{rows[0].personalDone ? "이미 등록됨" : rows[0].whose ? `${rows[0].whose}님의 내 캘린더에 넣어요 (알림이 가요)` : "내 캘린더에만 넣어요"}</span>
            </button>
          </div>
        ) : (
          <div className="dir-pick-rows">
            {rows.map((r) => (
              <div className="dir-pick-row" key={r.id ?? "all"}>
                <div className="dir-pick-name"><b>{r.name}</b>{r.note && <span>{r.note}</span>}</div>
                {canManage && <button type="button" className="btn btn-line btn-xs" disabled={busy || r.teamDone} onClick={() => onPick(r.id, "team")}>{r.teamDone ? "과 일정 ✓" : "과 일정"}</button>}
                <button type="button" className="btn btn-line btn-xs" disabled={busy || r.personalDone} onClick={() => onPick(r.id, "personal", r.whose)}>{r.personalDone ? "개인 일정 ✓" : "개인 일정"}</button>
              </div>
            ))}
            <p className="rsv-form-hint">과 일정은 달력에 올라가 과원 모두가 봐요. 개인 일정은 그 사람의 내 캘린더에 들어가고 알림이 가요.</p>
          </div>
        )}
      </div>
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
            <button type="button" role="radio" aria-checked={kind === "delegate"} className={kind === "delegate" ? "on" : ""} onClick={() => setKind("delegate")}>📤 맡기기</button>
            <button type="button" role="radio" aria-checked={kind === "self"} className={kind === "self" ? "on" : ""} onClick={() => setKind("self")}>🙋 직접 할 일</button>
          </div>
          <p className="rsv-form-hint" style={{ marginTop: -2 }}>{kind === "self" ? "내가 직접 할 일이에요. 다른 사람에게 알림이 가지 않아요." : "고른 사람에게 알림이 가고, 모두 완료하면 ‘점검 대기’로 나에게 돌아와요. 확인하면 완료돼요."}</p>
          <div className="field">
            <label>제목</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 지난주 행사 결과물 정리" required autoFocus />
          </div>
          <div className="field">
            <label>내용 (선택)</label>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="세부 내용" />
          </div>
          <div className="form-grid-2">
            <div className="field">
              <label>마감일 (선택)</label>
              <DateField value={dueDate} onChange={(v) => setDueDate(v)} clearable placeholder="마감일 없음" />
              <DueChips value={dueDate} onChange={setDueDate} />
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
              <DueChips value={dueDate} onChange={setDueDate} />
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

/** 마감일 빠른 선택 — 오늘·내일·이번 주 금요일·다음 주 금요일 */
function DueChips({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const dow = new Date(todayKey()).getUTCDay(); // 0=일
  const toFri = (5 - dow + 7) % 7; // 오늘이 금요일이면 0
  const opts: [string, string][] = [
    [ymd(0), "오늘"],
    [ymd(1), "내일"],
    ...(toFri > 1 ? [[ymd(toFri), "이번 주 금"] as [string, string]] : []),
    [ymd(toFri + 7), "다음 주 금"],
  ];
  return (
    <div className="dir-due-chips">
      {opts.map(([v, l]) => (
        <button type="button" key={l} className={`chip chip-btn chip-xs${value === v ? " sel" : ""}`} onClick={() => onChange(value === v ? "" : v)}>{l}</button>
      ))}
    </div>
  );
}
