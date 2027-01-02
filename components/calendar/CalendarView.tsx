"use client";
import { isMeetingLike, agendaLines } from "@/lib/meeting";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { useMyTeamId, pickMyTeam } from "@/components/useMyTeam";
import RsvpPanel from "@/components/rsvp/RsvpPanel";
import TaskDecks from "@/components/decks/TaskDecks";
import { ModalClose } from "@/components/ModalClose";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import MergeTask from "./MergeTask";
import { ShootFields, ShootInfo, emptyShoot } from "./ShootFields";
import { defaultFormat, type ShootRecord } from "@/lib/shootRecord";
import "./marks.css";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import listPlugin from "@fullcalendar/list";
import interactionPlugin from "@fullcalendar/interaction";
import koLocale from "@fullcalendar/core/locales/ko";
import { Icon } from "@/components/icons";
import { PIPELINE_STEPS, STEP_LABEL, nextStep, isShootCategory, type PipelineState, type StepKey } from "@/lib/pipeline";
import { useConfirm } from "@/components/ConfirmProvider";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { ProgramModal, type ProgramRow } from "@/components/ProgramModal";
import { RepeatEvery, RepeatDates, encodeRepeat, type RepeatMode } from "@/components/RepeatExtra";
import { repeatLabel } from "@/lib/repeatRule";

type TeamInfo = { id: string; name: string; slug: string; color: string; pipeline?: boolean; steps?: StepKey[] }; // pipeline: 촬영 진행 기능을 쓰는 과, steps: 그 과 단계
type TeamRef = { id: string; name: string; color: string };
type DeptInfo = { id: string; name: string; color: string; partners: string[] }; // 협력 과 (lib/partners.ts)
type CategoryInfo = { id: string; name: string; color: string; teamId?: string | null; isShoot?: boolean }; // teamId null = 전체 공통 분류, isShoot = 📸 촬영 분류
type TaskItem = {
  id: string;
  title: string;
  description: string;
  agenda?: string; // 회의 안건
  shoot?: ShootRecord | null; // 촬영 기록 (주최·주요설명·파일형식·편집자·노출불가)
  teams: TeamRef[];
  category: CategoryInfo | null;
  assignees: { id: string; name: string }[];
  createdBy: { id: string; name: string } | null;
  startDate: string;
  endDate: string;
  allDay: boolean;
  status: "todo" | "in_progress" | "done" | "hold";
  priority: string;
  location: string;
  recurrenceId?: string | null;
  resources?: { id: string; name: string; ownerId?: string; ownerName?: string }[]; // 연동된 대여 장비 (+장비별 담당자)
  program?: ProgramRow[]; // 식순·타임테이블 (촬영 등)
  pipeline?: PipelineState | null; // 촬영 진행 관리 (촬영→백업→셀렉→보정→보고)
  work?: { name: string; doneAt: string | null }[]; // 분류 작업 단계 (예: 시안→검토→확정)
  certainty?: "confirmed" | "tentative" | "proposed"; // 확정도 — 미정·제안은 점선·흐리게, 알림 없음
  linkGroup?: string | null; // 다른 과와 연결된 같은 일정 묶음
  audience?: "" | "heads" | "leads"; // 부장단·과장 모임 — 물어본 과장·부과장 달력에도 보임
  allDepts?: boolean; // 🏢 전체 과 일정 — 과장·부과장은 고치지 못함 (자기 과 참석 확인만 관리)
  links?: TaskLink[]; // 연결된 다른 과 일정
  merged?: TaskItem[]; // 부장단 화면 — 하나로 묶어 보여준 다른 과 일정
  pastDone?: boolean; // 부장단 화면 — 다른 과의 지난 일정은 완료 처리를 안 했어도 완료처럼 (보이기만)
  rsvp?: { on: boolean; kind?: "meeting" | "shoot"; allYes: boolean; total: number; yes: number; no: number; maybe: number; none: number; isTarget: boolean; mine: "yes" | "no" | "maybe" | null; yesNames?: string[] } | null; // 모임 참석 확인 요약 (+ 참석자 이름)
};

// 프로젝트 중간 일정(마일스톤) — 달력에 겹쳐 보여 주기만 한다 (/api/events/milestones)
type Mark = { id: string; eventId: string; event: string; title: string; day: string; time: string; round: string; done: boolean; mine: boolean; color: string; teams: string[] };
const markTitle = (m: Mark) => `🚩 ${m.round ? `${m.round} ` : ""}${m.title}`;

type TaskLink = { id: string; title: string; teams: TeamRef[]; canOpen: boolean };
type ResourceOpt = { id: string; name: string; category: { id: string; name: string; color?: string; order?: number } | null; status?: "available" | "maintenance" | "broken"; ownerTeam?: { id: string; name?: string } | null };
// 등록 전 중복 감지 결과 — /api/tasks/similar
type SimilarItem = { id: string; title: string; startDate: string; endDate: string; allDay: boolean; teams: TeamRef[]; mine?: boolean }; // mine: 이미 우리 과가 들어 있는 일정

const STATUS_LABEL: Record<string, [string, string]> = {
  todo: ["예정", "var(--st-todo)"],
  in_progress: ["진행중", "var(--st-prog)"],
  done: ["완료", "var(--st-done)"],
  hold: ["보류", "var(--ink-faint)"],
};
const PRIORITY_LABEL: Record<string, string> = {
  low: "낮음", normal: "보통", high: "높음", urgent: "긴급",
};
// 반복 선택 목록 — every(N일·N주마다)·dates(날짜 직접)는 아래 추가 입력 (components/RepeatExtra)
const REPEAT_LABEL: Record<RepeatMode, string> = {
  none: "반복 없음", daily: "매일", weekly: "매주", biweekly: "격주", monthly: "매월",
  every: "N일·N주마다…", dates: "날짜 직접 선택…",
};

const pad2 = (n: number) => String(n).padStart(2, "0");
const ymdStr = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const WEEKDAYS_KO = ["일", "월", "화", "수", "목", "금", "토"];
// 일정 대표색 — 카테고리 색 우선, 없으면 첫 팀 색
const taskColor = (t: TaskItem) => t.category?.color ?? t.teams[0]?.color ?? "#8b95a1";
// 우선순위 배지: 높음/긴급만 색상 배지로 강조 (보통/낮음은 숨김)
const PRIORITY_META: Record<string, { label: string; color: string; show: boolean }> = {
  low: { label: "낮음", color: "var(--ink-faint)", show: false },
  normal: { label: "보통", color: "var(--ink-faint)", show: false },
  high: { label: "높음", color: "var(--st-prog)", show: true },
  urgent: { label: "긴급", color: "var(--danger)", show: true },
};

const BOARD_LABEL: Record<string, string> = { manager: "부장", deputy: "총교관", secretary: "서무" };

