"use client";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { ModalClose } from "@/components/ModalClose";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import koLocale from "@fullcalendar/core/locales/ko";
import { Icon } from "@/components/icons";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { EventFormModal } from "@/components/events/EventList";
import { ProgramModal, uid, type ProgramRow } from "@/components/ProgramModal";
import { StageBar, TeamProgress, MilestonesCard, ManagerPicker, TeamItemsView, RetroCard, PrevRetroCard, msPeople, useTemplateConfirm, type Milestone, type Retro } from "@/components/events/EventProject";
import { EVENT_TEMPLATES, type EventStage, type EventType } from "@/lib/eventTemplates";
import EventDocs, { type EvDoc, type EvFile } from "@/components/events/EventDocs";

type Team = { id: string; name: string; color: string };
type Person = { id: string; name: string } | null;
type Item = { id: string; title: string; status: "todo" | "doing" | "hold" | "review" | "done"; teamId?: string | null; assignee: Person; dueDate: string | null; note: string; ownerId?: string | null; visibility?: "all" | "leads" | "me" }; // teamId = 이 할 일을 맡은 과, ownerId = 맡긴 사람(점검)
type Brief = { dress: string; caution: string; delivery: string; contact: string };
type Position = { id: string; name: string; note: string; people: { id: string; name: string }[] };
type EventFull = {
  id: string; title: string; description: string; teams: Team[];
  eventDate: string | null; location: string; createdBy: string | null; items: Item[];
  canOwn?: boolean; // 주관 과·부장단·만든 사람 — 삭제·종료·보류·단계·총괄 (합류한 과는 못 함)
  meetTime: string; meetPlace: string; brief: Brief; positions: Position[];
  program: ProgramRow[];
  closedAt: string | null;
  retro?: Retro; prevRetro?: (Retro & { title: string; date: string | null }) | null;
  updatedAt?: string;
  parent?: { id: string; title: string; eventDate: string | null } | null;
  children?: { id: string; title: string; eventDate: string | null; location: string; meetTime: string; teams: Team[]; itemsTotal: number; itemsDone: number }[];
  joined?: boolean;
  onCalendar?: string[]; // 이 행사가 달력에 올라간 과
  myOnCalendar?: boolean; // 우리 과 달력에 이미 있음
  type?: string; stage?: EventStage; // 행사 유형·진행 단계
  color?: string; ongoing?: boolean; onHold?: boolean; // 프로젝트 색·상시·보류
  docs?: EvDoc[]; files?: EvFile[]; // 문서·자료
  manager?: { id: string; name: string } | null; // 총괄 책임자
  milestones?: Milestone[];
};

// 상태색 — 디자인 토큰 사용 (다크모드 자동 대응)
const COLS: { key: Item["status"]; label: string; color: string }[] = [
  { key: "todo", label: "할 일", color: "var(--st-todo)" },
  { key: "doing", label: "진행중", color: "var(--primary)" },
  { key: "hold", label: "보류", color: "var(--st-prog)" },
  { key: "review", label: "점검 대기", color: "var(--primary)" },
  { key: "done", label: "완료", color: "var(--st-done)" },
];
function ddayOf(iso: string | null) {
  if (!iso) return null;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const d = new Date(iso); d.setHours(0, 0, 0, 0);
  const diff = Math.round((d.getTime() - t.getTime()) / 86400000);
  if (diff === 0) return { label: "D-DAY", tone: "urgent" as const };
  if (diff > 0) return { label: `D-${diff}`, tone: (diff <= 3 ? "urgent" : diff <= 14 ? "soon" : "far") as "urgent" | "soon" | "far" };
  return { label: `D+${-diff}`, tone: "past" as const };
}
const toPayload = (items: Item[]) =>
  items.map((it) => ({ id: it.id, title: it.title, status: it.status, teamId: it.teamId ?? null, assigneeId: it.assignee?.id ?? null, dueDate: it.dueDate, note: it.note, visibility: it.visibility ?? "all" }));
// (ownerId는 서버가 관리 — 화면에서 보내지 않는다)
// 집합 시간 "13:30" → "오후 1:30"
function fmtMeet(t: string) {
  if (!/^\d{2}:\d{2}$/.test(t)) return "";
  const h = Number(t.slice(0, 2));
  return `${h < 12 ? "오전" : "오후"} ${h % 12 === 0 ? 12 : h % 12}:${t.slice(3)}`;
}
function dueInfo(iso: string | null, done: boolean) {
  if (!iso) return null;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const d = new Date(iso); d.setHours(0, 0, 0, 0);
  const diff = Math.round((d.getTime() - t.getTime()) / 86400000);
  const label = d.toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });
  const overdue = !done && diff < 0;
  return { label, overdue, soon: !done && diff >= 0 && diff <= 2 };
}

