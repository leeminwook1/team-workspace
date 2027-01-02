"use client";

import { DateField, TimeField } from "@/components/DateTimePicker";
import { useMyTeamId, pickMyTeam } from "@/components/useMyTeam";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { useSearchParams } from "next/navigation";
import { useConfirm } from "@/components/ConfirmProvider";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { ModalClose } from "@/components/ModalClose";
import { Icon } from "@/components/icons";

type ResourceOpt = {
  id: string; name: string;
  category: { id: string; name: string; color?: string; order: number } | null;
  ownerTeam?: { id: string; name: string; color: string } | null; // 관리 과 (null = 공용)
  manager?: { id: string; name: string } | null; // 관리 담당자
  status?: "available" | "maintenance" | "broken"; // 장비 상태 (available 외 예약 불가)
};
type TeamOpt = { id: string; name: string; color: string };
type ReservationItem = {
  id: string;
  resource: { id: string; name: string; ownerTeamId?: string | null } | null;
  reservedBy: { id: string; name: string } | null;
  team: { id: string; name: string; color: string } | null;
  startAt: string;
  endAt: string;
  note: string;
  status: "booked" | "returned" | "pending"; // pending = 다른 과 장비 대여 요청 (그 과 과장 승인 대기)
  returnedAt: string | null;
  returnedByName: string | null;
  relatedTaskId?: string | null; // 일정 연동 예약이면 그 업무 id
};