export default function CalendarView({ teams, categories, pipelineEnabled = true, depts = [] }: { teams: TeamInfo[]; categories: CategoryInfo[]; pipelineEnabled?: boolean; depts?: DeptInfo[] }) {
  void pipelineEnabled;
  const { data: session } = useSession();
  const user = session?.user;
  const calRef = useRef<FullCalendar>(null);

  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [visible, setVisible] = useState<Set<string>>(new Set(teams.map((t) => t.id)));
  const [visibleCats, setVisibleCats] = useState<Set<string>>(new Set(categories.map((c) => c.id)));
  const knownCats = useMemo(() => new Set(categories.map((c) => c.id)), [categories]); // 필터 칩으로 켜고 끌 수 있는 분류
  const [mineOnly, setMineOnly] = useState(false); // 내가 담당자인 일정만
  const [visibleStatus, setVisibleStatus] = useState<Set<string>>(new Set(["todo", "in_progress", "done", "hold"]));
  const router = useRouter();
  const [marks, setMarks] = useState<Mark[]>([]);
  const [showMarks, setShowMarks] = useState(true); // 프로젝트 중간 일정 보기 (이 기기에 기억)
  useEffect(() => { try { setShowMarks(localStorage.getItem("hch-cal-marks") !== "off"); } catch { /* 무시 */ } }, []);
  const [filtersOpen, setFiltersOpen] = useState(false); // 필터 패널 접기/펼치기
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [bulkHint, setBulkHint] = useState(false); // 연달아 등록할 때 [여러 개 한 번에 등록] 안내
  const [trashOpen, setTrashOpen] = useState(false); // 휴지통 (삭제 업무 복구)
  const [createDate, setCreateDate] = useState("");
  const [detail, setDetail] = useState<TaskItem | null>(null);
  const [editing, setEditing] = useState<TaskItem | null>(null);
  const [curStart, setCurStart] = useState<Date | null>(null); // 현재 뷰의 기준 날짜 (큰 타이포 헤더용)
  const [view, setView] = useState("dayGridMonth");
  const [maxEvents, setMaxEvents] = useState(4); // 하루 표시 최대 개수 (초과 시 +N개)
  const [isMobile, setIsMobile] = useState(false);
  const [mSel, setMSel] = useState(() => ymdStr(new Date())); // 모바일 월간 뷰: 선택한 날짜

  // 화면 크기에 따라 하루 표시 개수·시간표시 조절 (셀 높이 고정과 맞춤)
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px)");
    const update = () => { setMaxEvents(mq.matches ? 2 : 4); setIsMobile(mq.matches); };
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // 검색 딥링크: /calendar?task=<id> → 상세 모달 열고 해당 날짜로 이동
  const searchParams = useSearchParams();
  const deepTaskId = searchParams.get("task");
  useEffect(() => {
    if (!deepTaskId) return;
    let alive = true;
    fetch(`/api/tasks/${deepTaskId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d?.task) return;
        setDetail(d.task);
        api()?.gotoDate(d.task.startDate);
      })
      .catch(() => {});
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepTaskId]);

  const api = () => calRef.current?.getApi();
  function changeView(v: string) {
    setView(v);
    api()?.changeView(v);
    // 모바일 월간(커스텀 그리드) 동안 FullCalendar가 display:none이라 크기 0 → 다시 보일 때 재계산
    setTimeout(() => api()?.updateSize(), 60);
  }

  // 모바일 월간: 달을 넘기면 선택일을 그 달로 보정 (오늘이 있으면 오늘, 없으면 1일)
  useEffect(() => {
    if (!curStart) return;
    const mk = `${curStart.getFullYear()}-${pad2(curStart.getMonth() + 1)}`;
    if (!mSel.startsWith(mk)) {
      const today = ymdStr(new Date());
      setMSel(today.startsWith(mk) ? today : `${mk}-01`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curStart]);

  // 권한 (프론트 표시용, 실제 검증은 API에서 2중으로)
  const isOrgEditor = ["admin", "manager", "deputy", "secretary"].includes(user?.role ?? "");
  const canEditOwnTeam = user?.role === "leader" || user?.role === "vice_leader";
  const isTeamMember = ["leader", "vice_leader", "member"].includes(user?.role ?? "");
  // 일정 등록 가능한 팀 — 팀원 포함 (소속 팀이면 등록 가능)
  const editableTeams = useMemo(() => {
    if (!user) return [];
    if (isOrgEditor) return teams;
    if (isTeamMember && user.teamId) return teams.filter((t) => t.id === user.teamId);
    return [];
  }, [teams, user, isOrgEditor, isTeamMember]);

  const [loadErr, setLoadErr] = useState(false);
  const fetchTasks = useCallback(async (from: string, to: string) => {
    try {
      const res = await fetch(`/api/tasks?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setTasks(data.tasks ?? []);
      setLoadErr(false);
    } catch {
      setLoadErr(true); // 무음 실패 방지 — 배너로 안내 (기존 데이터는 유지)
    }
  }, []);

  const refetch = useCallback(() => {
    if (range) fetchTasks(range.from, range.to);
  }, [range, fetchTasks]);
  const fetchMarks = useCallback(async () => {
    if (!range) return;
    const r = await fetch(`/api/events/milestones?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`).catch(() => null);
    if (r?.ok) setMarks((await r.json()).rows ?? []); // 못 불러와도 일정은 그대로 보인다
  }, [range]);
  useEffect(() => { fetchMarks(); }, [fetchMarks]);
  useAutoRefresh(fetchMarks, ["event"]);
  useAutoRefresh(refetch, ["task"]); // 다른 사람이 등록·수정해도 새로고침 없이 반영

  // 필터 적용된 일정 — FullCalendar 이벤트와 모바일 월간 그리드가 공유
  const filteredRaw = useMemo(
    () =>
      tasks
        // 부장단·과장 모임에 물어본 사람은 우리 과 일정이 아니어도 (과 필터와 상관없이) 보인다
        .filter((t) => t.teams.some((tm) => visible.has(tm.id)) || (!!t.audience && !!t.rsvp?.isTarget))
        // 분류 필터 — 내 분류 목록에 없는 분류(협력 과 전용 분류로 만든 공동 일정 등)는 거르지 않는다
        .filter((t) => !t.category || !knownCats.has(t.category.id) || visibleCats.has(t.category.id))
        .filter((t) => visibleStatus.has(t.status))
        .filter((t) => !mineOnly || t.assignees.some((a) => a.id === user?.id)),
    [tasks, visible, visibleCats, knownCats, visibleStatus, mineOnly, user?.id]
  );
  // 중간 일정도 과 필터·내 일정만을 따른다
  const shownMarks = useMemo(
    () => (showMarks ? marks.filter((m) => (mineOnly ? m.mine : visible.size === teams.length || m.teams.some((t) => visible.has(t)))) : []),
    [marks, showMarks, mineOnly, visible, teams.length]
  );
  // 부장단·관리자 — 과마다 따로 등록해 연결한 같은 일정은 하나로 (과 달력은 자기 일정만이라 그대로)
  const filteredTasks = useMemo(() => {
    if (!isOrgEditor) return filteredRaw;
    // 다른 과의 지난 일정 — 과마다 완료 처리를 하는 곳·안 하는 곳이 있어, 부장단 달력에선 끝난 일정을 완료처럼 흐리게
    // (종일은 날짜로 — 끝 날짜가 오늘(KST)보다 앞이면. 00:00Z·23:59Z 어느 쪽으로 저장돼도 UTC 날짜 = 그날)
    const now = Date.now();
    const todayKst = new Date(now + 9 * 3600_000).toISOString().slice(0, 10);
    const ended = (t: TaskItem) => (t.allDay ? new Date(t.endDate).toISOString().slice(0, 10) < todayKst : new Date(t.endDate).getTime() < now);
    const mark = (t: TaskItem): TaskItem => (t.status !== "done" && t.status !== "hold" && ended(t) && !(user?.teamId && t.teams.some((tm) => tm.id === user.teamId)) ? { ...t, pastDone: true } : t);
    // 묶음의 대표 — 🏢 전체 과 일정 → 우리(부장단) 일정 → 먼저 시작하는 것. (시작이 같으면 과 일정이 대표로 나오던 것)
    const rank = (t: TaskItem) => (t.allDepts ? 0 : user?.teamId && t.teams.some((tm) => tm.id === user.teamId) ? 1 : 2);
    const lead = new Map<string, TaskItem>();
    for (const t of filteredRaw) {
      if (!t.linkGroup) continue;
      const l = lead.get(t.linkGroup);
      if (!l || rank(t) < rank(l)) lead.set(t.linkGroup, t);
    }
    const out: TaskItem[] = [];
    const head = new Map<string, TaskItem>();
    for (const t of filteredRaw) {
      if (!t.linkGroup) { out.push(mark(t)); continue; }
      if (head.has(t.linkGroup)) continue;
      const l = lead.get(t.linkGroup)!;
      const copy = { ...mark(l), merged: filteredRaw.filter((x) => x.linkGroup === t.linkGroup && x.id !== l.id) };
      head.set(t.linkGroup, copy); out.push(copy);
    }
    return out;
  }, [filteredRaw, isOrgEditor, user?.teamId]);

  // 이 업무를 수정(드래그 이동)할 수 있는지 — 상세 모달과 동일 규칙 (실제 검증은 API에서)
  const canEditTask = useCallback(
    (t: TaskItem) =>
      isOrgEditor ||
      (canEditOwnTeam && !t.allDepts && !!user?.teamId && t.teams.some((tm) => tm.id === user.teamId)) ||
      (!!user?.id && t.createdBy?.id === user.id), // 본인이 만든 일정
    [isOrgEditor, canEditOwnTeam, user?.teamId, user?.id]
  );

  const events = useMemo(
    () => [
      ...shownMarks.map((m) => ({
        id: `ms:${m.id}`, title: `${markTitle(m)}${m.time ? ` ${m.time}` : ""}`, start: m.day, allDay: true, editable: false,
        backgroundColor: "transparent", borderColor: m.color, textColor: "var(--ink)", classNames: m.done ? ["ev-done"] : [], ord: 1, extendedProps: { mark: m } as any,
      })),
      ...filteredTasks
        .map((t) => {
          // allDay 이벤트의 end는 exclusive → 하루 더해 표시
          let end = t.endDate;
          if (t.allDay) {
            const d = new Date(t.endDate);
            d.setDate(d.getDate() + 1);
            end = d.toISOString();
          }
          // 색상: 카테고리 색 우선, 없으면 팀 색 폴백
          const primary = t.teams.find((tm) => visible.has(tm.id)) ?? t.teams[0];
          const color = t.category?.color ?? primary?.color ?? "#8b95a1";
          return {
            id: t.id,
            ord: 0,
            title: t.title,
            start: t.startDate,
            end,
            allDay: t.allDay,
            backgroundColor: color + "26",
            borderColor: color, // 월간 도트·리스트 뷰의 점 색상
            textColor: color,
            classNames: [...(t.status === "done" || t.pastDone ? ["ev-done"] : []), ...(t.certainty && t.certainty !== "confirmed" ? ["ev-tentative"] : [])],
            editable: canEditTask(t), // 권한 있는 일정만 드래그 이동·리사이즈
            extendedProps: {
              taskId: t.id, urgent: t.priority === "urgent", done: t.status === "done" || !!t.pastDone, rsvp: t.rsvp ?? null,
              linkN: (t.merged?.length ?? 0) > 0 ? t.merged!.length + 1 : (t.links?.length ?? 0) > 0 ? t.links!.length + 1 : 0, // 연결된 과 수
              // 칸 아래 이름 줄 — 모임은 참석자, 그 외는 담당자
              // 촬영 가능 여부는 담당자가 정해지면 담당자 이름, 그 전엔 가능한 사람
              names: t.rsvp && !(t.rsvp.kind === "shoot" && t.assignees.length) ? (t.rsvp.allYes ? ["전원 참석"] : (t.rsvp.yesNames ?? [])) : t.assignees.map((a) => a.name),
              namesKind: t.rsvp && !(t.rsvp.kind === "shoot" && t.assignees.length) ? (t.rsvp.kind === "shoot" ? "가능" : "참석") : "담당",
            },
          };
        }),
    ],
    [filteredTasks, shownMarks, visible, canEditTask]
  );

  // 드래그 이동/리사이즈 → 기간 PATCH (실패 시 원위치)
  async function onEventMove(arg: { event: any; revert: () => void }) {
    const ev = arg.event;
    const taskId = ev.extendedProps.taskId as string;
    let startDate: string, endDate: string;
    if (ev.allDay) {
      const s: Date = ev.start;
      // FullCalendar의 allDay end는 exclusive → inclusive로 하루 빼서 저장
      const e = ev.end ? new Date(ev.end.getTime() - 86_400_000) : s;
      startDate = ymdStr(s);
      endDate = ymdStr(e < s ? s : e);
    } else {
      startDate = ev.start.toISOString();
      endDate = (ev.end ?? new Date(ev.start.getTime() + 3_600_000)).toISOString();
    }
    const res = await fetch(`/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ startDate, endDate, allDay: ev.allDay }),
    });
    if (!res.ok) { arg.revert(); return; }
    refetch();
  }

  function toggleStatus(id: string) {
    setVisibleStatus((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // 분류 — 이름이 같은 분류(여러 과의 '과모임'·'회의')는 칩 하나로 묶어 함께 거른다
  const catGroups = useMemo(() => {
    const m = new Map<string, { name: string; color: string; ids: string[] }>();
    for (const c of categories) {
      const g = m.get(c.name);
      if (g) g.ids.push(c.id); else m.set(c.name, { name: c.name, color: c.color, ids: [c.id] });
    }
    return Array.from(m.values());
  }, [categories]);
  // 모두 보이는 상태에서 누르면 "그것만 보기", 그다음부터는 더하고 빼기 (다 빠지면 다시 전체)
  function toggleCatGroup(ids: string[]) {
    setVisibleCats((prev) => {
      if (prev.size === categories.length) return new Set(ids);
      const next = new Set(prev);
      const on = ids.every((id) => next.has(id));
      for (const id of ids) on ? next.delete(id) : next.add(id);
      return next.size === 0 ? new Set(categories.map((c) => c.id)) : next;
    });
  }

  function toggleTeam(id: string) {
    setVisible((prev) => {
      if (prev.size === teams.length) return new Set([id]); // 처음 누르면 그 과만
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next.size === 0 ? new Set(teams.map((t) => t.id)) : next;
    });
  }

  // 필터가 기본(전체 표시)에서 벗어났는지 → 버튼에 활성 표시
  const filtersActive =
    mineOnly ||
    visible.size !== teams.length ||
    visibleCats.size !== categories.length ||
    visibleStatus.size !== 4;

  function resetFilters() {
    setVisible(new Set(teams.map((t) => t.id)));
    setVisibleCats(new Set(categories.map((c) => c.id)));
    setVisibleStatus(new Set(["todo", "in_progress", "done", "hold"]));
    setMineOnly(false);
  }

  // 큰 타이포 헤더 — "7월" + "2026" (일 뷰는 "7월 10일")
  const bigLabel = curStart
    ? view === "timeGridDay"
      ? `${curStart.getMonth() + 1}월 ${curStart.getDate()}일`
      : `${curStart.getMonth() + 1}월`
    : "";
  const yearLabel = curStart ? String(curStart.getFullYear()) : "";

  return (
    <div className="cal-wrap">
      {/* 풀블리드 헤더 — 큰 월 타이포 + 원형 화살표 (1c) */}
      <div className="cal-toolbar cal1c-head">
        <h2 className="cal1c-month">{bigLabel}</h2>
        <span className="cal1c-year">{yearLabel}</span>
        <div className="cal1c-nav">
          <button className="cal1c-arrow" aria-label="이전" onClick={() => api()?.prev()}>
            <Icon name="chevronL" size={15} />
          </button>
          <button className="cal1c-arrow" aria-label="다음" onClick={() => api()?.next()}>
            <Icon name="chevronR" size={15} />
          </button>
        </div>
        <button className="cal1c-today" onClick={() => api()?.today()}>오늘</button>
        <button
          className={`cal1c-today cal-filter-btn${filtersOpen ? " open" : ""}`}
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((v) => !v)}
        >
          <Icon name="filter" size={13} /> 필터<span className="cal-m-only-i">·더보기</span>
          {filtersActive && <span className="cal-filter-dot" aria-label="필터 적용됨" />}
        </button>
        <button className="cal1c-today cal-pc-only" onClick={() => setTrashOpen(true)} title="삭제한 업무 복구 (30일)">
          휴지통
        </button>
        <div className="cal-spacer" />
        <div className="seg" role="tablist" aria-label="보기 전환" data-tip="cal-views">
          <button className={view === "dayGridMonth" ? "on" : ""} onClick={() => changeView("dayGridMonth")}>월</button>
          <button className={view === "timeGridWeek" ? "on" : ""} onClick={() => changeView("timeGridWeek")}>주</button>
          <button className={view === "timeGridDay" ? "on" : ""} onClick={() => changeView("timeGridDay")}>일</button>
          <button className={view === "listMonth" ? "on" : ""} onClick={() => changeView("listMonth")}>목록</button>
        </div>
        {editableTeams.length > 0 && (isOrgEditor || canEditOwnTeam) && (
          // 여러 일정 한 번에 — AI·문서로 정리한 목록을 붙여 넣고 미리 보기에서 점검 후 등록
          <a className="cal1c-today cal-pc-only" data-tip="cal-bulk" href="/calendar/bulk" title="정리한 일정 목록을 붙여 넣어 한 번에 등록">여러 개 등록</a>
        )}
        {editableTeams.length > 0 && (
          <button
            className="cal1c-add" data-tip="cal-add"
            onClick={() => {
              // KST 기준 오늘 — toISOString()은 UTC라 KST 00~09시엔 어제가 기본값으로 잡히던 버그 수정
              setCreateDate(new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10));
              setCreateOpen(true);
            }}
          >
            <Icon name="plus" size={15} strokeWidth={2.6} /> <span>일정 추가</span>
          </button>
        )}
      </div>

      {loadErr && (
        <p className="err-msg" style={{ marginTop: 10 }}>
          일정을 불러오지 못했어요. 네트워크 확인 후{" "}
          <button className="rsv-linkbtn" style={{ color: "inherit", textDecoration: "underline" }} onClick={refetch}>다시 시도</button>
        </p>
      )}


      {/* 필터 — 기본 접힘, '필터' 버튼으로 펼침 (분류·상태) */}
      {filtersOpen && (
        <div className="filter-panel">
          {/* 모바일 — 자주 안 쓰는 것은 여기로 (위 버튼 줄을 가볍게) */}
          <div className="filter-row cal-m-only">
            <span className="filter-label">기타</span>
            <button className="chip chip-btn" onClick={() => setTrashOpen(true)}>휴지통 (지운 일정 되살리기)</button>
            {editableTeams.length > 0 && (isOrgEditor || canEditOwnTeam) && <a className="chip chip-btn" href="/calendar/bulk">여러 개 한 번에 등록</a>}
          </div>
          {teams.length > 1 && (
            <div className="filter-row">
              <span className="filter-label">과</span>
              <button className={`chip chip-btn${visible.size === teams.length ? " sel" : ""}`} onClick={() => setVisible(new Set(teams.map((t) => t.id)))}>전체</button>
              {teams.map((t) => {
                const all = visible.size === teams.length;
                return (
                  <button key={t.id} className={`chip chip-btn${!all && visible.has(t.id) ? " sel" : ""}`} style={{ opacity: all || visible.has(t.id) ? 1 : 0.4 }} onClick={() => toggleTeam(t.id)}
                    title={all ? "누르면 이 과만 보여요" : visible.has(t.id) ? "누르면 빼요" : "누르면 더해요"}>
                    <span className="dot" style={{ background: t.color }} />{t.name}
                  </button>
                );
              })}
            </div>
          )}
          {categories.length > 0 && (
            <div className="filter-row">
              <span className="filter-label">분류</span>
              <button className={`chip chip-btn${visibleCats.size === categories.length ? " sel" : ""}`} onClick={() => setVisibleCats(new Set(categories.map((c) => c.id)))}>전체</button>
              {catGroups.map((g) => {
                const all = visibleCats.size === categories.length;
                const on = g.ids.every((id) => visibleCats.has(id));
                return (
                  <button key={g.name} className={`chip chip-btn${!all && on ? " sel" : ""}`} style={{ opacity: all || on ? 1 : 0.4 }} onClick={() => toggleCatGroup(g.ids)}>
                    <span className="dot" style={{ background: g.color }} />
                    {g.name}
                  </button>
                );
              })}
            </div>
          )}
          <div className="filter-row">
            <span className="filter-label">상태</span>
            <button
              className={`chip chip-btn${mineOnly ? " sel" : ""}`}
              onClick={() => setMineOnly((v) => !v)}
            >
              <Icon name="userLine" size={13} /> 내 일정만
            </button>
            <button className={`chip chip-btn${showMarks ? " sel" : ""}`} aria-pressed={showMarks} title="프로젝트에 적은 점검·리허설 같은 마일스톤을 달력에 겹쳐 보여요"
              onClick={() => setShowMarks((v) => { try { localStorage.setItem("hch-cal-marks", v ? "off" : "on"); } catch { /* 무시 */ } return !v; })}>
              🚩 프로젝트 중간 일정
            </button>
            <span className="filter-divider" />
            {Object.entries(STATUS_LABEL).map(([key, [label, color]]) => (
              <button
                key={key}
                className="chip chip-btn"
                style={{ opacity: visibleStatus.has(key) ? 1 : 0.4 }}
                onClick={() => toggleStatus(key)}
              >
                <span className="dot" style={{ background: color }} />
                {label}
              </button>
            ))}
            {filtersActive && (
              <button className="filter-reset" onClick={resetFilters}>전체 초기화</button>
            )}
          </div>
        </div>
      )}

      {/* 모바일 월간: 도트 그리드 + 선택일 아젠다 (1d) — FullCalendar는 숨기고 API(월 이동·조회)만 사용 */}
      {isMobile && view === "dayGridMonth" && curStart && (
        <MobileMonthCal
          monthDate={curStart}
          tasks={filteredTasks}
          marks={shownMarks}
          selected={mSel}
          onSelect={setMSel}
          onTaskClick={setDetail}
          onAddAt={editableTeams.length > 0 ? (day) => { setCreateDate(day); setCreateOpen(true); } : undefined}
        />
      )}

      {/* 모바일 주간: 7칸 시간표는 너무 좁아 요일별 목록으로 */}
      {isMobile && view === "timeGridWeek" && curStart && (
        <MobileWeekList
          weekStart={curStart}
          tasks={filteredTasks}
          marks={shownMarks}
          onTaskClick={setDetail}
          onAddAt={editableTeams.length > 0 ? (day) => { setCreateDate(day); setCreateOpen(true); } : undefined}
        />
      )}

      <div className="card cal-card" style={{ padding: 14, marginTop: 14, display: isMobile && (view === "dayGridMonth" || view === "timeGridWeek") ? "none" : undefined }}>
        <FullCalendar
          ref={calRef}
          plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
          initialView="dayGridMonth"
          locale={koLocale}
          height="auto"
          headerToolbar={false}
          dayCellContent={(arg) => (arg.view.type === "dayGridMonth" ? String(arg.date.getDate()) : undefined)}
          views={{
            timeGridWeek: { dayHeaderFormat: { weekday: "short", day: "numeric" } },
            timeGridDay: { dayHeaderFormat: { weekday: "short", day: "numeric" } },
          }}
          noEventsContent="이 기간에 등록된 업무가 없습니다"
          dayMaxEvents={maxEvents}
          fixedWeekCount={false}
          moreLinkContent={(arg) => `+${arg.num}개`}
          eventOrder="ord,start,-duration,allDay,title" // 중간 일정은 진짜 일정 아래에
          eventDisplay="block"
          displayEventTime={!isMobile}
          eventTimeFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
          slotLabelFormat={{ hour: "2-digit", minute: "2-digit", hour12: false }}
          slotMinTime="06:00:00"
          scrollTime="09:00:00"
          allDayText="종일"
          nowIndicator
          eventDrop={onEventMove}
          eventResize={onEventMove}
          events={events}
          eventContent={(arg) => {
            // 월간 뷰: 팀색 칩(틴트 배경 + 왼쪽 컬러바) — 나머지 뷰는 기본 렌더링(true 반환)
            if (arg.view.type !== "dayGridMonth") return true;
            const mk = arg.event.extendedProps.mark as Mark | undefined;
            if (mk) return <span className={`ms1c${mk.done ? " done" : ""}`} style={{ "--mc": mk.color } as React.CSSProperties}>{arg.event.title}</span>;
            const p = arg.event.extendedProps as { urgent?: boolean; done?: boolean; rsvp?: TaskItem["rsvp"]; names?: string[]; namesKind?: string; linkN?: number };
            const color = arg.event.borderColor;
            return (
              <span
                className={`ev1c${p.names?.length ? " has-names" : ""}`}
                style={p.done
                  ? { background: "var(--line)", borderLeft: `3px solid ${color}` }
                  : { background: `color-mix(in srgb, ${color} 16%, transparent)`, borderLeft: `3px solid ${color}` }}
              >
                <span className="ev1c-t" style={{ color: p.done ? "var(--ink-faint)" : `color-mix(in srgb, ${color} 50%, var(--ink))` }}>{p.done ? "✓ " : ""}{arg.event.title}</span>
                {!!p.linkN && <b className="ev1c-link" title={`${p.linkN}개 과가 같은 일정`}>🔗{p.linkN}</b>}
                {p.rsvp && <RsvpBadge r={p.rsvp} compact />}
                {p.urgent && !p.done && <b className="ev1c-urgent">긴급</b>}
                {/* 이름 줄 — 모임은 참석 응답한 사람, 그 외는 담당자 */}
                {p.names?.length ? <span className="ev1c-names" title={`${p.namesKind}: ${p.names.join(", ")}`}>{namesLabel(p.names)}</span> : null}
              </span>
            );
          }}
          datesSet={(arg) => {
            setCurStart(arg.view.currentStart);
            setView(arg.view.type);
            setRange({ from: arg.startStr, to: arg.endStr });
            fetchTasks(arg.startStr, arg.endStr);
          }}
          dateClick={(arg) => {
            if (editableTeams.length === 0) return;
            setCreateDate(arg.dateStr.slice(0, 10));
            setCreateOpen(true);
          }}
          eventClick={(arg) => {
            const mk = arg.event.extendedProps.mark as Mark | undefined;
            if (mk) { router.push(`/events/${mk.eventId}`); return; }
            const t = filteredTasks.find((x) => x.id === arg.event.extendedProps.taskId) ?? tasks.find((x) => x.id === arg.event.extendedProps.taskId);
            if (t) setDetail(t);
          }}
          eventDidMount={(info) => {
            // 잘려서 안 보이는 일정: 마우스 올리면 전체(시간·제목·장소) 툴팁
            const mk = info.event.extendedProps.mark as Mark | undefined;
            if (mk) { info.el.setAttribute("title", `${info.event.title}\n프로젝트: ${mk.event}${mk.done ? " · 끝남" : ""}`); return; }
            const t = tasks.find((x) => x.id === info.event.extendedProps.taskId);
            const time = info.timeText ? `${info.timeText} ` : "";
            const place = t?.location ? ` · ${t.location}` : "";
            info.el.setAttribute("title", `${time}${info.event.title}${place}`);
          }}
        />
      </div>

      {bulkHint && !createOpen && (
        <div className="cal-bulk-hint" role="status">
          <p><b>일정을 여러 개 올리고 있나요?</b> 목록을 붙여 넣어 한 번에 올리면 빠르고, 알림도 한 통으로 가요. 텔레그램 봇에 줄을 바꿔 여러 개를 보내도 돼요.</p>
          <div>
            {editableTeams.length > 0 && (isOrgEditor || canEditOwnTeam) && <a className="btn btn-primary btn-sm" href="/calendar/bulk">여러 개 한 번에 등록</a>}
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setBulkHint(false); try { sessionStorage.setItem("hch-bulk-hint-off", "1"); } catch { /* 무시 */ } }}>닫기</button>
          </div>
        </div>
      )}

      {createOpen && (
        <TaskFormModal
          teams={editableTeams}
          depts={depts}
          categories={categories}
          defaultDate={createDate}
          onClose={() => setCreateOpen(false)}
          onSaved={() => {
            setCreateOpen(false);
            refetch();
            // 10분 안에 두 번째 등록이면 — 여러 개를 한 번에 올리는 방법을 알려 준다 (닫으면 이 탭에서는 다시 안 뜸)
            try {
              const now = Date.now();
              const made = (JSON.parse(sessionStorage.getItem("hch-made") ?? "[]") as number[]).filter((t) => now - t < 10 * 60_000);
              made.push(now);
              sessionStorage.setItem("hch-made", JSON.stringify(made));
              if (made.length >= 2 && !sessionStorage.getItem("hch-bulk-hint-off")) setBulkHint(true);
            } catch { /* 저장소를 못 쓰는 브라우저 — 안내만 생략 */ }
          }}
        />
      )}

      {editing && (
        <TaskFormModal
          teams={editableTeams}
          depts={depts}
          categories={categories}
          defaultDate={createDate}
          task={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            refetch();
          }}
        />
      )}

      {detail && (
        <TaskDetailModal
          teams={teams}
          task={detail}
          onClose={() => setDetail(null)}
          onEdit={(t) => { setDetail(null); setEditing(t); }}
          onOpenLinked={async (id) => {
            const local = tasks.find((x) => x.id === id);
            if (local) { setDetail(local); return; } // 연결 목록(links)은 서버가 함께 준다
            const r = await fetch(`/api/tasks/${id}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
            if (r?.task) setDetail(r.task);
          }}
          onChanged={() => {
            setDetail(null);
            refetch();
          }}
        />
      )}

      {trashOpen && <TrashModal onClose={() => setTrashOpen(false)} onRestored={refetch} />}
    </div>
  );
}