export default function EventKanban({ eventId, allTeams, canManage, positionsEnabled = true, deptId = null, canJoin = false, pickTeam = false, myTeamId = null }: {
  eventId: string; allTeams: Team[]; canManage: boolean; positionsEnabled?: boolean; deptId?: string | null; canJoin?: boolean; pickTeam?: boolean; myTeamId?: string | null;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const { data: session } = useSession();
  const myId = session?.user?.id;
  // 마일스톤 담당자(= 그 사람의 TODO)를 남에게 정할 수 있는 사람 — TODO를 보낼 수 있는 직급
  const canAssignTodo = ["admin", "manager", "deputy", "secretary", "leader", "vice_leader"].includes(String((session?.user as any)?.role ?? ""));
  const [ev, setEv] = useState<EventFull | null>(null);
  const [loading, setLoading] = useState(true);
  const [mineOnly, setMineOnly] = useState(false);
  // 할 일 과 필터 — 과마다 할 일이 따로다. 처음엔 우리 과(합류했으면), 아니면 전체
  const [teamF, setTeamF] = useState<string | null>(null);
  const [modalTeam, setModalTeam] = useState<string | null>(null); // 부장단·관리자가 할 일 창에서 고른 과
  const [view, setView] = useState<"team" | "board" | "calendar">("team"); // 할 일 보기 — 과별(기본)·보드·달력
  const [tab, setTab] = useState<"overview" | "tasks" | "day" | "docs">("overview"); // 개요 · 할 일 · 당일 · 자료
  const tabsRef = useRef<HTMLDivElement>(null);
  // 탭을 누르면 탭 줄을 화면 위로 올려 내용이 바로 보이게 (위쪽 단계·진행률 카드가 길어서)
  const goTab = (k: typeof tab) => { setTab(k); requestAnimationFrame(() => { const el = tabsRef.current; if (!el) return; const top = el.getBoundingClientRect().top; const off = window.innerWidth <= 760 ? 70 : 12; if (top > off + 8) window.scrollTo({ top: window.scrollY + top - off, behavior: "smooth" }); }); };
  const [managerOpen, setManagerOpen] = useState(false);
  const askTemplate = useTemplateConfirm();
  const [members, setMembers] = useState<{ id: string; name: string; board?: boolean }[]>([]);
  const [itemModal, setItemModal] = useState<{ status: Item["status"]; item?: Item } | null>(null);
  const [editEvent, setEditEvent] = useState(false);
  const [subOpen, setSubOpen] = useState(false); // 세부 행사 추가
  const [programOpen, setProgramOpen] = useState(false);
  const [positionsOpen, setPositionsOpen] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<string | null>(null);

  const [loadErr, setLoadErr] = useState(false);
  // 동시 편집 막기 — 마지막으로 불러온(또는 내가 저장한) 시점. 저장할 때 함께 보낸다
  const baseRef = useRef<string | undefined>(undefined);
  const [conflict, setConflict] = useState("");
  const [saveErr, setSaveErr] = useState(""); // 저장 실패 — 조용히 되돌아가던 것을 위에 알린다
  // 저장은 한 줄로 세워 차례로 보내고, 저장 중에 받은(또는 저장 전에 출발한) 목록은 버린다.
  // 느린 서버에서 할 일을 추가하자마자 자동 새로고침이 옛 목록을 덮어써 할 일이 사라지고,
  // 그 상태로 다른 할 일을 체크하면 새 할 일이 서버에서도 지워지던 것 (QA 12/15)
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const pendingSaves = useRef(0);
  const saveGen = useRef(0);
  const [saving, setSaving] = useState(false);
  const load = useCallback(async () => {
    if (pendingSaves.current > 0) return; // 저장이 끝나면 마지막 저장이 다시 불러온다
    const gen = saveGen.current;
    try {
      const res = await fetch(`/api/events/${eventId}`);
      if (!res.ok) throw new Error(String(res.status));
      const e = (await res.json()).event;
      if (gen !== saveGen.current || pendingSaves.current > 0) return; // 그사이 저장이 있었다 — 옛 목록
      baseRef.current = e?.updatedAt;
      setEv(e);
      setLoadErr(false);
    } catch {
      setLoadErr(true);
    } finally {
      setLoading(false);
    }
  }, [eventId]);
  useEffect(() => { load(); }, [load]);
  // 자동 반영 — 단, 모달·드래그 중에는 건너뛴다 (작업 방해 방지)
  useAutoRefresh(() => { if (!itemModal && !editEvent && !dragId && !programOpen && !positionsOpen) load(); }, ["event"]);

  // 할 일의 과 · 권한 — 과장·부과장은 우리 과 할 일만, 부장단·관리자는 모든 과
  const evTeamIds = ev?.teams.map((t) => t.id) ?? [];
  const myTeamIn = !!myTeamId && evTeamIds.includes(myTeamId);
  const tf = teamF ?? (myTeamIn ? myTeamId! : "all");
  const canOwn = canManage && ev?.canOwn !== false; // 합류만 한 과는 기본 정보·종료·삭제 못 함
  const canEditItem = (it: Item) => canManage && (pickTeam || (myTeamIn && (it.teamId ?? evTeamIds[0]) === myTeamId));
  // 새 할 일이 들어갈 과 — 고른 과, 전체면 우리 과(부장단은 첫 과)
  const newItemTeam = tf !== "all" ? tf : myTeamIn ? myTeamId! : evTeamIds[0] ?? null;
  const canAddItem = canManage && !!newItemTeam && (pickTeam || newItemTeam === myTeamId);
  const memberTeam = (itemModal ? modalTeam ?? itemModal.item?.teamId : null) ?? newItemTeam ?? deptId;

  // 담당자 후보 = 할 일을 맡은 과의 활성 구성원 (과 정보가 없는 행사는 전체)
  useEffect(() => {
    Promise.all([
      fetch(memberTeam ? `/api/users?team=${memberTeam}` : "/api/users").then((r) => (r.ok ? r.json() : { users: [] })),
      // 부장단도 할 일 담당자로 (내 담당 업무에 모인다)
      memberTeam ? fetch("/api/users?board=1").then((r) => (r.ok ? r.json() : { users: [] })) : Promise.resolve({ users: [] }),
    ])
      .then(([a, b]) => ({ users: [...(a.users ?? []), ...(b.users ?? []).filter((u: any) => !(a.users ?? []).some((x: any) => x.id === u.id))] }))
      .then((d) => {
        // 시스템 관리자 계정은 빼고, 과원(과장·부과장·과원)을 먼저 — 그다음 부장단
        const order = (r: string) => (["leader", "vice_leader", "member"].includes(r) ? 0 : 1);
        const list = (d.users ?? []).filter((u: any) => u.role !== "admin")
          .sort((a: any, b: any) => order(a.role) - order(b.role) || a.name.localeCompare(b.name, "ko"));
        setMembers(list.map((u: any) => ({ id: u.id, name: u.name, board: !["leader", "vice_leader", "member"].includes(u.role) })));
      })
      .catch(() => setMembers([]));
  }, [memberTeam]);

  const filtered = useMemo(() => {
    if (!ev) return [];
    let list = ev.items;
    if (tf !== "all") list = list.filter((i) => (i.teamId ?? ev.teams[0]?.id) === tf);
    if (mineOnly) list = list.filter((i) => i.assignee?.id === myId);
    return list;
  }, [ev, mineOnly, myId, tf]);

  const byCol = useMemo(() => {
    const m: Record<string, Item[]> = { todo: [], doing: [], hold: [], review: [], done: [] };
    filtered.forEach((i) => m[i.status].push(i));
    return m;
  }, [filtered]);

  // 행사 저장 — 불러온 시점을 함께 보내고, 다른 사람이 먼저 고쳤으면(409) 알리고 최신으로 다시 불러온다
  const saveEvent = useCallback((body: any): Promise<Response | null> => {
    pendingSaves.current++; saveGen.current++; setSaving(true);
    const run = saveQueue.current.then(async () => {
      const res = await fetch(`/api/events/${eventId}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, baseUpdatedAt: baseRef.current }),
      }).catch(() => null);
      if (res?.status === 409) {
        const d = await res.clone().json().catch(() => ({}));
        if (d?.conflict) setConflict(d.error);
      } else if (res?.ok) {
        setConflict(""); setSaveErr("");
        const d = await res.clone().json().catch(() => ({}));
        if (d?.updatedAt) baseRef.current = d.updatedAt;
      } else {
        const d = res ? await res.clone().json().catch(() => ({})) : {};
        setSaveErr(d?.error ?? (res ? "저장하지 못했어요. 잠시 후 다시 해 주세요." : "네트워크 오류로 저장하지 못했어요."));
      }
      return res;
    });
    saveQueue.current = run.catch(() => null);
    return run.finally(() => { if (--pendingSaves.current === 0) setSaving(false); });
  }, [eventId]);

  const persist = useCallback(async (items: Item[]) => {
    setEv((prev) => (prev ? { ...prev, items } : prev));
    await saveEvent({ items: toPayload(items) });
    load();
  }, [saveEvent, load]);

  const persistProgram = useCallback(async (program: ProgramRow[]) => {
    setEv((prev) => (prev ? { ...prev, program } : prev));
    await saveEvent({ program: program.map((p) => ({ id: p.id, time: p.time, title: p.title, note: p.note, must: !!p.must })) });
    load();
  }, [saveEvent, load]);

  const persistPositions = useCallback(async (positions: Position[]) => {
    setEv((prev) => (prev ? { ...prev, positions } : prev));
    await saveEvent({ positions: positions.map((p) => ({ id: p.id, name: p.name, note: p.note, userIds: p.people.map((x) => x.id) })) });
    load();
  }, [saveEvent, load]);

  // 행사 필드 하나 바꾸기 (단계·총괄·마일스톤·템플릿) — 실패 문구는 saveEvent가 위에 띄운다
  const patchEvent = useCallback(async (body: any) => {
    await saveEvent(body);
    load();
  }, [saveEvent, load]);
  async function applyTemplate(t: EventType) {
    if (await askTemplate(t)) patchEvent({ applyTemplate: t });
  }
  function saveMilestones(rows: Milestone[]) {
    setEv((prev) => (prev ? { ...prev, milestones: rows } : prev));
    patchEvent({ milestones: rows.map((m) => ({ id: m.id || undefined, title: m.title, offset: m.offset, date: m.offset === null ? m.date : null, done: m.done, time: m.time ?? "", round: m.round ?? "", mtype: m.mtype ?? "", visibility: m.visibility ?? "all", teamId: m.teamId ?? null, assigneeIds: msPeople(m).map((u) => u.id) })) });
  }

  function setStatus(item: Item, status: Item["status"]) {
    if (!ev || item.status === status) return;
    persist(ev.items.map((i) => (i.id === item.id ? { ...i, status } : i)));
  }
  function move(item: Item, dir: -1 | 1) {
    const idx = COLS.findIndex((c) => c.key === item.status);
    const next = COLS[idx + dir];
    if (next) setStatus(item, next.key);
  }
  function handleDrop(status: Item["status"]) {
    setDragOver(null);
    const item = ev?.items.find((i) => i.id === dragId);
    setDragId(null);
    if (item && canEditItem(item)) setStatus(item, status);
  }
  function saveItem(data: ItemForm, existing?: Item) {
    if (!ev) return;
    const teamId = pickTeam && data.teamId ? data.teamId : existing?.teamId ?? newItemTeam; // 과를 고르는 건 부장단·관리자만
    const assignee = members.find((m) => m.id === data.assigneeId) ?? null;
    const dueDate = data.dueDate || null;
    if (existing) {
      persist(ev.items.map((i) => (i.id === existing.id ? { ...i, title: data.title, teamId, assignee, dueDate, note: data.note, status: data.status, visibility: data.visibility } : i)));
    } else {
      persist([...ev.items, { id: uid(), title: data.title, status: data.status, teamId, assignee, dueDate, note: data.note, visibility: data.visibility }]);
    }
    setItemModal(null); setModalTeam(null);
  }
  async function deleteItem(item: Item) {
    if (!ev) return;
    const ok = await confirm({ title: "할 일 삭제", message: `“${item.title}”을(를) 삭제할까요?`, confirmText: "삭제", danger: true });
    if (!ok) return;
    persist(ev.items.filter((i) => i.id !== item.id));
    setItemModal(null);
  }
  async function deleteEvent() {
    const ok = await confirm({
      title: "프로젝트 삭제",
      message: `“${ev?.title}” 프로젝트를 삭제할까요? 할 일도 함께 삭제됩니다.\n(30일 안에는 관리자에게 요청해 복구할 수 있어요)`,
      confirmText: "삭제", danger: true,
    });
    if (!ok) return;
    if (actBusy) return;
    setActBusy(true);
    try {
      await fetch(`/api/events/${eventId}`, { method: "DELETE" });
      router.push("/events");
    } finally {
      setActBusy(false);
    }
  }
  async function toggleClosed() {
    const closing = !ev?.closedAt;
    const ok = await confirm({
      title: closing ? "프로젝트 종료" : "프로젝트 재개",
      message: closing
        ? "프로젝트를 종료(보관)할까요? 목록의 '종료된 프로젝트'로 이동하고 홈·알림 집계에서 빠집니다."
        : "종료된 프로젝트를 다시 진행 중으로 되돌릴까요?",
      confirmText: closing ? "종료" : "재개",
    });
    if (!ok) return;
    await fetch(`/api/events/${eventId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ closed: closing }),
    });
    load();
  }
  const [actBusy, setActBusy] = useState(false); // 복제·삭제·종료 진행 중 — 연속 클릭 방지
  async function duplicateEvent() {
    if (actBusy) return;
    const ok = await confirm({ title: "프로젝트 복제", message: "이 프로젝트의 할 일 목록을 복사해 새 프로젝트를 만듭니다. (상태·담당자·날짜는 초기화)", confirmText: "복제" });
    if (!ok) return;
    setActBusy(true);
    try {
      const res = await fetch(`/api/events/${eventId}/duplicate`, { method: "POST" });
      const data = await res.json().catch(() => ({} as any));
      if (res.ok) router.push(`/events/${data.id}`);
    } catch { /* 네트워크 오류 — 버튼만 복구 */ } finally {
      setActBusy(false);
    }
  }

  if (loading) return <p className="muted-note">불러오는 중…</p>;
  if (loadErr) return <LoadError onRetry={() => { setLoading(true); load(); }} />;
  if (!ev) return <p className="muted-note">프로젝트를 찾을 수 없습니다.</p>;

  const dday = ddayOf(ev.eventDate);
  // 진행률 요약 (전체 items 기준 — 필터와 무관)
  const teamItems = tf === "all" ? ev.items : ev.items.filter((i) => (i.teamId ?? ev.teams[0]?.id) === tf);
  const totalCount = teamItems.length;
  const doneCount = teamItems.filter((i) => i.status === "done").length;
  const teamById = new Map(ev.teams.map((t) => [t.id, t]));
  const pct = totalCount ? Math.round((doneCount / totalCount) * 100) : 0;
  const myPositions = ev.positions.filter((p) => p.people.some((x) => x.id === myId)).map((p) => p.name);

  return (
    <div className="events">
      {/* 맨 윗줄 — 뒤로 · (저장 중) · 수정 · 관리. 복제·보류·종료·삭제는 관리 메뉴 안에 (삭제가 늘 수정 옆에 보이고, 모바일에선 버튼 다섯 개가 한 줄을 차지하던 것) */}
      <div className="evd-top">
        {ev.parent ? (
          <Link href={`/events/${ev.parent.id}`} className="ev-back"><Icon name="chevronL" size={15} /> {ev.parent.title}</Link>
        ) : (
          <Link href="/events" className="ev-back"><Icon name="chevronL" size={15} /> 프로젝트 목록</Link>
        )}
        {!ev.closedAt && <Link href={`/events/board?focus=${ev.parent?.id ?? ev.id}`} className="ev-back ev-toboard">한눈에 보기</Link>}
        {saving && <span className="evd-saving" role="status">저장 중…</span>}
        {canManage && (
          <div className="evd-actions">
            <button className="btn btn-line btn-sm" onClick={() => setEditEvent(true)}>수정</button>
            <MoreMenu>
              {(close) => <>
                <button type="button" role="menuitem" disabled={actBusy} onClick={() => { close(); duplicateEvent(); }}>📋 복제<small>할 일·문서 틀을 복사해 새 프로젝트로</small></button>
                {canOwn && <>
                  <button type="button" role="menuitem" onClick={() => { close(); patchEvent({ onHold: !ev.onHold }); }}>{ev.onHold ? "▶ 보류 풀기" : "⏸ 보류"}<small>{ev.onHold ? "다시 진행 중으로" : "잠시 멈춤 — 목록 아래로 내려가요"}</small></button>
                  <button type="button" role="menuitem" disabled={actBusy} onClick={() => { close(); toggleClosed(); }}>{ev.closedAt ? "↩ 재개" : "✅ 프로젝트 종료"}<small>{ev.closedAt ? "다시 진행 중으로" : "끝난 프로젝트로 보관해요"}</small></button>
                  <hr />
                  <button type="button" role="menuitem" className="danger" disabled={actBusy} onClick={() => { close(); deleteEvent(); }}>🗑 삭제</button>
                </>}
              </>}
            </MoreMenu>
          </div>
        )}
      </div>

      {/* 헤더 — 제목 + D-day, 아래에 날짜·장소·집합·내 포지션 칩 */}
      <div className="evd-head">
        <div className="evd-head-main">
          <div className="evd-title-row">
            <h1 className="page-title evd-title">{ev.title}</h1>
            {ev.onHold ? <span className="kb-dday past">⏸ 보류</span> : ev.ongoing && !ev.eventDate ? <span className="kb-dday far">상시</span> : dday && <span className={`kb-dday ${dday.tone}`}>{dday.label}</span>}
          </div>
          <div className="evd-meta">
            {/* 행사일이 없으면 다음 할 일을 바로 — 날짜가 있어야 D-n 마일스톤·달력 올리기가 된다 */}
            {!ev.eventDate && !ev.ongoing && (canManage
              ? <button type="button" className="evd-chip evd-chip-todo" onClick={() => setEditEvent(true)}><Icon name="calendar" size={14} />행사일 정하기</button>
              : <span className="evd-chip"><Icon name="calendar" size={14} />날짜 미정</span>)}
            {ev.eventDate && <span className="evd-chip"><Icon name="calendar" size={14} />{new Date(ev.eventDate).toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "short" })}</span>}
            {ev.location && <span className="evd-chip"><Icon name="mapPin" size={14} />{ev.location}</span>}
            {(ev.meetTime || ev.meetPlace) && <span className="evd-chip"><Icon name="clock" size={14} />집합 {[fmtMeet(ev.meetTime), ev.meetPlace].filter(Boolean).join(" · ")}</span>}
            {myPositions.length > 0 && <span className="evd-chip mine">🎯 내 포지션 {myPositions.join(", ")}</span>}
            {ev.type && ev.type in EVENT_TEMPLATES && <span className="evd-chip">{EVENT_TEMPLATES[ev.type as EventType].emoji} {EVENT_TEMPLATES[ev.type as EventType].label}</span>}
            <button type="button" className="evd-chip evp-manager" disabled={!canOwn} onClick={() => canOwn && setManagerOpen(true)} title={canOwn ? "총괄 책임자 바꾸기" : "총괄 책임자"}>
              👑 총괄 {ev.manager?.name ?? "미정"}
            </button>
          </div>
        </div>
      </div>

      {/* 종료·보류 안내 — 어느 탭에서든 맨 위에 (개요 아래에 끼어 있어 다른 탭에선 묻히던 것) */}
      {ev.closedAt && (
        <p className="pc-banner evd-state">
          <Icon name="check" size={14} /> 종료된 프로젝트예요 ({new Date(ev.closedAt).toLocaleDateString("ko-KR", { month: "long", day: "numeric" })} 종료)
          {canOwn && <button type="button" className="evd-link" disabled={actBusy} onClick={toggleClosed}>재개</button>}
        </p>
      )}
      {!ev.closedAt && ev.onHold && (
        <p className="pc-banner evd-state">
          ⏸ 보류 중인 프로젝트예요
          {canOwn && <button type="button" className="evd-link" onClick={() => patchEvent({ onHold: false })}>보류 풀기</button>}
        </p>
      )}
      {conflict && <p className="err-msg evp-conflict" role="alert">⚠ {conflict}</p>}
      {saveErr && <p className="err-msg evp-conflict" role="alert">⚠ {saveErr}</p>}
      {/* 프로젝트 요약 — 단계 + 전체·과별 진행 (과를 누르면 그 과 할 일로) */}
      <div className="card evp-summary">
        <StageBar stage={ev.stage ?? "plan"} closed={!!ev.closedAt} canEdit={canOwn && !ev.closedAt}
          onChange={(st) => { setEv({ ...ev, stage: st }); patchEvent({ stage: st }); }} />
        <TeamProgress teams={ev.teams} items={ev.items} onPick={(t) => { setTeamF(t); setView("team"); goTab("tasks"); }} />
      </div>

      <div className="seg evp-tabs" role="tablist" aria-label="프로젝트 보기" ref={tabsRef}>
        {([["overview", "개요"], ["tasks", `할 일${ev.items.length ? ` ${ev.items.filter((i) => i.status !== "done").length}` : ""}`], ["day", "당일"], ["docs", `자료${(ev.docs?.length ?? 0) + (ev.files?.length ?? 0) ? ` ${(ev.docs?.length ?? 0) + (ev.files?.length ?? 0)}` : ""}`]] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => goTab(k)}>{l}</button>
        ))}
      </div>

      {tab === "overview" && <>
      {ev.prevRetro && <PrevRetroCard r={ev.prevRetro} />}
      {(ev.closedAt || ev.stage === "wrap" || ev.retro?.good || ev.retro?.bad || ev.retro?.next) && (
        <RetroCard retro={ev.retro ?? { good: "", bad: "", next: "" }} canEdit={canManage} onSave={(r) => patchEvent({ retro: r })} />
      )}
      <EventShareBar ev={ev} allTeams={allTeams} canJoin={canJoin} pickTeam={pickTeam} onChanged={load} />

      <MilestonesCard milestones={ev.milestones ?? []} eventDate={ev.eventDate} type={ev.type ?? ""} canEdit={canManage}
        teams={ev.teams} canAssign={canAssignTodo} myId={myId ?? ""}
        onSave={saveMilestones} onTemplate={applyTemplate} />

      {/* 세부 행사 — 큰 행사 안의 작은 행사들 (한 단계) */}
      {!ev.parent && ((ev.children?.length ?? 0) > 0 || canManage) && (
        <div className={`card evd-sub${(ev.children?.length ?? 0) === 0 ? " is-empty" : ""}`}>
          <div className="evd-card-head">
            <b>세부 프로젝트 {ev.children?.length ? <em>{ev.children.length}</em> : null}</b>
            {canManage && <button className="evd-link" onClick={() => setSubOpen(true)}>+ 세부 프로젝트</button>}
          </div>
          {(ev.children?.length ?? 0) === 0 ? (
            <p className="evd-empty">큰 프로젝트 안에 부스·공연·리허설처럼 따로 챙길 프로젝트가 있으면 세부 프로젝트로 나눠요.</p>
          ) : (
            <div className="evd-sub-list">
              {ev.children!.map((c) => (
                <Link key={c.id} href={`/events/${c.id}`} className="evd-sub-row">
                  <span className="evd-sub-date">{c.eventDate ? new Date(c.eventDate).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric", weekday: "short" }) : "미정"}{c.meetTime ? ` ${c.meetTime}` : ""}</span>
                  <b>{c.title}</b>
                  <span className="evd-sub-teams">{c.teams.map((t) => <span key={t.id} className="dot" title={t.name} style={{ background: t.color }} />)}</span>
                  {c.itemsTotal > 0 && <span className="evd-sub-prog">{c.itemsDone}/{c.itemsTotal}</span>}
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
      </>}
      {subOpen && (
        <EventFormModal
          teams={ev.teams.length ? ev.teams : allTeams}
          parent={{ id: ev.id, title: ev.title, eventDate: ev.eventDate, teams: ev.teams }}
          onClose={() => setSubOpen(false)}
          onSaved={() => { setSubOpen(false); load(); }}
        />
      )}

      {/* 당일 — 알아야 할 내용 · 포지션 · 식순 (넓은 화면에선 나란히, 비어 있으면 작게) */}
      {tab === "day" && <div className="evd-grid">
        {(() => {
          const rows: [string, string, string][] = [
            ["⏰", "집합", [fmtMeet(ev.meetTime), ev.meetPlace].filter(Boolean).join(" · ")],
            ["⚠️", "촬영 주의", ev.brief.caution],
            ["👔", "복장", ev.brief.dress],
            ["📦", "납품", ev.brief.delivery],
            ["📞", "연락처", ev.brief.contact],
            ["📝", "메모", ev.description],
          ];
          const filled = rows.filter((r) => (r[2] ?? "").trim());
          if (filled.length === 0 && !canManage) return null;
          return (
            <section className={`card evd-card${filled.length ? "" : " empty"}`}>
              <div className="evd-card-head">
                <h2>📌 알아야 할 내용</h2>
                {canManage && <button className="evd-link" onClick={() => setEditEvent(true)}>{filled.length ? "편집" : "+ 작성"}</button>}
              </div>
              {filled.length === 0 ? (
                <p className="evd-empty">집합·촬영 주의·복장·납품·연락처를 적어두면 모두가 여기서 확인해요.</p>
              ) : (
                <dl className="evd-brief">
                  {filled.map(([ico, label, val]) => (
                    <div className={`evd-brief-row${label === "촬영 주의" ? " caution" : ""}`} key={label}>
                      <dt><span aria-hidden>{ico}</span> {label}</dt>
                      <dd>{val}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </section>
          );
        })()}

        {((canManage && positionsEnabled) || ev.positions.length > 0) && (
          <section className={`card evd-card${ev.positions.length ? "" : " empty"}`}>
            <div className="evd-card-head">
              <h2>🎯 포지션{ev.positions.length > 0 && <span className="evd-count">{ev.positions.length}</span>}</h2>
              {canManage && <button className="evd-link" onClick={() => setPositionsOpen(true)}>{ev.positions.length ? "편집" : "+ 배치"}</button>}
            </div>
            {ev.positions.length === 0 ? (
              <p className="evd-empty">중앙·상수·하수·부감·3층처럼 촬영 당일 서 있을 위치에 사람을 정해요.</p>
            ) : (
              <ul className="evd-pos">
                {ev.positions.map((p) => {
                  const mine = p.people.some((x) => x.id === myId);
                  return (
                    <li className={`evd-pos-row${mine ? " mine" : ""}`} key={p.id}>
                      <span className="evd-pos-name">{p.name}</span>
                      <span className="evd-pos-body">
                        <span className="evd-pos-people">
                          {p.people.length ? p.people.map((x) => <span key={x.id} className={x.id === myId ? "me" : ""}>{x.name}</span>) : <em>미배정</em>}
                        </span>
                        {p.note && <span className="evd-pos-note">{p.note}</span>}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        )}

        {(canManage || ev.program.length > 0) && (
          <section className={`card evd-card${ev.program.length ? "" : " empty"}`}>
            <div className="evd-card-head">
              <h2>🕒 식순{ev.program.length > 0 && <span className="evd-count">{ev.program.length}</span>}</h2>
              {canManage && <button className="evd-link" onClick={() => setProgramOpen(true)}>{ev.program.length ? "편집" : "+ 만들기"}</button>}
            </div>
            {ev.program.length === 0 ? (
              <p className="evd-empty">{canManage ? "진행 순서를 적고, 꼭 찍어야 하는 순간은 ⭐필수 컷으로 표시해요." : "등록된 식순이 없어요."}</p>
            ) : (
              <ol className="evd-prog">
                {ev.program.map((p) => (
                  <li className={`evd-prog-row${p.must ? " must" : ""}`} key={p.id}>
                    <span className="evd-prog-time">{p.time || "—"}</span>
                    <span className="evd-prog-body">
                      <span className="evd-prog-title">{p.must && <span className="evd-must" title="필수 컷">⭐</span>}{p.title}</span>
                      {p.note && <span className="evd-prog-note">{p.note}</span>}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
      </div>}

      {/* 할 일 — 제목 줄에 진행률을 합치고, 필터·보기 전환을 같은 줄에 */}
      {tab === "tasks" && <>
      <div className="evd-toolbar">
        <h2 className="evd-sec-title">✅ 할 일</h2>
        {totalCount > 0 && (
          <div className="evd-progress" title={`${totalCount}개 중 ${doneCount}개 완료`}>
            <div className="kb-check-bar"><span style={{ width: `${pct}%` }} /></div>
            <span>{pct === 100 ? "모두 완료 🎉" : <><b>{doneCount}</b>/{totalCount} 완료</>}</span>
          </div>
        )}
        <div className="evd-toolbar-right">
          {ev.teams.length > 1 && view !== "team" && (
            <div className="tf-chips evd-team-f" role="radiogroup" aria-label="과별 할 일">
              <button type="button" role="radio" aria-checked={tf === "all"} className={`chip chip-btn${tf === "all" ? " sel" : ""}`} onClick={() => setTeamF("all")}>전체</button>
              {ev.teams.map((t) => {
                const n = ev.items.filter((i) => (i.teamId ?? ev.teams[0]?.id) === t.id && i.status !== "done").length;
                return (
                  <button type="button" role="radio" key={t.id} aria-checked={tf === t.id} className={`chip chip-btn${tf === t.id ? " sel" : ""}`} onClick={() => setTeamF(t.id)}>
                    <span className="dot" style={{ background: t.color }} />{t.name}{t.id === myTeamId ? " (우리 과)" : ""}{n > 0 && <em className="evd-team-n">{n}</em>}
                  </button>
                );
              })}
            </div>
          )}
          <button className={`chip chip-btn${mineOnly ? " sel" : ""}`} onClick={() => setMineOnly((v) => !v)}>
            <Icon name="userLine" size={13} /> 내 담당만
          </button>
          <div className="seg" role="tablist" aria-label="보기 전환">
            <button className={view === "team" ? "on" : ""} onClick={() => setView("team")}>과별</button>
            <button className={view === "board" ? "on" : ""} onClick={() => setView("board")}>보드</button>
            <button className={view === "calendar" ? "on" : ""} onClick={() => setView("calendar")}>달력</button>
          </div>
        </div>
      </div>

      {view === "team" ? (
        <TeamItemsView
          teams={ev.teams.length ? ev.teams : allTeams.slice(0, 1)} items={mineOnly ? ev.items.filter((i) => i.assignee?.id === myId) : ev.items} myTeamId={myTeamId}
          canAddFor={(t) => canManage && (pickTeam || t === myTeamId)}
          canEdit={canEditItem}
          onOpen={(it) => setItemModal({ status: it.status, item: it })}
          onAdd={(t) => { setTeamF(t); setModalTeam(t); setItemModal({ status: "todo" }); }}
          onToggle={(it) => setStatus(it, it.status === "done" ? "todo" : "done")}
        />
      ) : view === "board" ? (
        <div className="kanban kanban-5">
          {COLS.map((c, ci) => (
            <div
              key={c.key}
              className={`kb-col${dragOver === c.key ? " drop-over" : ""}`}
              style={{ "--col": c.color } as any}
              onDragOver={canManage ? (e) => { e.preventDefault(); if (dragOver !== c.key) setDragOver(c.key); } : undefined}
              onDragLeave={canManage ? (e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver((cur) => (cur === c.key ? null : cur)); } : undefined}
              onDrop={canManage ? () => handleDrop(c.key) : undefined}
            >
              <div className="kb-col-head">
                <span className="kb-col-title"><span className="dot" style={{ background: c.color }} />{c.label}</span>
                <span
                  className="kb-count"
                  style={byCol[c.key].length > 0 ? { background: `color-mix(in srgb, ${c.color} 13%, transparent)`, borderColor: "transparent", color: c.color } : undefined}
                >
                  {byCol[c.key].length}
                </span>
              </div>
              <div className="kb-cards">
                {/* 빈 칸 — 끌고 있을 때만 놓을 자리를 보여 준다 (추가 버튼이 있는데 '비어 있음' 상자까지 겹쳐 보이던 것) */}
                {byCol[c.key].length === 0 && (dragId || !canAddItem) && <div className="kb-empty">{dragOver === c.key ? "여기에 놓기" : dragId ? "여기로 옮기기" : "비어 있음"}</div>}
                {byCol[c.key].map((it) => (
                  <ItemCard
                    key={it.id} item={it} colIdx={ci} canManage={canEditItem(it)}
                    team={tf === "all" && ev.teams.length > 1 ? teamById.get(it.teamId ?? ev.teams[0]?.id ?? "") ?? null : null}
                    dragging={dragId === it.id}
                    onDragStart={() => setDragId(it.id)}
                    onDragEnd={() => { setDragId(null); setDragOver(null); }}
                    onOpen={() => canEditItem(it) && setItemModal({ status: it.status, item: it })}
                    onMove={(d) => move(it, d)}
                  />
                ))}
              </div>
              {canAddItem && (
                <button className="kb-add" onClick={() => setItemModal({ status: c.key })}>
                  <Icon name="plus" size={14} strokeWidth={2.4} /> {ev.teams.length > 1 && newItemTeam ? `${teamById.get(newItemTeam)?.name ?? ""} ` : ""}할 일 추가
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <EventItemCalendar items={filtered} eventDate={ev.eventDate} onOpen={(it) => canEditItem(it) && setItemModal({ status: it.status, item: it })} />
      )}
      </>}
      {tab === "docs" && <EventDocs eventId={ev.id} docs={ev.docs ?? []} files={ev.files ?? []} canEdit={canManage} meId={myId} onChanged={load} />}
      {managerOpen && (
        <ManagerPicker current={ev.manager?.id ?? null} onClose={() => setManagerOpen(false)}
          onPick={(id) => { setManagerOpen(false); patchEvent({ managerId: id }); }} />
      )}

      {itemModal && (
        <ItemModal
          members={members} status={itemModal.status} item={itemModal.item}
          teams={pickTeam && ev.teams.length > 1 ? ev.teams : []}
          teamId={itemModal.item?.teamId ?? newItemTeam}
          onTeamChange={setModalTeam}
          onClose={() => { setItemModal(null); setModalTeam(null); }}
          onSave={saveItem}
          onDelete={itemModal.item ? () => deleteItem(itemModal.item!) : undefined}
        />
      )}
      {editEvent && (
        <EventFormModal teams={allTeams} ev={ev} onClose={() => setEditEvent(false)} onSaved={() => { setEditEvent(false); load(); }} />
      )}
      {positionsOpen && (
        <PositionsModal
          initial={ev.positions} members={members}
          onClose={() => setPositionsOpen(false)}
          onSave={(rows) => { setPositionsOpen(false); persistPositions(rows); }}
        />
      )}
      {programOpen && (
        <ProgramModal
          initial={ev.program}
          onClose={() => setProgramOpen(false)}
          onSave={(rows) => { setProgramOpen(false); persistProgram(rows); }}
        />
      )}
    </div>
  );
}

function ItemCard({
  item, colIdx, canManage, dragging, onDragStart, onDragEnd, onOpen, onMove, team = null,
}: {
  item: Item; colIdx: number; canManage: boolean; dragging: boolean; team?: Team | null; // team: 전체 보기에서 어느 과 할 일인지
  onDragStart: () => void; onDragEnd: () => void; onOpen: () => void; onMove: (dir: -1 | 1) => void;
}) {
  const due = dueInfo(item.dueDate, item.status === "done");
  return (
    <div className={`kb-card${dragging ? " dragging" : ""}${canManage ? "" : " readonly"}`} onClick={onOpen} role="button" tabIndex={0}
      draggable={canManage}
      onDragStart={canManage ? (e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", item.id); onDragStart(); } : undefined}
      onDragEnd={canManage ? onDragEnd : undefined}
      onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}>
      {team && <span className="kb-card-team"><span className="dot" style={{ background: team.color }} />{team.name}</span>}
      <div className="kb-card-title">{item.title}</div>
      {(item.assignee || due) && (
        <div className="kb-card-meta">
          {due && <span className={`due-badge${due.overdue ? " overdue" : due.soon ? " soon" : ""}`}>{due.overdue ? "지연 " : ""}{due.label}</span>}
          {item.assignee && <span>{due ? "· " : "👤 "}{item.assignee.name}</span>}
        </div>
      )}
      {item.note && <div className="kb-card-note">{item.note}</div>}
      {canManage && (
        <div className="kb-move" onClick={(e) => e.stopPropagation()}>
          <button className="kb-move-btn" disabled={colIdx === 0} onClick={() => onMove(-1)} aria-label="이전 단계"><Icon name="chevronL" size={15} /></button>
          <button className="kb-move-btn" disabled={colIdx === COLS.length - 1} onClick={() => onMove(1)} aria-label="다음 단계"><Icon name="chevronR" size={15} /></button>
        </div>
      )}
    </div>
  );
}

type ItemForm = { title: string; assigneeId: string; dueDate: string; note: string; status: Item["status"]; teamId?: string | null; visibility: "all" | "leads" | "me" };
function ItemModal({
  members, status, item, onClose, onSave, onDelete, teams = [], teamId = null, onTeamChange,
}: {
  members: { id: string; name: string; board?: boolean }[]; status: Item["status"]; item?: Item;
  onClose: () => void; onSave: (d: ItemForm, existing?: Item) => void; onDelete?: () => void;
  teams?: Team[]; teamId?: string | null; onTeamChange?: (id: string) => void; // teams: 부장단·관리자 — 어느 과 할 일인지 고른다
}) {
  const [team, setTeam] = useState<string | null>(teamId);
  const toDate = (iso: string | null | undefined) => (iso ? new Date(iso).toISOString().slice(0, 10) : "");
  const [title, setTitle] = useState(item?.title ?? "");
  const [assigneeId, setAssigneeId] = useState(item?.assignee?.id ?? "");
  const [dueDate, setDueDate] = useState(toDate(item?.dueDate));
  const [note, setNote] = useState(item?.note ?? "");
  const [st, setSt] = useState<Item["status"]>(item?.status ?? status);
  const [vis, setVis] = useState<ItemForm["visibility"]>(item?.visibility ?? "all");
  const [err, setErr] = useState("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) { setErr("할 일 내용을 입력하세요."); return; }
    onSave({ title: title.trim(), assigneeId, dueDate, note: note, status: st, teamId: team, visibility: vis }, item);
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{item ? "할 일 수정" : "할 일 추가"}</h2>
        <form onSubmit={submit}>
          <div className="field">
            <label>내용</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 행사장 배치도 만들기" required autoFocus />
          </div>
          {teams.length > 0 && (
            <div className="field">
              <label>어느 과 할 일</label>
              <div className="tf-chips" role="radiogroup" aria-label="과">
                {teams.map((t) => (
                  <button type="button" role="radio" key={t.id} aria-checked={team === t.id} className={`chip chip-btn${team === t.id ? " sel" : ""}`}
                    onClick={() => { if (team !== t.id) { setTeam(t.id); setAssigneeId(""); onTeamChange?.(t.id); } }}>
                    <span className="dot" style={{ background: t.color }} />{t.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {/* 담당자·마감일을 나란히 (담당자 칸만 반쪽으로 덩그러니 있던 것) */}
          <div className="form-grid-2">
            <div className="field">
              <label>담당자</label>
              <select value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
                <option value="">정하지 않음</option>
                {/* 고른 과 사람 먼저, 부장단은 따로 묶어서 — 사람이 많아도 찾기 쉽게 */}
                {(() => {
                  const dept = members.filter((m) => !m.board), board = members.filter((m) => m.board);
                  const deptName = teams.find((t) => t.id === team)?.name ?? "과";
                  if (board.length === 0) return dept.map((m) => <option key={m.id} value={m.id}>{m.name}</option>);
                  return (<>
                    {dept.length > 0 && <optgroup label={deptName}>{dept.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>}
                    <optgroup label="부장단">{board.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</optgroup>
                  </>);
                })()}
                {item?.assignee && !members.some((m) => m.id === item.assignee!.id) && <option value={item.assignee.id}>{item.assignee.name}</option>}
              </select>
            </div>
            <div className="field">
              <label>마감일 <em className="evf-opt">선택</em></label>
              <DateField value={dueDate} onChange={(v) => setDueDate(v)} clearable placeholder="마감일 없음" />
            </div>
          </div>
          <div className="field">
            <label>상태</label>
            <div className="seg seg-fill" style={{ width: "100%" }}>
              {COLS.map((c) => (
                <button type="button" key={c.key} className={st === c.key ? "on" : ""} style={{ flex: 1 }} onClick={() => setSt(c.key)}>{c.label}</button>
              ))}
            </div>
          </div>
          <div className="field">
            <label>메모 <em className="evf-opt">선택</em></label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="참고할 내용·링크" />
          </div>
          <div className="field">
            <label>공개 범위</label>
            <div className="seg seg-fill" style={{ width: "100%" }}>
              {([["all", "👀 전체"], ["leads", "👔 과장까지"], ["me", "🔒 나만"]] as const).map(([k, l]) => (
                <button type="button" key={k} className={vis === k ? "on" : ""} style={{ flex: 1 }} onClick={() => setVis(k)}>{l}</button>
              ))}
            </div>
            {vis !== "all" && <p className="pe-hint">{vis === "me" ? "나와 담당자만 봐요." : "부장단·과장·부과장과 담당자만 봐요."}</p>}
          </div>
          {err && <p className="err-msg">{err}</p>}
          <div className="detail-actions">
            {onDelete && <button type="button" className="btn btn-danger btn-sm" onClick={onDelete}>삭제</button>}
            <div className="detail-actions-right">
              <button type="button" className="btn btn-line btn-sm" onClick={onClose}>취소</button>
              <button className="btn btn-primary btn-sm">{item ? "저장" : "추가"}</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

const STATUS_COLOR: Record<Item["status"], string> = { todo: "#8b95a1", doing: "#3182f6", hold: "#e8951b", review: "#7c5cff", done: "#22c55e" };

// 행사별 달력 — 그 행사의 투두를 마감일 기준으로 표시 (메인 달력과 분리)
function EventItemCalendar({ items, eventDate, onOpen }: { items: Item[]; eventDate: string | null; onOpen: (it: Item) => void }) {
  const events: any[] = items.filter((i) => i.dueDate).map((i) => {
    const color = STATUS_COLOR[i.status];
    return {
      id: i.id, title: i.title, start: i.dueDate!, allDay: true,
      backgroundColor: color + "26", borderColor: color, textColor: color,
      classNames: i.status === "done" ? ["ev-done"] : [],
      extendedProps: { itemId: i.id },
    };
  });
  if (eventDate) {
    events.push({
      id: "__eventdate", title: "🎯 행사일", start: eventDate, allDay: true,
      backgroundColor: "var(--accent-soft)", borderColor: "var(--primary)", textColor: "var(--primary)",
      extendedProps: { itemId: "" },
    });
  }
  const initialDate = eventDate ?? items.find((i) => i.dueDate)?.dueDate ?? undefined;

  return (
    <div className="card cal-card pc-cal" style={{ padding: 14 }}>
      <FullCalendar
        plugins={[dayGridPlugin]}
        initialView="dayGridMonth"
        initialDate={initialDate}
        locale={koLocale}
        height="auto"
        headerToolbar={{ left: "title", right: "prev,today,next" }}
        buttonText={{ today: "오늘" }}
        dayCellContent={(arg) => String(arg.date.getDate())}
        dayMaxEvents={4}
        fixedWeekCount={false}
        moreLinkContent={(arg) => `+${arg.num}개`}
        eventDisplay="block"
        events={events}
        eventClick={(arg) => { const it = items.find((x) => x.id === arg.event.extendedProps.itemId); if (it) onOpen(it); }}
        noEventsContent="마감일이 지정된 할 일이 없습니다"
      />
    </div>
  );
}

/* ── 포지션 배치 편집 ── */
const POSITION_PRESETS = ["중앙", "상수", "하수", "부감", "3층", "4층", "백스테이지", "객석", "입구"];

function PositionsModal({ initial, members, onClose, onSave }: {
  initial: Position[]; members: { id: string; name: string }[];
  onClose: () => void; onSave: (rows: Position[]) => void;
}) {
  const [rows, setRows] = useState<Position[]>(initial.length ? initial : []);
  const [custom, setCustom] = useState("");
  const [pickFor, setPickFor] = useState<string | null>(null); // 사람 고르는 중인 포지션
  const [err, setErr] = useState("");
  const upd = (id: string, patch: Partial<Position>) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const add = (name: string) => {
    const n = name.trim();
    if (!n) return;
    const id = uid();
    setRows((rs) => [...rs, { id, name: n.slice(0, 30), note: "", people: [] }]);
    setPickFor(id);
  };
  const moveRow = (i: number, dir: -1 | 1) => setRows((rs) => {
    const j = i + dir;
    if (j < 0 || j >= rs.length) return rs;
    const nx = [...rs];
    [nx[i], nx[j]] = [nx[j], nx[i]];
    return nx;
  });
  const togglePerson = (r: Position, m: { id: string; name: string }) =>
    upd(r.id, { people: r.people.some((x) => x.id === m.id) ? r.people.filter((x) => x.id !== m.id) : [...r.people, m] });
  const used = new Set(rows.map((r) => r.name));
  // 사람별 배정 수 — 여러 자리에 들어간 사람 표시용
  const count = new Map<string, number>();
  for (const r of rows) for (const x of r.people) count.set(x.id, (count.get(x.id) ?? 0) + 1);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (rows.some((r) => !r.name.trim())) { setErr("포지션 이름을 입력하세요."); return; }
    onSave(rows.map((r) => ({ ...r, name: r.name.trim(), note: r.note.trim() })));
  }

  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>포지션 배치</h2>
        <p className="page-sub" style={{ marginTop: -4 }}>촬영 당일 서 있을 위치를 추가하고 사람을 배정해요. 배정되면 그 사람에게 알림이 가고 내 캘린더에 표시돼요.</p>
        <form onSubmit={submit}>
          <div className="pos-presets">
            {POSITION_PRESETS.map((p) => (
              <button type="button" key={p} className="chip chip-btn" disabled={used.has(p)} onClick={() => add(p)}>+ {p}</button>
            ))}
            <span className="pos-custom">
              <input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="직접 입력" maxLength={30}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(custom); setCustom(""); } }} />
              <button type="button" className="btn btn-line btn-sm" disabled={!custom.trim()} onClick={() => { add(custom); setCustom(""); }}>추가</button>
            </span>
          </div>

          {rows.length === 0 ? (
            <p className="muted-note" style={{ padding: "14px 0" }}>위에서 포지션을 눌러 추가하세요.</p>
          ) : (
            <div className="pos-edit">
              {rows.map((r, i) => (
                <div className="pos-edit-row" key={r.id}>
                  <div className="pos-edit-top">
                    <div className="prog-edit-move">
                      <button type="button" className="kb-move-btn" disabled={i === 0} onClick={() => moveRow(i, -1)} aria-label="위로"><Icon name="chevronL" size={15} /></button>
                      <button type="button" className="kb-move-btn" disabled={i === rows.length - 1} onClick={() => moveRow(i, 1)} aria-label="아래로"><Icon name="chevronR" size={15} /></button>
                    </div>
                    <input className="pos-edit-name" value={r.name} onChange={(e) => upd(r.id, { name: e.target.value })} maxLength={30} aria-label="포지션 이름" />
                    <button type="button" className="prog-edit-del" onClick={() => setRows((rs) => rs.filter((x) => x.id !== r.id))} aria-label="포지션 삭제">×</button>
                  </div>
                  <div className="pos-edit-people">
                    {r.people.map((x) => (
                      <button type="button" key={x.id} className="chip chip-btn sel" onClick={() => togglePerson(r, x)} title="빼기">{x.name} ×</button>
                    ))}
                    <button type="button" className="chip chip-btn pos-add-person" onClick={() => setPickFor(pickFor === r.id ? null : r.id)}>
                      {pickFor === r.id ? "닫기" : "+ 사람"}
                    </button>
                  </div>
                  {pickFor === r.id && (
                    <div className="pos-picker">
                      {members.map((m) => {
                        const on = r.people.some((x) => x.id === m.id);
                        const elsewhere = (count.get(m.id) ?? 0) - (on ? 1 : 0);
                        return (
                          <button type="button" key={m.id} className={`chip chip-btn${on ? " sel" : ""}`} onClick={() => togglePerson(r, m)}>
                            {on && "✓ "}{m.name}{elsewhere > 0 && <em className="pos-elsewhere"> · 다른 자리 {elsewhere}</em>}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <input className="pos-edit-note" value={r.note} onChange={(e) => upd(r.id, { note: e.target.value })} maxLength={200}
                    placeholder="역할 메모 (선택) — 예: 전체 와이드, 출연자 등·퇴장" />
                </div>
              ))}
            </div>
          )}
          {err && <p className="err-msg">{err}</p>}
          <div className="modal-actions">
            <button type="button" className="btn btn-line" onClick={onClose}>취소</button>
            <button className="btn btn-primary">저장</button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ── 관리 메뉴 — 바깥을 누르거나 Esc면 닫힌다 ── */
function MoreMenu({ children }: { children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("pointerdown", onDown); document.removeEventListener("keydown", onKey); };
  }, [open]);
  return (
    <div className="evd-more" ref={ref}>
      <button type="button" className="btn btn-line btn-sm" aria-haspopup="menu" aria-expanded={open} aria-label="프로젝트 메뉴" onClick={() => setOpen((v) => !v)}>관리 <span aria-hidden>▾</span></button>
      {open && <div className="evd-more-menu" role="menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}

/* ── 합류한 과 · 우리 과 합류 · 달력에 올리기 ── */
function EventShareBar({ ev, allTeams, canJoin, pickTeam, onChanged }: {
  ev: EventFull; allTeams: Team[]; canJoin: boolean; pickTeam: boolean; onChanged: () => void;
}) {
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [pick, setPick] = useState(""); // 부장단·관리자: 합류시킬 과
  const joinedIds = new Set(ev.teams.map((t) => t.id));
  const notJoined = allTeams.filter((t) => !joinedIds.has(t.id));
  // 고를 수 있는 과 = 합류한 과 + 나머지 (목록에 없는 과가 합류해 있으면 이름이 빠져 '달력에 올리기'만 보이던 것)
  const pickable = [...ev.teams, ...notJoined];
  const teamName = (id?: string) => pickable.find((t) => t.id === id)?.name ?? "";
  const onCal = new Set(ev.onCalendar ?? []);

  async function call(key: string, url: string, body: any) {
    setBusy(key); setMsg("");
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) { setMsg(d.error ?? "하지 못했어요."); return; }
    setMsg(key === "join" ? "합류했어요." : key === "personal" ? "내 캘린더에 넣었어요." : d.linked ? "과 달력에 올렸어요 — 다른 과 일정과 연결됐어요." : "과 달력에 올렸어요.");
    onChanged();
  }

  // 달력에 올릴 과 — 과원은 자기 과, 부장단은 합류한 과 중 고른 과(없으면 첫 과)
  const calTeam = pickTeam ? (pick && joinedIds.has(pick) ? pick : ev.teams[0]?.id) : undefined;
  const myOnCal = pickTeam ? !!calTeam && onCal.has(calTeam) : !!ev.myOnCalendar;

  return (
    <div className="evd-share">
      <div className="evd-share-teams">
        <span className="evd-share-label">합류한 과</span>
        {ev.teams.map((t) => (
          <span key={t.id} className="dept-badge"><span className="dot" style={{ background: t.color }} />{t.name}{onCal.has(t.id) && <em title="달력에 올라가 있어요"> 📅</em>}</span>
        ))}
      </div>
      <div className="evd-share-actions">
        {canJoin && (pickTeam ? notJoined.length > 0 && (
          <>
            <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="과 선택 — 합류시키거나 달력에 올릴 과">
              <option value="">과 고르기…</option>
              {pickable.map((t) => <option key={t.id} value={t.id}>{t.name}{joinedIds.has(t.id) ? " (합류함)" : " — 합류시키기"}</option>)}
            </select>
            {pick && !joinedIds.has(pick) && (
              <button className="btn btn-primary btn-xs" disabled={!!busy} onClick={() => call("join", `/api/events/${ev.id}/join`, { teamId: pick })}>{busy === "join" ? "합류 중…" : "이 과 합류"}</button>
            )}
          </>
        ) : !ev.joined && (
          <button className="btn btn-primary btn-xs" disabled={!!busy} onClick={() => call("join", `/api/events/${ev.id}/join`, {})}>{busy === "join" ? "합류 중…" : "우리 과도 합류"}</button>
        ))}
        {ev.eventDate && (ev.joined || pickTeam) && !myOnCal && (
          <button className="btn btn-line btn-xs" disabled={!!busy} onClick={() => call("team", `/api/events/${ev.id}/calendar`, { target: "team", teamId: calTeam })}>
            📅 {pickTeam && calTeam ? `${teamName(calTeam)} ` : "우리 과 "}달력에 올리기
          </button>
        )}
        {ev.eventDate && (
          <button className="btn btn-line btn-xs" disabled={!!busy} onClick={() => call("personal", `/api/events/${ev.id}/calendar`, { target: "personal" })}>내 개인일정에 넣기</button>
        )}
      </div>
      {msg && <p className="evd-share-msg">{msg}</p>}
      {!ev.eventDate && <p className="evd-share-msg">행사일을 정하면 달력·개인일정에 올릴 수 있어요.</p>}
    </div>
  );
}
