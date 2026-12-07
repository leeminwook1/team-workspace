"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import koLocale from "@fullcalendar/core/locales/ko";
import { Icon } from "@/components/icons";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { ModalClose } from "@/components/ModalClose";

type OverlayEvent = { id: string; userId: string; title: string; startDate: string; endDate: string; allDay: boolean; location?: string; memo?: string };
type OverlayMember = { id: string; name: string; role: string };
// 멤버별 오버레이 색 팔레트 (Toss 톤)
// 멤버 구분용 — 서로 헷갈리지 않는 색만 (기존 #f0466e는 #f04452 빨강과 너무 비슷해 #d946ef로 교체)
const PALETTE = ["#3182f6", "#f04452", "#12b3a6", "#8b5cf6", "#e8951b", "#d946ef", "#22c55e", "#0ea5e9", "#f97316", "#64748b"];

// 로컬 시각 HH:mm
function hhmm(iso: string) {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
// 상세 모달 기간 표기 — 하루종일/시간지정, 같은 날/여러 날 구분
function periodLabel(e: { startDate: string; endDate: string; allDay: boolean }) {
  const s = new Date(e.startDate), en = new Date(e.endDate);
  const dateStr = (d: Date) => d.toLocaleDateString("ko-KR", { month: "long", day: "numeric" });
  const sameDay = s.toDateString() === en.toDateString();
  if (e.allDay) return sameDay ? dateStr(s) : `${dateStr(s)} ~ ${dateStr(en)}`;
  if (sameDay) return `${dateStr(s)} · ${hhmm(e.startDate)} ~ ${hhmm(e.endDate)}`;
  return `${dateStr(s)} ${hhmm(e.startDate)} ~ ${dateStr(en)} ${hhmm(e.endDate)}`;
}

export default function TeamBoard({
  teamName, teamColor, teamId, teams,
}: {
  teamName: string;
  teamColor: string;
  teamId: string;
  teams: { id: string; name: string; color: string }[]; // 전사 역할만 채워짐 (팀 전환용)
}) {
  const router = useRouter();
  const { data: session } = useSession();
  const me = session?.user;
  const calRef = useRef<FullCalendar>(null);
  const [events, setEvents] = useState<OverlayEvent[]>([]);
  const [members, setMembers] = useState<OverlayMember[]>([]);
  const [hiddenNames, setHiddenNames] = useState<string[]>([]);
  const [offMembers, setOffMembers] = useState<Set<string>>(new Set()); // 레전드에서 끈 멤버
  const [curStart, setCurStart] = useState<Date | null>(null);
  const [viewEv, setViewEv] = useState<{ ownerName: string; ev: OverlayEvent } | null>(null); // 개인일정 읽기전용 상세

  const colorOf = useMemo(() => {
    const map = new Map<string, string>();
    members.forEach((m, i) => map.set(m.id, PALETTE[i % PALETTE.length]));
    return map;
  }, [members]);

  const [overlayErr, setOverlayErr] = useState(false);
  const lastRange = useRef<{ from: string; to: string } | null>(null);
  const fetchOverlay = useCallback(async (from: string, to: string) => {
    try {
      const res = await fetch(`/api/personal-events/overlay?team=${teamId}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      setEvents(data.events ?? []);
      setMembers(data.members ?? []);
      setHiddenNames(data.hidden ?? []);
      setOverlayErr(false);
    } catch {
      setEvents([]); setMembers([]);
      setOverlayErr(true);
    }
  }, [teamId]);

  const fcEvents = [
    ...events
      .filter((e) => !offMembers.has(e.userId))
      .map((e) => {
        const color = colorOf.get(e.userId) ?? "#8b95a1";
        const owner = members.find((m) => m.id === e.userId)?.name ?? "";
        let end = e.endDate;
        if (e.allDay) {
          const d = new Date(e.endDate);
          d.setDate(d.getDate() + 1);
          end = d.toISOString();
        }
        // 2줄 표기 — 위: 시간대(HH:mm–HH:mm), 아래: 이름·제목. eventContent에서 렌더.
        const sameDay = new Date(e.startDate).toDateString() === new Date(e.endDate).toDateString();
        const timeText = e.allDay ? "" : sameDay ? `${hhmm(e.startDate)}–${hhmm(e.endDate)}` : `${hhmm(e.startDate)}~`;
        const mainText = `${owner} · ${e.title}`;
        return {
          id: e.id, title: timeText ? `${mainText} (${timeText})` : mainText, start: e.startDate, end, allDay: e.allDay,
          backgroundColor: color + "22", borderColor: color, textColor: color,
          extendedProps: { timeText, mainText },
        };
      }),
  ];

  // 과를 바꾸면 (달은 그대로라 datesSet이 안 불리므로) 지금 보는 기간을 새 과로 다시 불러온다
  const firstTeam = useRef(true);
  useEffect(() => {
    if (firstTeam.current) { firstTeam.current = false; return; }
    setOffMembers(new Set());
    setViewEv(null);
    if (lastRange.current) fetchOverlay(lastRange.current.from, lastRange.current.to);
  }, [teamId, fetchOverlay]);

  const toggleMember = (id: string) =>
    setOffMembers((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  // 자동 반영 — 개인일정 오버레이 갱신 (통계 카드는 서버 컴포넌트라 AutoRefresh가 담당)
  useAutoRefresh(() => {
    if (lastRange.current) {
      fetchOverlay(lastRange.current.from, lastRange.current.to);
    }
  }, ["personal"]);

  const api = () => calRef.current?.getApi();
  const monthLabel = curStart ? `${curStart.getFullYear()}년 ${curStart.getMonth() + 1}월` : "";

  return (
    <div className="teamboard">
      <div className="page-head">
        <div>
          <h1 className="page-title">
            <span className="dot" style={{ background: teamColor, width: 12, height: 12, marginRight: 8, display: "inline-block", verticalAlign: "middle", position: "relative", top: -2 }} />
            {teams.length > 1 ? `${teamName} 과원 일정` : "과원 일정"}
          </h1>
          <p className="page-sub">과원들의 개인 일정을 한눈에 겹쳐서 확인하세요.</p>
        </div>
        {teams.length > 1 && (
          <select className="pc-viewer" value={teamId} onChange={(e) => router.push(`/team?team=${e.target.value}`)} aria-label="팀 선택">
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
      </div>

      {/* 개인일정 겹쳐보기 */}
      <div className="tb-cal-head">
        <h2><Icon name="userLine" size={17} /> 과원 개인일정 겹쳐보기</h2>
        <div className="cal1c-nav">
          <button className="cal1c-arrow" aria-label="이전" onClick={() => api()?.prev()}><Icon name="chevronL" size={15} /></button>
          <span className="tb-cal-month">{monthLabel}</span>
          <button className="cal1c-arrow" aria-label="다음" onClick={() => api()?.next()}><Icon name="chevronR" size={15} /></button>
          <button className="cal1c-today" onClick={() => api()?.today()}>오늘</button>
        </div>
      </div>

      {members.length > 0 && (
        <div className="tb-legend">
          {members.map((m) => {
            const off = offMembers.has(m.id);
            return (
              <button key={m.id} className={`chip chip-btn${off ? "" : " sel"}`} style={off ? {} : { borderColor: colorOf.get(m.id) }} onClick={() => toggleMember(m.id)}>
                <span className="dot" style={{ background: colorOf.get(m.id), opacity: off ? 0.3 : 1 }} />
                <span style={{ opacity: off ? 0.5 : 1 }}>{m.name}</span>
              </button>
            );
          })}
        </div>
      )}
      {hiddenNames.length > 0 && (
        <p className="muted-note tb-hidden-note">개인 캘린더 열람 권한이 없어 표시하지 않음: {hiddenNames.join(", ")}</p>
      )}
      {overlayErr && (
        <p className="err-msg" style={{ marginBottom: 10 }}>개인 일정을 불러오지 못했어요. 네트워크 확인 후 달을 이동하면 다시 시도합니다.</p>
      )}

      <div className="card cal-card pc-cal" style={{ padding: 14 }}>
        <FullCalendar
          ref={calRef}
          plugins={[dayGridPlugin]}
          initialView="dayGridMonth"
          locale={koLocale}
          height="auto"
          headerToolbar={false}
          dayCellContent={(arg) => String(arg.date.getDate())}
          dayMaxEvents={4}
          fixedWeekCount={false}
          moreLinkContent={(arg) => `+${arg.num}개`}
          eventDisplay="block"
          displayEventTime={false}
          events={fcEvents}
          eventContent={(arg) => {
            const { timeText, mainText } = arg.event.extendedProps as { timeText?: string; mainText?: string };
            return (
              <div className="ov-ev">
                {timeText ? <span className="ov-ev-time">{timeText}</span> : null}
                <span className="ov-ev-main">{mainText ?? arg.event.title}</span>
              </div>
            );
          }}
          eventDidMount={(info) => { info.el.title = info.event.title; info.el.style.cursor = "pointer"; }}
          eventClick={(arg) => {
            const ev = events.find((x) => x.id === arg.event.id);
            if (ev) setViewEv({ ownerName: members.find((m) => m.id === ev.userId)?.name ?? "", ev });
          }}
          datesSet={(arg) => {
            setCurStart(arg.view.currentStart);
            lastRange.current = { from: arg.startStr, to: arg.endStr };
            fetchOverlay(arg.startStr, arg.endStr);
          }}
        />
      </div>

      {/* 개인일정 읽기전용 상세 — 겹쳐보기에서 팀원 일정을 클릭했을 때 */}
      {viewEv && (
        <div className="modal-overlay" onClick={() => setViewEv(null)}>
          <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
            <ModalClose onClose={() => setViewEv(null)} />
            <h2 className="detail-title" style={{ marginTop: 4 }}>{viewEv.ev.title}</h2>
            <div className="meta-grid">
              {viewEv.ownerName && <div className="meta"><div className="k">담당</div><div className="v">{viewEv.ownerName}</div></div>}
              <div className="meta"><div className="k">기간</div><div className="v">{periodLabel(viewEv.ev)}</div></div>
              {viewEv.ev.location && <div className="meta"><div className="k">장소</div><div className="v">{viewEv.ev.location}</div></div>}
            </div>
            {viewEv.ev.memo && (
              <>
                <div className="detail-section-label">메모</div>
                <div className="detail-desc">{viewEv.ev.memo}</div>
              </>
            )}
          </div>
        </div>
      )}

    </div>
  );
}