// 예약 한 건의 진행 상태 — 예정 / 사용 중 / 미반납(지연) / 반납 완료
type RsvState = "pending" | "upcoming" | "inuse" | "overdue" | "returned";
const GRACE_MS = 10 * 60_000; // 종료 후 10분 유예
function addDays(ymd: string, days: number) {
  const d = new Date(ymd + "T00:00:00");
  d.setDate(d.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function rsvState(r: ReservationItem): RsvState {
  if (r.status === "returned") return "returned";
  if (r.status === "pending") return "pending";
  const now = Date.now();
  if (now < new Date(r.startAt).getTime()) return "upcoming";
  if (now <= new Date(r.endAt).getTime() + GRACE_MS) return "inuse";
  return "overdue";
}
const STATE_LABEL: Record<RsvState, string> = {
  pending: "승인 대기", upcoming: "예정", inuse: "사용 중", overdue: "미반납", returned: "반납 완료",
};
const STATE_ORDER: RsvState[] = ["overdue", "pending", "inuse", "upcoming", "returned"]; // 정렬 우선순위

export default function ReservationBoard({
  resources, teams, initialFavs,
}: {
  resources: ResourceOpt[]; teams: TeamOpt[]; initialFavs?: string[];
}) {
  const { data: session } = useSession();
  const user = session?.user;
  const confirm = useConfirm();

  const [list, setList] = useState<ReservationItem[]>([]);
  const [listLoaded, setListLoaded] = useState(false); // 첫 로드 전 '예약 없음' 깜빡임 방지
  const [err, setErr] = useState("");
  const [view, setView] = useState<"rtl" | "list">("rtl"); // 기본은 장비별 타임라인
  // 모바일 — 타임라인은 가로 스크롤·드래그라 조작이 어려움 → '대여 내역'을 기본으로.
  // (첫 마운트에서만 판별해 전환. 이후엔 사용자가 자유롭게 토글)
  useEffect(() => {
    if (window.matchMedia("(max-width: 640px)").matches) setView("list");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [modalOpen, setModalOpen] = useState(false);
  // 예약 모달 초기값 — 타임라인에서 클릭·드래그한 장비·날짜·시간대로 바로 열기
  const [modalInit, setModalInit] = useState<{ resourceIds?: string[]; startDate?: string; startTime?: string; endTime?: string } | null>(null);
  const [editing, setEditing] = useState<ReservationItem | null>(null); // 수정 중인 예약
  const [tlGroup, setTlGroup] = useState<ReservationItem[] | null>(null); // 예약 상세(묶음) 모달
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set()); // 리스트 묶음 펼침

  // ── 장비별 타임라인 (하루 · 시간축 07~23시) ──
  const todayYmd = useMemo(() => {
    const d = new Date(); const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }, []);
  const HOUR_S = 0, HOUR_E = 24; // 표시 시간창 — 하루 전체
  const [rtlDate, setRtlDate] = useState<string>(() => {
    const d = new Date(); const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  });
  const [rtlRaw, setRtlRaw] = useState<ReservationItem[]>([]);
  const [rtlQuery, setRtlQuery] = useState(""); // 장비 이름 검색
  // 전역 검색에서 장비를 고르면 ?q=이름 으로 들어옴 — 타임라인에 그 장비만 필터
  const searchParams = useSearchParams();
  useEffect(() => {
    const q = searchParams.get("q");
    if (q) setRtlQuery(q);
  }, [searchParams]);
  // 현재시각 선 — SSR과 클라이언트 시각이 달라 hydration 경고가 나므로 마운트 후에만 표시
  const [mounted, setMounted] = useState(false);
  useEffect(() => { setMounted(true); }, []);
  const [rtlClosed, setRtlClosed] = useState<Set<string>>(new Set()); // 접은 분류
  // 왼쪽 패널 선택 — 전체 / 분류(하루 타임라인) / 장비 하나(주간 뷰)
  const [rtlSel, setRtlSel] = useState<{ type: "all" } | { type: "cat"; id: string } | { type: "res"; id: string }>({ type: "all" });
  const [rtlFreeOnly, setRtlFreeOnly] = useState(false); // 그 날 예약 없는(빈) 장비만
  const [rtlTeam, setRtlTeam] = useState("all"); // 팀 필터 — 그 팀 예약 바만 표시

  // 즐겨찾기 장비 — 트리 상단 고정, 계정에 저장
  const [favs, setFavs] = useState<Set<string>>(() => new Set(initialFavs ?? []));
  const toggleFav = async (rid: string) => {
    const next = new Set(favs);
    if (next.has(rid)) next.delete(rid); else next.add(rid);
    setFavs(next);
    try {
      await fetch("/api/me", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ favResources: Array.from(next) }),
      });
    } catch {}
  };

  // ── 장비 주간 뷰 (장비 하나 선택 시) ──
  const [weekStart, setWeekStart] = useState<string>(() => {
    const d = new Date(); d.setDate(d.getDate() - d.getDay()); // 일요일 시작
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  });
  const [resWeekRaw, setResWeekRaw] = useState<ReservationItem[]>([]);
  const fetchResWeek = useCallback(async () => {
    if (rtlSel.type !== "res") return;
    const from = new Date(weekStart + "T00:00:00");
    const to = new Date(addDays(weekStart, 6) + "T23:59:59");
    try {
      const res = await fetch(`/api/reservations?resource=${rtlSel.id}&from=${from.toISOString()}&to=${to.toISOString()}`);
      if (!res.ok) return;
      const d = await res.json();
      setResWeekRaw(d.reservations ?? []); // 반납 완료 이력도 흐리게 표시
    } catch {}
  }, [rtlSel, weekStart]);
  useEffect(() => { fetchResWeek(); }, [fetchResWeek]);

  // ── 드래그 — 빈 트랙 시간 선택 / 막대 이동·리사이즈 / 주간 뷰 세로 선택·이동 ──
  const HOURS_SPAN = HOUR_E - HOUR_S;
  const [dragSel, setDragSel] = useState<{ resId: string; h1: number; h2: number } | null>(null);
  const [dragSelV, setDragSelV] = useState<{ day: string; h1: number; h2: number } | null>(null); // 주간 뷰 세로 드래그
  const [barAdj, setBarAdj] = useState<{ id: string; dS: number; dE: number } | null>(null); // 이동·리사이즈 미리보기 (시작·끝 델타 h)
  const dragRef = useRef<{
    kind: "select" | "vselect" | "move" | "vmove" | "rzl" | "rzr";
    resId: string; rect: DOMRect; startX: number; startY: number;
    day?: string; r?: ReservationItem; canMove?: boolean; moved: boolean;
  } | null>(null);
  const snapH = (h: number) => Math.round(h * 2) / 2; // 30분 단위
  const fracToHour = (x: number, rect: DOMRect) =>
    HOUR_S + Math.min(1, Math.max(0, (x - rect.left) / rect.width)) * HOURS_SPAN;
  const fracToHourV = (y: number, rect: DOMRect) =>
    Math.min(24, Math.max(0, ((y - rect.top) / rect.height) * 24));
  const fmtH = (h: number) => h >= 24 ? "23:59" : `${String(Math.floor(h)).padStart(2, "0")}:${h % 1 !== 0 ? "30" : "00"}`;

  // 이동·리사이즈 후 저장 — 검증 후 PATCH. 실패는 화면 어디서 조작하든 보이도록 중앙 알림으로.
  const saveAdjust = async (r: ReservationItem, dS: number, dE: number) => {
    const s = new Date(new Date(r.startAt).getTime() + dS * 3600_000);
    const en = new Date(new Date(r.endAt).getTime() + dE * 3600_000);
    if (en.getTime() - s.getTime() < 30 * 60_000) {
      await confirm({ title: "변경할 수 없어요", message: "예약은 최소 30분 이상이어야 해요.", confirmText: "확인", alert: true });
      refreshRef.current();
      return;
    }
    const res = await fetch(`/api/reservations/${r.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ startAt: s.toISOString(), endAt: en.toISOString() }),
    });
    if (!res.ok) {
      const dd = await res.json().catch(() => ({}));
      await confirm({ title: "예약 변경 실패", message: dd.error ?? "예약을 옮기지 못했어요. (다른 예약과 겹칠 수 있어요)", confirmText: "확인", alert: true });
    }
    refreshRef.current();
  };

  // 드래그 후 재조회 — load/fetchRtl은 아래에서 선언되므로 ref로 최신 참조
  const refreshRef = useRef<() => void>(() => {});
  // 진행 중 드래그 갱신·종료 — 마우스·터치가 공유 (최신 상태를 보도록 매 렌더 갱신)
  const updateDragRef = useRef<(x: number, y: number) => void>(() => {});
  const finishDragRef = useRef<(x: number, y: number) => void>(() => {});
  updateDragRef.current = (x, y) => {
    const d = dragRef.current;
    if (!d) return;
    if (Math.abs(x - d.startX) > 5 || Math.abs(y - d.startY) > 5) d.moved = true;
    if (d.kind === "select") {
      const a = snapH(fracToHour(d.startX, d.rect));
      const b = snapH(fracToHour(x, d.rect));
      setDragSel({ resId: d.resId, h1: Math.min(a, b), h2: Math.max(a, b) });
    } else if (d.kind === "vselect" && d.day) {
      const a = snapH(fracToHourV(d.startY, d.rect));
      const b = snapH(fracToHourV(y, d.rect));
      setDragSelV({ day: d.day, h1: Math.min(a, b), h2: Math.max(a, b) });
    } else if (d.kind === "move" && d.r && d.canMove) {
      const dH = snapH(fracToHour(x, d.rect) - fracToHour(d.startX, d.rect));
      setBarAdj({ id: d.r.id, dS: dH, dE: dH });
    } else if (d.kind === "vmove" && d.r && d.canMove) {
      const dH = snapH(fracToHourV(y, d.rect) - fracToHourV(d.startY, d.rect));
      setBarAdj({ id: d.r.id, dS: dH, dE: dH });
    } else if ((d.kind === "rzl" || d.kind === "rzr") && d.r && d.canMove) {
      const dH = snapH(fracToHour(x, d.rect) - fracToHour(d.startX, d.rect));
      setBarAdj({ id: d.r.id, dS: d.kind === "rzl" ? dH : 0, dE: d.kind === "rzr" ? dH : 0 });
    }
  };
  finishDragRef.current = (x, y) => {
    const d = dragRef.current;
    if (!d) return;
    dragRef.current = null;
    if (d.kind === "select") {
      const a = snapH(fracToHour(d.startX, d.rect));
      const b = snapH(fracToHour(x, d.rect));
      setDragSel(null);
      const lo = Math.min(a, b), hi = Math.max(a, b);
      if (!d.moved || hi - lo < 0.5) {
        const h = Math.min(HOUR_E - 1, Math.floor(lo));
        setModalInit({ resourceIds: [d.resId], startDate: rtlDate, startTime: fmtH(h) });
      } else {
        setModalInit({ resourceIds: [d.resId], startDate: rtlDate, startTime: fmtH(lo), endTime: fmtH(hi) });
      }
      setModalOpen(true);
      return;
    }
    if (d.kind === "vselect" && d.day) {
      const a = snapH(fracToHourV(d.startY, d.rect));
      const b = snapH(fracToHourV(y, d.rect));
      setDragSelV(null);
      const lo = Math.min(a, b), hi = Math.max(a, b);
      if (!d.moved || hi - lo < 0.5) {
        setModalInit({ resourceIds: [d.resId], startDate: d.day, startTime: fmtH(Math.min(23, Math.floor(lo))) });
      } else {
        setModalInit({ resourceIds: [d.resId], startDate: d.day, startTime: fmtH(lo), endTime: fmtH(hi) });
      }
      setModalOpen(true);
      return;
    }
    if (!d.r) return;
    setBarAdj(null);
    if (d.kind === "move" || d.kind === "vmove") {
      const dH = d.canMove
        ? snapH(d.kind === "move" ? fracToHour(x, d.rect) - fracToHour(d.startX, d.rect) : fracToHourV(y, d.rect) - fracToHourV(d.startY, d.rect))
        : 0;
      if (!d.moved || dH === 0 || !d.canMove) { setTlGroup([d.r]); return; }
      saveAdjust(d.r, dH, dH);
      return;
    }
    // 리사이즈 (rzl/rzr)
    const dH = snapH(fracToHour(x, d.rect) - fracToHour(d.startX, d.rect));
    if (!d.moved || dH === 0) { setTlGroup([d.r]); return; }
    saveAdjust(d.r, d.kind === "rzl" ? dH : 0, d.kind === "rzr" ? dH : 0);
  };

  useEffect(() => {
    const onMove = (e: MouseEvent) => updateDragRef.current(e.clientX, e.clientY);
    const onUp = (e: MouseEvent) => finishDragRef.current(e.clientX, e.clientY);
    // 터치 — 드래그 중일 때만 스크롤을 막고 좌표 전달
    const onTouchMove = (e: TouchEvent) => {
      if (!dragRef.current) return;
      e.preventDefault();
      const t = e.touches[0];
      if (t) updateDragRef.current(t.clientX, t.clientY);
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!dragRef.current) return;
      const t = e.changedTouches[0];
      if (t) finishDragRef.current(t.clientX, t.clientY);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, []);

  // 모바일 — 길게 누르면(0.45초) 드래그 시간 선택 시작 (짧은 터치는 스크롤·탭 그대로)
  const lpRef = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const cancelLongPress = () => { if (lpRef.current) { clearTimeout(lpRef.current.timer); lpRef.current = null; } };
  const startLongPress = (e: React.TouchEvent, begin: (x: number, y: number) => void) => {
    const t = e.touches[0];
    if (!t) return;
    cancelLongPress();
    const x = t.clientX, y = t.clientY;
    lpRef.current = {
      x, y,
      timer: setTimeout(() => {
        lpRef.current = null;
        if (typeof navigator !== "undefined" && "vibrate" in navigator) try { navigator.vibrate(10); } catch {}
        begin(x, y);
      }, 450),
    };
  };
  const moveLongPress = (e: React.TouchEvent) => {
    const lp = lpRef.current;
    if (!lp) return;
    const t = e.touches[0];
    if (t && (Math.abs(t.clientX - lp.x) > 10 || Math.abs(t.clientY - lp.y) > 10)) cancelLongPress(); // 스크롤 의도
  };

  const fetchRtl = useCallback(async () => {
    const from = new Date(rtlDate + "T00:00:00");
    const to = new Date(rtlDate + "T23:59:59");
    try {
      const res = await fetch(`/api/reservations?from=${from.toISOString()}&to=${to.toISOString()}`);
      if (!res.ok) return;
      const d = await res.json();
      setRtlRaw(d.reservations ?? []); // 반납 완료 이력도 흐리게 표시
    } catch {}
  }, [rtlDate]);
  useEffect(() => { fetchRtl(); }, [fetchRtl]);

  // 장비 → 그 날의 예약 목록
  const rtlByResource = useMemo(() => {
    const map = new Map<string, ReservationItem[]>();
    for (const r of rtlRaw) {
      if (!r.resource) continue;
      const arr = map.get(r.resource.id);
      if (arr) arr.push(r); else map.set(r.resource.id, [r]);
    }
    return map;
  }, [rtlRaw]);
  // 분류별 장비 행 (이름 검색 적용)
  const rtlGroups = useMemo(() => {
    const q = rtlQuery.trim().toLowerCase();
    const map = new Map<string, { id: string; name: string; color: string; order: number; items: ResourceOpt[] }>();
    for (const r of resources) {
      if (q && !r.name.toLowerCase().includes(q)) continue;
      const key = r.category?.id ?? "__none";
      if (!map.has(key)) map.set(key, { id: key, name: r.category?.name ?? "미분류", color: r.category?.color ?? "#8b95a1", order: r.category?.order ?? 999, items: [] });
      map.get(key)!.items.push(r);
    }
    return Array.from(map.values()).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }, [resources, rtlQuery]);
  const [query, setQuery] = useState("");
  const [mineOnly, setMineOnly] = useState(false); // 대여 내역 — 내 예약만 (모든 과 예약이 한 목록이라 내 것을 찾기 어렵던 것, QA 12/11)
  const [statusFilter, setStatusFilter] = useState<"all" | RsvState>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all"); // 종류(분류) 필터
  const [rangeFrom, setRangeFrom] = useState(""); // 기간 필터 (YYYY-MM-DD)
  const [rangeTo, setRangeTo] = useState("");

  // 분류 목록 + 예약 → 분류 매핑
  const categories = useMemo(() => {
    const map = new Map<string, { id: string; name: string; color?: string; order: number }>();
    for (const r of resources) if (r.category && !map.has(r.category.id)) map.set(r.category.id, r.category);
    return Array.from(map.values()).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name));
  }, [resources]);
  const resCatId = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of resources) m.set(r.id, r.category?.id ?? "");
    return m;
  }, [resources]);

  // 예약 가능한 팀 (팀 소속이면 팀원 포함 누구나 / 전사 편집자는 전체)
  const isOrgEditor = ["admin", "manager", "deputy", "secretary"].includes(user?.role ?? "");
  const canReserveOwn = ["leader", "vice_leader", "member"].includes(user?.role ?? "");
  const reservableTeams = useMemo(() => {
    if (!user) return [];
    if (isOrgEditor) return teams;
    if (canReserveOwn && user.teamId) return teams.filter((t) => t.id === user.teamId);
    return [];
  }, [teams, user, isOrgEditor, canReserveOwn]);
  const canReserve = reservableTeams.length > 0;
  // 장비는 모든 과가 보고 예약할 수 있다 — 다른 과 장비는 대여 요청(그 과 과장 승인)으로
  const canBook = useCallback((r?: ResourceOpt | null) => !!r && reservableTeams.length > 0, [reservableTeams]);
  // 우리 과 장비가 아님 (예약하면 승인 요청이 된다)
  const isForeign = useCallback(
    (r?: ResourceOpt | null) => !!r?.ownerTeam && !reservableTeams.some((t) => t.id === r.ownerTeam!.id),
    [reservableTeams]
  );

  // 대여 목록 — 기간 필터 지정 시 그 범위, 없으면 어제~60일 뒤 (과거 조회는 기간 필터로)
  const load = useCallback(async () => {
    let fromISO: string, toISO: string;
    if (rangeFrom && rangeTo) {
      fromISO = new Date(rangeFrom + "T00:00:00").toISOString();
      toISO = new Date(rangeTo + "T23:59:59").toISOString();
    } else {
      const from = new Date(); from.setDate(from.getDate() - 1);
      const to = new Date(); to.setDate(to.getDate() + 60);
      fromISO = from.toISOString(); toISO = to.toISOString();
    }
    try {
      const res = await fetch(`/api/reservations?from=${fromISO}&to=${toISO}`);
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setList(data.reservations ?? []);
      setErr("");
    } catch {
      setErr("예약 목록을 불러오지 못했어요. 네트워크 확인 후 새로고침해주세요.");
    } finally {
      setListLoaded(true);
    }
  }, [rangeFrom, rangeTo]);

  useEffect(() => { load(); }, [load]);
  useAutoRefresh(() => {
    load();
    if (view === "rtl") fetchRtl();
  }, ["reservation"]);
  refreshRef.current = () => { load(); fetchRtl(); fetchResWeek(); };

  async function removeReservation(id: string) {
    const confirmed = await confirm({
      title: "예약 삭제", message: "이 예약을 삭제할까요? 목록에서 사라집니다.",
      confirmText: "삭제", cancelText: "닫기", danger: true,
    });
    if (!confirmed) return false;
    try {
      const res = await fetch(`/api/reservations/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "삭제 실패"); return false; }
      refreshRef.current();
      return true;
    } catch {
      setErr("네트워크 오류로 삭제하지 못했어요.");
      return false;
    }
  }

  // 반납 체크리스트 — 확인 모달을 띄우고, 제출하면 체크 결과를, 닫으면 null을 돌려준다
  const [returnAsk, setReturnAsk] = useState<{ count: number; resolve: (c: ReturnCheckInput | null) => void } | null>(null);
  const askReturnCheck = (count: number) => new Promise<ReturnCheckInput | null>((resolve) => setReturnAsk({ count, resolve }));

  async function markReturned(id: string) {
    return markReturnedBulk([id]);
  }

  // 한 건 또는 여러 건 반납 (묶음 예약·타임라인 그룹) — 체크리스트는 한 번만 작성
  async function markReturnedBulk(ids: string[]) {
    if (ids.length === 0) return false;
    const check = await askReturnCheck(ids.length);
    if (!check) return false;
    try {
      const res = ids.length === 1
        ? await fetch(`/api/reservations/${ids[0]}/return`, {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ check }),
          })
        : await fetch("/api/reservations/return-bulk", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, check }),
          });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "반납 처리 실패"); return false; }
      setErr(data.skipped?.length > 0 ? `일부는 처리하지 못했어요: ${data.skipped.map((s: any) => `${s.name}(${s.reason})`).join(", ")}` : "");
      refreshRef.current();
      return true;
    } catch {
      setErr("네트워크 오류로 반납 처리하지 못했어요.");
      return false;
    }
  }

  const isReturnManager = ["admin", "manager", "deputy", "secretary"].includes(user?.role ?? ""); // 관리자·부장단 (서버 canMarkReturned와 같게)
  function canReturnUi(r: ReservationItem) {
    if (r.reservedBy?.id === user?.id || isReturnManager) return true;
    const res = resources.find((x) => x.id === r.resource?.id);
    return res?.manager?.id === user?.id;
  }

  // 목록 필터 — 검색어(장비명·예약자·메모) + 상태, 이후 같은 시간·팀·예약자 묶음으로 그룹핑
  const shownGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = list
      .map((r) => ({ r, st: rsvState(r) }))
      .filter(({ r, st }) => {
        if (mineOnly && r.reservedBy?.id !== user?.id) return false;
        if (statusFilter !== "all" && st !== statusFilter) return false;
        if (categoryFilter !== "all" && resCatId.get(r.resource?.id ?? "") !== categoryFilter) return false;
        if (!q) return true;
        return (r.resource?.name ?? "").toLowerCase().includes(q)
          || (r.reservedBy?.name ?? "").toLowerCase().includes(q)
          || (r.note ?? "").toLowerCase().includes(q);
      });
    const map = new Map<string, ReservationItem[]>();
    for (const { r } of filtered) {
      const key = [r.startAt, r.endAt, r.team?.id ?? "", r.reservedBy?.id ?? "", r.status].join("|");
      const arr = map.get(key);
      if (arr) arr.push(r); else map.set(key, [r]);
    }
    return Array.from(map.entries())
      .map(([key, items]) => ({ key, items, st: rsvState(items[0]) }))
      .sort((a, b) =>
        STATE_ORDER.indexOf(a.st) - STATE_ORDER.indexOf(b.st)
        || new Date(a.items[0].startAt).getTime() - new Date(b.items[0].startAt).getTime()
      );
  }, [list, query, statusFilter, categoryFilter, resCatId, mineOnly, user?.id]);

  const statusCount = (s: RsvState) => list.filter((r) => rsvState(r) === s).length;

  const fmt = (d: string) =>
    new Date(d).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
  const fmtShort = (d: string) =>
    new Date(d).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

  if (resources.length === 0) {
    return (
      <div className="card" style={{ padding: 40, textAlign: "center", color: "var(--ink-faint)" }}>
        등록된 자원이 없습니다. 관리자가 자원을 등록하면 여기서 예약할 수 있어요.
      </div>
    );
  }

  return (
    <div className="rsv2">
      {/* 상단 툴바 — 뷰 전환 + 예약 버튼 */}
      <div className="rsv2-topbar">
        <div className="seg" role="tablist" aria-label="보기 전환">
          <button className={view === "rtl" ? "on" : ""} onClick={() => setView("rtl")}>타임라인</button>
          <button className={view === "list" ? "on" : ""} onClick={() => setView("list")}>대여 내역</button>
        </div>
        {canReserve && (
          <button className="btn btn-primary rsv2-book" onClick={() => { setModalInit(null); setModalOpen(true); }}>
            <Icon name="plus" size={16} strokeWidth={2.5} /> 예약하기
          </button>
        )}
      </div>

      {err && <p className="err-msg">{err}</p>}

      {/* 다른 과 장비 대여 요청 — 승인할 것(과장) · 내가 보낸 것 */}
      <BorrowRequests onChanged={() => refreshRef.current?.()} />

      {/* 장비별 타임라인 — 왼쪽 분류·장비 패널 + 하루 가로 타임라인 / 장비 주간 뷰 */}
      {view === "rtl" && (() => {
        const hm = (iso: string) => {
          const d = new Date(iso);
          return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        };
        const selRes = rtlSel.type === "res" ? resources.find((x) => x.id === rtlSel.id) ?? null : null;
        // 하루 타임라인에 보여줄 그룹 — 분류 선택 시 그 분류만
        const shownGroups = rtlSel.type === "cat" ? rtlGroups.filter((g) => g.id === rtlSel.id) : rtlGroups;

        /* 왼쪽 패널 — 즐겨찾기 + 분류 트리 (분류 클릭=하루 타임라인, 장비 클릭=주간 뷰) */
        const statusDot = (r: ResourceOpt) =>
          r.status && r.status !== "available"
            ? <span className={`rtl-side-st ${r.status === "broken" ? "bad" : "warn"}`} title={r.status === "broken" ? "고장" : "수리·점검 중"} />
            : null;
        const favList = resources.filter((r) => favs.has(r.id));
        const sidebar = (
          <aside className="rtl-side">
            {favList.length > 0 && (
              <>
                <div className="rtl-side-label">★ 즐겨찾기</div>
                {favList.map((r) => (
                  <button
                    key={`fav-${r.id}`}
                    className={`rtl-side-item sub fav${rtlSel.type === "res" && rtlSel.id === r.id ? " on" : ""}`}
                    onClick={() => setRtlSel({ type: "res", id: r.id })}
                    title={r.name}
                  >
                    {r.name}{statusDot(r)}{teams.length > 1 && (!r.ownerTeam ? <span className="rtl-shared">공용</span> : isForeign(r) && <span className="rtl-shared" title="다른 과 장비 — 예약하면 그 과 과장에게 승인 요청이 가요">{r.ownerTeam.name}</span>)}
                  </button>
                ))}
                <div className="rtl-side-sep" />
              </>
            )}
            <button className={`rtl-side-item root${rtlSel.type === "all" ? " on" : ""}`} onClick={() => setRtlSel({ type: "all" })}>
              전체 장비 <b>{resources.length}</b>
            </button>
            {rtlGroups.map((g) => (
              <Fragment key={g.id}>
                <button
                  className={`rtl-side-item${rtlSel.type === "cat" && rtlSel.id === g.id ? " on" : ""}`}
                  onClick={() => setRtlSel({ type: "cat", id: g.id })}
                >
                  <span className="dot" style={{ background: g.color }} />
                  {g.name}
                  {g.items.some((x) => x.status && x.status !== "available") && <span className="rtl-side-st warn" title="수리중·고장 장비 있음" />}
                  <b>{g.items.length}</b>
                </button>
                {(rtlSel.type === "cat" && rtlSel.id === g.id) || (rtlSel.type === "res" && g.items.some((x) => x.id === rtlSel.id)) ? (
                  g.items.map((r) => (
                    <button
                      key={r.id}
                      className={`rtl-side-item sub${rtlSel.type === "res" && rtlSel.id === r.id ? " on" : ""}`}
                      onClick={() => setRtlSel({ type: "res", id: r.id })}
                      title={r.name}
                    >
                      {r.name}{statusDot(r)}{teams.length > 1 && (!r.ownerTeam ? <span className="rtl-shared">공용</span> : isForeign(r) && <span className="rtl-shared" title="다른 과 장비 — 예약하면 그 과 과장에게 승인 요청이 가요">{r.ownerTeam.name}</span>)}
                    </button>
                  ))
                ) : null}
              </Fragment>
            ))}
          </aside>
        );

        /* ── 주간 뷰 — 장비 하나, 7일 × 세로 시간축 ── */
        if (rtlSel.type === "res") {
          const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
          const bad = selRes?.status && selRes.status !== "available";
          const clickable = canReserve && !bad && canBook(selRes);
          const sObj = new Date(weekStart + "T00:00:00"), eObj = new Date(addDays(weekStart, 6) + "T00:00:00");
          const now = new Date();
          const nowDay = todayYmd;
          const nowPctV = (now.getHours() * 60 + now.getMinutes()) / (24 * 60) * 100;
          return (
            <div className="rtl-layout">
              {sidebar}
              <div className="rtl-main">
                <div className="rsv2-filters rtw-toolbar">
                  <span className="rtw-title">
                    {selRes?.name ?? "장비"}
                    {selRes?.ownerTeam && isForeign(selRes) && <span className="rtl-shared" title="다른 과 장비 — 예약하면 그 과 과장에게 승인 요청이 가요">{selRes.ownerTeam.name} 장비 · 승인 필요</span>}
                    {selRes && (
                      <button
                        type="button"
                        className={`rtl-fav-btn${favs.has(selRes.id) ? " on" : ""}`}
                        title={favs.has(selRes.id) ? "즐겨찾기 해제" : "즐겨찾기 추가"}
                        onClick={() => toggleFav(selRes.id)}
                      >
                        {favs.has(selRes.id) ? "★" : "☆"}
                      </button>
                    )}
                    {bad && <span className={`status-pill ${selRes?.status === "broken" ? "pill-broken" : "pill-maint"}`}>{selRes?.status === "broken" ? "고장" : "수리중"}</span>}
                  </span>
                  <div className="avb-nav">
                    <button className="avb-nav-btn" aria-label="이전 주" onClick={() => setWeekStart(addDays(weekStart, -7))}>‹</button>
                    <button className="avb-nav-btn" onClick={() => {
                      const d = new Date(); d.setDate(d.getDate() - d.getDay());
                      const p = (n: number) => String(n).padStart(2, "0");
                      setWeekStart(`${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`);
                    }}>이번 주</button>
                    <button className="avb-nav-btn" aria-label="다음 주" onClick={() => setWeekStart(addDays(weekStart, 7))}>›</button>
                    <span className="avb-range">{sObj.getMonth() + 1}/{sObj.getDate()} ~ {eObj.getMonth() + 1}/{eObj.getDate()}</span>
                  </div>
                </div>
                <div className="card rtl-card">
                  <div className="rtl-scroll">
                    <div className="rtw">
                      {/* 요일 헤더 */}
                      <div className="rtw-head">
                        <div className="rtw-hcol" />
                        {days.map((day) => {
                          const d = new Date(day + "T00:00:00");
                          const wd = d.getDay();
                          return (
                            <div key={day} className={`rtw-dh${day === todayYmd ? " today" : ""}${wd === 0 ? " sun" : wd === 6 ? " sat" : ""}`}>
                              {d.getMonth() + 1}/{d.getDate()} ({["일", "월", "화", "수", "목", "금", "토"][wd]})
                            </div>
                          );
                        })}
                      </div>
                      <div className="rtw-body">
                        {/* 시간 라벨 열 */}
                        <div className="rtw-hcol">
                          {Array.from({ length: 12 }, (_, i) => i * 2).map((h) => (
                            <span key={h} className="rtw-hlabel" style={{ top: `${(h / 24) * 100}%` }}>{String(h).padStart(2, "0")}</span>
                          ))}
                        </div>
                        {days.map((day) => {
                          const dStart = new Date(day + "T00:00:00").getTime();
                          const dEnd = dStart + 86_400_000;
                          const blocks = resWeekRaw.filter((r) => new Date(r.startAt).getTime() < dEnd && new Date(r.endAt).getTime() > dStart);
                          return (
                            <div
                              key={day}
                              className={`rtw-col${clickable ? " can" : ""}${bad ? " off" : ""}${day === todayYmd ? " today" : ""}`}
                              onMouseDown={clickable ? (e) => {
                                if (e.button !== 0 || e.target !== e.currentTarget) return;
                                e.preventDefault();
                                const rect = e.currentTarget.getBoundingClientRect();
                                dragRef.current = { kind: "vselect", resId: rtlSel.id, day, rect, startX: e.clientX, startY: e.clientY, moved: false };
                                const h = snapH(fracToHourV(e.clientY, rect));
                                setDragSelV({ day, h1: h, h2: h });
                              } : undefined}
                              onTouchStart={clickable ? (e) => {
                                if (e.target !== e.currentTarget) return;
                                const rect = e.currentTarget.getBoundingClientRect();
                                startLongPress(e, (x, y) => {
                                  dragRef.current = { kind: "vselect", resId: rtlSel.id, day, rect, startX: x, startY: y, moved: true };
                                  const h = snapH(fracToHourV(y, rect));
                                  setDragSelV({ day, h1: h, h2: h });
                                });
                              } : undefined}
                              onTouchMove={moveLongPress}
                              onTouchEnd={cancelLongPress}
                            >
                              {blocks.map((r) => {
                                const returned = r.status === "returned";
                                const pending = r.status === "pending";
                                const adj = !returned && barAdj?.id === r.id ? barAdj : null;
                                const s0 = new Date(r.startAt).getTime() + (adj?.dS ?? 0) * 3600_000;
                                const e0 = new Date(r.endAt).getTime() + (adj?.dE ?? 0) * 3600_000;
                                if (e0 <= dStart || s0 >= dEnd) return null;
                                const top = (Math.max(s0, dStart) - dStart) / 86_400_000 * 100;
                                const bottom = (Math.min(e0, dEnd) - dStart) / 86_400_000 * 100;
                                const color = resources.find((x) => x.id === r.resource?.id)?.category?.color ?? "#8b95a1"; // 장비 분류 색
                                const mine = r.reservedBy?.id === user?.id;
                                const movable = !returned && !pending && (mine || user?.role === "admin");
                                // 라벨 — 이 날에 걸친 구간만 (하루 전체면 '종일')
                                const hmOf = (t: number) => { const d2 = new Date(t); return `${String(d2.getHours()).padStart(2, "0")}:${String(d2.getMinutes()).padStart(2, "0")}`; };
                                const clS = s0 < dStart ? "00:00" : hmOf(s0);
                                const clE = e0 > dEnd ? "24:00" : hmOf(e0);
                                const timeLabel = clS === "00:00" && (clE === "24:00" || clE === "00:00") ? "종일" : `${clS}~${clE}`;
                                return (
                                  <button
                                    key={r.id} type="button"
                                    className={`rtw-block${mine ? " mine" : ""}${returned ? " done" : ""}${pending ? " pending" : ""}${movable ? " movable" : ""}${adj ? " moving" : ""}`}
                                    style={{ top: `${top}%`, height: `${Math.max(2.4, bottom - top)}%`, background: `color-mix(in srgb, ${color} ${returned ? 8 : 18}%, transparent)`, borderColor: returned ? `color-mix(in srgb, ${color} 45%, transparent)` : color, color }}
                                    title={`${r.reservedBy?.name ?? "?"}\n${fmtShort(r.startAt)} ~ ${fmtShort(r.endAt)}${returned ? "\n반납 완료" : ""}${pending ? "\n대여 요청 — 장비 과 과장 승인 대기" : ""}${r.note ? `\n${r.note}` : ""}${movable ? "\n위아래로 끌면 시간 이동" : ""}`}
                                    onMouseDown={(e) => {
                                      e.stopPropagation();
                                      if (e.button !== 0) return;
                                      e.preventDefault();
                                      const rect = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                                      // 클릭(안 움직임)은 finishDrag에서 상세로, 드래그는 시간 이동으로
                                      dragRef.current = { kind: "vmove", resId: rtlSel.id, r, canMove: movable, rect, startX: e.clientX, startY: e.clientY, moved: false };
                                    }}
                                  >
                                    {pending ? "⏳ " : ""}{r.reservedBy?.name ?? ""} {timeLabel}{returned ? " ✓" : ""}
                                  </button>
                                );
                              })}
                              {dragSelV?.day === day && (
                                <span className="rtw-sel" style={{ top: `${(dragSelV.h1 / 24) * 100}%`, height: `${Math.max(2, ((dragSelV.h2 - dragSelV.h1) / 24) * 100)}%` }}>
                                  {fmtH(dragSelV.h1)}~{fmtH(dragSelV.h2)}
                                </span>
                              )}
                              {mounted && day === nowDay && <span className="rtw-now" style={{ top: `${nowPctV}%` }} aria-hidden />}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  <p className="rsv-tip">세로로 드래그해서 시간을 정하면 바로 예약할 수 있어요 · 블록을 클릭하면 상세</p>
                </div>
              </div>
            </div>
          );
        }

        /* ── 하루 타임라인 — 전체/분류 ── */
        const dayStart = new Date(rtlDate + "T00:00:00").getTime();
        const winS = dayStart + HOUR_S * 3600_000;
        const winE = dayStart + HOUR_E * 3600_000;
        const winSpan = winE - winS;
        const dayEnd = dayStart + 86_400_000;
        const now = Date.now();
        const nowPct = mounted && rtlDate === todayYmd && now >= winS && now <= winE ? ((now - winS) / winSpan) * 100 : null;
        const dObj = new Date(rtlDate + "T00:00:00");
        const dow = ["일", "월", "화", "수", "목", "금", "토"][dObj.getDay()];
        const hourMarks: number[] = [];
        for (let h = HOUR_S; h < HOUR_E; h += 2) hourMarks.push(h);
        return (
          <div className="rtl-layout">
            {sidebar}
            <div className="rtl-main">
              <div className="rsv2-filters">
                <div className="rsv2-search">
                  <Icon name="search" size={15} />
                  <input value={rtlQuery} onChange={(e) => setRtlQuery(e.target.value)} placeholder="장비 이름 검색" aria-label="장비 검색" />
                  {rtlQuery && <button className="rsv2-clear" aria-label="지우기" onClick={() => setRtlQuery("")}>×</button>}
                </div>
                <button
                  type="button"
                  className={`chip chip-btn${rtlFreeOnly ? " sel" : ""}`}
                  onClick={() => setRtlFreeOnly((v) => !v)}
                  title="이 날 예약이 하나도 없는 장비만 표시"
                >
                  빈 장비만
                </button>
                <div className="avb-nav">
                  <button className="avb-nav-btn" aria-label="이전 날" onClick={() => setRtlDate(addDays(rtlDate, -1))}>‹</button>
                  <button className="avb-nav-btn" onClick={() => setRtlDate(todayYmd)}>오늘</button>
                  <button className="avb-nav-btn" aria-label="다음 날" onClick={() => setRtlDate(addDays(rtlDate, 1))}>›</button>
                  <DateField className="rtl-date" value={rtlDate} onChange={(v) => v && setRtlDate(v)} aria-label="날짜 선택" variant="inline" short />
                  <span className="avb-range">{dObj.getMonth() + 1}/{dObj.getDate()} ({dow}){rtlDate === todayYmd ? " · 오늘" : ""}</span>
                </div>
              </div>
              <div className="card rtl-card">
                <div className="rtl-scroll">
                  <div className="rtl-inner">
                    {/* 시간축 헤더 */}
                    <div className="rtl-row rtl-headrow">
                      <div className="rtl-res rtl-res-h">장비</div>
                      <div className="rtl-track rtl-track-h">
                        {hourMarks.map((h) => (
                          <span key={h} className="rtl-hour" style={{ left: `${((h - HOUR_S) / (HOUR_E - HOUR_S)) * 100}%` }}>{String(h).padStart(2, "0")}</span>
                        ))}
                      </div>
                    </div>
                    {shownGroups.length === 0 && <div className="avb-empty">검색 결과가 없습니다.</div>}
                    {shownGroups.map((g) => {
                      const closed = rtlSel.type === "all" && rtlClosed.has(g.id);
                      return (
                        <Fragment key={g.id}>
                          {rtlSel.type === "all" && (
                            <div className="rtl-cat">
                              <button
                                type="button" className="avb-cat-toggle" aria-expanded={!closed}
                                onClick={() => setRtlClosed((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(g.id)) next.delete(g.id); else next.add(g.id);
                                  return next;
                                })}
                              >
                                <span className={`rsv-caret${closed ? "" : " open"}`} aria-hidden>▸</span>
                                <span className="dot" style={{ background: g.color }} />
                                {g.name} <span className="kb-count">{g.items.length}</span>
                              </button>
                            </div>
                          )}
                          {!closed && g.items.map((res) => {
                            const bad = res.status && res.status !== "available";
                            const allDayItems = rtlByResource.get(res.id) ?? [];
                            // 팀 필터 — 선택 팀의 예약 바만 표시
                            const items = rtlTeam === "all" ? allDayItems : allDayItems.filter((r) => r.team?.id === rtlTeam);
                            // '빈 장비만' — 이 날 예약(booked)이 있는 장비·수리중 장비는 숨김
                            if (rtlFreeOnly && (bad || items.some((r) => r.status === "booked"))) return null;
                            const clickable = canReserve && !bad && canBook(res);
                            const startSelect = (x: number, y: number, rect: DOMRect, preMoved: boolean) => {
                              dragRef.current = { kind: "select", resId: res.id, rect, startX: x, startY: y, moved: preMoved };
                              const h = snapH(fracToHour(x, rect));
                              setDragSel({ resId: res.id, h1: h, h2: h });
                            };
                            return (
                              <div className="rtl-row" key={res.id}>
                                <div className={`rtl-res${bad ? " off" : ""}`}>
                                  <button
                                    type="button"
                                    className={`rtl-fav-btn sm${favs.has(res.id) ? " on" : ""}`}
                                    title={favs.has(res.id) ? "즐겨찾기 해제" : "즐겨찾기 추가"}
                                    onClick={() => toggleFav(res.id)}
                                  >
                                    {favs.has(res.id) ? "★" : "☆"}
                                  </button>
                                  <button type="button" className="rtl-res-link" title={`${res.name} — 주간 보기`} onClick={() => setRtlSel({ type: "res", id: res.id })}>
                                    {res.name}
                                  </button>
                                  {res.ownerTeam && isForeign(res) && (
                                    <span className="rtl-shared rtl-owner" style={{ ["--c" as string]: res.ownerTeam.color }} title={`${res.ownerTeam.name} 장비 — 예약하면 그 과 과장에게 승인 요청이 가요`} aria-label={`${res.ownerTeam.name} 장비`}>
                                      {res.ownerTeam.name}
                                    </span>
                                  )}
                                  {bad && <span className={`status-pill ${res.status === "broken" ? "pill-broken" : "pill-maint"}`}>{res.status === "broken" ? "고장" : "수리중"}</span>}
                                </div>
                                <div
                                  className={`rtl-track${clickable ? " can" : ""}${bad ? " off" : ""}`}
                                  title={bad ? (res.status === "broken" ? "고장" : "수리·점검 중") : clickable ? "드래그해서 시간을 정하면 바로 예약" : undefined}
                                  onMouseDown={clickable ? (e) => {
                                    if (e.button !== 0 || e.target !== e.currentTarget) return;
                                    e.preventDefault();
                                    startSelect(e.clientX, e.clientY, e.currentTarget.getBoundingClientRect(), false);
                                  } : undefined}
                                  onTouchStart={clickable ? (e) => {
                                    if (e.target !== e.currentTarget) return;
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    startLongPress(e, (x, y) => startSelect(x, y, rect, true)); // 길게 누르면 드래그 선택
                                  } : undefined}
                                  onTouchMove={moveLongPress}
                                  onTouchEnd={cancelLongPress}
                                >
                                  {items.map((r) => {
                                    const returned = r.status === "returned";
                                    const pending = r.status === "pending";
                                    const adj = !returned && barAdj?.id === r.id ? barAdj : null;
                                    const s0 = new Date(r.startAt).getTime() + (adj?.dS ?? 0) * 3600_000;
                                    const e0 = new Date(r.endAt).getTime() + (adj?.dE ?? 0) * 3600_000;
                                    const s = Math.max(s0, winS), e = Math.min(e0, winE);
                                    if (e <= winS || s >= winE) return null;
                                    const left = ((s - winS) / winSpan) * 100;
                                    const width = Math.min(100 - left, Math.max(2.2, ((e - s) / winSpan) * 100));
                                    const color = resources.find((x) => x.id === r.resource?.id)?.category?.color ?? "#8b95a1"; // 장비 분류 색
                                    const mine = r.reservedBy?.id === user?.id;
                                    const movable = !returned && !pending && (mine || user?.role === "admin"); // 승인 대기 요청은 옮길 수 없다
                                    const contL = s0 < dayStart, contR = e0 > dayEnd;
                                    return (
                                      <button
                                        key={r.id} type="button"
                                        className={`rtl-bar${mine ? " mine" : ""}${returned ? " done" : ""}${pending ? " pending" : ""}${contL ? " cl" : ""}${contR ? " cr" : ""}${movable ? " movable" : ""}${adj ? " moving" : ""}`}
                                        style={{ left: `${left}%`, width: `${width}%`, background: `color-mix(in srgb, ${color} ${returned ? 8 : 16}%, transparent)`, borderColor: returned ? `color-mix(in srgb, ${color} 45%, transparent)` : color, color }}
                                        title={`${r.resource?.name ?? ""} · ${r.reservedBy?.name ?? "?"}\n${fmtShort(r.startAt)} ~ ${fmtShort(r.endAt)}${returned ? "\n반납 완료" : ""}${pending ? "\n대여 요청 — 장비 과 과장 승인 대기" : ""}${r.note ? `\n${r.note}` : ""}${movable ? "\n좌우로 끌면 이동 · 끝을 잡으면 시간 조절" : ""}`}
                                        onMouseDown={(e) => {
                                          e.stopPropagation();
                                          if (e.button !== 0) return;
                                          e.preventDefault();
                                          const track = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
                                          dragRef.current = { kind: "move", resId: res.id, r, canMove: movable, rect: track, startX: e.clientX, startY: e.clientY, moved: false };
                                        }}
                                      >
                                        {movable && !contL && (
                                          <i
                                            className="rtl-rz l" aria-hidden
                                            onMouseDown={(e) => {
                                              e.stopPropagation();
                                              if (e.button !== 0) return;
                                              e.preventDefault();
                                              const track = (e.currentTarget.closest(".rtl-track") as HTMLElement).getBoundingClientRect();
                                              dragRef.current = { kind: "rzl", resId: res.id, r, canMove: true, rect: track, startX: e.clientX, startY: e.clientY, moved: false };
                                            }}
                                          />
                                        )}
                                        <span className="rtl-bar-nm">
                                          {contL ? "◀ " : ""}{pending ? "⏳ " : ""}{r.reservedBy?.name ?? ""} {hm(r.startAt)}~{hm(r.endAt)}{returned ? " ✓" : ""}{contR ? " ▶" : ""}
                                        </span>
                                        {movable && !contR && (
                                          <i
                                            className="rtl-rz r" aria-hidden
                                            onMouseDown={(e) => {
                                              e.stopPropagation();
                                              if (e.button !== 0) return;
                                              e.preventDefault();
                                              const track = (e.currentTarget.closest(".rtl-track") as HTMLElement).getBoundingClientRect();
                                              dragRef.current = { kind: "rzr", resId: res.id, r, canMove: true, rect: track, startX: e.clientX, startY: e.clientY, moved: false };
                                            }}
                                          />
                                        )}
                                      </button>
                                    );
                                  })}
                                  {dragSel?.resId === res.id && (() => {
                                    // 드래그 선택이 기존 예약(booked)과 겹치면 빨갛게 경고
                                    const selS = dayStart + dragSel.h1 * 3600_000, selE = dayStart + dragSel.h2 * 3600_000;
                                    const clash = items.some((r) =>
                                      r.status === "booked" && new Date(r.startAt).getTime() < selE && new Date(r.endAt).getTime() > selS && dragSel.h2 > dragSel.h1
                                    );
                                    return (
                                      <span
                                        className={`rtl-selbox${clash ? " clash" : ""}`}
                                        style={{
                                          left: `${((dragSel.h1 - HOUR_S) / HOURS_SPAN) * 100}%`,
                                          width: `${Math.max(1.5, ((dragSel.h2 - dragSel.h1) / HOURS_SPAN) * 100)}%`,
                                        }}
                                      >
                                        {dragSel.h2 > dragSel.h1 && <b>{clash ? "겹침! " : ""}{fmtH(dragSel.h1)}~{fmtH(dragSel.h2)}</b>}
                                      </span>
                                    );
                                  })()}
                                  {nowPct !== null && <span className="rtl-now" style={{ left: `${nowPct}%` }} aria-hidden />}
                                </div>
                              </div>
                            );
                          })}
                        </Fragment>
                      );
                    })}
                  </div>
                </div>
                <p className="rsv-tip">빈 곳을 <b>드래그</b>하면 그 시간대로 바로 예약 · 내 예약 막대는 <b>좌우로 끌어</b> 시간 이동 · 장비 이름을 클릭하면 주간 보기</p>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 리스트 뷰 */}
      {view === "list" && (
        <>
          <div className="rsv2-filters">
            <div className="rsv2-search">
              <Icon name="search" size={15} />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="장비·예약자·메모 검색" aria-label="예약 검색" />
              {query && <button className="rsv2-clear" aria-label="지우기" onClick={() => setQuery("")}>×</button>}
            </div>
            <button type="button" className={`chip chip-btn${mineOnly ? " sel" : ""}`} onClick={() => setMineOnly((v) => !v)}>내 예약만</button>
            {/* 종류(분류) 필터 */}
            <select className="rsv2-select" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} aria-label="종류 필터">
              <option value="all">전체 종류</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
            {/* 기간 필터 */}
            <div className="rsv2-range">
              <span className="rsv2-range-label">기간</span>
              <DateField value={rangeFrom} onChange={(v) => setRangeFrom(v)} aria-label="시작일" variant="inline" short />
              <span className="rsv2-range-sep">~</span>
              <DateField value={rangeTo} min={rangeFrom || undefined} onChange={(v) => setRangeTo(v)} aria-label="종료일" variant="inline" short />
              {(rangeFrom || rangeTo) && <button type="button" className="rsv2-clear" aria-label="기간 초기화" onClick={() => { setRangeFrom(""); setRangeTo(""); }}>×</button>}
            </div>
          </div>

          {/* 상태 필터 칩 */}
          <div className="rsv2-chips">
            <button className={`chip chip-btn${statusFilter === "all" ? " sel" : ""}`} onClick={() => setStatusFilter("all")}>
              전체 <b>{list.length}</b>
            </button>
            {STATE_ORDER.map((s) => {
              const n = statusCount(s);
              if (n === 0) return null;
              return (
                <button key={s} className={`chip chip-btn${statusFilter === s ? " sel" : ""}`} onClick={() => setStatusFilter(s)}>
                  {s === "overdue" && "⚠ "}{STATE_LABEL[s]} <b>{n}</b>
                </button>
              );
            })}
          </div>

          {!listLoaded && list.length === 0 ? (
            <div className="card rsv2-empty">불러오는 중…</div>
          ) : shownGroups.length === 0 ? (
            <div className="card rsv2-empty">
              {list.length === 0
                ? (rangeFrom && rangeTo ? "이 기간에 예약이 없어요." : "아직 예약이 없어요. 위 예약하기 버튼으로 첫 예약을 해보세요!")
                : "조건에 맞는 예약이 없습니다."}
            </div>
          ) : (
            <div className="rsv2-list">
              {shownGroups.map(({ key, items, st }) => {
                const r = items[0];
                const single = items.length === 1;
                const open = openGroups.has(key);
                const days = Math.ceil((new Date(r.endAt).getTime() - new Date(r.startAt).getTime()) / 86400_000);
                // 본인이 올린 예약 또는 시스템 관리자 — 삭제는 모든 상태, 수정은 진행 중(반납 전)만
                const isOwnerOrAdmin = r.reservedBy?.id === user?.id || user?.role === "admin";
                const canDelete = isOwnerOrAdmin;
                const canEdit = isOwnerOrAdmin && st !== "returned" && st !== "pending"; // 승인 대기 요청은 취소 후 다시 요청
                const canReturn = (st === "inuse" || st === "overdue") && canReturnUi(r);
                return (
                  <div className={`rsv2-item${st === "returned" ? " done" : ""}${single ? "" : " rsv2-item-group"}`} key={key}>
                    <div className="rsv2-item-body">
                      <div className="rsv2-item-top">
                        {single ? (
                          <span className="rsv2-item-name">{r.resource?.name ?? "?"}</span>
                        ) : (
                          <button
                            type="button" className="rsv2-item-name rsv2-group-toggle" aria-expanded={open}
                            onClick={() => setOpenGroups((prev) => {
                              const next = new Set(prev);
                              if (next.has(key)) next.delete(key); else next.add(key);
                              return next;
                            })}
                          >
                            장비 {items.length}개 <span className="rsv2-group-arrow" aria-hidden>{open ? "▲" : "▼"}</span>
                          </button>
                        )}
                        <span className={`rsv-st rsv-st-${st}`}>{st === "overdue" && "⚠ "}{STATE_LABEL[st]}</span>
                        {days >= 2 && <span className="rsv-days">{days}일</span>}
                      </div>
                      <div className="rsv2-item-period">{fmtShort(r.startAt)} ~ {fmtShort(r.endAt)}</div>
                      <div className="rsv2-item-meta">
                        <span className="rsv2-item-by">{r.reservedBy?.name}</span>
                        {r.note && <span className="rsv2-item-note">· {r.note}</span>}
                        {st === "returned" && r.returnedAt && <span className="rsv2-item-note">· 반납 {fmt(r.returnedAt)}{r.returnedByName ? ` (${r.returnedByName})` : ""}</span>}
                      </div>
                      {!single && !open && (
                        <div className="rsv2-group-preview">
                          {items.map((it) => it.resource?.name ?? "?").slice(0, 4).join(", ")}{items.length > 4 ? ` 외 ${items.length - 4}개` : ""}
                        </div>
                      )}
                      {!single && open && (
                        <div className="rsv2-group-list">
                          {items.map((it) => (
                            <div className="tlg-row" key={it.id}>
                              <span className="tlg-name">{it.resource?.name ?? "?"}</span>
                              <span className="tlg-actions">
                                {canReturn && canReturnUi(it) && <button className="btn btn-primary btn-sm" onClick={() => markReturned(it.id)}>반납</button>}
                                {canEdit && <button className="btn btn-line btn-sm" onClick={() => setEditing(it)}>수정</button>}
                                {canDelete && <button className="btn btn-danger btn-sm" onClick={() => removeReservation(it.id)}>삭제</button>}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                    {single && (canEdit || canDelete || canReturn) && (
                      <div className="rsv2-item-actions">
                        {canReturn && <button className="btn btn-primary btn-sm" onClick={() => markReturned(r.id)}>반납</button>}
                        {canEdit && <button className="btn btn-line btn-sm" onClick={() => setEditing(r)}>수정</button>}
                        {canDelete && <button className="btn btn-danger btn-sm" onClick={() => removeReservation(r.id)}>삭제</button>}
                      </div>
                    )}
                    {/* 묶음 예약 — 반납 가능한 건 전부 한 번에 */}
                    {!single && canReturn && (
                      <div className="rsv2-item-actions">
                        <button
                          className="btn btn-primary btn-sm"
                          onClick={() => markReturnedBulk(items.filter((it) => canReturnUi(it)).map((it) => it.id))}
                        >
                          모두 반납 ({items.filter((it) => canReturnUi(it)).length})
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {returnAsk && (
        <ReturnCheckModal
          count={returnAsk.count}
          onClose={() => { returnAsk.resolve(null); setReturnAsk(null); }}
          onSubmit={(c) => { returnAsk.resolve(c); setReturnAsk(null); }}
        />
      )}

      {/* 타임라인 묶음 상세 — 같은 시간·예약자의 장비 여러 개 */}
      {tlGroup && tlGroup.length > 0 && (
        <div className="modal-overlay" onClick={() => setTlGroup(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <ModalClose onClose={() => setTlGroup(null)} />
            <h2>{tlGroup.length > 1 ? `장비 ${tlGroup.length}개 예약` : tlGroup[0].resource?.name ?? "예약 상세"}</h2>
            <p className="rsv-form-hint" style={{ marginTop: -8 }}>
              <b>{tlGroup[0].reservedBy?.name ?? "?"}</b>
              · {fmt(tlGroup[0].startAt)} ~ {fmt(tlGroup[0].endAt)}
              {tlGroup[0].note ? ` · ${tlGroup[0].note}` : ""}
              {tlGroup[0].relatedTaskId && (
                <>
                  {" · "}
                  <a className="rsv-linkbtn" href={`/calendar?task=${tlGroup[0].relatedTaskId}`}>연동된 일정 보기 →</a>
                </>
              )}
            </p>
            {/* 반납 가능한 장비가 2개 이상이면 일괄 반납 */}
            {(() => {
              const returnable = tlGroup.filter((r) => {
                const st = rsvState(r);
                return (st === "inuse" || st === "overdue") && canReturnUi(r);
              });
              if (returnable.length < 2) return null;
              return (
                <button
                  className="btn btn-primary btn-sm"
                  style={{ marginBottom: 10 }}
                  onClick={async () => {
                    if (await markReturnedBulk(returnable.map((r) => r.id))) {
                      const ids = new Set(returnable.map((r) => r.id));
                      setTlGroup((g) => g?.map((x) => ids.has(x.id) ? { ...x, status: "returned" as const } : x) ?? null);
                    }
                  }}
                >
                  모두 반납 ({returnable.length})
                </button>
              );
            })()}
            <div className="tlg-list">
              {tlGroup.map((r) => {
                const st = rsvState(r);
                const isOwnerOrAdmin = r.reservedBy?.id === user?.id || user?.role === "admin";
                const canReturn = (st === "inuse" || st === "overdue") && canReturnUi(r);
                return (
                  <div className="tlg-row" key={r.id}>
                    <span className="tlg-name">{r.resource?.name ?? "?"}</span>
                    <span className={`rsv-st rsv-st-${st}`}>{st === "overdue" && "⚠ "}{STATE_LABEL[st]}</span>
                    <span className="tlg-actions">
                      {canReturn && (
                        <button className="btn btn-primary btn-sm" onClick={async () => {
                          if (await markReturned(r.id)) setTlGroup((g) => g?.map((x) => x.id === r.id ? { ...x, status: "returned" as const } : x) ?? null);
                        }}>반납</button>
                      )}
                      {isOwnerOrAdmin && st !== "returned" && st !== "pending" && (
                        <button className="btn btn-line btn-sm" onClick={() => { setTlGroup(null); setEditing(r); }}>수정</button>
                      )}
                      {isOwnerOrAdmin && (
                        <button className="btn btn-danger btn-sm" onClick={async () => {
                          if (await removeReservation(r.id)) setTlGroup((g) => {
                            const next = g?.filter((x) => x.id !== r.id) ?? [];
                            return next.length > 0 ? next : null;
                          });
                        }}>삭제</button>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {modalOpen && (
        <ReserveModal
          resources={resources}
          teams={reservableTeams}
          initial={modalInit}
          onClose={() => { setModalOpen(false); setModalInit(null); }}
          onRefresh={() => { load(); fetchRtl(); fetchResWeek(); }}
        />
      )}

      {editing && (
        <EditReservationModal
          resv={editing}
          teams={reservableTeams}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); load(); fetchRtl(); fetchResWeek(); }}
        />
      )}
    </div>
  );
}

/* ── 예약 수정 모달 — 장비는 고정, 기간·메모 수정 ── */
function EditReservationModal({
  resv, teams, onClose, onSaved,
}: {
  resv: ReservationItem; teams: TeamOpt[]; onClose: () => void; onSaved: () => void;
}) {
  const myTid = useMyTeamId();
  const toDate = (iso: string) => { const d = new Date(iso); const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const toTime = (iso: string) => { const d = new Date(iso); const p = (n: number) => String(n).padStart(2, "0"); return `${p(d.getHours())}:${p(d.getMinutes())}`; };
  const [form, setForm] = useState({
    teamId: resv.team?.id ?? pickMyTeam(teams, myTid), // 과 없는 예전 예약 — 내 과 먼저
    startDate: toDate(resv.startAt), endDate: toDate(resv.endAt),
    startTime: toTime(resv.startAt), endTime: toTime(resv.endAt),
    note: resv.note ?? "",
  });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const rentalDays = (() => {
    const s = new Date(form.startDate), e = new Date(form.endDate);
    if (isNaN(s.getTime()) || isNaN(e.getTime())) return 0;
    return Math.round((e.getTime() - s.getTime()) / 86400_000) + 1;
  })();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const res = await fetch(`/api/reservations/${resv.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          teamId: form.teamId,
          // 로컬시각 → ISO(UTC) 변환 — naive 문자열이면 UTC 서버에서 9시간 밀려 저장됨
          startAt: new Date(`${form.startDate}T${form.startTime}:00`).toISOString(),
          endAt: new Date(`${form.endDate}T${form.endTime}:00`).toISOString(),
          note: form.note,
        }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "수정 실패"); return; }
      onSaved();
    } catch {
      setErr("네트워크 오류로 저장하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>예약 수정</h2>
        <p className="rsv-form-hint" style={{ marginTop: -8 }}>장비 <b>{resv.resource?.name ?? "?"}</b> · 기간·메모를 수정할 수 있어요 (장비 변경은 삭제 후 다시 예약).</p>
        <form onSubmit={submit}>
          <div className="rsv2-daterow">
            <div className="field">
              <label>시작일</label>
              <DateField value={form.startDate}
                onChange={(v) => setForm((f) => ({ ...f, startDate: v, endDate: f.endDate < v ? v : f.endDate }))} />
            </div>
            <div className="field">
              <label>종료일 (반납일)</label>
              <DateField value={form.endDate} min={form.startDate} onChange={(v) => setForm({ ...form, endDate: v })} />
            </div>
            <div className="field">
              <label>수령 시각</label>
              <TimeField value={form.startTime} onChange={(v) => setForm({ ...form, startTime: v })} />
            </div>
            <div className="field">
              <label>반납 시각</label>
              <TimeField value={form.endTime} onChange={(v) => setForm({ ...form, endTime: v })} />
            </div>
          </div>
          <p className="rsv-form-hint" style={{ margin: "-2px 0 12px" }}>
            <b>{rentalDays >= 1 ? `${rentalDays}일 대여` : "기간 오류"}</b>{rentalDays === 1 && " (하루)"}
          </p>
          <div className="field">
            <label>메모 (선택)</label>
            <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="예: 행사 준비" />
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

/* ── 예약 모달 — 여러 장비 선택(검색+분류) + 기간 대여 ── */
function ReserveModal({
  resources, teams, initial, onClose, onRefresh,
}: {
  resources: ResourceOpt[]; teams: TeamOpt[];
  initial?: { resourceIds?: string[]; startDate?: string; startTime?: string; endTime?: string } | null; // 타임라인에서 장비·날짜·시간대 지정 진입
  onClose: () => void; onRefresh: () => void;
}) {
  const today = new Date().toLocaleDateString("sv-SE"); // 기기 시간대 기준 오늘 (toISOString은 UTC라 KST 0~9시엔 어제가 됨)
  // 밤 10시 이후에 열면 오늘은 남은 시간이 없으니 내일 10시부터 (23:00~23:00처럼 길이 0이 되던 것)
  const late = new Date().getHours() >= 22;
  const defDay = late ? new Date(Date.now() + 86_400_000).toLocaleDateString("sv-SE") : today;
  const nextHour = new Date().getHours() + 1;
  const defStart = late || nextHour <= 10 ? "10:00" : `${String(nextHour).padStart(2, "0")}:00`;
  const confirm = useConfirm();
  const [resIds, setResIds] = useState<Set<string>>(new Set((initial?.resourceIds ?? []).filter((id) => resources.some((x) => x.id === id))));
  const [resQuery, setResQuery] = useState("");
  const [form, setForm] = useState({
    teamId: teams.length === 1 ? teams[0].id : "", // 부장단·관리자는 예약할 과를 고른다
    startDate: initial?.startDate ?? defDay,
    // 기본은 오늘 하루 — 시작은 10시, 이미 지났으면 다음 정각 (지난 시각·일주일 기본이라 바로 '사용 중'이 되고 장비가 다 막혀 보이던 것, QA 12/11)
    endDate: initial?.startDate ?? defDay,
    startTime: initial?.startTime ?? defStart,
    endTime: initial?.endTime
      ?? ((initial?.startTime ?? defStart) >= "17:00"
        ? `${String(Math.min(23, parseInt(initial?.startTime ?? defStart, 10) + 2)).padStart(2, "0")}:00`
        : "18:00"),
    note: "",
  });
  const [err, setErr] = useState("");
  const [fails, setFails] = useState<{ name: string; reason: string }[]>([]);
  const [busy, setBusy] = useState(false);
  // 선택한 기간에 이미 예약 중인 장비 — resourceId → 예약자 이름
  const [busyMap, setBusyMap] = useState<Map<string, string>>(new Map());
  // 장비 세트 — 고르면 구성 장비 중 지금 예약 가능한 것만 한 번에 선택
  const [sets, setSets] = useState<{ id: string; name: string; resources: { id: string }[] }[]>([]);
  useEffect(() => {
    fetch(`/api/resource-sets${form.teamId ? `?team=${form.teamId}` : ""}`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.sets) setSets(d.sets); }).catch(() => {});
  }, [form.teamId]); // eslint-disable-line react-hooks/exhaustive-deps
  // 장비는 모두 고를 수 있다 — 다른 과 장비는 대여 요청(그 과 과장 승인)이 된다
  const usable = (_r: ResourceOpt) => true;
  const foreignOf = (r: ResourceOpt) => !!r.ownerTeam && !!form.teamId && r.ownerTeam.id !== form.teamId;
  const setPickable = (st: { resources: { id: string }[] }) => st.resources.map((r) => r.id).filter((id) => {
    const res = resources.find((x) => x.id === id);
    return !!res && (!res.status || res.status === "available") && !busyMap.get(id);
  });

  useEffect(() => {
    const { startDate, endDate, startTime, endTime } = form;
    if (!startDate || !endDate || endDate < startDate) { setBusyMap(new Map()); return; }
    const from = new Date(`${startDate}T${startTime || "00:00"}:00`);
    const to = new Date(`${endDate}T${endTime || "23:59"}:00`);
    if (isNaN(from.getTime()) || isNaN(to.getTime()) || to <= from) { setBusyMap(new Map()); return; }
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/reservations?from=${from.toISOString()}&to=${to.toISOString()}`);
        if (!res.ok || !alive) return;
        const data = await res.json();
        const map = new Map<string, string>();
        for (const r of data.reservations ?? []) {
          if ((r.status !== "booked" && r.status !== "pending") || !r.resource) continue; // 승인 대기 요청도 시간을 잡고 있다
          if (!map.has(r.resource.id)) map.set(r.resource.id, r.reservedBy?.name ?? "?");
        }
        if (alive) setBusyMap(map);
      } catch {}
    }, 250); // 날짜 연타 시 요청 몰림 방지
    return () => { alive = false; clearTimeout(t); };
  }, [form.startDate, form.endDate, form.startTime, form.endTime]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleRes = (id: string) =>
    setResIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const rentalDays = (() => {
    const s = new Date(form.startDate), e = new Date(form.endDate);
    if (isNaN(s.getTime()) || isNaN(e.getTime())) return 0;
    return Math.round((e.getTime() - s.getTime()) / 86400_000) + 1;
  })();

  // 분류별 그룹 + 검색 필터
  const groups = useMemo(() => {
    const q = resQuery.trim().toLowerCase();
    const map = new Map<string, { id: string; name: string; color: string; order: number; items: ResourceOpt[] }>();
    for (const r of resources) {
      if (!usable(r)) continue;
      if (q && !r.name.toLowerCase().includes(q)) continue;
      const key = r.category?.id ?? "__none";
      if (!map.has(key)) map.set(key, { id: key, name: r.category?.name ?? "미분류", color: r.category?.color ?? "#8b95a1", order: r.category?.order ?? 999, items: [] });
      map.get(key)!.items.push(r);
    }
    return Array.from(map.values()).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }, [resources, resQuery, form.teamId]); // eslint-disable-line react-hooks/exhaustive-deps

  const selectedList = resources.filter((r) => resIds.has(r.id));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(""); setFails([]);
    const ids = Array.from(resIds);
    if (ids.length === 0) { setErr("장비를 하나 이상 선택하세요."); return; }
    if (!form.teamId) { setErr("예약하는 과를 골라주세요."); return; }
    setBusy(true);
    // 시각은 브라우저 로컬시각 → ISO(UTC)로 변환해 전송 — naive 문자열이면 UTC 서버에서 9시간 밀려 저장됨
    const startISO = new Date(`${form.startDate}T${form.startTime}:00`).toISOString();
    const endISO = new Date(`${form.endDate}T${form.endTime}:00`).toISOString();
    // 선택한 장비마다 같은 기간으로 예약 — 병렬 요청 (충돌은 그 장비만 실패로 표시)
    const results = await Promise.all(ids.map(async (id) => {
      try {
        const res = await fetch("/api/reservations", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            resourceId: id, teamId: form.teamId,
            startAt: startISO,
            endAt: endISO,
            note: form.note,
            batch: ids.length > 1 || undefined,
          }),
        });
        const data = await res.json().catch(() => ({}));
        return { id, rid: data.id as string | undefined, ok: res.ok, pending: !!data.pending, reason: data.error ?? "예약 실패" };
      } catch {
        return { id, ok: false, pending: false, reason: "네트워크 오류" };
      }
    }));
    const booked = results.flatMap((r) => (r.ok && !r.pending && "rid" in r && r.rid ? [r.rid] : []));
    if (ids.length > 1 && booked.length) await fetch("/api/reservations/announce", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: booked }) }).catch(() => {}); // 과원에게 한 통으로
    const failures = results.filter((r) => !r.ok).map((r) => ({
      id: r.id, name: resources.find((x) => x.id === r.id)?.name ?? "장비", reason: r.reason,
    }));
    const okCount = results.length - failures.length;
    const pendingNames = results.filter((r) => r.ok && r.pending).map((r) => resources.find((x) => x.id === r.id)?.name ?? "장비");
    setBusy(false);
    onRefresh(); // 성공분은 즉시 목록 반영
    if (failures.length === 0) {
      onClose();
      if (pendingNames.length > 0) {
        await confirm({
          title: "대여 요청을 보냈어요",
          message: `다른 과 장비 ${pendingNames.length}개(${pendingNames.join(", ")})는 그 과 과장이 승인하면 대여돼요. 승인·거절되면 알림이 가요.${okCount > pendingNames.length ? `\n나머지 ${okCount - pendingNames.length}개는 바로 예약됐어요.` : ""}`,
          confirmText: "확인", alert: true,
        });
      }
      return;
    }
    // 일부 실패 — 실패한 장비만 선택으로 남기고 사유 표시
    setResIds(new Set(failures.map((f) => f.id)));
    setFails(failures.map((f) => ({ name: f.name, reason: f.reason })));
    setErr(okCount > 0 ? `${okCount}건 예약 완료. 아래 ${failures.length}건은 예약하지 못했어요.` : "예약하지 못했어요.");
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-lg" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>장비 예약하기</h2>

        <form onSubmit={submit}>
          {teams.length > 1 && (
            <div className="field">
              <label>예약하는 과</label>
              <div className="tf-chips" role="radiogroup" aria-label="예약하는 과">
                {teams.map((t) => (
                  <button type="button" role="radio" key={t.id} aria-checked={form.teamId === t.id}
                    className={`chip chip-btn${form.teamId === t.id ? " sel" : ""}`}
                    onClick={() => setForm((f) => ({ ...f, teamId: t.id }))}>
                    <span className="dot" style={{ background: t.color }} />{t.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {/* 장비 선택 (여러 개) */}
          <div className="field">
            <label>장비 {selectedList.length > 0 && <span className="rsv2-picked">· {selectedList.length}개 선택됨</span>}</label>
            {/* 선택된 장비 요약 칩 (클릭으로 해제) */}
            {selectedList.length > 0 && (
              <div className="rsv2-selected">
                {selectedList.map((r) => (
                  <button type="button" key={r.id} className="rsv2-sel-chip" onClick={() => toggleRes(r.id)}>
                    {r.name} <span aria-hidden>×</span>
                  </button>
                ))}
              </div>
            )}
            {sets.length > 0 && (
              <div className="set-chips" style={{ border: 0, padding: "0 0 8px", background: "transparent" }} aria-label="장비 세트">
                {sets.map((st) => {
                  const ids = setPickable(st);
                  const on = ids.length > 0 && ids.every((id) => resIds.has(id));
                  return (
                    <button type="button" key={st.id} className={`set-chip${on ? " on" : ""}`} disabled={ids.length === 0}
                      title={ids.length < st.resources.length ? "일부 장비는 예약 중이거나 수리·고장이라 빠져요" : undefined}
                      onClick={() => setResIds((prev) => {
                        const next = new Set(prev);
                        if (on) ids.forEach((id) => next.delete(id)); else ids.forEach((id) => next.add(id));
                        return next;
                      })}>
                      📦 {st.name} <span>{ids.length}/{st.resources.length}</span>
                    </button>
                  );
                })}
              </div>
            )}
            <div className="rsv2-picker">
              <div className="rsv2-search in-modal">
                <Icon name="search" size={15} />
                <input value={resQuery} onChange={(e) => setResQuery(e.target.value)} placeholder="장비 이름 검색" aria-label="장비 검색" />
                {resQuery && <button type="button" className="rsv2-clear" aria-label="지우기" onClick={() => setResQuery("")}>×</button>}
              </div>
              <div className="rsv2-picker-list">
                {groups.length === 0 ? (
                  <p className="muted-note" style={{ padding: "8px 4px" }}>검색 결과가 없습니다.</p>
                ) : groups.map((g) => (
                  <div key={g.id} className="rsv2-picker-group">
                    <div className="rsv2-picker-cat"><span className="dot" style={{ background: g.color }} />{g.name} <span className="kb-count">{g.items.length}</span></div>
                    <div className="rsv2-picker-chips">
                      {g.items.map((r) => {
                        const bad = r.status && r.status !== "available";
                        const busyBy = !bad ? busyMap.get(r.id) : undefined;
                        if (bad || busyBy) {
                          return (
                            <span key={r.id} className="chip rsv2-chip-off" title={bad ? (r.status === "broken" ? "고장" : "수리·점검 중") : `${busyBy} 예약 중`}>
                              {r.name}
                              <b className={bad ? "off-bad" : "off-busy"}>{bad ? (r.status === "broken" ? "고장" : "수리중") : `${busyBy} 예약중`}</b>
                            </span>
                          );
                        }
                        const foreign = foreignOf(r);
                        return (
                          <button type="button" key={r.id} className={`chip chip-btn${resIds.has(r.id) ? " sel" : ""}${foreign ? " rsv2-foreign" : ""}`} onClick={() => toggleRes(r.id)}
                            title={foreign ? `${r.ownerTeam!.name} 장비 — 예약하면 그 과 과장에게 승인 요청이 가요` : undefined}>
                            {resIds.has(r.id) && <span aria-hidden style={{ marginRight: 3 }}>✓</span>}{r.name}
                            {foreign && <em className="rsv2-req-tag">{r.ownerTeam!.name} 승인</em>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
            <p className="rsv2-picker-hint">카메라·렌즈·배터리·메모리처럼 <b>여러 개를 한 번에</b> 골라 같은 기간으로 예약할 수 있어요. <b>다른 과 장비</b>는 그 과 과장에게 대여 요청이 가고, 승인되면 대여돼요.</p>
          </div>

          {/* 기간 */}
          <div className="rsv2-daterow">
            <div className="field">
              <label>시작일</label>
              <DateField value={form.startDate}
                onChange={(v) => setForm((f) => ({ ...f, startDate: v, endDate: f.endDate < v ? v : f.endDate }))} />
            </div>
            <div className="field">
              <label>종료일 (반납일)</label>
              <DateField value={form.endDate} min={form.startDate} onChange={(v) => setForm({ ...form, endDate: v })} />
            </div>
            <div className="field">
              <label>수령 시각</label>
              <TimeField value={form.startTime} onChange={(v) => setForm({ ...form, startTime: v })} />
            </div>
            <div className="field">
              <label>반납 시각</label>
              <TimeField value={form.endTime} onChange={(v) => setForm({ ...form, endTime: v })} />
            </div>
          </div>
          <p className="rsv-form-hint" style={{ margin: "-2px 0 12px" }}>
            기간으로 빌릴 수 있어요 · <b>{rentalDays >= 1 ? `${rentalDays}일 대여` : "기간 오류"}</b>{rentalDays === 1 && " (하루)"}
          </p>

          <div className="field">
            <label>메모 (선택)</label>
            <input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="예: 행사 준비" />
          </div>

          {err && <p className="err-msg">{err}</p>}
          {fails.length > 0 && (
            <ul className="rsv2-fails">
              {fails.map((f, i) => <li key={i}><b>{f.name}</b> — {f.reason}</li>)}
            </ul>
          )}
          <div className="modal-actions">
            <button className="btn btn-primary" disabled={busy || resIds.size === 0}>
              {busy ? "예약 중…" : resIds.size > 1 ? `${resIds.size}개 예약하기` : "예약하기"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ── 반납 체크리스트 ── */
type ReturnCheckInput = { battery: boolean; memory: boolean; condition: boolean; note: string };

function ReturnCheckModal({ count, onClose, onSubmit }: {
  count: number; onClose: () => void; onSubmit: (c: ReturnCheckInput) => void;
}) {
  const [c, setC] = useState<ReturnCheckInput>({ battery: false, memory: false, condition: true, note: "" });
  const [err, setErr] = useState("");
  const items: { key: "battery" | "memory"; label: string; hint: string }[] = [
    { key: "battery", label: "배터리 충전했어요", hint: "다음 사람이 바로 쓸 수 있게" },
    { key: "memory", label: "메모리 백업 후 포맷했어요", hint: "사진은 백업 확인 후 지우기" },
  ];
  function submit() {
    if (!c.condition && !c.note.trim()) { setErr("어떤 문제가 있는지 적어주세요."); return; }
    onSubmit({ ...c, note: c.note.trim() });
  }
  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{count > 1 ? `장비 ${count}개 반납` : "장비 반납"}</h2>
        <p className="rsv-form-hint" style={{ marginTop: -6 }}>반납 전에 확인해주세요. 해당 없는 항목은 비워둬도 돼요.</p>
        <div className="rc-list">
          {items.map((it) => (
            <button type="button" key={it.key} className={`rc-check${c[it.key] ? " on" : ""}`} onClick={() => setC({ ...c, [it.key]: !c[it.key] })}>
              <span className="equip-check" aria-hidden>{c[it.key] ? "✓" : ""}</span>
              <span><b>{it.label}</b><em>{it.hint}</em></span>
            </button>
          ))}
          <div className="rc-cond">
            <span>외관·작동 상태</span>
            <div className="seg">
              <button type="button" className={c.condition ? "on" : ""} onClick={() => setC({ ...c, condition: true })}>이상 없음</button>
              <button type="button" className={!c.condition ? "on" : ""} onClick={() => setC({ ...c, condition: false })}>문제 있음</button>
            </div>
          </div>
          {!c.condition && (
            <textarea
              value={c.note} onChange={(e) => setC({ ...c, note: e.target.value })} rows={3} maxLength={300} autoFocus
              placeholder="예: 렌즈 줌링이 뻑뻑해요 / 배터리 1개 부풀었어요" className="rc-note"
            />
          )}
        </div>
        {!c.condition && <p className="rsv-form-hint">문제를 적으면 장비 담당자와 과장에게 바로 알림이 가요.</p>}
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions">
          <button className="btn btn-primary" onClick={submit}>반납 완료</button>
        </div>
      </div>
    </div>
  );
}

/* ── 장비 대여 요청 패널 — 우리 과 장비로 온 요청(과장 승인·거절) + 내가 보낸 요청(대기·거절) ── */
type BorrowReq = {
  id: string; resource: { id: string; name: string } | null; by: { id: string; name: string } | null;
  team: { id: string; name: string; color: string } | null; startAt: string; endAt: string; note: string;
  status: "pending" | "rejected"; decidedBy: string | null;
};
function BorrowRequests({ onChanged }: { onChanged: () => void }) {
  const confirm = useConfirm();
  const [data, setData] = useState<{ incoming: BorrowReq[]; mine: BorrowReq[] }>({ incoming: [], mine: [] });
  const [busy, setBusy] = useState("");
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/reservations/requests");
      if (res.ok) setData(await res.json());
    } catch {}
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["reservation"]);
  const ref = useRef<HTMLDivElement>(null);
  // 알림 링크(?requests=1)로 들어오면 패널로 스크롤
  useEffect(() => {
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("requests") && ref.current) ref.current.scrollIntoView({ block: "start" });
  }, [data.incoming.length, data.mine.length]);

  const when = (r: BorrowReq) => {
    const f = (iso: string) => new Date(iso).toLocaleString("ko-KR", { month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit" });
    return `${f(r.startAt)} ~ ${f(r.endAt)}`;
  };
  async function decide(r: BorrowReq, approve: boolean) {
    if (!approve && !(await confirm({ title: "대여 요청 거절", message: `${r.by?.name ?? "?"}님의 ${r.resource?.name ?? "장비"} 대여 요청을 거절할까요?`, confirmText: "거절", danger: true }))) return;
    setBusy(r.id);
    const res = await fetch(`/api/reservations/${r.id}/decide`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approve }) });
    const d = await res.json().catch(() => ({}));
    setBusy("");
    if (!res.ok) await confirm({ title: "처리 실패", message: d.error ?? "처리하지 못했어요.", confirmText: "확인", alert: true });
    load(); onChanged();
  }
  async function cancel(r: BorrowReq) {
    if (!(await confirm({ title: "요청 취소", message: `${r.resource?.name ?? "장비"} 대여 요청을 취소할까요?`, confirmText: "요청 취소", danger: true }))) return;
    setBusy(r.id);
    await fetch(`/api/reservations/${r.id}`, { method: "DELETE" }).catch(() => {});
    setBusy("");
    load(); onChanged();
  }

  const myPending = data.mine.filter((r) => r.status === "pending");
  const myRejected = data.mine.filter((r) => r.status === "rejected");
  if (data.incoming.length === 0 && data.mine.length === 0) return null;
  return (
    <div className="br-panel" ref={ref}>
      {data.incoming.length > 0 && (
        <>
          <h3>📥 승인할 대여 요청 <span className="kb-count">{data.incoming.length}</span></h3>
          {data.incoming.map((r) => (
            <div className="br-row" key={r.id}>
              <div className="br-main">
                <b>{r.resource?.name ?? "장비"}</b>
                <span>{r.team ? `${r.team.name} · ` : ""}{r.by?.name ?? "?"} · {when(r)}{r.note ? ` · ${r.note}` : ""}</span>
              </div>
              <div className="br-actions">
                <button className="btn btn-primary btn-sm" disabled={busy === r.id} onClick={() => decide(r, true)}>승인</button>
                <button className="btn btn-line btn-sm" disabled={busy === r.id} onClick={() => decide(r, false)}>거절</button>
              </div>
            </div>
          ))}
        </>
      )}
      {myPending.length > 0 && (
        <>
          <div className="br-sub">⏳ 내가 보낸 대여 요청 — 장비 과 과장 승인 대기</div>
          {myPending.map((r) => (
            <div className="br-row" key={r.id}>
              <div className="br-main"><b>{r.resource?.name ?? "장비"}</b><span>{when(r)}</span></div>
              <span className="br-state">승인 대기</span>
              <button className="btn btn-line btn-xs" disabled={busy === r.id} onClick={() => cancel(r)}>요청 취소</button>
            </div>
          ))}
        </>
      )}
      {myRejected.length > 0 && (
        <>
          <div className="br-sub">거절된 요청 (최근 2주)</div>
          {myRejected.map((r) => (
            <div className="br-row" key={r.id}>
              <div className="br-main"><b>{r.resource?.name ?? "장비"}</b><span>{when(r)}</span></div>
              <span className="br-state no">거절됨{r.decidedBy ? ` · ${r.decidedBy}` : ""}</span>
            </div>
          ))}
        </>
      )}
    </div>
  );
}