/* ── 휴지통 — 최근 30일 내 삭제된 업무 복구 ── */
function TrashModal({ onClose, onRestored }: { onClose: () => void; onRestored: () => void }) {
  const [rows, setRows] = useState<{
    id: string; title: string; teams: { name: string; color: string }[];
    startDate: string; deletedAt: string; recurrenceId: string | null; merged?: boolean;
  }[] | null>(null);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/tasks/trash");
      if (!res.ok) throw new Error();
      const d = await res.json();
      setRows(d.tasks ?? []);
    } catch { setErr("휴지통을 불러오지 못했어요."); setRows([]); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function restore(id: string) {
    setErr("");
    const res = await fetch(`/api/tasks/${id}/restore`, { method: "POST" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setErr(d.error ?? "복구 실패"); return; }
    setRows((r) => r?.filter((x) => x.id !== id) ?? null);
    onRestored();
  }

  const fmtD = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>휴지통</h2>
        <p className="rsv-form-hint" style={{ marginTop: -8 }}>삭제한 업무는 30일 동안 보관돼요. 복구하면 달력에 다시 나타납니다 (연동됐던 장비 예약은 복구되지 않아요).</p>
        {err && <p className="err-msg">{err}</p>}
        {rows === null ? (
          <p className="muted-note">불러오는 중…</p>
        ) : rows.length === 0 ? (
          <p className="muted-note" style={{ padding: "16px 0" }}>휴지통이 비어 있어요.</p>
        ) : (
          <div className="tlg-list">
            {rows.map((r) => (
              <div className="tlg-row" key={r.id}>
                <span className="tlg-name">
                  {r.title}
                  <span className="trash-meta"> · {fmtD(r.startDate)} 일정 · {fmtD(r.deletedAt)} {r.merged ? "다른 일정에 합침" : "삭제"}</span>
                </span>
                <span className="tlg-actions">
                  <button className="btn btn-line btn-sm" onClick={() => restore(r.id)}>복구</button>
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── 모바일 월간 뷰 — 도트 그리드 + 선택일 아젠다 (1d) ── */
// 참석자 이름 — 4명까지, 나머지는 "외 N명"
function namesLabel(names: string[]) {
  return names.length > 4 ? `${names.slice(0, 4).join("·")} 외 ${names.length - 4}명` : names.join("·");
}

/** 작업 단계 한 줄 — "검토 중 · 2/5" (다 하면 "완료 5/5") */
function workLine(w: { name: string; doneAt: string | null }[]) {
  const done = w.filter((x) => x.doneAt).length;
  const next = w.find((x) => !x.doneAt);
  return next ? `${next.name} 차례 · ${done}/${w.length}` : `완료 ${done}/${w.length}`;
}

/* ── 분류 작업 단계 — 앞에서부터 차례로 체크 (뒤를 누르면 앞도 함께, 완료를 누르면 그 뒤까지 풀림) ── */
function WorkStepper({ taskId, initial, canStep, onChanged }: { taskId: string; initial: { name: string; doneAt: string | null }[]; canStep: boolean; onChanged: () => void }) {
  const [w, setW] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function toggle(i: number) {
    if (!canStep || busy) return;
    setBusy(true); setErr("");
    const res = await fetch(`/api/tasks/${taskId}/work`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ index: i, done: !w[i].doneAt }) }).catch(() => null);
    const d = await res?.json().catch(() => ({}));
    setBusy(false);
    if (!res?.ok) { setErr(d?.error ?? "저장하지 못했어요."); return; }
    setW(d.work); onChanged();
  }
  const done = w.filter((x) => x.doneAt).length;
  return (
    <div className="wk-box">
      <div className="ps-head"><div className="detail-status-label" style={{ margin: 0 }}>작업 단계 <em className="wk-count">{done}/{w.length}</em></div></div>
      <div className="wk-steps">
        {w.map((s, i) => (
          <button key={i} type="button" className={`wk-step${s.doneAt ? " done" : ""}${!s.doneAt && i === done ? " next" : ""}`} disabled={!canStep || busy}
            onClick={() => toggle(i)} title={s.doneAt ? `${new Date(s.doneAt).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" })} 완료 — 누르면 취소` : "누르면 완료"}>
            <span className="wk-dot">{s.doneAt ? "✓" : i + 1}</span>{s.name}
          </button>
        ))}
      </div>
      {err && <p className="err-msg">{err}</p>}
    </div>
  );
}

/** 응답 현황 한 줄 — "✅ 가능 이정민 · ❌ 불가 3" (가능·참석한 사람은 이름, 나머지는 수) */
function rsvpLine(t: TaskItem): string | null {
  const r = t.rsvp;
  if (!r) return null;
  if (r.allYes) return "🎉 전원 참석";
  if (r.kind === "shoot" && t.assignees.length) return null; // 담당자가 정해진 촬영은 담당자 이름으로
  const L = r.kind === "shoot" ? { yes: "가능", no: "불가" } : { yes: "참석", no: "불참" };
  const parts = [
    r.yesNames?.length ? `✅ ${L.yes} ${namesLabel(r.yesNames)}` : null,
    r.no ? `❌ ${L.no} ${r.no}` : null,
    r.maybe ? `🤔 미정 ${r.maybe}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

// 참석 확인·촬영 가능 여부 배지 — 응답한 수/전체 (가능·불가 상관없이). 내가 아직 답하지 않았으면 강조
function RsvpBadge({ r, compact }: { r: NonNullable<TaskItem["rsvp"]>; compact?: boolean }) {
  const pending = r.on && r.isTarget && !r.mine; // 마감된 참석 확인은 응답 요청 표시 안 함
  const shoot = r.kind === "shoot";
  return (
    <b className={`rsvp-badge${pending ? " pending" : ""}${r.allYes ? " all" : ""}${compact ? " compact" : ""}`} title={pending ? (shoot ? "촬영 가능한지 알려주세요" : "참석 여부를 알려주세요") : r.allYes ? "전원 참석" : shoot ? `가능 ${r.yes} · 불가 ${r.no} · 미응답 ${r.none}` : `참석 ${r.yes} · 불참 ${r.no} · 미응답 ${r.none}`}>
      {shoot ? "📸" : "👥"}{compact ? "" : " "}{r.allYes ? "전원" : `${compact ? "" : "응답 "}${r.total - r.none}/${r.total}`}{pending && !compact && " · 내 응답 필요"}
    </b>
  );
}

/** 그날의 프로젝트 중간 일정 줄 — 누르면 프로젝트로 */
function MarkRows({ list }: { list: Mark[] }) {
  return <>{list.map((m) => (
    <a key={m.id} href={`/events/${m.eventId}`} className={`mc-item mc-item-btn ms${m.done ? " done" : ""}`} style={{ "--mc": m.color } as React.CSSProperties}>
      <span className="mc-bar" />
      <span className="mc-item-body"><span className="mc-item-title">{markTitle(m)}</span><span className="mc-item-sub">{m.time ? `${m.time} · ` : ""}프로젝트 「{m.event}」</span></span>
      {m.done && <span className="wbadge done">끝남</span>}
    </a>
  ))}</>;
}

function MobileMonthCal({ monthDate, tasks, marks, selected, onSelect, onTaskClick, onAddAt }: {
  monthDate: Date; tasks: TaskItem[]; marks: Mark[]; selected: string;
  onSelect: (day: string) => void; onTaskClick: (t: TaskItem) => void;
  onAddAt?: (day: string) => void; // 선택일에 바로 일정 추가 (권한 없으면 미전달)
}) {
  const today = ymdStr(new Date());
  const y = monthDate.getFullYear(), m = monthDate.getMonth();
  const days = new Date(y, m + 1, 0).getDate();
  const offset = new Date(y, m, 1).getDay();
  const total = Math.ceil((offset + days) / 7) * 7;
  const cells = Array.from({ length: total }, (_, i) => {
    const d = new Date(y, m, i - offset + 1);
    return { day: ymdStr(d), num: d.getDate(), inMonth: d.getMonth() === m, wd: d.getDay() };
  });

  // 업무가 해당 날짜에 걸치는지 (allDay end는 inclusive)
  const covers = (t: TaskItem, day: string) => ymdStr(new Date(t.startDate)) <= day && day <= ymdStr(new Date(t.endDate));
  // 칸에 제목 막대로 보여줄 일정 (종일 먼저 → 시작 시각순)
  const tasksOn = (day: string) => tasks.filter((t) => covers(t, day))
    .sort((a, b) => (a.allDay === b.allDay ? a.startDate.localeCompare(b.startDate) : a.allDay ? -1 : 1));

  const fmtT = (iso: string) => new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  const dayTasks = tasks.filter((t) => covers(t, selected))
    .sort((a, b) => (a.allDay === b.allDay ? a.startDate.localeCompare(b.startDate) : a.allDay ? -1 : 1));
  const selDate = new Date(selected);
  const selLabel = `${selDate.getMonth() + 1}월 ${selDate.getDate()}일 ${WEEKDAYS_KO[selDate.getDay()]}요일`;

  return (
    <div className="card mcal-card">
      <div className="mc-grid mc-week">
        {WEEKDAYS_KO.map((w, i) => (
          <span key={w} className={`mc-wd${i === 0 ? " sun" : i === 6 ? " sat" : ""}`}>{w}</span>
        ))}
      </div>
      <div className="mc-grid">
        {cells.map((c) => {
          const list = c.inMonth ? tasksOn(c.day) : [], ms = c.inMonth ? marks.filter((m) => m.day === c.day) : [];
          const room = Math.max(0, 2 - list.length), more = list.length + ms.length - 2;
          const isToday = c.day === today;
          const isSel = c.day === selected;
          return (
            <button
              key={c.day}
              className={`mc-day rich${c.inMonth ? "" : " out"}${isToday ? " today" : isSel ? " sel" : ""}`}
              onClick={() => onSelect(c.day)}
              aria-label={`${c.num}일${list.length ? ` 일정 ${list.length}개` : ""}${ms.length ? ` 중간 일정 ${ms.length}개` : ""}`}
            >
              <span className={`mc-num${c.wd === 0 ? " sun" : c.wd === 6 ? " sat" : ""}`}>{c.num}</span>
              {/* 제목 막대 최대 2개 + 나머지 개수 — 날짜를 안 눌러도 무슨 일정인지 보이게 */}
              {list.slice(0, 2).map((t) => (
                <span key={t.id} className={`mc-evbar${t.status === "done" || t.pastDone ? " done" : ""}${t.certainty && t.certainty !== "confirmed" ? " tentative" : ""}`} style={t.status === "done" || t.pastDone ? { background: "var(--line)", color: "var(--ink-faint)", borderLeftColor: taskColor(t) } : { background: taskColor(t) + "2b", color: `color-mix(in srgb, ${taskColor(t)} 50%, var(--ink))`, borderLeftColor: taskColor(t) }}>
                  {t.title}
                </span>
              ))}
              {ms.slice(0, room).map((m) => <span key={m.id} className={`mc-evbar ms${m.done ? " done" : ""}`} style={{ "--mc": m.color } as React.CSSProperties}>{markTitle(m)}</span>)}
              {more > 0 && <span className="mc-evmore">+{more}</span>}
            </button>
          );
        })}
      </div>
      <div className="mc-agenda">
        <div className="mc-agenda-head">
          {selLabel} {selected === today && <b>오늘</b>}
          {onAddAt && (
            <button type="button" className="mc-add-day" onClick={() => onAddAt(selected)}>+ 이 날 일정 추가</button>
          )}
        </div>
        {dayTasks.length === 0 && !marks.some((m) => m.day === selected) && (
          <div className="mc-empty">이 날짜엔 일정이 없어요.</div>
        )}
        {dayTasks.map((t) => {
          const [stLabel] = STATUS_LABEL[t.pastDone ? "done" : t.status] ?? STATUS_LABEL.todo; // 부장단: 다른 과 지난 일정은 완료처럼
          return (
            <button key={t.id} className={`mc-item mc-item-btn${t.status === "done" || t.pastDone ? " done" : ""}${t.certainty && t.certainty !== "confirmed" ? " tentative" : ""}`} onClick={() => onTaskClick(t)}>
              <span className="mc-bar" style={{ background: taskColor(t) }} />
              <span className="mc-item-body">
                <span className="mc-item-title">
                  {t.title}
                  {t.rsvp && <RsvpBadge r={t.rsvp} />}
                  {t.priority === "urgent" && t.status !== "done" && !t.pastDone && <b className="ev1c-urgent" style={{ marginLeft: 5 }}>긴급</b>}
                </span>
                <span className="mc-item-sub">
                  {t.allDay ? "하루 종일" : `${fmtT(t.startDate)}–${fmtT(t.endDate)}`}
                  {t.location && ` · ${t.location}`}
                  {(!t.rsvp || t.rsvp.kind === "shoot") && t.assignees.length > 0 && ` · ${namesLabel(t.assignees.map((a) => a.name))}`}
                </span>
                {rsvpLine(t) && <span className="mc-item-sub mc-item-att">{rsvpLine(t)}</span>}
                    {(t.work?.length ?? 0) > 0 && <span className="mc-item-sub wk-sub">🧩 {workLine(t.work!)}</span>}
              </span>
              <span className={`wbadge${t.pastDone ? " done" : t.status === "in_progress" ? " prog" : t.status === "done" ? " done" : ""}`}>{stLabel}</span>
            </button>
          );
        })}
        <MarkRows list={marks.filter((m) => m.day === selected)} />
      </div>
    </div>
  );
}

/* ── 모바일 주간 — 7칸 시간표 대신 요일별 목록 (오늘 강조, 빈 날은 한 줄로) ── */
function MobileWeekList({ weekStart, tasks, marks, onTaskClick, onAddAt }: {
  weekStart: Date; tasks: TaskItem[]; marks: Mark[]; onTaskClick: (t: TaskItem) => void; onAddAt?: (day: string) => void;
}) {
  const today = ymdStr(new Date());
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + i);
    return { day: ymdStr(d), d };
  });
  const covers = (t: TaskItem, day: string) => ymdStr(new Date(t.startDate)) <= day && day <= ymdStr(new Date(t.endDate));
  const fmtT = (iso: string) => new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });

  return (
    <div className="card mweek-card">
      {days.map(({ day, d }) => {
        const list = tasks.filter((t) => covers(t, day))
          .sort((a, b) => (a.allDay === b.allDay ? a.startDate.localeCompare(b.startDate) : a.allDay ? -1 : 1));
        const wd = d.getDay();
        return (
          <section key={day} className={`mweek-day${day === today ? " today" : ""}${list.length === 0 && !marks.some((m) => m.day === day) ? " empty" : ""}`}>
            <div className="mweek-head">
              <span className={`mweek-date${wd === 0 ? " sun" : wd === 6 ? " sat" : ""}`}>
                <b>{d.getDate()}</b> {WEEKDAYS_KO[wd]}
              </span>
              {day === today && <span className="mweek-today">오늘</span>}
              {list.length === 0 && !marks.some((m) => m.day === day) && <span className="mweek-none">일정 없음</span>}
              {onAddAt && <button type="button" className="mweek-add" aria-label={`${d.getMonth() + 1}월 ${d.getDate()}일 일정 추가`} onClick={() => onAddAt(day)}>+</button>}
            </div>
            {list.map((t) => {
              const [stLabel] = STATUS_LABEL[t.pastDone ? "done" : t.status] ?? STATUS_LABEL.todo; // 부장단: 다른 과 지난 일정은 완료처럼
              return (
                <button key={t.id} className={`mc-item mc-item-btn${t.status === "done" || t.pastDone ? " done" : ""}${t.certainty && t.certainty !== "confirmed" ? " tentative" : ""}`} onClick={() => onTaskClick(t)}>
                  <span className="mc-bar" style={{ background: taskColor(t) }} />
                  <span className="mc-item-body">
                    <span className="mc-item-title">
                      {t.title}
                      {t.rsvp && <RsvpBadge r={t.rsvp} />}
                      {t.priority === "urgent" && t.status !== "done" && !t.pastDone && <b className="ev1c-urgent" style={{ marginLeft: 5 }}>긴급</b>}
                    </span>
                    <span className="mc-item-sub">
                      {t.allDay ? "하루 종일" : `${fmtT(t.startDate)}–${fmtT(t.endDate)}`}
                      {t.location && ` · ${t.location}`}
                      {t.assignees.length > 0 && ` · ${t.assignees.map((a) => a.name).join(", ")}`}
                    </span>
                    {rsvpLine(t) && <span className="mc-item-sub mc-item-att">{rsvpLine(t)}</span>}
                    {(t.work?.length ?? 0) > 0 && <span className="mc-item-sub wk-sub">🧩 {workLine(t.work!)}</span>}
                  </span>
                  <span className={`wbadge${t.pastDone ? " done" : t.status === "in_progress" ? " prog" : t.status === "done" ? " done" : ""}`}>{stLabel}</span>
                </button>
              );
            })}
            <MarkRows list={marks.filter((m) => m.day === day)} />
          </section>
        );
      })}
    </div>
  );
}

/* ── 업무 추가/수정 모달 (겸용) ── */
function TaskFormModal({
  teams, depts = [], categories, defaultDate, task, onClose, onSaved,
}: {
  teams: TeamInfo[]; depts?: DeptInfo[]; categories: CategoryInfo[]; defaultDate: string; task?: TaskItem | null; onClose: () => void; onSaved: () => void;
}) {
  const isEdit = !!task;
  const pad = (n: number) => String(n).padStart(2, "0");
  const toDate = (iso: string) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
  const toTime = (iso: string) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

  const myTid = useMyTeamId();
  const [title, setTitle] = useState(task?.title ?? "");
  // 일정의 주관 과 — 새 일정은 하나만 고른다 (과원은 자기 과 하나뿐). 수정 시에는 바꾸지 않는다 (공동 일정은 첫 과가 주관)
  const [teamIds, setTeamIds] = useState<string[]>(
    // 새 일정 — 과가 하나면 그 과, 여럿(부장단·관리자)이면 내 소속 과가 목록에 있을 때만 미리 고름
    task ? (task.teams[0] ? [task.teams[0].id] : []) : (teams.length === 1 ? [teams[0].id] : pickMyTeam(teams, myTid, false) ? [pickMyTeam(teams, myTid, false)] : [])
  );
  const curTeam = teams.find((t) => t.id === teamIds[0]);
  // 전체 과 일정 — 부장단·관리자(과를 여럿 고를 수 있는 사람). 일정은 하나, 모든 과 달력에, 참석 확인은 과별로
  const [allDepts, setAllDepts] = useState(false);
  // 여러 과 고르기 — 부장단·관리자는 과를 여럿 눌러 고른 과들 달력에만 일정 하나를 올린다 (전체 과 일정과 같은 방식)
  const canMulti = !isEdit && teams.length > 2;
  const multi = canMulti && !allDepts && teamIds.length > 1;
  const wide = allDepts || multi; // 전체 과·여러 과 — 촬영 진행 없음, 참석 확인은 과별로
  const [teamTouched, setTeamTouched] = useState(false); // 처음 고르기 — 미리 골라 둔 내 소속(부장단)은 다른 과를 누르면 바뀐다
  // 협력 과 — 「○○과와 같이」로 공동 일정을 만든다 (두 과 달력에 함께, 두 과 사람을 담당자로)
  const partnerOpts = useMemo(() => {
    const me = depts.find((d) => d.id === teamIds[0]);
    return (me?.partners ?? []).map((id) => depts.find((d) => d.id === id)).filter(Boolean) as DeptInfo[];
  }, [depts, teamIds]);
  const [partnerIds, setPartnerIds] = useState<string[]>(() => {
    if (!task || !task.teams[0]) return [];
    const ps = depts.find((d) => d.id === task.teams[0].id)?.partners ?? [];
    return task.teams.slice(1).map((t) => t.id).filter((id) => ps.includes(id));
  });
  // 같이 하는 과 — 대부분 일정은 우리 과만 하니 평소엔 접어 두고, 누르면 과 목록이 펼쳐진다
  const [partnerOpen, setPartnerOpen] = useState(false);
  // 예전부터 함께 붙어 있던 다른 과(협업 요청 등) — 담당자 후보만 같이 불러온다
  const extraTeamIds = useMemo(
    () => (task ? task.teams.slice(1).map((t) => t.id).filter((id) => !partnerOpts.some((p) => p.id === id)) : []),
    [task, partnerOpts]
  );
  const memberTeamIds = useMemo(() => Array.from(new Set([...teamIds, ...partnerIds, ...extraTeamIds])), [teamIds, partnerIds, extraTeamIds]);
  const deptName = (id: string) => depts.find((d) => d.id === id)?.name ?? teams.find((t) => t.id === id)?.name ?? "";
  const pipelineAllowed = curTeam ? curTeam.pipeline !== false : true;
  // 고른 과에서 쓸 수 있는 분류 = 전체 공통 + 그 과 전용
  // 공동 일정을 협력 과에서 수정할 때 — 주관 과 전용 분류는 내 목록에 없으니 그 분류를 그대로 보여주고 지킨다
  const formCats = useMemo(() => {
    const list = categories.filter((c) => !c.teamId || teamIds.length === 0 || teamIds.includes(c.teamId));
    const cur = task?.category;
    return cur && !list.some((c) => c.id === cur.id) && !categories.some((c) => c.id === cur.id)
      ? [...list, { id: cur.id, name: cur.name, color: cur.color, teamId: null } as CategoryInfo]
      : list;
  }, [categories, teamIds, task?.category]);
  const [allDay, setAllDay] = useState(task ? task.allDay : true);
  const [startDate, setStartDate] = useState(task ? toDate(task.startDate) : defaultDate);
  const [endDate, setEndDate] = useState(task ? toDate(task.endDate) : defaultDate);
  const [startTime, setStartTime] = useState(task && !task.allDay ? toTime(task.startDate) : "10:00");
  const [endTime, setEndTime] = useState(task && !task.allDay ? toTime(task.endDate) : "11:00");
  const [priority, setPriority] = useState(task?.priority ?? "normal");
  const [categoryId, setCategoryId] = useState(task?.category?.id ?? "");
  const [openCatGroups, setOpenCatGroups] = useState<Set<string>>(new Set()); // 펼친 다른 과 분류 묶음
  // 과를 바꿔 지금 분류를 못 쓰게 되면 비운다
  useEffect(() => {
    if (categoryId && !formCats.some((c) => c.id === categoryId)) setCategoryId("");
  }, [formCats, categoryId]);
  // 촬영 진행 관리 — 새 일정만. 촬영 카테고리를 고르면 자동으로 켬 (직접 끄고 켤 수 있음)
  const [pipelineOn, setPipelineOn] = useState(false);
  const [pipelineTouched, setPipelineTouched] = useState(false);
  // 참석 확인 — 새 단건 일정만. "모임" 카테고리를 고르면 자동으로 켬
  const [rsvpOn, setRsvpOn] = useState(false);
  const [rsvpAudience, setRsvpAudience] = useState<"all" | "heads" | "leads">("all"); // 부장단·관리자 — 참석 확인 대상
  const [rsvpTouched, setRsvpTouched] = useState(false);
  // 촬영 가능 여부 묻기 — 새 단건 촬영을 담당자 없이 올릴 때 (기본 켬). 과원 전체에게 가능·불가를 묻고 담당자를 고른다
  const [availOn, setAvailOn] = useState(true);
  // 고른 분류가 📸 촬영 분류인가 (과장이 분류마다 체크 — 관리자 → 카테고리)
  const selCat = categories.find((c) => c.id === categoryId);
  const shootCat = isShootCategory(selCat?.name, selCat?.isShoot);
  useEffect(() => {
    if (task || rsvpTouched) return;
    setRsvpOn((categories.find((c) => c.id === categoryId)?.name ?? "").includes("모임"));
  }, [categoryId, categories, task, rsvpTouched]);
  useEffect(() => {
    if (task || pipelineTouched) return;
    setPipelineOn(pipelineAllowed && shootCat);
  }, [categoryId, categories, task, pipelineTouched, pipelineAllowed]);
  const [location, setLocation] = useState(task?.location ?? "");
  // 확정도 — 미정·제안은 알림을 보내지 않고 달력에 점선. 제안은 부장단·과장만 고르고 볼 수 있다
  const [certainty, setCertainty] = useState<"confirmed" | "tentative" | "proposed">(task?.certainty ?? "confirmed");
  const { data: session } = useSession();
  const canPropose = ["admin", "manager", "deputy", "secretary", "leader"].includes((session?.user as any)?.role ?? "");
  const [repeat, setRepeat] = useState<RepeatMode>("none"); // 반복 — 생성 시에만
  const [repeatUntil, setRepeatUntil] = useState("");
  const [everyN, setEveryN] = useState(3); // N일·N주마다
  const [everyUnit, setEveryUnit] = useState<"d" | "w">("d");
  const [repeatDates, setRepeatDates] = useState<string[]>([]); // 날짜 직접 지정
  const [allResources, setAllResources] = useState<ResourceOpt[]>([]);
  const [resourceIds, setResourceIds] = useState<string[]>(task?.resources?.map((r) => r.id) ?? []);
  // 장비별 담당자 (resourceId → userId) — 그 사람 이름으로 예약이 잡혀 반납 책임이 감
  const [resourceOwners, setResourceOwners] = useState<Record<string, string>>(
    () => Object.fromEntries((task?.resources ?? []).filter((r) => r.ownerId).map((r) => [r.id, r.ownerId!]))
  );
  const [equipQuery, setEquipQuery] = useState("");
  const [equipTab, setEquipTab] = useState(""); // "" = 전체, 그 외 = 분류 id
  // 다른 과 장비(대여 요청·승인 필요) — 평소엔 접어 둔다. 검색하거나 이미 고른 건 늘 보인다
  const [otherEquipOpen, setOtherEquipOpen] = useState(false);
  const isOtherEquip = (r: ResourceOpt) => !!r.ownerTeam && !!teamIds[0] && r.ownerTeam.id !== teamIds[0];
  const otherEquipCount = allResources.filter(isOtherEquip).length;
  const baseResources = useMemo(
    () => (otherEquipOpen || equipQuery.trim() ? allResources : allResources.filter((r) => !isOtherEquip(r) || resourceIds.includes(r.id))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allResources, otherEquipOpen, equipQuery, resourceIds, teamIds[0]]
  );

  // 탭 목록 — 등록된 장비가 있는 분류만 (분류 순서대로)
  const equipTabs = useMemo(() => {
    const map = new Map<string, { id: string; name: string; color: string; order: number }>();
    for (const r of baseResources) {
      const key = r.category?.id ?? "__none";
      if (!map.has(key)) {
        map.set(key, { id: key, name: r.category?.name ?? "미분류", color: r.category?.color ?? "#8b95a1", order: r.category?.order ?? 999 });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }, [baseResources]);

  // 탭 + 검색어 필터 → 분류별 그룹 (분류 순서 → 이름순)
  const equipGroups = useMemo(() => {
    const q = equipQuery.trim().toLowerCase();
    let filtered = q ? baseResources.filter((r) => r.name.toLowerCase().includes(q)) : baseResources;
    if (equipTab) filtered = filtered.filter((r) => (r.category?.id ?? "__none") === equipTab);
    const map = new Map<string, { name: string; color: string; order: number; items: ResourceOpt[] }>();
    for (const r of filtered) {
      const key = r.category?.id ?? "__none";
      if (!map.has(key)) {
        map.set(key, {
          name: r.category?.name ?? "미분류",
          color: r.category?.color ?? "#8b95a1",
          order: r.category?.order ?? 999,
          items: [],
        });
      }
      map.get(key)!.items.push(r);
    }
    return Array.from(map.values()).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }, [baseResources, equipQuery, equipTab]);

  const selectedResources = useMemo(
    () => allResources.filter((r) => resourceIds.includes(r.id)),
    [allResources, resourceIds]
  );

  // 대여 장비 목록 로드 — 이 일정 과의 장비 + 공용 (과를 바꾸면 다시)
  const equipTeam = teamIds[0] ?? "";
  useEffect(() => {
    const qs = equipTeam ? `?team=${equipTeam}` : "";
    fetch(`/api/resources${qs}${equipTeam ? "&partners=1" : ""}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d?.resources) return;
        // 다른 과 전용 장비는 걸러낸다 — 협력 과 장비는 남긴다 (고르면 대여 요청 → 그 과 과장 승인)
        const partnerSet = new Set(depts.find((x) => x.id === equipTeam)?.partners ?? []);
        setAllResources(d.resources.filter((r: any) => !equipTeam || !r.ownerTeam || r.ownerTeam.id === equipTeam || partnerSet.has(r.ownerTeam.id)));
      })
      .catch(() => {})
      .finally(() => setResLoaded(true));
    fetch(`/api/resource-sets${qs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.sets) setEquipSets(d.sets); })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [equipTeam]);
  /** 협력 과 장비 — 고르면 확정 대신 대여 요청 */
  const needsApproval = (r: ResourceOpt) => !!r.ownerTeam && !!equipTeam && r.ownerTeam.id !== equipTeam;

  // 이 기간의 부재·휴가 — 담당자로 지정하려는 사람이 자리에 없으면 경고
  const [absMap, setAbsMap] = useState<Map<string, string>>(new Map()); // userId → "연차 7/20~7/22"
  useEffect(() => {
    if (!startDate || !endDate || endDate < startDate) { setAbsMap(new Map()); return; }
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const from = new Date(`${startDate}T00:00:00`).toISOString();
        const to = new Date(`${endDate}T23:59:59`).toISOString();
        const res = await fetch(`/api/absences?from=${from}&to=${to}`);
        if (!res.ok || !alive) return;
        const data = await res.json();
        const map = new Map<string, string>();
        for (const a of data.absences ?? []) {
          if (!a.user) continue;
          const d1 = new Date(a.startDate), d2 = new Date(a.endDate);
          const span = a.startDate.slice(0, 10) === a.endDate.slice(0, 10)
            ? `${d1.getUTCMonth() + 1}/${d1.getUTCDate()}`
            : `${d1.getUTCMonth() + 1}/${d1.getUTCDate()}~${d2.getUTCMonth() + 1}/${d2.getUTCDate()}`;
          if (!map.has(a.user.id)) map.set(a.user.id, `${a.typeLabel} ${span}`);
        }
        if (alive) setAbsMap(map);
      } catch {}
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [startDate, endDate]);

  // 중복 감지 — 같은 기간에 비슷한 제목의 일정(다른 팀 포함)이 있으면 등록 대신 참여를 제안
  const [similar, setSimilar] = useState<SimilarItem[]>([]);
  const [linkTo, setLinkTo] = useState<SimilarItem | null>(null); // 다른 과의 같은 일정과 연결해서 등록
  useEffect(() => {
    if (isEdit) { return; } // 수정 모달에서는 검사하지 않음
    if (title.trim().length < 2 || !startDate || !endDate || endDate < startDate) { setSimilar([]); return; }
    const from = allDay ? new Date(`${startDate}T00:00:00`) : new Date(`${startDate}T${startTime || "00:00"}`);
    const to = allDay ? new Date(`${endDate}T23:59:59`) : new Date(`${startDate}T${endTime || "23:59"}`);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || to <= from) { setSimilar([]); return; }
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/tasks/similar?title=${encodeURIComponent(title)}&from=${from.toISOString()}&to=${to.toISOString()}${teamIds[0] ? `&team=${teamIds[0]}` : ""}`);
        if (!res.ok || !alive) return;
        const data = await res.json();
        if (alive) setSimilar(data.similar ?? []);
      } catch {}
    }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [isEdit, title, startDate, endDate, startTime, endTime, allDay, teamIds]);

  // 이 기간에 이미 예약 중인 장비 — resourceId → 예약자 이름 (수정 중엔 이 일정의 연동 예약 제외)
  const [equipBusy, setEquipBusy] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (!startDate || !endDate || endDate < startDate) { setEquipBusy(new Map()); return; }
    const from = allDay ? new Date(`${startDate}T00:00:00`) : new Date(`${startDate}T${startTime || "00:00"}:00`);
    const to = allDay ? new Date(`${endDate}T23:59:59`) : new Date(`${endDate}T${endTime || "23:59"}:00`);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || to <= from) { setEquipBusy(new Map()); return; }
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/reservations?from=${from.toISOString()}&to=${to.toISOString()}`);
        if (!res.ok || !alive) return;
        const data = await res.json();
        const map = new Map<string, string>();
        for (const r of data.reservations ?? []) {
          if (r.status !== "booked" || !r.resource) continue;
          if (task && r.relatedTaskId === task.id) continue; // 내가 수정 중인 일정의 예약
          if (!map.has(r.resource.id)) map.set(r.resource.id, r.reservedBy?.name ?? "?");
        }
        if (alive) setEquipBusy(map);
      } catch {}
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [startDate, endDate, startTime, endTime, allDay, task]);

  // 장비 세트 — 구성 장비(예약 가능한 것만)를 한 번에 선택/해제
  const [equipSets, setEquipSets] = useState<{ id: string; name: string; resources: { id: string; name: string }[] }[]>([]);
  function setResourceIdsOf(set: { resources: { id: string }[] }) {
    const avail = new Set(allResources.filter((r) => (r.status ?? "available") === "available").map((r) => r.id));
    return set.resources.map((r) => r.id).filter((id) => avail.has(id));
  }
  function toggleSet(set: { resources: { id: string }[] }) {
    const ids = setResourceIdsOf(set);
    if (ids.length === 0) return;
    const allOn = ids.every((id) => resourceIds.includes(id));
    if (allOn) ids.forEach((id) => toggleResource(id));
    else setResourceIds((prev) => Array.from(new Set([...prev, ...ids])));
  }

  function toggleResource(id: string) {
    setResourceIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    // 선택 해제 시 담당자 매핑도 제거
    setResourceOwners((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }
  const [description, setDescription] = useState(task?.description ?? "");
  const [agenda, setAgenda] = useState(task?.agenda ?? ""); // 회의 안건 (회의·모임 분류)
  // 촬영 기록 — 촬영 분류이거나 촬영 진행을 켠 일정에서만. 파일형식은 과에 맞춰 미리 채운다 (고치기 전까지)
  const [shootRec, setShootRec] = useState<ShootRecord | null>(task?.shoot ?? null);
  const shootVal: ShootRecord = shootRec ?? { ...emptyShoot, format: defaultFormat(curTeam?.name ?? task?.teams[0]?.name) };
  const showShoot = shootCat || pipelineOn || !!task?.pipeline || !!task?.shoot;
  const [members, setMembers] = useState<{ id: string; name: string; teamId: string }[]>([]);
  // 담당자·장비는 비동기로 늦게 와서 폼이 밀려 내려가므로, 오기 전엔 자리만 잡아둔다
  const [membersLoaded, setMembersLoaded] = useState(false);
  const [resLoaded, setResLoaded] = useState(false);
  const [assignees, setAssignees] = useState<Set<string>>(new Set(task ? task.assignees.map((a) => a.id) : []));
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(false);
  // 반복 일정 수정 범위 — 이 회차만 / 이후 전체 / 전체
  const [seriesScope, setSeriesScope] = useState<"this" | "following" | "all">("this");
  // 장비 전체 목록 펼침 — 세트가 있으면 기본은 접고 세트·선택한 장비만 보여줌
  const [equipOpen, setEquipOpen] = useState(false);
  // 추가 옵션(반복·우선순위) 펼침 — 수정 시 기본값이 아니면 펼친 채로
  const [moreOpen, setMoreOpen] = useState(!!task && (task.priority ?? "normal") !== "normal");

  // 시간 편의 — 시작 시각을 바꾸면 길이 유지, 길이 버튼(1~4시간), 날짜 버튼(오늘·내일·모레)
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const fromMin = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
  const durationMin = toMin(endTime) - toMin(startTime);
  function changeStartTime(v: string) {
    if (!v) { setStartTime(v); return; }
    const dur = durationMin > 0 ? durationMin : 60;
    setStartTime(v);
    setEndTime(fromMin(Math.min(toMin(v) + dur, 23 * 60 + 59)));
  }
  function setDuration(hours: number) {
    setEndTime(fromMin(Math.min(toMin(startTime) + hours * 60, 23 * 60 + 59)));
  }
  const shiftDay = (day: string, n: number) => { const d = new Date(`${day}T00:00`); d.setDate(d.getDate() + n); return ymdStr(d); };
  function changeStartDate(v: string) {
    if (!v) { setStartDate(v); return; }
    // 기간 일정이면 길이 유지한 채 종료일도 이동
    const span = startDate && endDate && endDate >= startDate
      ? Math.round((new Date(`${endDate}T00:00`).getTime() - new Date(`${startDate}T00:00`).getTime()) / 86_400_000)
      : 0;
    setStartDate(v);
    setEndDate(shiftDay(v, span));
  }
  const todayStr = ymdStr(new Date());
  const quickDays = [
    { label: "오늘", day: todayStr },
    { label: "내일", day: shiftDay(todayStr, 1) },
    { label: "모레", day: shiftDay(todayStr, 2) },
  ];

  // 선택된 팀들의 담당 후보(멤버) union 로드
  const loadMembers = useCallback(async (ids: string[]) => {
    if (ids.length === 0) { setMembers([]); setMembersLoaded(true); return; }
    const results = await Promise.all(
      ids.map((id) =>
        fetch(`/api/users?team=${id}`).then((r) => (r.ok ? r.json() : { users: [] })).catch(() => ({ users: [] }))
      )
    );
    const map = new Map<string, { id: string; name: string; teamId: string }>();
    results.forEach((r, i) => (r.users ?? []).forEach((u: any) => { if (!map.has(u.id)) map.set(u.id, { id: u.id, name: u.name, teamId: ids[i] }); }));
    setMembers(Array.from(map.values()));
    setMembersLoaded(true);
  }, []);

  useEffect(() => { loadMembers(memberTeamIds); }, [memberTeamIds, loadMembers]);

  // 부장단 — 평소엔 버튼으로 접어두고, 누르면 목록을 불러와 담당자로 넣는다 (이미 들어간 부장단이 있으면 펼쳐서)
  const [board, setBoard] = useState<{ id: string; name: string; role: string }[] | null>(null);
  const [boardOpen, setBoardOpen] = useState(false);
  const loadBoard = useCallback(async () => {
    if (board) return board;
    const d = await fetch("/api/users?board=1").then((r) => (r.ok ? r.json() : { users: [] })).catch(() => ({ users: [] }));
    const list = (d.users ?? []) as { id: string; name: string; role: string }[];
    setBoard(list);
    return list;
  }, [board]);
  useEffect(() => {
    if (!task || task.assignees.length === 0) return;
    loadBoard().then((list) => { if (list.some((b) => assignees.has(b.id))) setBoardOpen(true); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 이 시간대에 개인일정이 겹치는 후보 — 담당자 배정 시 "가능/불가능" 표시
  // (열람 권한 있는 대상만 서버가 응답 — 팀장은 자기 팀원 전원 커버)
  const [busyMap, setBusyMap] = useState<Map<string, string>>(new Map()); // userId → "알바 09:00–13:00 외 1건"
  useEffect(() => {
    if (!startDate || !endDate || members.length === 0) { setBusyMap(new Map()); return; }
    const from = allDay ? new Date(`${startDate}T00:00:00`) : new Date(`${startDate}T${startTime || "00:00"}:00`);
    const to = allDay ? new Date(`${endDate}T23:59:59`) : new Date(`${startDate}T${endTime || "23:59"}:00`);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || to <= from) { setBusyMap(new Map()); return; }
    let alive = true;
    const ids = members.map((m) => m.id).join(",");
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/personal-events/busy?from=${from.toISOString()}&to=${to.toISOString()}&users=${ids}`);
        if (!res.ok || !alive) return;
        const data = await res.json();
        const map = new Map<string, string>();
        for (const [uid, evs] of Object.entries<any>(data.busy ?? {})) {
          if (!Array.isArray(evs) || evs.length === 0) continue;
          const e = evs[0];
          const when = e.allDay ? "하루종일" : `${toTime(e.startDate)}–${toTime(e.endDate)}`;
          map.set(uid, `${e.title} ${when}${evs.length > 1 ? ` 외 ${evs.length - 1}건` : ""}`);
        }
        if (alive) setBusyMap(map);
      } catch {}
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [startDate, endDate, startTime, endTime, allDay, members]);

  function toggleTeam(id: string) {
    setTeamIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }
  function toggleAssignee(id: string) {
    setAssignees((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id); else n.add(id);
      return n;
    });
  }

  const confirmDlg = useConfirm();
  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (teamIds.length === 0) { setErr("어느 과 일정인지 골라주세요."); return; }
    if (allDay && endDate < startDate) { setErr("종료일이 시작일보다 빠를 수 없어요."); return; }
    if (!allDay && endTime <= startTime) { setErr("종료 시각이 시작 시각보다 빨라요."); return; }
    setLoading(true);
    // 시간 지정 업무는 브라우저 로컬시각을 ISO(UTC)로 변환해 전송 → 서버 타임존과 무관하게 정확
    const when = allDay
      ? { startDate, endDate, allDay: true }
      : {
          startDate: new Date(`${startDate}T${startTime}`).toISOString(),
          endDate: new Date(`${startDate}T${endTime}`).toISOString(),
          allDay: false,
        };
    // 등록(create)일 땐 task가 없으므로 task.id에 접근하지 않는다.
    // (무조건 평가하면 새 업무 등록 시 undefined.id → 크래시 + "저장 중…" 무한로딩)
    const url = isEdit
      ? `/api/tasks/${task!.id}${task!.recurrenceId && seriesScope !== "this" ? `?scope=${seriesScope}` : ""}`
      : "/api/tasks";
    // 네트워크 오류·비정상(비-JSON) 응답에도 항상 로딩을 풀고 오류를 표시한다.
    // (try/catch가 없으면 500 응답의 res.json()이 throw돼 "저장 중…"에서 무한 정지)
    try {
      // 등록 점검(종일인데 제목에 시각·지난 날짜·비슷한 일정) — 서버가 되물으면 확인받고 다시 보낸다.
      // 비슷한 일정 목록을 이미 이 화면에서 보여 줬으면 중복 확인은 본 것으로
      let confirmCodes: string[] = !isEdit && similar.length > 0 ? ["dup"] : [];
      for (let attempt = 0; attempt < 3; attempt++) {
      const res = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(isEdit || confirmCodes.length === 0 ? {} : { confirm: confirmCodes }),
          title, teamIds, partnerTeamIds: partnerIds, categoryId: categoryId || null, assignees: Array.from(assignees),
          priority, location, description, ...when,
          ...(isMeetingLike(selCat?.name) || agenda.trim() ? { agenda } : {}),
          ...(showShoot ? { shoot: shootVal } : {}),
          resourceIds: repeat !== "none" ? [] : resourceIds,
          // 장비별 담당자 — 선택된 장비 + 현재 담당자로 지정된 사람만 전송
          resourceOwners: repeat !== "none" ? undefined : Object.fromEntries(
            Object.entries(resourceOwners).filter(([rid, uid]) => resourceIds.includes(rid) && assignees.has(uid))
          ),
          ...(isEdit ? {} : {
            allDepts: wide || undefined,
            pickedDepts: multi ? teamIds : undefined,
            repeat: encodeRepeat(repeat, everyN, everyUnit),
            repeatUntil: repeat !== "none" && repeat !== "dates" && repeatUntil ? repeatUntil : undefined,
            repeatDates: repeat === "dates" ? repeatDates.filter((x) => x > startDate) : undefined,
            certainty,
            pipelineOn: repeat === "none" ? pipelineOn : false, rsvpOn: repeat === "none" ? rsvpOn : false,
            rsvpAudience: canMulti && repeat === "none" && rsvpAudience !== "all" ? rsvpAudience : undefined, // 과장 일정 — 참석 확인을 꺼도 그 사람들만 봄
            availOn: repeat === "none" && availOn && (pipelineOn || shootCat) && assignees.size === 0,
            // 다른 과의 같은 일정과 연결 — 지금도 비슷한 일정 목록에 있을 때만 (제목·시간을 바꿨으면 자동으로 풀린다)
            linkTo: repeat === "none" && linkTo && similar.some((x) => x.id === linkTo.id) ? linkTo.id : undefined,
          }),
        }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (res.status === 409 && data.code === "confirm" && Array.isArray(data.issues)) {
        const ok = await confirmDlg({ title: "등록 전에 확인해 주세요", message: data.error, confirmText: "그래도 등록", cancelText: "고치기" });
        if (!ok) return;
        confirmCodes = Array.from(new Set([...confirmCodes, ...data.issues.map((x: any) => x.code)]));
        continue;
      }
      if (!res.ok) { setErr(data.error ?? (isEdit ? "수정에 실패했습니다." : "등록에 실패했습니다.")); return; }
      onSaved();
      return;
      }
    } catch {
      setErr("네트워크 오류로 저장하지 못했어요. 잠시 후 다시 시도해주세요.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-overlay">
      <div className="modal tf-modal" data-tip="task-form" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{isEdit ? "일정 수정" : "일정 추가"}</h2>
        <form onSubmit={onSubmit}>
          {/* 확정도 — 미정·제안은 점선, 알림 없음. 확정으로 바꾸면 그때 알림 */}
          <div className="cert-pick" role="radiogroup" aria-label="확정도" data-tip="form-certainty">
            {([["confirmed", "📌 확정"], ["tentative", "❔ 미정"], ...(canPropose ? [["proposed", "💭 제안"]] : [])] as [typeof certainty, string][]).map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={certainty === k} className={`chip chip-btn${certainty === k ? " sel" : ""}`} onClick={() => setCertainty(k)}>{l}</button>
            ))}
            {certainty !== "confirmed" && <span className="cert-hint">{certainty === "proposed" ? "부장단·과장만 보여요. " : ""}점선으로 보이고 알림이 가지 않아요 — 확정하면 그때 알려요.</span>}
          </div>
          <div className="field">
            <label>제목</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 정기 회의, 행사 준비" required />
            {!isEdit && similar.length > 0 && (
              <div className="dup-warn">
                <p className="dup-warn-head">⚠️ 비슷한 일정이 이미 있어요 — 중복 등록이 아닌지 확인하세요</p>
                {similar.map((s) => {
                  const d1 = new Date(s.startDate), d2 = new Date(s.endDate);
                  const md = (d: Date) => (s.allDay ? `${d.getUTCMonth() + 1}/${d.getUTCDate()}` : `${d.getMonth() + 1}/${d.getDate()}`);
                  const range = md(d1) === md(d2) ? md(d1) : `${md(d1)}~${md(d2)}`;
                  return (
                    <div className="dup-row" key={s.id}>
                      <div className="dup-info">
                        <b>{s.title}</b>
                        <span className="dup-meta">{range}{s.teams?.length ? ` · ${s.teams.map((t) => t.name).join("·")}` : ""}</span>
                      </div>
                      {s.mine ? (
                        <span className="dup-mine">우리 과 일정</span>
                      ) : linkTo?.id === s.id ? (
                        <button type="button" className="btn btn-primary btn-xs" onClick={() => setLinkTo(null)}>✓ 연결됨</button>
                      ) : (
                        <button type="button" className="btn btn-line btn-xs" onClick={() => setLinkTo(s)}>같은 일정으로 연결</button>
                      )}
                    </div>
                  );
                })}
                <p className="dup-hint">같은 일정이면 <b>같은 일정으로 연결</b>을 누르고 등록하세요 — 우리 과 일정은 분류·담당자를 우리 과대로 따로 만들고, 부장단 달력에는 하나로 묶여 보여요. 다른 일정이면 그대로 등록하면 돼요.</p>
              </div>
            )}
          </div>

          {teams.length > 1 && (
            <div className="field">
              <label>과</label>
              <div className="tf-chips" role={canMulti ? "group" : "radiogroup"} aria-label="과">
                {!isEdit && teams.length > 2 && (
                  <button type="button" role="radio" aria-checked={allDepts} className={`chip chip-btn${allDepts ? " sel" : ""}`}
                    onClick={() => { setAllDepts(true); setTeamIds([pickMyTeam(teams, myTid, false) || teams[0].id]); setPartnerIds([]); setAssignees(new Set()); setResourceIds([]); }}>
                    🏢 전체 과
                  </button>
                )}
                {(isEdit ? teams.filter((t) => teamIds.includes(t.id)) : teams).map((t) => (
                  <button
                    type="button" key={t.id} disabled={isEdit}
                    {...(canMulti ? { "aria-pressed": !allDepts && teamIds.includes(t.id) } : { role: "radio", "aria-checked": !allDepts && teamIds.includes(t.id) })}
                    className={`chip chip-btn${!allDepts && teamIds.includes(t.id) ? " sel" : ""}`}
                    onClick={() => {
                      // 부장단·관리자: 눌러서 더하고 빼기 (전체 과에서 누르면 그 과 하나부터)
                      const next = !canMulti || allDepts || !teamTouched ? [t.id] : teamIds.includes(t.id) ? teamIds.filter((x) => x !== t.id) : [...teamIds, t.id];
                      setTeamTouched(true); setAllDepts(false); setTeamIds(next); setPartnerIds([]); setAssignees(new Set()); setResourceIds([]);
                    }}
                  >
                    <span className="dot" style={{ background: t.color }} />{t.name}
                  </button>
                ))}
              </div>
              {allDepts && <p className="pe-hint">모든 과 달력에 이 일정 하나가 올라가요(부장단 달력엔 하나로). 참석 확인을 켜면 과원 전체에게 묻고, 응답은 과마다 따로 모여요.</p>}
              {multi && <p className="pe-hint">고른 {teamIds.length}개 과 달력에 이 일정 하나가 올라가요(부장단 달력엔 하나로). 참석 확인을 켜면 고른 과 과원에게 묻고, 응답은 과마다 따로 모여요. 과장·부과장은 고치지 못하고 자기 과 참석 확인만 관리해요.</p>}
              {canMulti && !wide && <p className="pe-hint">과를 더 누르면 여러 과에 일정 하나로 올라가요.</p>}
            </div>
          )}

          {formCats.length > 0 && (() => {
            const chip = (c: CategoryInfo) => (
              <button
                type="button" role="radio" key={c.id} aria-checked={categoryId === c.id}
                className={`chip chip-btn${categoryId === c.id ? " sel" : ""}`}
                onClick={() => setCategoryId(c.id)}
              >
                <span className="dot" style={{ background: c.color }} />{c.name}
              </button>
            );
            const none = <button type="button" role="radio" aria-checked={categoryId === ""} className={`chip chip-btn${categoryId === "" ? " sel" : ""}`} onClick={() => setCategoryId("")}>없음</button>;
            // 분류가 적으면 한 줄로. 많으면(전체 과·여러 과) 공통·주관 과는 펼치고, 다른 과 분류는 과별로 접어 둔다
            if (formCats.length <= 12) {
              return (
                <div className="field" data-tip="form-category">
                  <label>분류</label>
                  <div className="tf-chips" role="radiogroup" aria-label="분류">{none}{formCats.map(chip)}</div>
                </div>
              );
            }
            const order = [null, ...teamIds, ...Array.from(new Set(formCats.map((c) => c.teamId ?? null))).filter((x) => x && !teamIds.includes(x))] as (string | null)[];
            const groups = order.map((g) => ({ key: g ?? "common", name: g ? deptName(g) || "기타" : "공통", color: g ? depts.find((d) => d.id === g)?.color ?? teams.find((t) => t.id === g)?.color : undefined, cats: formCats.filter((c) => (c.teamId ?? null) === g) })).filter((g) => g.cats.length > 0);
            const isOpen = (g: { key: string; cats: CategoryInfo[] }) => g.key === "common" || g.key === teamIds[0] || openCatGroups.has(g.key) || g.cats.some((c) => c.id === categoryId);
            const closed = groups.filter((g) => !isOpen(g));
            return (
              <div className="field" data-tip="form-category">
                <label>분류</label>
                <div className="cat-groups" role="radiogroup" aria-label="분류">
                  <div className="tf-chips">{none}</div>
                  {groups.filter(isOpen).map((g) => (
                    <div key={g.key} className="cat-group">
                      <div className="cat-group-h">
                        {g.color && <span className="dot" style={{ background: g.color }} />}{g.name}<em>{g.cats.length}</em>
                        {openCatGroups.has(g.key) && !g.cats.some((c) => c.id === categoryId) && (
                          <button type="button" className="cat-group-fold" onClick={() => setOpenCatGroups((p) => { const n = new Set(p); n.delete(g.key); return n; })}>접기</button>
                        )}
                      </div>
                      <div className="tf-chips">{g.cats.map(chip)}</div>
                    </div>
                  ))}
                  {closed.length > 0 && (
                    <div className="cat-more">
                      <span className="cat-more-h">다른 과 분류</span>
                      {closed.map((g) => (
                        <button type="button" key={g.key} className="cat-more-btn" aria-expanded={false} onClick={() => setOpenCatGroups((p) => new Set(p).add(g.key))}>
                          {g.color && <span className="dot" style={{ background: g.color }} />}{g.name} <em>{g.cats.length}</em> ▾
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          <div className="tf-when">
            <div className="switch-row">
              <span style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-soft)" }}>하루 종일</span>
              <button
                type="button"
                role="switch"
                aria-checked={allDay}
                aria-label="하루 종일"
                className={`toggle${allDay ? " on" : ""}`}
                onClick={() => setAllDay(!allDay)}
              >
                <span className="toggle-knob" />
              </button>
            </div>

            {allDay ? (
              <div className="form-grid-2">
                <div className="field">
                  <label>시작일</label>
                  <DateField value={startDate} onChange={(v) => changeStartDate(v)} />
                </div>
                <div className="field">
                  <label>종료일</label>
                  <DateField value={endDate} min={startDate} onChange={(v) => setEndDate(v)} />
                </div>
              </div>
            ) : (
              <>
                <div className="field">
                  <label>날짜</label>
                  <DateField value={startDate} onChange={(v) => changeStartDate(v)} />
                </div>
                <div className="form-grid-2">
                  <div className="field">
                    <label>시작 시각</label>
                    <TimeField value={startTime} onChange={(v) => changeStartTime(v)} />
                  </div>
                  <div className="field">
                    <label>종료 시각</label>
                    <TimeField value={endTime} onChange={(v) => setEndTime(v)} />
                  </div>
                </div>
              </>
            )}

            <div className="tf-quick">
              {quickDays.map((q) => (
                <button
                  type="button" key={q.label}
                  className={`chip chip-btn${startDate === q.day ? " sel" : ""}`}
                  onClick={() => changeStartDate(q.day)}
                >{q.label}</button>
              ))}
              {!allDay && <span className="tf-sep" aria-hidden />}
              {!allDay && [1, 2, 3, 4].map((h) => (
                <button
                  type="button" key={h}
                  className={`chip chip-btn${durationMin === h * 60 ? " sel" : ""}`}
                  onClick={() => setDuration(h)}
                >{h}시간</button>
              ))}
            </div>
          </div>

          {isEdit && task?.recurrenceId && (
            <div className="field">
              <label>반복 일정 — 수정 범위</label>
              <div className="seg" role="tablist" aria-label="수정 범위">
                <button type="button" className={seriesScope === "this" ? "on" : ""} onClick={() => setSeriesScope("this")}>이 회차만</button>
                <button type="button" className={seriesScope === "following" ? "on" : ""} onClick={() => setSeriesScope("following")}>이후 전체</button>
                <button type="button" className={seriesScope === "all" ? "on" : ""} onClick={() => setSeriesScope("all")}>전체</button>
              </div>
              {seriesScope !== "this" && (
                <p className="muted-note" style={{ marginTop: 6 }}>
                  제목·담당자·시각 등 바꾼 값이 {seriesScope === "following" ? "이 회차와 이후 회차" : "모든 회차"}에 함께 적용돼요. (각 회차의 날짜는 유지, 시각만 같은 폭으로 이동)
                </p>
              )}
            </div>
          )}


          {/* 스위치 줄 — 글자를 눌러도 켜고 끈다. 참석 확인은 촬영 진행을 안 쓰는 과·전체 과 일정에도 보인다 */}
          {!isEdit && repeat === "none" && (
            <div className="field">
              {pipelineAllowed && !wide && (
              <div className="switch-row switch-click" onClick={() => { setPipelineTouched(true); setPipelineOn(!pipelineOn); }}>
                <span style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-soft)" }}>
                  촬영 진행 관리 <em style={{ fontStyle: "normal", fontWeight: 500, color: "var(--ink-faint)", fontSize: 13.5 }}>{stepsText(curTeam?.steps)}</em>
                </span>
                <button
                  type="button" role="switch" aria-checked={pipelineOn} aria-label="촬영 진행 관리"
                  className={`toggle${pipelineOn ? " on" : ""}`}
                >
                  <span className="toggle-knob" />
                </button>
              </div>
              )}
              <div className="switch-row switch-click" style={pipelineAllowed && !wide ? { marginTop: 10 } : undefined} onClick={() => { setRsvpTouched(true); setRsvpOn(!rsvpOn); }}>
                <span style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-soft)" }}>
                  참석 확인 받기 <em style={{ fontStyle: "normal", fontWeight: 500, color: "var(--ink-faint)", fontSize: 13.5 }}>{canMulti && rsvpAudience !== "all" ? `부장단과 ${rsvpAudience === "heads" ? "과장" : "과장·부과장"}에게만 참석·불참 묻기 (끄면 안내 알림만)` : allDepts ? "모든 과 과원에게 참석·불참 묻기 (과별로 모아 봐요)" : multi ? "고른 과 과원에게 참석·불참 묻기 (과별로 모아 봐요)" : "과원 전체에게 참석·불참 묻기"}</em>
                </span>
                <button
                  type="button" role="switch" aria-checked={rsvpOn} aria-label="참석 확인 받기"
                  className={`toggle${rsvpOn ? " on" : ""}`}
                >
                  <span className="toggle-knob" />
                </button>
              </div>
              {/* 부장단·관리자 — 보는 사람: 과원 전체 / 부장단+과장만 / 부장단+과장·부과장 (참석 확인과 따로) */}
              {canMulti && (
                <div className="rsvp-aud">
                  <span className="rsvp-aud-k">보는 사람</span>
                  <div className="seg seg-fill">
                    {([["all", "과원 전체"], ["heads", "부장단+과장"], ["leads", "과장·부과장까지"]] as const).map(([k, l]) => (
                      <button type="button" key={k} className={rsvpAudience === k ? "on" : ""} onClick={() => setRsvpAudience(k)}>{l}</button>
                    ))}
                  </div>
                  {rsvpAudience !== "all" && (
                    <p className="pe-hint">
                      부장단 일정으로 올라가고, 부장단과 {wide ? "고른 과" : "모든 과"} {rsvpAudience === "heads" ? "과장" : "과장·부과장"}만 달력에서 봐요. 과원 달력엔 안 보여요.
                      {rsvpOn ? " 그 사람들에게 참석을 묻고, 응답은 과별로 모여요." : " 참석 확인 없이 안내 알림만 가요. (참석 확인은 등록할 때만 켤 수 있어요)"}
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
          {/* 촬영 가능 여부 묻기 — 촬영인데 담당자를 아직 안 골랐을 때만 */}
          {!isEdit && repeat === "none" && (pipelineOn || shootCat) && assignees.size === 0 && (
            <div className="field avail-ask">
              <div className="switch-row switch-click" onClick={() => setAvailOn(!availOn)}>
                <span style={{ fontSize: 15, fontWeight: 700, color: "var(--ink-soft)" }}>
                  📸 촬영 가능 여부 묻기 <em style={{ fontStyle: "normal", fontWeight: 500, color: "var(--ink-faint)", fontSize: 13.5 }}>담당자 없이 올리면 과원에게 가능·불가를 물어요 (공동 촬영은 우리 과에만 먼저)</em>
                </span>
                <button
                  type="button" role="switch" aria-checked={availOn} aria-label="촬영 가능 여부 묻기"
                  className={`toggle${availOn ? " on" : ""}`}
                >
                  <span className="toggle-knob" />
                </button>
              </div>
            </div>
          )}

          {!membersLoaded && (
            <div className="field" data-tip="form-assignees">
              <label>담당자</label>
              <div className="tf-loading">불러오는 중…</div>
            </div>
          )}
          {partnerOpts.length > 0 && !wide && (partnerOpen || partnerIds.length > 0 ? (
            <div className="field">
              <label>같이 하는 과 <em className="tf-label-sub">고른 과 달력에도 함께 보이고, 그 과 사람도 담당자로 넣을 수 있어요</em></label>
              <div className="tf-chips" role="group" aria-label="같이 하는 과">
                {partnerOpts.map((p) => {
                  const on = partnerIds.includes(p.id);
                  return (
                    <button type="button" key={p.id} aria-pressed={on} className={`chip chip-btn${on ? " sel" : ""}`}
                      onClick={() => setPartnerIds((prev) => (on ? prev.filter((x) => x !== p.id) : [...prev, p.id]))}>
                      <span className="dot" style={{ background: p.color }} />{p.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <button type="button" className="equip-toggle tf-partner-open" onClick={() => setPartnerOpen(true)}>
              🤝 다른 과와 같이 하기 ▾
            </button>
          ))}

          {membersLoaded && members.length > 0 && (
            <div className="field" data-tip="form-assignees">
              <label>담당자</label>
              {memberTeamIds.length > 1 ? (
                <div className="tf-member-groups">
                  {memberTeamIds.map((tid) => {
                    const list = members.filter((m) => m.teamId === tid);
                    if (list.length === 0) return null;
                    return (
                      <div className="tf-member-group" key={tid}>
                        <span className="tf-member-dept">{deptName(tid)}</span>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          {list.map((m) => {
                            const away = absMap.has(m.id), busy = busyMap.has(m.id);
                            const tip = [away ? `부재: ${absMap.get(m.id)}` : null, busy ? `개인일정: ${busyMap.get(m.id)}` : null].filter(Boolean).join(" · ");
                            return (
                              <button type="button" key={m.id}
                                className={`chip chip-btn${assignees.has(m.id) ? " sel" : ""}${away ? " away" : ""}${busy ? " busy" : ""}`}
                                title={tip || undefined} onClick={() => toggleAssignee(m.id)}>
                                {m.name}{away && <span aria-hidden> 🏖</span>}{busy && <span aria-hidden> 🗓</span>}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginTop: memberTeamIds.length > 1 ? 8 : 0 }}>
                {(memberTeamIds.length > 1 ? [] : members).map((m) => {
                  const away = absMap.has(m.id), busy = busyMap.has(m.id);
                  const tip = [away ? `부재: ${absMap.get(m.id)}` : null, busy ? `개인일정: ${busyMap.get(m.id)}` : null].filter(Boolean).join(" · ");
                  return (
                    <button
                      type="button" key={m.id}
                      className={`chip chip-btn${assignees.has(m.id) ? " sel" : ""}${away ? " away" : ""}${busy ? " busy" : ""}`}
                      title={tip || undefined}
                      onClick={() => toggleAssignee(m.id)}
                    >
                      {m.name}{away && <span aria-hidden> 🏖</span>}{busy && <span aria-hidden> 🗓</span>}
                    </button>
                  );
                })}
                {/* 부장단 — 버튼을 눌러야 목록이 나온다 */}
                <button type="button" className={`chip chip-btn tf-board-btn${boardOpen ? " sel" : ""}`} aria-expanded={boardOpen}
                  onClick={async () => { if (!boardOpen) await loadBoard(); setBoardOpen(!boardOpen); }}>
                  {boardOpen ? "부장단 접기 ▴" : `+ 부장단${board && board.some((b) => assignees.has(b.id)) ? ` (${board.filter((b) => assignees.has(b.id)).length})` : ""}`}
                </button>
              </div>
              {boardOpen && (
                <div className="tf-board">
                  <span className="tf-board-label">부장단</span>
                  {board === null ? <span className="tf-loading">불러오는 중…</span>
                    : board.length === 0 ? <span className="tf-board-empty">등록된 부장단이 없어요</span>
                    : board.map((b) => (
                      <button type="button" key={b.id} className={`chip chip-btn${assignees.has(b.id) ? " sel" : ""}`} onClick={() => toggleAssignee(b.id)}>
                        {b.name} <em className="tf-board-role">{BOARD_LABEL[b.role] ?? ""}</em>
                      </button>
                    ))}
                </div>
              )}
              {(() => {
                const away = members.filter((m) => assignees.has(m.id) && absMap.has(m.id));
                if (away.length === 0) return null;
                return (
                  <p className="abs-warn">
                    ⚠ 이 기간에 부재인 담당자가 있어요 — {away.map((m) => `${m.name}(${absMap.get(m.id)})`).join(", ")}
                  </p>
                );
              })()}
              {(() => {
                const busy = members.filter((m) => assignees.has(m.id) && busyMap.has(m.id));
                if (busy.length === 0) return null;
                return (
                  <p className="busy-warn">
                    🗓 이 시간에 개인일정이 있는 담당자가 있어요 — {busy.map((m) => `${m.name}(${busyMap.get(m.id)})`).join(", ")}
                  </p>
                );
              })()}
            </div>
          )}

          {!resLoaded && (
            <div className="field">
              <label>대여 장비 (선택)</label>
              <div className="tf-loading tall">장비 목록 불러오는 중…</div>
            </div>
          )}
          {allResources.length > 0 && (
            <div className="field">
              <label>대여 장비 (선택) · 선택하면 이 시간에 자원 예약이 함께 잡혀요</label>
              {repeat !== "none" ? (
                <p className="equip-hint">반복 일정에는 장비 예약을 함께 설정할 수 없어요.</p>
              ) : (
                <div className="equip-box">
                  {selectedResources.length > 0 && (() => {
                    // 장비별 담당자 후보 = 이 일정의 담당자로 지정된 사람들
                    // (과 사람 + [+ 부장단]으로 넣은 부장단 — 부장단은 과 사람 목록에 없어 빠지던 것)
                    const ownerOpts = [
                      ...members.filter((mem) => assignees.has(mem.id)),
                      ...(board ?? []).filter((b) => assignees.has(b.id) && !members.some((mem) => mem.id === b.id)),
                    ];
                    // 고른 장비를 세트별로 묶는다 — 세트 구성 장비가 모두 선택된 세트 순서대로, 나머지는 '개별 장비'
                    // (촬영자가 둘이면 세트마다 담당자를 따로 정하기 위해. 예전엔 일괄 지정이 모든 장비를 바꿨다)
                    const grouped = new Set<string>();
                    const groups: { key: string; label: string; items: typeof selectedResources }[] = [];
                    for (const st of equipSets) {
                      const ids = setResourceIdsOf(st).filter((id) => !grouped.has(id));
                      if (ids.length === 0 || !ids.every((id) => resourceIds.includes(id))) continue;
                      ids.forEach((id) => grouped.add(id));
                      groups.push({ key: st.id, label: `📦 ${st.name}`, items: selectedResources.filter((r) => ids.includes(r.id)) });
                    }
                    const loose = selectedResources.filter((r) => !grouped.has(r.id));
                    if (loose.length) groups.push({ key: "_loose", label: groups.length ? "개별 장비" : "", items: loose });
                    const setOwnerOf = (items: typeof selectedResources, v: string) =>
                      setResourceOwners((prev) => {
                        const next = { ...prev };
                        for (const r of items) {
                          if (v) next[r.id] = v;
                          else delete next[r.id];
                        }
                        return next;
                      });
                    const ownerSel = (r: (typeof selectedResources)[number]) => (
                      <select
                        className="equip-owner"
                        value={resourceOwners[r.id] ?? ""}
                        onChange={(e) => setOwnerOf([r], e.target.value)}
                        aria-label={`${r.name} 담당자`}
                      >
                        <option value="">등록자</option>
                        {ownerOpts.map((mem) => <option key={mem.id} value={mem.id}>{mem.name}</option>)}
                      </select>
                    );
                    return (
                      <div className="equip-selected">
                        {groups.map((g) => {
                          // 묶음 담당자 — 묶음 안 장비가 모두 같은 사람이면 그 사람, 섞였으면 '따로'
                          const owners = new Set(g.items.map((r) => resourceOwners[r.id] ?? ""));
                          const groupVal = owners.size === 1 ? Array.from(owners)[0] : "__mixed";
                          return (
                            <div className="equip-ogroup" key={g.key}>
                              {(g.label || (ownerOpts.length > 0 && g.items.length > 1)) && (
                                <div className="equip-ogroup-head">
                                  {g.label && <b>{g.label}</b>}
                                  {ownerOpts.length > 0 && g.items.length > 1 && (
                                    <select
                                      className="equip-owner"
                                      value={groupVal}
                                      onChange={(e) => { if (e.target.value !== "__mixed") setOwnerOf(g.items, e.target.value); }}
                                      aria-label={`${g.label || "장비"} 담당자 한 번에`}
                                    >
                                      {groupVal === "__mixed" && <option value="__mixed">담당자 섞임</option>}
                                      <option value="">{g.label ? "이 세트 전부 등록자" : "전부 등록자"}</option>
                                      {ownerOpts.map((mem) => <option key={mem.id} value={mem.id}>{g.label ? `이 세트 전부 ${mem.name}` : `전부 ${mem.name}`}</option>)}
                                    </select>
                                  )}
                                </div>
                              )}
                              <div className="equip-sel-grid">
                                {g.items.map((r) => (
                                  <div className="equip-sel-row" key={r.id}>
                                    <button type="button" className="equip-tag" onClick={() => toggleResource(r.id)} title={r.name}>
                                      <span className="equip-tag-nm">{r.name}{needsApproval(r) ? " (승인 필요)" : ""}</span> <span aria-hidden>✕</span>
                                    </button>
                                    {ownerOpts.length > 0 && ownerSel(r)}
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                        {ownerOpts.length > 0 && (
                          <p className="equip-hint" style={{ padding: "6px 2px 0" }}>
                            장비마다 담당자를 정하면 그 사람 이름으로 예약돼요 (반납 책임)
                          </p>
                        )}
                      </div>
                    );
                  })()}
                  {equipSets.length > 0 && (
                    <div className="set-chips" aria-label="장비 세트">
                      <span className="set-chips-label">세트</span>
                      {equipSets.map((st) => {
                        const ids = setResourceIdsOf(st);
                        const on = ids.length > 0 && ids.every((id) => resourceIds.includes(id));
                        return (
                          <button type="button" key={st.id} className={`set-chip${on ? " on" : ""}`} disabled={ids.length === 0}
                            title={`${st.resources.map((r) => r.name).join(", ")}${ids.length < st.resources.length ? " (일부는 수리·고장 중이라 빠져요)" : ""}`}
                            onClick={() => toggleSet(st)}>
                            📦 {st.name} <span>{ids.length}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                  {equipSets.length > 0 && (
                    <button type="button" className="equip-toggle" aria-expanded={equipOpen} onClick={() => setEquipOpen((v) => !v)}>
                      {equipOpen ? "장비 목록 접기 ▲" : "장비 하나씩 고르기 ▼"}
                    </button>
                  )}
                  {(equipOpen || equipSets.length === 0) && (<>
                  <div className="equip-search">
                    <Icon name="search" size={15} />
                    <input
                      value={equipQuery}
                      onChange={(e) => setEquipQuery(e.target.value)}
                      placeholder="장비 이름 검색"
                      aria-label="장비 검색"
                    />
                    {equipQuery && (
                      <button type="button" className="equip-clear" onClick={() => setEquipQuery("")} aria-label="검색 지우기">✕</button>
                    )}
                  </div>
                  {equipTabs.length > 1 && (
                    <div className="equip-tabs" role="tablist" aria-label="장비 분류">
                      <button
                        type="button" role="tab" aria-selected={equipTab === ""}
                        className={`equip-tab${equipTab === "" ? " on" : ""}`}
                        onClick={() => setEquipTab("")}
                      >
                        전체
                      </button>
                      {equipTabs.map((t) => (
                        <button
                          type="button" role="tab" key={t.id} aria-selected={equipTab === t.id}
                          className={`equip-tab${equipTab === t.id ? " on" : ""}`}
                          onClick={() => setEquipTab(t.id)}
                        >
                          <span className="dot" style={{ background: t.color }} />
                          {t.name}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="equip-list">
                    {equipGroups.length === 0 && <p className="equip-hint" style={{ padding: "14px 12px" }}>{equipQuery.trim() ? `“${equipQuery}” 검색 결과가 없어요.` : "우리 과·공용 장비가 없어요."}</p>}
                    {equipGroups.map((g) => (
                      <div key={g.name}>
                        <div className="equip-group">
                          <span className="dot" style={{ background: g.color }} />
                          {g.name}
                          <span className="equip-group-n">{g.items.length}</span>
                        </div>
                        {g.items.map((r) => {
                          const on = resourceIds.includes(r.id);
                          const bad = r.status && r.status !== "available";
                          const busyBy = !bad ? equipBusy.get(r.id) : undefined;
                          const blocked = !on && (bad || !!busyBy); // 이미 선택한 건 해제 가능하게
                          return (
                            <button
                              type="button" key={r.id}
                              className={`equip-row${on ? " on" : ""}${blocked ? " blocked" : ""}`}
                              onClick={() => { if (!blocked) toggleResource(r.id); }}
                              disabled={blocked}
                              title={bad ? (r.status === "broken" ? "고장" : "수리·점검 중") : busyBy ? `${busyBy} 예약 중` : undefined}
                            >
                              <span className="equip-check" aria-hidden>
                                {on && <Icon name="check" size={12} strokeWidth={3} />}
                              </span>
                              {r.name}
                              {needsApproval(r) && <b className="equip-row-off off-req" title="고르면 그 과 과장에게 대여 요청이 가요">{r.ownerTeam?.name ?? "협력 과"} · 승인 필요</b>}
                              {bad && <b className="equip-row-off off-bad">{r.status === "broken" ? "고장" : "수리중"}</b>}
                              {!bad && busyBy && <b className="equip-row-off off-busy">{busyBy} 예약중</b>}
                            </button>
                          );
                        })}
                      </div>
                    ))}
                  </div>
                  {otherEquipCount > 0 && !equipQuery.trim() && (
                    <button type="button" className="equip-toggle" aria-expanded={otherEquipOpen}
                      onClick={() => { setOtherEquipOpen((v) => !v); setEquipTab(""); }}>
                      {otherEquipOpen ? "다른 과 장비 접기 ▲" : `다른 과 장비도 보기 (${otherEquipCount}개 · 그 과 과장 승인 필요) ▼`}
                    </button>
                  )}
                  </>)}
                </div>
              )}
            </div>
          )}

          <div className="field">
            <label>장소 (선택)</label>
            <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="예: 6층 대성전" />
          </div>
          {showShoot && <ShootFields value={shootVal} onChange={setShootRec} />}
          {isMeetingLike(selCat?.name) && (
            <div className="field">
              <label>📋 회의 안건 (선택)</label>
              <textarea value={agenda} onChange={(e) => setAgenda(e.target.value)} rows={3} maxLength={2000}
                placeholder={"한 줄에 하나씩\n예) 연말 행사 역할 분담\n예) 1월 일정 정리"} />
              <p className="pe-hint">참석 확인·담당자 알림에 같이 가고, 회의록 &lsquo;안건&rsquo; 칸에 미리 채워져요.</p>
            </div>
          )}
          <div className="field">
            <label>상세 내용 (선택)</label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>

          {/* 추가 옵션 — 자주 안 쓰는 반복·우선순위는 접어둠 */}
          <button type="button" className="tf-more" data-tip="form-more" aria-expanded={moreOpen} onClick={() => setMoreOpen((v) => !v)}>
            <span>추가 옵션</span>
            <span className="tf-more-sum">
              {!isEdit && `${repeatLabel(encodeRepeat(repeat, everyN, everyUnit))} · `}우선순위 {PRIORITY_LABEL[priority] ?? "보통"}
            </span>
            <span aria-hidden>{moreOpen ? "▲" : "▼"}</span>
          </button>
          {moreOpen && (
            <div className="tf-more-body">
              <div className="field">
                <label>우선순위</label>
                <div className="seg tf-seg" role="radiogroup" aria-label="우선순위">
                  {(["low", "normal", "high", "urgent"] as const).map((p) => (
                    <button key={p} type="button" role="radio" aria-checked={priority === p}
                      className={`${priority === p ? "on" : ""}${p === "urgent" ? " urgent" : ""}`}
                      onClick={() => setPriority(p)}>{PRIORITY_LABEL[p]}</button>
                  ))}
                </div>
              </div>
              {!isEdit && (
                <>
                  <div className="form-grid-2">
                    <div className="field">
                      <label>반복</label>
                      <select value={repeat} onChange={(e) => setRepeat(e.target.value as RepeatMode)}>
                        {Object.entries(REPEAT_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                      </select>
                      {repeat === "every" && <RepeatEvery n={everyN} unit={everyUnit} onN={setEveryN} onUnit={setEveryUnit} />}
                    </div>
                    {repeat !== "none" && repeat !== "dates" && (
                      <div className="field">
                        <label>반복 종료일 (기본 3개월)</label>
                        <DateField value={repeatUntil} min={startDate} onChange={(v) => setRepeatUntil(v)} clearable placeholder="종료일 (기본 3개월)" />
                      </div>
                    )}
                  </div>
                  {repeat === "dates" && (
                    <div className="field"><RepeatDates base={startDate} dates={repeatDates} onChange={setRepeatDates} /></div>
                  )}
                </>
              )}
            </div>
          )}

          {err && <p className="err-msg">{err}</p>}
          {/* 등록하면 어디에 올라가고 누구에게 알림이 가는지 — 누르기 전에 한 줄로 */}
          {!isEdit && teamIds.length > 0 && (
            <p className="tf-tell">
              <b>{allDepts ? "🏢 모든 과 달력" : multi ? `🏢 ${teamIds.length}개 과 달력` : `📅 ${curTeam?.name ?? "우리 과"} 달력`}</b>에 올라가요 ·{" "}
              {certainty !== "confirmed" ? "미정·제안이라 알림은 확정할 때 가요"
                : assignees.size > 0 ? `담당 ${assignees.size}명에게 알림이 가요`
                : wide ? "각 과 과장·부과장에게 알림이 가요"
                : rsvpOn ? "과원에게 참석 확인을 물어요"
                : "과원 모두에게 ‘새 일정’ 알림이 가요"}
              {repeat !== "none" ? " · 반복 일정은 첫 회 기준으로 한 번만" : ""}
            </p>
          )}
          <div className="modal-actions tf-actions">
            <span className="tf-summary">
              {(() => {
                const md = (s: string) => { const d = new Date(`${s}T00:00`); return `${d.getMonth() + 1}/${d.getDate()}(${WEEKDAYS_KO[d.getDay()]})`; };
                const when = allDay
                  ? (startDate === endDate ? md(startDate) : `${md(startDate)}~${md(endDate)}`)
                  : `${md(startDate)} ${startTime}–${endTime}`;
                const extra = [assignees.size ? `담당 ${assignees.size}명` : "", resourceIds.length && repeat === "none" ? `장비 ${resourceIds.length}개` : ""].filter(Boolean).join(" · ");
                return startDate ? <>{when}{extra && <em> · {extra}</em>}</> : null;
              })()}
            </span>
            <button className="btn btn-primary tf-submit" disabled={loading}>
              {loading ? "저장 중…" : isEdit ? "저장" : "등록"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ── 업무 상세 모달 ── */
function TaskDetailModal({
  task, teams, onClose, onChanged, onEdit, onOpenLinked,
}: {
  task: TaskItem; teams: TeamInfo[]; onClose: () => void; onChanged: () => void; onEdit: (t: TaskItem) => void; onOpenLinked?: (id: string) => void;
}) {
  const { data: session } = useSession();
  // 이 일정 과가 촬영 진행 기능을 쓰는가 (과 정보가 없으면 켠 것으로) — 공동 일정이면 보는 사람 과 먼저
  const myTid = (session?.user as any)?.teamId as string | undefined;
  const taskTeam = teams.find((tm) => tm.id === myTid && task.teams.some((x) => x.id === tm.id)) ?? teams.find((tm) => task.teams.some((x) => x.id === tm.id));
  const pipelineAllowed = taskTeam ? taskTeam.pipeline !== false : true;
  const user = session?.user;
  const confirm = useConfirm();
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [comments, setComments] = useState<{ id: string; author: { id: string; name: string } | null; content: string; createdAt: string }[]>([]);
  const [commentText, setCommentText] = useState("");
  const [commentBusy, setCommentBusy] = useState(false);
  const [equipOpen, setEquipOpen] = useState(false); // 대여 장비 목록 펼침
  const [mergeOpen, setMergeOpen] = useState(false); // 같은 일정 합치기
  const [program, setProgram] = useState<ProgramRow[]>(task.program ?? []); // 식순 (촬영 등)
  // 목록 클릭 진입은 program이 없는 payload라 하이드레이트 전엔 식순 영역 판단 보류(잘못된 '추가' 표시·덮어쓰기 방지)
  const [progHydrated, setProgHydrated] = useState(task.program !== undefined);
  const [progEdit, setProgEdit] = useState(false); // 식순 편집 모달
  const [progFull, setProgFull] = useState(false); // 식순 전체보기(큐시트)
  // 과별 촬영 진행 (상세 조회 후) — 공동 일정이면 과마다 따로
  const [pipes, setPipes] = useState<{ teamId: string; teamName: string; keys: StepKey[]; state: PipelineState | null }[] | null>(null);
  // 우리 과 촬영으로 가져오기 (부장단 전체 과·여러 과 일정) / 가져온 일정의 원래 부장단 일정 — 상세 조회 후
  const [adopt, setAdopt] = useState<{ copyId: string | null; shoot?: boolean } | null>(null);
  const [parent, setParent] = useState<{ id: string; title: string; startDate: string; endDate: string; allDay: boolean; location: string; rsvpOn: boolean; differs: boolean } | null>(null);
  const [adoptBusy, setAdoptBusy] = useState(false);

  // 식순 저장 — 낙관적 반영 후 PATCH. 식순만 바꾸므로 다른 로직(알림·예약·시리즈)은 타지 않는다.
  const persistProgram = useCallback(async (rows: ProgramRow[]) => {
    setProgram(rows);
    await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ program: rows.map((p) => ({ id: p.id, time: p.time, title: p.title, note: p.note, must: !!p.must })) }),
    });
  }, [task.id]);

  // 식순은 목록 payload에 없으므로 상세를 열 때 전체 업무를 한 번 불러와 하이드레이트
  useEffect(() => {
    let alive = true;
    fetch(`/api/tasks/${task.id}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive) return;
        if (d?.task?.program) setProgram(d.task.program);
        if (d?.task?.pipelines) setPipes(d.task.pipelines);
        setAdopt(d?.task?.adopt ?? null);
        setParent(d?.task?.parent ?? null);
        if (d?.task) setProgHydrated(true); // 서버 응답 확인 후에만 식순 영역 판단
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [task.id]);

  const loadComments = useCallback(async () => {
    const res = await fetch(`/api/tasks/${task.id}/comments`);
    if (res.ok) setComments((await res.json()).comments ?? []);
  }, [task.id]);
  useEffect(() => { loadComments(); }, [loadComments]);

  async function addComment(e: React.FormEvent) {
    e.preventDefault();
    const text = commentText.trim();
    if (!text) return;
    setCommentBusy(true);
    const res = await fetch(`/api/tasks/${task.id}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: text }),
    });
    setCommentBusy(false);
    if (res.ok) { setCommentText(""); loadComments(); }
  }

  const teamIds = task.teams.map((t) => t.id);
  const role = user?.role;
  const isOrgEditor = ["admin", "manager", "deputy", "secretary"].includes(role ?? "");
  const inTaskTeam = user?.teamId != null && teamIds.includes(user.teamId);
  const isCreator = !!user?.id && task.createdBy?.id === user.id; // 본인이 만든 일정은 수정·삭제 가능
  const isLead = role === "leader" || role === "vice_leader";
  // 🏢 전체 과 일정 — 과장·부과장은 고치기·지우기 없이 자기 과 참석 확인만 관리
  const canEdit = isOrgEditor || (isLead && inTaskTeam && !task.allDepts) || isCreator;
  // 삭제는 주관 과(첫 과)만 — 합류한 과는 고치기만 (서버 canDeleteTaskDoc과 같게)
  const inHostTeam = user?.teamId != null && teamIds[0] === user.teamId;
  const canDelete = role === "admin" || (task.allDepts && isOrgEditor) || (isLead && inHostTeam && !task.allDepts) || isCreator;
  const canRsvp = canEdit || (isLead && inTaskTeam);
  const isAssignee = task.assignees.some((a) => a.id === user?.id);
  const canStatus = canEdit || (role === "member" && inTaskTeam && isAssignee);

  async function setStatus(status: string) {
    setBusy(true);
    setErr("");
    try {
      const res = await fetch(`/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "변경 실패"); return; }
      onChanged();
    } catch {
      setErr("네트워크 오류로 변경하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(scope?: "series") {
    // 전체 반복 삭제는 몇 회차가 지워지는지 먼저 보여준다
    let seriesMsg = "이 반복 일정 전체를 삭제할까요? 모든 반복 회차가 삭제되며 되돌릴 수 없습니다.";
    if (scope === "series") {
      try {
        const r = await fetch(`/api/tasks/${task.id}`);
        const cnt = r.ok ? ((await r.json()).task?.seriesCount ?? 0) : 0;
        if (cnt > 0) seriesMsg = `이 반복 일정 총 ${cnt}회차가 모두 삭제됩니다. 되돌릴 수 없습니다.`;
      } catch { /* 카운트 실패 시 기본 문구 */ }
    }
    const ok = await confirm({
      title: scope === "series" ? "반복 전체 삭제" : "업무 삭제",
      message: scope === "series" ? seriesMsg : "이 업무를 삭제할까요? 삭제하면 되돌릴 수 없습니다.",
      confirmText: "삭제",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/tasks/${task.id}${scope === "series" ? "?scope=series" : ""}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "삭제 실패"); return; }
      onChanged();
    } catch {
      setErr("네트워크 오류로 삭제하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  const [stLabel, stColor] = STATUS_LABEL[task.status] ?? STATUS_LABEL.todo;
  // 기간 표시: 같은 날은 날짜 1번만, 시간지정이면 시간 범위만 (줄바꿈 최소화)
  const periodLabel = (() => {
    const s = new Date(task.startDate), e = new Date(task.endDate);
    const dateStr = (d: Date) => d.toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
    const timeStr = (d: Date) => d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
    const sameDay = s.toDateString() === e.toDateString();
    if (task.allDay) return sameDay ? dateStr(s) : `${dateStr(s)} ~ ${dateStr(e)}`;
    if (sameDay) return `${dateStr(s)} · ${timeStr(s)} ~ ${timeStr(e)}`;
    return `${dateStr(s)} ${timeStr(s)} ~ ${dateStr(e)} ${timeStr(e)}`;
  })();

  const relTime = (iso: string) => {
    const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
    if (m < 1) return "방금";
    if (m < 60) return `${m}분 전`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}시간 전`;
    const d = Math.floor(h / 24);
    if (d < 7) return `${d}일 전`;
    return new Date(iso).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });
  };

  const prio = PRIORITY_META[task.priority] ?? PRIORITY_META.normal;

  return (
    <>
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        {/* 팀 · 카테고리 */}
        <div className="detail-teams">
          {teams.length > 1 && task.teams.map((tm) => (
            <span className="chip" key={tm.id}><span className="dot" style={{ background: tm.color }} />{tm.name}</span>
          ))}
          {task.category && (
            <span className="chip" style={{ color: task.category.color, borderColor: `color-mix(in srgb, ${task.category.color} 40%, var(--line))` }}>
              # {task.category.name}
            </span>
          )}
        </div>

        {/* 제목 + 배지 */}
        <h2 className="detail-title">{task.title}</h2>
        {task.certainty && task.certainty !== "confirmed" && (
          <div className="cert-banner">
            <span className={`cert-badge ${task.certainty}`}>{task.certainty === "proposed" ? "💭 제안" : "❔ 미정"}</span>
            <span>{task.certainty === "proposed" ? "부장단·과장만 보는 제안 일정이에요." : "아직 정해지지 않은 일정이에요."} 확정하기 전에는 알림이 가지 않아요.</span>
            {canEdit && <button type="button" className="btn btn-primary btn-xs" onClick={async () => {
              const r = await fetch(`/api/tasks/${task.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ certainty: "confirmed" }) });
              if (r.ok) onChanged();
            }}>📌 확정하기</button>}
          </div>
        )}
        {/* 연결된 같은 일정 — 과마다 따로 등록한 것 (부장단은 묶음 안의 과 일정을 하나씩 열어 본다) */}
        {(() => {
          const rows: TaskLink[] = task.merged?.length
            ? task.merged.map((m) => ({ id: m.id, title: m.title, teams: m.teams, canOpen: true }))
            : task.links ?? [];
          if (rows.length === 0) return null;
          return (
            <div className="detail-links">
              <span className="detail-links-head">🔗 같은 일정 — {[...task.teams, ...rows.flatMap((r) => r.teams)].map((t) => t.name).filter((v, i, a) => a.indexOf(v) === i).join(" · ")}</span>
              <div className="detail-links-list">
                <span className="detail-link on"><span className="dot" style={{ background: task.teams[0]?.color }} />{task.teams.map((t) => t.name).join("·")} <em>지금 보는 일정</em></span>
                {rows.map((r) => r.canOpen && onOpenLinked ? (
                  <button type="button" key={r.id} className="detail-link" onClick={() => onOpenLinked(r.id)}>
                    <span className="dot" style={{ background: r.teams[0]?.color }} />{r.teams.map((t) => t.name).join("·")} 일정 보기 ›
                  </button>
                ) : (
                  <span key={r.id} className="detail-link"><span className="dot" style={{ background: r.teams[0]?.color }} />{r.teams.map((t) => t.name).join("·")}</span>
                ))}
              </div>
            </div>
          );
        })()}
        {/* 부장단 전체 과·여러 과 일정 → 우리 과 일정으로 가져오기 (그 과 과장·부과장, 촬영 과는 촬영으로) */}
        {adopt && (
          <div className="adopt-box">
            {adopt.copyId ? (
              <>
                <span>{adopt.shoot ? "📸 우리 과 촬영 일정으로 가져왔어요." : "📌 우리 과 일정으로 가져왔어요."}</span>
                {onOpenLinked && <button type="button" className="btn btn-line btn-sm" onClick={() => onOpenLinked(adopt.copyId!)}>{adopt.shoot ? "우리 과 촬영 일정 열기 ›" : "우리 과 일정 열기 ›"}</button>}
              </>
            ) : (
              <>
                <span>{adopt.shoot
                  ? "📸 우리 과 촬영이 필요한 일정이면 가져오세요. 촬영자 배치·촬영 진행·장비는 우리 과 일정에서 하고, 우리 과 달력엔 가져온 일정 하나만 보여요."
                  : "📌 우리 과도 맡을 일이 있으면 가져오세요. 담당자·장비·분류·메모는 우리 과 일정에서 정하고(부장단 일정은 그대로), 우리 과 달력엔 가져온 일정 하나만 보여요. 가져오면 과원에게 알림이 가요."}</span>
                <button type="button" className="btn btn-primary btn-sm" disabled={adoptBusy} onClick={async () => {
                  setAdoptBusy(true); setErr("");
                  const r = await fetch(`/api/tasks/${task.id}/adopt`, { method: "POST" }).catch(() => null);
                  const d = await r?.json().catch(() => ({})) ?? {};
                  setAdoptBusy(false);
                  if (!r?.ok || !d.id) { setErr(d.error ?? "가져오지 못했어요."); return; }
                  window.location.assign(`/calendar?task=${d.id}`); // 우리 과 일정 열기 (달력도 새로 — 부장단 일정은 숨김)
                }}>{adoptBusy ? "가져오는 중…" : adopt.shoot ? "우리 과 촬영으로 가져오기" : "우리 과 일정으로 가져오기"}</button>
              </>
            )}
          </div>
        )}
        {/* 가져온 일정 — 원래 부장단 일정과 날짜·시간·장소가 다르면 맞추기 */}
        {parent && (
          <div className="adopt-box">
            <span>🔗 부장단 일정 「{parent.title}」에서 가져온 일정이에요.{parent.differs && <><br /><b>부장단 일정이 바뀌었어요</b> — {parent.allDay ? `${new Date(parent.startDate).toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "short" })} 종일` : `${new Date(parent.startDate).toLocaleString("ko-KR", { month: "long", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false })} ~ ${new Date(parent.endDate).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false })}`}{parent.location ? ` · ${parent.location}` : ""}</>}</span>
            {parent.differs && canEdit && (
              <button type="button" className="btn btn-primary btn-sm" disabled={adoptBusy} onClick={async () => {
                setAdoptBusy(true); setErr("");
                const kymd = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
                const body = parent.allDay
                  ? { startDate: kymd(parent.startDate), endDate: kymd(parent.endDate), allDay: true, location: parent.location }
                  : { startDate: parent.startDate, endDate: parent.endDate, allDay: false, location: parent.location };
                const r = await fetch(`/api/tasks/${task.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
                const d = await r?.json().catch(() => ({})) ?? {};
                setAdoptBusy(false);
                if (!r?.ok) { setErr(d.error ?? "맞추지 못했어요."); return; }
                onChanged();
              }}>부장단 일정에 맞추기</button>
            )}
          </div>
        )}
        {parent?.rsvpOn && (
          <div className="adopt-rsvp">
            <b className="adopt-rsvp-h">부장단 참석 확인</b>
            <RsvpPanel taskId={parent.id} initialOn canEdit={isLead} onChanged={onChanged} />
          </div>
        )}
        <div className="detail-badges">
          <span className="badge" style={{ background: `color-mix(in srgb, ${stColor} 14%, transparent)`, color: stColor }}>
            <span className="badge-dot" style={{ background: stColor }} />
            {stLabel}
          </span>
          {prio.show && (
            <span className="badge" style={{ background: `color-mix(in srgb, ${prio.color} 14%, transparent)`, color: prio.color }}>
              {prio.label}
            </span>
          )}
          {task.recurrenceId && (
            <span className="badge" style={{ background: "var(--accent-soft)", color: "var(--primary)" }}>
              반복 일정
            </span>
          )}
        </div>

        {/* 메타 그리드 (시안 스타일) — 값 없는 항목은 숨겨 깔끔하게 */}
        <div className="meta-grid">
          <div className="meta"><div className="k">기간</div><div className="v">{periodLabel}</div></div>
          {task.location && (
            <div className="meta"><div className="k">장소</div><div className="v">{task.location}</div></div>
          )}
          {task.assignees.length > 0 && (
            <div className="meta">
              <div className="k">담당자</div>
              <div className="v">{task.assignees.map((a) => a.name).join(", ")}</div>
            </div>
          )}
          {(task.resources?.length ?? 0) > 0 && (() => {
            const resList = task.resources!;
            // 3개 이하면 그대로, 많으면 담당자별 개수 요약 + 펼치기
            if (resList.length <= 3) {
              return (
                <div className="meta">
                  <div className="k">대여 장비</div>
                  <div className="v">{resList.map((r) => r.ownerName ? `${r.name} (${r.ownerName})` : r.name).join(", ")}</div>
                </div>
              );
            }
            const byOwner = new Map<string, typeof resList>();
            for (const r of resList) {
              const key = r.ownerName ?? "";
              const arr = byOwner.get(key);
              if (arr) arr.push(r); else byOwner.set(key, [r]);
            }
            const groups = Array.from(byOwner.entries()).sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
            return (
              <div className="meta meta-wide">
                <div className="k">대여 장비</div>
                <div className="v">
                  <button type="button" className="equip-sum" onClick={() => setEquipOpen((o) => !o)} aria-expanded={equipOpen}>
                    <b>장비 {resList.length}개</b>
                    {groups.some(([n]) => n) && (
                      <span className="equip-sum-owners">
                        {groups.map(([n, arr]) => `${n || "담당 미지정"} ${arr.length}`).join(" · ")}
                      </span>
                    )}
                    <span className="equip-sum-arrow" aria-hidden>{equipOpen ? "▲" : "▼"}</span>
                  </button>
                  {equipOpen && (
                    <div className="equip-detail">
                      {groups.map(([n, arr]) => (
                        <div className="equip-detail-group" key={n || "_none"}>
                          {groups.length > 1 || n ? <div className="equip-detail-owner">{n || "담당 미지정"} <b>{arr.length}</b></div> : null}
                          <div className="equip-detail-items">
                            {arr.map((r) => <span className="chip" key={r.id}>{r.name}</span>)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
          <div className="meta"><div className="k">등록자</div><div className="v">{task.createdBy?.name || "—"}</div></div>
        </div>

        {agendaLines(task.agenda).length > 0 && (
          <>
            <div className="detail-section-label">📋 회의 안건</div>
            <ul className="detail-agenda">{agendaLines(task.agenda).map((l, i) => <li key={i}>{l}</li>)}</ul>
          </>
        )}
        {(task.pipeline || task.shoot || isShootCategory(task.category?.name, task.category?.isShoot)) && <ShootInfo task={task} dept={task.teams[0]?.name} />}
        {task.description && (
          <>
            <div className="detail-section-label">상세 내용</div>
            <div className="detail-desc"><LinkifyText text={task.description} /></div>
          </>
        )}

        {/* 식순·타임테이블 (촬영 등) — 등록된 게 있으면 요약 표시, 없으면 편집자에게 조용한 추가 버튼만.
            하이드레이트 전엔 판단 보류 (목록 클릭 진입 시 잘못된 '추가' 표시·빈 값 덮어쓰기 방지) */}
        {progHydrated && (program.length > 0 ? (
          <div className="task-prog">
            <div className="task-prog-head">
              <div className="detail-section-label" style={{ margin: 0 }}>
                <Icon name="clock" size={13} /> 식순 {program.length}
              </div>
              <div className="task-prog-actions">
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setProgFull(true)}>전체보기</button>
                {canEdit && (
                  <button type="button" className="btn btn-line btn-sm" onClick={() => setProgEdit(true)}>편집</button>
                )}
              </div>
            </div>
            <ol className="ev-prog-list task-prog-preview">
              {program.slice(0, 3).map((p) => (
                <li className={`ev-prog-row${p.must ? " must" : ""}`} key={p.id}>
                  <span className="ev-prog-time">{p.time || "—"}</span>
                  <span className="ev-prog-title">{p.title}</span>
                  {p.must && <span className="ev-prog-must">⭐ 필수 컷</span>}
                  {p.note && <span className="ev-prog-note">{p.note}</span>}
                </li>
              ))}
              {program.length > 3 && (
                <li className="task-prog-more">
                  <button type="button" onClick={() => setProgFull(true)}>+ {program.length - 3}개 더 보기</button>
                </li>
              )}
            </ol>
          </div>
        ) : (
          canEdit && (
            <button type="button" className="task-prog-add" onClick={() => setProgEdit(true)}>
              <Icon name="plus" size={14} strokeWidth={2.4} /> 식순 추가 <em>(행사·촬영·회의 진행 순서)</em>
            </button>
          )
        ))}

        {/* 모임 참석 확인 */}
        <RsvpPanel taskId={task.id} initialOn={!!task.rsvp} canEdit={canRsvp} onChanged={onChanged}
          askKind={(task.pipeline || isShootCategory(task.category?.name, task.category?.isShoot)) && task.assignees.length === 0 ? "shoot" : "meeting"} />

        {/* 분류 작업 단계 — 담당자·수정 권한자가 체크 */}
        {(task.work?.length ?? 0) > 0 && <WorkStepper taskId={task.id} initial={task.work!} canStep={canStatus || isAssignee} onChanged={onChanged} />}

        {/* 회의·모임 일정 — 회의록 쓰기/보기 (제목·날짜·장소·참석자가 채워진 채로) */}
        {(/회의|모임/.test(task.category?.name ?? "") || task.rsvp?.kind === "meeting") && (
          <a className="task-prog-add" href={`/minutes?task=${task.id}`} style={{ textDecoration: "none" }}>
            <span aria-hidden>📝</span> 회의록 <em>(회의하면서 같이 적어요 — {agendaLines(task.agenda).length ? "참석자·안건이" : "참석자가"} 채워져 있어요)</em>
          </a>
        )}

        <TaskDecks audience={task.audience || ""} taskId={task.id} teamIds={task.teams.map((t) => t.id)} meeting={isMeetingLike(task.category?.name) || task.rsvp?.kind === "meeting"} />

        {/* 촬영 진행 단계 */}
        {pipes && pipes.length > 0 ? (
          // 과별 진행 — 공동 일정은 과마다 (사진과: …보정→보고 / 영상과: …편집→보고)
          // 전체 과 일정(과 3개 이상)은 이미 켠 과만 — "○○과 촬영 진행 관리 켜기" 버튼이 과마다 줄줄이 붙지 않게
          pipes.filter((pp) => task.teams.length < 3 || pp.state).map((pp) => (
            <PipelineStepper
              key={pp.teamId}
              taskId={task.id}
              team={pp.teamId}
              teamName={pipes.length > 1 ? pp.teamName : undefined}
              keys={pp.keys}
              initial={pp.state}
              canStep={canStatus}
              canEdit={canEdit}
              onChanged={onChanged}
            />
          ))
        ) : (
          <PipelineStepper
            taskId={task.id}
            initial={task.pipeline ?? null}
            keys={task.pipeline?.keys ?? taskTeam?.steps}
            canStep={canStatus}
            canEdit={canEdit && (pipelineAllowed || !!task.pipeline)}
            onChanged={onChanged}
          />
        )}

        {/* 상태 변경 */}
        {canStatus && (
          <div className="detail-status">
            <div className="detail-status-label">상태 변경</div>
            <div className="seg detail-seg">
              {Object.entries(STATUS_LABEL).map(([key, [label]]) => (
                <button
                  key={key}
                  className={task.status === key ? "on" : ""}
                  disabled={busy}
                  onClick={() => setStatus(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* 댓글 */}
        <div className="comments">
          <div className="detail-section-label">댓글 {comments.length > 0 && comments.length}</div>
          {comments.length === 0 && <div className="comment-empty">첫 댓글을 남겨보세요.</div>}
          {comments.map((c) => (
            <div className="comment" key={c.id}>
              <span className="avatar" aria-hidden>{c.author?.name?.slice(0, 1) ?? "?"}</span>
              <div className="c-body">
                <div className="c-h">{c.author?.name ?? "알 수 없음"}<span>{relTime(c.createdAt)}</span></div>
                <p>{c.content}</p>
              </div>
            </div>
          ))}
          <form className="comment-form" onSubmit={addComment}>
            <input value={commentText} onChange={(e) => setCommentText(e.target.value)} placeholder="댓글 입력…" maxLength={1000} />
            <button className="btn btn-primary btn-sm" disabled={commentBusy || !commentText.trim()}>등록</button>
          </form>
        </div>

        {err && <p className="err-msg">{err}</p>}
        <div className="detail-actions">
          {canEdit && !task.recurrenceId && <button type="button" className="btn btn-line btn-sm" onClick={() => setMergeOpen(true)}>다른 일정과 합치기</button>}
          {canDelete && (
            <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => remove()}>
              {task.recurrenceId ? "이 일정만 삭제" : "삭제"}
            </button>
          )}
          {canDelete && task.recurrenceId && (
            <button className="btn btn-danger btn-sm" style={{ marginLeft: 6 }} disabled={busy} onClick={() => remove("series")}>
              전체 반복 삭제
            </button>
          )}
          <div className="detail-actions-right">
            {canEdit && (
              <button className="btn btn-ghost btn-sm" onClick={() => onEdit(task)}>수정</button>
            )}
          </div>
        </div>
      </div>
    </div>

    {mergeOpen && <MergeTask task={task} onClose={() => setMergeOpen(false)} onDone={onChanged} />}

    {/* 식순 편집 */}
    {progEdit && (
      <ProgramModal
        initial={program}
        title={program.length > 0 ? "식순 편집" : "식순 만들기"}
        onClose={() => setProgEdit(false)}
        onSave={(rows) => { setProgEdit(false); persistProgram(rows); }}
      />
    )}

    {/* 식순 전체보기 — 현장 확인용 큐시트 */}
    {progFull && (
      <div className="modal-overlay" onClick={() => setProgFull(false)}>
        <div className="cuesheet" onClick={(e) => e.stopPropagation()}>
          <div className="cuesheet-head">
            <div className="cuesheet-title">
              <span className="cuesheet-eyebrow">{task.category?.name ?? "일정"} · 큐시트</span>
              <h2>{task.title}</h2>
            </div>
            <button className="cuesheet-x" onClick={() => setProgFull(false)} aria-label="닫기">×</button>
          </div>
          <ol className="cuesheet-list">
            {program.map((p, i) => (
              <li className="cuesheet-row" key={p.id}>
                <span className="cuesheet-num">{i + 1}</span>
                <span className="cuesheet-time">{p.time || "—"}</span>
                <span className="cuesheet-body">
                  <span className="cuesheet-name">{p.must && "⭐ "}{p.title}</span>
                  {p.note && <span className="cuesheet-note">{p.note}</span>}
                </span>
              </li>
            ))}
          </ol>
          {canEdit && (
            <div className="cuesheet-foot">
              <button className="btn btn-line btn-sm" onClick={() => { setProgFull(false); setProgEdit(true); }}>식순 편집</button>
            </div>
          )}
        </div>
      </div>
    )}
    </>
  );
}

/** 단계 이름 줄 — 과마다 다르다 (사진과: 촬영→백업→셀렉→보정→보고 / 영상과: 촬영→백업→편집→보고) */
function stepsText(keys?: StepKey[]) {
  const ks = keys ?? (["shoot", "backup", "select", "retouch", "report"] as StepKey[]);
  return PIPELINE_STEPS.filter((s) => ks.includes(s.key as StepKey)).map((s) => s.label).join("→");
}

/* ── 촬영 진행 단계 (과마다 단계가 다르다) ── */
function PipelineStepper({ taskId, initial, canStep, canEdit, onChanged, team, teamName, keys }: {
  taskId: string; initial: PipelineState | null; canStep: boolean; canEdit: boolean; onChanged: () => void;
  team?: string; teamName?: string; keys?: StepKey[]; // 과별 진행 (공동 일정) — 이 과 단계
}) {
  const stepKeys = keys ?? initial?.keys ?? PIPELINE_STEPS.filter((s) => s.key !== "edit").map((s) => s.key as StepKey);
  const [p, setP] = useState<PipelineState | null>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { setP(initial); }, [initial]);

  async function send(body: object) {
    setBusy(true); setErr("");
    try {
      const res = await fetch(`/api/tasks/${taskId}/pipeline`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(team ? { ...body, team } : body),
      });
      const d = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(d.error ?? "처리하지 못했어요."); return; }
      setP(d.pipeline);
      if ("step" in body || d.status) onChanged();
    } finally {
      setBusy(false);
    }
  }

  if (!p) {
    return canEdit ? (
      <button type="button" className="task-prog-add" disabled={busy} onClick={() => send({ on: true })}>
        <Icon name="check" size={14} strokeWidth={2.4} /> {teamName ? `${teamName} ` : ""}촬영 진행 관리 켜기 <em>({stepKeys.map((k) => STEP_LABEL[k]).join("→")})</em>
      </button>
    ) : null;
  }

  const next = nextStep(p, stepKeys);
  const fmt = (v: any) => { const d = new Date(v); return `${d.getMonth() + 1}/${d.getDate()}`; };
  // 날짜 입력값은 KST 기준 YYYY-MM-DD
  const kstDay = (v: any) => (v ? new Date(new Date(v).getTime() + 9 * 3600_000).toISOString().slice(0, 10) : "");
  const dueStr = kstDay(p.reportDue);
  const selStr = kstDay(p.selectDue);
  return (
    <div className="ps">
      <div className="ps-head">
        <div className="detail-status-label" style={{ margin: 0 }}>촬영 진행{teamName && <span className="ps-dept"> · {teamName}</span>}</div>
        {canEdit && <button type="button" className="rsv-linkbtn" disabled={busy} onClick={() => send({ on: false })}>진행 관리 끄기</button>}
      </div>
      <div className="ps-row">
        {PIPELINE_STEPS.filter((s) => stepKeys.includes(s.key as StepKey)).map((s) => {
          const at = p.steps[s.key as StepKey];
          return (
            <button
              type="button" key={s.key}
              className={`ps-step${at ? " on" : ""}${next === s.key ? " next" : ""}`}
              disabled={!canStep || busy}
              title={at ? `${s.label} 완료 취소` : `${s.label} 완료로 표시`}
              onClick={() => send({ step: s.key, done: !at })}
            >
              <span className="ps-check">{at && <Icon name="check" size={12} strokeWidth={3} />}</span>
              {s.label}
              <span className="ps-when">{at ? fmt(at) : "\u00a0"}</span>
            </button>
          );
        })}
      </div>
      {stepKeys.includes("select") && !p.steps.select && (
        <div className="ps-due">
          셀렉 마감
          {canStep ? (
            <DateField variant="inline" short clearable placeholder="날짜 정하기" value={selStr} disabled={busy} aria-label="셀렉 마감" onChange={(v) => send({ selectDue: v ? new Date(`${v}T23:59:00+09:00`).toISOString() : null })} />
          ) : <b>{selStr ? fmt(p.selectDue) : "없음"}</b>}
          {canStep && !selStr && <em className="ps-due-hint">바로 못 하면 날짜를 적어두세요</em>}
        </div>
      )}
      <div className="ps-due">
        보고 마감
        {canEdit ? (
          <DateField variant="inline" short clearable placeholder="없음" aria-label="보고 마감" value={dueStr} disabled={busy} onChange={(v) => send({ reportDue: v ? new Date(`${v}T23:59:00+09:00`).toISOString() : null })} />
        ) : <b>{dueStr ? fmt(p.reportDue) : "없음"}</b>}
      </div>
      {err && <p className="err-msg" style={{ marginTop: 6 }}>{err}</p>}
    </div>
  );
}

/** 설명 속 주소를 눌러서 열 수 있게 (장소 링크·접수 페이지 등) */
function LinkifyText({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return <>{parts.map((p, i) => (/^https?:\/\//.test(p) ? <a key={i} href={p} target="_blank" rel="noopener noreferrer">{p}</a> : p))}</>;
}
