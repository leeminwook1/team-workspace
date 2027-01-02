"use client";
import { useMounted } from "@/components/useMounted";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { WIDGET_META, BARE_WIDGETS, type WidgetId, type WidgetSlot } from "@/lib/widgets";
import RsvpPending from "@/components/rsvp/RsvpPending";
import type { WProject, WReview, WMemo, WMilestone, WLate } from "@/lib/boardHome";

/* ── 위젯에 내려오는 직렬화 데이터 ── */
export type WTask = {
  id: string; title: string; startDate: string; endDate: string; allDay: boolean;
  status: string; priority: string; location: string;
  teams: { id: string; name: string; color: string }[];
  category?: { name: string; color: string } | null;
  href?: string; // 행사 할 일 — 행사 페이지로
  sub?: string; // 행사 이름
};

// 일정 대표색 — 카테고리 색 우선, 없으면 첫 팀 색
const taskColor = (t: WTask) => t.category?.color ?? t.teams[0]?.color ?? "#8b95a1";
export type WTodo = { id: string; title: string; dueDate: string | null; teamColor: string | null };
export type WResv = { id: string; start: string; end: string; resource: string; teamColor: string | null };
export type WDue = { eventId: string; eventTitle: string; title: string; dueDate: string; overdue: boolean };
export type WEvent = { id: string; title: string; total: number; pct: number };
export type WNotice = { id: string; title: string; pinned: boolean; isNew: boolean; author: string; createdAt: string; org?: boolean }; // org: 전체 공지
export type WidgetData = {
  monthTasks: WTask[];
  mytasks: WTask[];
  upcoming: WTask[];
  todo: WTodo[];
  reservations: WResv[];
  duesoon: WDue[];
  events: WEvent[];
  notices: WNotice[];
  projects: WProject[]; review: WReview[]; memos: WMemo[]; weekms: WMilestone[]; overdue: WLate[];
  stats: { today: number; due: number; dueOver: boolean; todo: number | null; resv: number };
  checkups: { id: string; startAt: string; other: string; host: boolean; place: string }[];
  meetings: { id: string; startAt: string | null; other: string; host: boolean; pending: boolean; place: string }[];
  weekreport: { period: string; total: number; sent: number; missing: string[] } | null;
};

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
const fmtMD = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });

// 업무가 해당 날짜(YYYY-MM-DD)에 걸치는지 — 날짜 문자열 비교 (allDay end는 inclusive)
function coversDay(t: WTask, day: string) {
  return ymd(new Date(t.startDate)) <= day && day <= ymd(new Date(t.endDate));
}

function EmptyMsg({ icon, text }: { icon: IconName; text: string }) {
  return (
    <div className="dash-empty">
      <span className="dash-empty-ico"><Icon name={icon} size={18} /></span>
      <span>{text}</span>
    </div>
  );
}

function WidgetHead({ icon, tint, title, href, hrefLabel }: {
  icon: IconName; tint: string; title: string; href: string; hrefLabel: string;
}) {
  return (
    <div className="dash-card-head">
      <h2>
        <span className="dash-h-ico" style={{ background: `color-mix(in srgb, ${tint} 12%, transparent)`, color: tint }}>
          <Icon name={icon} size={14} />
        </span>
        {title}
      </h2>
      <Link href={href}>{hrefLabel} →</Link>
    </div>
  );
}

/* ══════════ ① 미니 달력 + 선택일 일정 (1d) ══════════ */
function MiniCalWidget({ initialTasks }: { initialTasks: WTask[] }) {
  const today = ymd(new Date());
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const [selected, setSelected] = useState(today);
  const curKey = `${month.getFullYear()}-${pad(month.getMonth() + 1)}`;
  const todayKey = today.slice(0, 7);
  const [cache, setCache] = useState<Record<string, WTask[]>>({ [todayKey]: initialTasks });
  const [showDone, setShowDone] = useState(false);

  const tasks = cache[curKey];

  // 다른 달로 이동하면 그 달 업무를 지연 로드
  const [monthErr, setMonthErr] = useState(false); // 로드 실패 안내 (무음 실패 방지)
  function moveMonth(delta: number) {
    const next = new Date(month.getFullYear(), month.getMonth() + delta, 1);
    setMonth(next);
    setMonthErr(false);
    const key = `${next.getFullYear()}-${pad(next.getMonth() + 1)}`;
    if (!cache[key]) {
      const from = next.toISOString();
      const to = new Date(next.getFullYear(), next.getMonth() + 1, 1).toISOString();
      fetch(`/api/tasks?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.tasks) setCache((c) => ({ ...c, [key]: d.tasks }));
          else setMonthErr(true);
        })
        .catch(() => setMonthErr(true));
    }
  }

  // 달력 셀 (일요일 시작, 앞뒤 이웃달 포함)
  const cells = useMemo(() => {
    const y = month.getFullYear(), m = month.getMonth();
    const first = new Date(y, m, 1);
    const days = new Date(y, m + 1, 0).getDate();
    const offset = first.getDay();
    const total = Math.ceil((offset + days) / 7) * 7;
    return Array.from({ length: total }, (_, i) => {
      const d = new Date(y, m, i - offset + 1);
      return { day: ymd(d), num: d.getDate(), inMonth: d.getMonth() === m, weekday: d.getDay() };
    });
  }, [month]);

  const dotsFor = (day: string) => {
    const colors: string[] = [];
    for (const t of tasks ?? []) {
      if (!coversDay(t, day)) continue;
      const c = taskColor(t);
      if (!colors.includes(c)) colors.push(c);
      if (colors.length >= 3) break;
    }
    return colors;
  };

  const dayTasks = (tasks ?? []).filter((t) => coversDay(t, selected))
    .sort((a, b) => (a.allDay === b.allDay ? a.startDate.localeCompare(b.startDate) : a.allDay ? -1 : 1));
  const active = dayTasks.filter((t) => t.status !== "done");
  const doneTasks = dayTasks.filter((t) => t.status === "done");
  const selDate = new Date(selected);
  const selLabel = `${selDate.getMonth() + 1}월 ${selDate.getDate()}일 ${WEEKDAYS[selDate.getDay()]}요일`;

  return (
    <>
      <div className="mc-head">
        <span className="mc-title">{month.getFullYear()}년 {month.getMonth() + 1}월</span>
        <button className="mc-arrow" aria-label="이전 달" onClick={() => moveMonth(-1)}><Icon name="chevronL" size={14} /></button>
        <button className="mc-arrow" aria-label="다음 달" onClick={() => moveMonth(1)}><Icon name="chevronR" size={14} /></button>
        <div style={{ flex: 1 }} />
        <Link href="/calendar" className="mc-link">달력 →</Link>
      </div>
      {monthErr && (
        <p className="muted-note" style={{ margin: "0 0 6px", fontSize: 13 }}>
          이 달 일정을 불러오지 못했어요. 달을 다시 이동하면 재시도합니다.
        </p>
      )}
      <div className="mc-grid mc-week">
        {WEEKDAYS.map((w, i) => (
          <span key={w} className={`mc-wd${i === 0 ? " sun" : i === 6 ? " sat" : ""}`}>{w}</span>
        ))}
      </div>
      <div className="mc-grid">
        {cells.map((c) => {
          const dots = c.inMonth ? dotsFor(c.day) : [];
          const isToday = c.day === today;
          const isSel = c.day === selected;
          return (
            <button
              key={c.day}
              className={`mc-day${c.inMonth ? "" : " out"}${isToday ? " today" : isSel ? " sel" : ""}`}
              onClick={() => setSelected(c.day)}
            >
              <span className={`mc-num${c.weekday === 0 ? " sun" : c.weekday === 6 ? " sat" : ""}`}>{c.num}</span>
              <span className="mc-dots">
                {dots.map((color) => <i key={color} style={{ background: color }} />)}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mc-agenda">
        <div className="mc-agenda-head">
          {selLabel} {selected === today && <b>오늘</b>}
        </div>
        {tasks && active.length === 0 && doneTasks.length === 0 && (
          <EmptyMsg icon="calendar" text="이 날짜엔 일정이 없어요." />
        )}
        {(showDone ? [...active, ...doneTasks] : active).map((t) => (
          <Link key={t.id} href={`/calendar?task=${t.id}`} className={`mc-item${t.status === "done" ? " done" : ""}`}>
            <span className="mc-bar" style={{ background: taskColor(t) }} />
            <span className="mc-item-body">
              <span className="mc-item-title">{t.title}</span>
              <span className="mc-item-sub">
                {t.allDay ? "하루 종일" : `${fmtTime(t.startDate)}–${fmtTime(t.endDate)}`}
                {t.location && ` · ${t.location}`}
              </span>
            </span>
            {t.status === "in_progress" && <span className="wbadge prog">진행중</span>}
            {t.status === "todo" && <span className="wbadge">예정</span>}
            {t.status === "hold" && <span className="wbadge">보류</span>}
            {t.status === "done" && <span className="wbadge done">완료</span>}
          </Link>
        ))}
        {doneTasks.length > 0 && (
          <button className="mc-done-toggle" onClick={() => setShowDone((v) => !v)}>
            {showDone ? "완료된 일정 접기" : `완료된 일정 ${doneTasks.length}건 보기`}
          </button>
        )}
      </div>
    </>
  );
}

/* ══════════ ①-1 내 담당 업무 — 미완료, 마감 임박순 ══════════ */
function MyTasksWidget({ tasks }: { tasks: WTask[] }) {
  const today = ymd(new Date());
  return (
    <>
      <WidgetHead icon="check" tint="var(--st-prog)" title="내 담당 업무" href="/calendar" hrefLabel="달력" />
      {tasks.length === 0 ? (
        <EmptyMsg icon="check" text="담당 중인 미완료 업무가 없어요. 🎉" />
      ) : (
        <div className="up-list">
          {tasks.map((t) => {
            const end = new Date(t.endDate);
            const overdue = ymd(end) < today;
            const color = overdue ? "var(--danger)" : taskColor(t);
            return (
              <Link key={t.id} href={t.href ?? `/calendar?task=${t.id}`} className="up-item">
                <span className="up-date" style={{ background: `color-mix(in srgb, ${color} 12%, transparent)`, color }}>
                  <b>{end.getDate()}</b>
                  <span>{overdue ? "지남" : WEEKDAYS[end.getDay()]}</span>
                </span>
                <span className="up-body">
                  <span className="up-title">
                    {t.title}
                    {overdue && <b className="ev1c-urgent">지연</b>}
                    {!overdue && t.priority === "urgent" && <b className="ev1c-urgent">긴급</b>}
                  </span>
                  <span className="up-sub">
                    {t.sub ? `🎯 ${t.sub} · ` : ""}{fmtMD(t.endDate)}까지
                  </span>
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}

/* ══════════ ② 다가오는 일정 ══════════ */
function UpcomingWidget({ tasks }: { tasks: WTask[] }) {
  return (
    <>
      <WidgetHead icon="clock" tint="var(--primary)" title="다가오는 일정" href="/calendar" hrefLabel="달력" />
      {tasks.length === 0 ? (
        <EmptyMsg icon="calendar" text="예정된 일정이 없어요." />
      ) : (
        <div className="up-list">
          {tasks.map((t) => {
            const d = new Date(t.startDate);
            const color = taskColor(t);
            return (
              <Link key={t.id} href={`/calendar?task=${t.id}`} className="up-item">
                <span className="up-date" style={{ background: `color-mix(in srgb, ${color} 12%, transparent)`, color }}>
                  <b>{d.getDate()}</b>
                  <span>{WEEKDAYS[d.getDay()]}</span>
                </span>
                <span className="up-body">
                  <span className="up-title">
                    {t.title}
                    {t.priority === "urgent" && <b className="ev1c-urgent">긴급</b>}
                  </span>
                  <span className="up-sub">
                    {t.category?.name ?? ""}
                    {t.location && `${t.category ? " · " : ""}${t.location}`}
                  </span>
                </span>
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}

/* ══════════ ③ 이번 달 진행 현황 ══════════ */
function ProgressWidget({ tasks }: { tasks: WTask[] }) {
  const total = tasks.length;
  const rows = [
    { label: "완료", color: "var(--st-done)", n: tasks.filter((t) => t.status === "done").length },
    { label: "진행중", color: "var(--st-prog)", n: tasks.filter((t) => t.status === "in_progress").length },
    { label: "예정", color: "var(--line-strong)", n: tasks.filter((t) => t.status === "todo" || t.status === "hold").length },
  ];
  return (
    <>
      <WidgetHead icon="check" tint="var(--st-done)" title="이번 달 진행 현황" href="/calendar" hrefLabel="달력" />
      {total === 0 ? (
        <EmptyMsg icon="check" text="이번 달 등록된 업무가 없어요." />
      ) : (
        <div className="pg-list">
          {rows.map((r) => (
            <div key={r.label} className="pg-row">
              <div className="pg-row-head">
                <span>{r.label}</span>
                <b style={{ color: r.color }}>{r.n}건</b>
              </div>
              <div className="pg-track"><div style={{ width: `${total ? Math.round((r.n / total) * 100) : 0}%`, background: r.color }} /></div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/* ══════════ ④⑤⑥⑦ 리스트형 위젯 ══════════ */
function TodoWidget({ items }: { items: WTodo[] }) {
  return (
    <>
      <WidgetHead icon="inbox" tint="var(--st-prog)" title="대기 중 TODO" href="/directives" hrefLabel="전체" />
      {items.length === 0 ? (
        <EmptyMsg icon="check" text="대기 중인 TODO가 없어요." />
      ) : (
        <ul className="dash-list">
          {items.map((d) => (
            <li key={d.id}>
              <Link href="/directives" className="dash-row">
                <span className="dash-row-dots">{d.teamColor && <span className="dot" style={{ background: d.teamColor }} />}</span>
                <span className="dash-row-title">{d.title}</span>
                {d.dueDate && <span className="dash-row-sub">마감 {fmtMD(d.dueDate)}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ReservationsWidget({ items }: { items: WResv[] }) {
  return (
    <>
      <WidgetHead icon="resources" tint="var(--st-done)" title="오늘 자원 예약" href="/resources" hrefLabel="예약" />
      {items.length === 0 ? (
        <EmptyMsg icon="resources" text="오늘 예약된 장비·자원이 없어요." />
      ) : (
        <ul className="dash-list">
          {items.map((r) => (
            <li key={r.id}>
              <Link href="/resources" className="dash-row">
                <span className="dash-time" style={{ minWidth: 74 }}>{fmtTime(r.start)}~{fmtTime(r.end)}</span>
                <span className="dash-row-title">{r.resource}</span>
                <span className="dash-row-dots">{r.teamColor && <span className="dot" style={{ background: r.teamColor }} />}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function DueSoonWidget({ items }: { items: WDue[] }) {
  return (
    <>
      <WidgetHead icon="clock" tint="var(--danger)" title="마감 임박 할 일" href="/events" hrefLabel="프로젝트" />
      {items.length === 0 ? (
        <EmptyMsg icon="check" text="7일 내 마감인 할 일이 없어요." />
      ) : (
        <ul className="dash-list">
          {items.map((d, i) => (
            <li key={i}>
              <Link href={`/events/${d.eventId}`} className="dash-row">
                <span className={`dash-due${d.overdue ? " overdue" : ""}`}>{d.overdue ? "지연" : fmtMD(d.dueDate)}</span>
                <span className="dash-row-title">{d.title}</span>
                <span className="dash-row-sub">{d.eventTitle}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function NoticesWidget({ items }: { items: WNotice[] }) {
  return (
    <>
      <WidgetHead icon="megaphone" tint="#f0466e" title="공지사항" href="/notices" hrefLabel="전체" />
      {items.length === 0 ? (
        <EmptyMsg icon="megaphone" text="아직 공지가 없어요." />
      ) : (
        <ul className="dash-list">
          {items.map((n) => (
            <li key={n.id}>
              <Link href="/notices" className="dash-row">
                <span className="dash-row-title">
                  {n.pinned && <span title="고정 공지">📌 </span>}
                  {n.org && <span className="wnotice-org">전체</span>}
                  {n.title}
                  {n.isNew && <b className="wnotice-new">N</b>}
                </span>
                <span className="dash-row-sub">{n.author && `${n.author} · `}{fmtMD(n.createdAt)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function EventsWidget({ items }: { items: WEvent[] }) {
  return (
    <>
      <WidgetHead icon="board" tint="#8b5cf6" title="진행 중 프로젝트" href="/events" hrefLabel="전체" />
      {items.length === 0 ? (
        <EmptyMsg icon="board" text="진행 중인 프로젝트가 없어요." />
      ) : (
        <ul className="dash-list">
          {items.map((e) => (
            <li key={e.id}>
              <Link href={`/events/${e.id}`} className="dash-row dash-row-col">
                <span className="dash-row-between">
                  <span className="dash-row-title">{e.title}</span>
                  <span className="dash-pct">{e.total ? `${e.pct}%` : "—"}</span>
                </span>
                <span className="kb-check-bar"><span style={{ width: `${e.pct}%` }} /></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/* ── 부장 홈 위젯 ── */
const dday = (iso: string | null) => {
  if (!iso) return null;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const d = new Date(iso); d.setHours(0, 0, 0, 0);
  const n = Math.round((d.getTime() - t.getTime()) / 86400000);
  return { label: n === 0 ? "D-DAY" : n > 0 ? `D-${n}` : `D+${-n}`, tone: n < 0 ? "past" : n <= 3 ? "urgent" : n <= 14 ? "soon" : "far" };
};
function ProjectsWidget({ items }: { items: WProject[] }) {
  return (
    <>
      <WidgetHead icon="board" tint="#7c5cff" title="프로젝트" href="/events" hrefLabel="전체" />
      {items.length === 0 ? <EmptyMsg icon="board" text="진행 중인 프로젝트가 없어요." /> : (
        <div className="pj-grid">
          {items.map((p) => {
            const d = dday(p.eventDate);
            return (
              <Link key={p.id} href={`/events/${p.id}`} className="pj-card" style={p.color ? { borderTopColor: p.color } : undefined}>
                <span className="pj-top">
                  {p.hold ? <span className="kb-dday past">보류</span> : p.ongoing ? <span className="kb-dday far">상시</span> : d ? <span className={`kb-dday ${d.tone}`}>{d.label}</span> : <span className="kb-dday far">날짜 미정</span>}
                  <span className="pj-stage">{p.stage}</span>
                  {p.late > 0 && <span className="pj-late">⚠ 지연 {p.late}</span>}
                </span>
                <b className="pj-title">{p.emoji ? `${p.emoji} ` : ""}{p.title}</b>
                {p.eventDate && <span className="pj-date">{fmtMD(p.eventDate)} ({WEEKDAYS[new Date(p.eventDate).getDay()]})</span>}
                <span className="pj-bar"><span style={{ width: `${p.pct}%` }} /></span>
                <span className="pj-teams">
                  {p.teams.filter((t) => t.total > 0).map((t) => <span key={t.name}><i style={{ background: t.color }} />{t.name} {t.done}/{t.total}</span>)}
                  {p.total === 0 && <em>할 일 없음</em>}
                </span>
                {p.nextMs && <span className="pj-ms">◆ {p.nextMs.title} · {fmtMD(p.nextMs.date)}{p.nextMs.time ? ` ${p.nextMs.time}` : ""}</span>}
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}
function ReviewWidget({ items }: { items: WReview[] }) {
  return (
    <>
      <WidgetHead icon="check" tint="var(--primary)" title={`점검 대기${items.length ? ` ${items.length}` : ""}`} href="/directives" hrefLabel="TODO" />
      {items.length === 0 ? <EmptyMsg icon="check" text="점검할 일이 없어요." /> : (
        <ul className="dash-list">
          {items.map((r) => (
            <li key={r.id}><Link href={r.href} className="dash-row dash-row-col">
              <span className="dash-row-title">🔎 {r.title}</span><span className="dash-row-sub">{r.sub} · 확인하면 완료</span>
            </Link></li>
          ))}
        </ul>
      )}
    </>
  );
}
function MemosWidget({ items }: { items: WMemo[] }) {
  const K: Record<string, string> = { check: "🔍", discuss: "💬", decide: "⚖️" };
  return (
    <>
      <WidgetHead icon="chat" tint="#12b3a6" title="확인 필요" href="/memos" hrefLabel="전체" />
      {items.length === 0 ? <EmptyMsg icon="chat" text="확인할 것이 없어요." /> : (
        <ul className="dash-list">
          {items.map((m) => (
            <li key={m.id}><Link href="/memos" className="dash-row dash-row-col">
              <span className="dash-row-title">{K[m.kind] ?? "🔍"} {m.text}</span>
              <span className="dash-row-sub">{m.toMe ? `✍️ ${m.who}님 요청` : `👤 ${m.who}`}{m.dueDate ? ` · ${fmtMD(m.dueDate)}까지` : ""}</span>
            </Link></li>
          ))}
        </ul>
      )}
    </>
  );
}
function WeekMsWidget({ items }: { items: WMilestone[] }) {
  return (
    <>
      <WidgetHead icon="calendar" tint="#7c5cff" title="이번 주 마일스톤" href="/events" hrefLabel="프로젝트" />
      {items.length === 0 ? <EmptyMsg icon="calendar" text="이번 주 마일스톤이 없어요." /> : (
        <ul className="dash-list">
          {items.map((m, i) => (
            <li key={i}><Link href={`/events/${m.eventId}`} className={`dash-row dash-row-col${m.done ? " pj-done" : ""}`}>
              <span className="dash-row-title">{m.done ? "✓" : "◆"} {m.round ? `${m.round} ` : ""}{m.title}</span>
              <span className="dash-row-sub">{fmtMD(m.date)} ({WEEKDAYS[new Date(m.date).getDay()]}){m.time ? ` ${m.time}` : ""} · {m.eventTitle}</span>
            </Link></li>
          ))}
        </ul>
      )}
    </>
  );
}
function OverdueWidget({ items }: { items: WLate[] }) {
  return (
    <>
      <WidgetHead icon="clock" tint="var(--danger)" title={`밀린 일${items.length ? ` ${items.length}` : ""}`} href="/directives" hrefLabel="TODO" />
      {items.length === 0 ? <EmptyMsg icon="check" text="밀린 일이 없어요. 🎉" /> : (
        <ul className="dash-list">
          {items.map((l, i) => (
            <li key={i}><Link href={l.href} className="dash-row dash-row-col">
              <span className="dash-row-title">{l.title}</span>
              <span className="dash-row-sub" style={{ color: "var(--danger)" }}>{fmtMD(l.due)} 지남 · {l.sub}</span>
            </Link></li>
          ))}
        </ul>
      )}
    </>
  );
}

/* ── 숫자 요약 · 점검 · 면담 · 주간 보고 ── */
function StatsWidget({ s }: { s: WidgetData["stats"] }) {
  return (
    <div className="dash-stats">
      <Link href="/calendar" className="dash-stat">
        <span className="dash-stat-ico" style={{ background: "color-mix(in srgb, var(--primary) 12%, transparent)", color: "var(--primary)" }}><Icon name="calendar" size={19} /></span>
        <span className="dash-stat-body"><b>{s.today}</b><span>오늘 일정</span></span>
      </Link>
      <Link href="/events" className="dash-stat">
        <span className="dash-stat-ico" style={{ background: "color-mix(in srgb, var(--danger) 11%, transparent)", color: "var(--danger)" }}><Icon name="clock" size={19} /></span>
        <span className="dash-stat-body"><b className={s.dueOver ? "danger" : ""}>{s.due}</b><span>마감 임박</span></span>
      </Link>
      {s.todo !== null && (
        <Link href="/directives" className="dash-stat">
          <span className="dash-stat-ico" style={{ background: "color-mix(in srgb, var(--st-prog) 13%, transparent)", color: "var(--st-prog)" }}><Icon name="inbox" size={19} /></span>
          <span className="dash-stat-body"><b className={s.todo ? "warn" : ""}>{s.todo}</b><span>대기 TODO</span></span>
        </Link>
      )}
      <Link href="/resources" className="dash-stat">
        <span className="dash-stat-ico" style={{ background: "color-mix(in srgb, var(--st-done) 12%, transparent)", color: "var(--st-done)" }}><Icon name="resources" size={19} /></span>
        <span className="dash-stat-body"><b>{s.resv}</b><span>오늘 예약</span></span>
      </Link>
    </div>
  );
}
const fmtWhen = (iso: string) => `${fmtMD(iso)} (${WEEKDAYS[new Date(iso).getDay()]}) ${fmtTime(iso)}`;
function CheckupsWidget({ items }: { items: WidgetData["checkups"] }) {
  return (
    <>
      <WidgetHead icon="check" tint="#0f766e" title="다가오는 점검" href="/checkups" hrefLabel="점검" />
      {items.length === 0 ? <EmptyMsg icon="check" text="잡힌 점검이 없어요." /> : (
        <ul className="dash-list">
          {items.map((c) => (
            <li key={c.id}><Link href="/checkups" className="dash-row dash-row-col">
              <span className="dash-row-title">📋 {c.other} {c.host ? "" : "(받음)"}</span>
              <span className="dash-row-sub">{fmtWhen(c.startAt)}{c.place ? ` · ${c.place}` : ""}</span>
            </Link></li>
          ))}
        </ul>
      )}
    </>
  );
}
function MeetingsWidget({ items }: { items: WidgetData["meetings"] }) {
  return (
    <>
      <WidgetHead icon="chat" tint="#8b5cf6" title="내 면담" href="/meetings" hrefLabel="면담" />
      {items.length === 0 ? <EmptyMsg icon="chat" text="잡힌 면담이 없어요." /> : (
        <ul className="dash-list">
          {items.map((m) => (
            <li key={m.id}><Link href="/meetings" className="dash-row dash-row-col">
              <span className="dash-row-title">🗣 {m.other}</span>
              <span className="dash-row-sub" style={m.pending ? { color: "var(--st-prog)" } : undefined}>
                {m.pending ? (m.host ? "상대가 시간을 고르는 중" : "시간을 골라 주세요") : m.startAt ? fmtWhen(m.startAt) : ""}{m.place ? ` · ${m.place}` : ""}
              </span>
            </Link></li>
          ))}
        </ul>
      )}
    </>
  );
}
function WeekReportWidget({ r }: { r: WidgetData["weekreport"] }) {
  return (
    <>
      <WidgetHead icon="chart" tint="#3182f6" title="주간 보고 제출" href="/reports" hrefLabel="업무 보고" />
      {!r || r.total === 0 ? <EmptyMsg icon="chart" text="볼 사람이 없어요." /> : (
        <div className="wr-box">
          <div className="wr-top"><b>{r.sent}</b><span>/ {r.total}명 제출</span></div>
          <span className="pj-bar"><span style={{ width: `${Math.round((r.sent / r.total) * 100)}%` }} /></span>
          {r.missing.length === 0 ? <p className="wr-ok">이번 주 모두 냈어요. 🎉</p> : <p className="wr-miss"><b>아직</b> {r.missing.join(" · ")}{r.total - r.sent > r.missing.length ? " 외" : ""}</p>}
        </div>
      )}
    </>
  );
}

/* ══════════ 위젯 그리드 + 편집 모드 ══════════ */
// 홈 위젯은 날짜(오늘·D-day·요일)를 브라우저 시간(KST)으로 계산한다. 서버(Vercel)는 UTC라 미리 그리면
// hydration 불일치(React #418/#422)가 나므로, 위젯 영역은 브라우저에 올라온 뒤에 그린다 (데이터는 서버에서 이미 받아옴).
type Can = { todo: boolean; checkups: boolean; meetings: boolean; weekreport: boolean };
export default function HomeWidgets(props: {
  initialLayout: WidgetSlot[]; can: Can; data: WidgetData;
}) {
  const mounted = useMounted();
  if (!mounted) return <div className="hw-skeleton" aria-busy="true" aria-label="불러오는 중" />;
  return <HomeWidgetsInner {...props} />;
}

function HomeWidgetsInner({ initialLayout, can, data }: {
  initialLayout: WidgetSlot[]; can: Can; data: WidgetData;
}) {
  const [layout, setLayout] = useState<WidgetSlot[]>(initialLayout);
  const [snapshot, setSnapshot] = useState<WidgetSlot[]>(initialLayout);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  const available = (Object.keys(WIDGET_META) as WidgetId[])
    .filter((id) => (can as Record<string, boolean>)[id] ?? true)
    .filter((id) => !layout.some((w) => w.id === id));

  function move(i: number, delta: number) {
    const j = i + delta;
    if (j < 0 || j >= layout.length) return;
    const next = [...layout];
    [next[i], next[j]] = [next[j], next[i]];
    setLayout(next);
  }
  // 드래그한 위젯을 대상 위치에 삽입 (나머지는 밀림)
  function moveTo(from: number, to: number) {
    if (from === to) return;
    const next = [...layout];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    setLayout(next);
  }
  function resize(i: number) {
    setLayout(layout.map((w, k) => (k === i ? { ...w, size: w.size === 2 ? 1 : 2 } : w)));
  }
  function remove(i: number) {
    setLayout(layout.filter((_, k) => k !== i));
  }
  function add(id: WidgetId) {
    setLayout([...layout, { id, size: BARE_WIDGETS.includes(id) ? 2 : 1 }]);
  }

  async function save() {
    setSaving(true);
    setErr("");
    const res = await fetch("/api/me/home-layout", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ layout }),
    });
    setSaving(false);
    if (!res.ok) { setErr("저장에 실패했습니다. 잠시 후 다시 시도해주세요."); return; }
    setSnapshot(layout);
    setEditing(false);
  }

  function renderWidget(id: WidgetId) {
    switch (id) {
      case "minical": return <MiniCalWidget initialTasks={data.monthTasks} />;
      case "mytasks": return <MyTasksWidget tasks={data.mytasks} />;
      case "upcoming": return <UpcomingWidget tasks={data.upcoming} />;
      case "progress": return <ProgressWidget tasks={data.monthTasks} />;
      case "todo": return <TodoWidget items={data.todo} />;
      case "reservations": return <ReservationsWidget items={data.reservations} />;
      case "duesoon": return <DueSoonWidget items={data.duesoon} />;
      case "events": return <EventsWidget items={data.events} />;
      case "notices": return <NoticesWidget items={data.notices} />;
      case "projects": return <ProjectsWidget items={data.projects} />;
      case "review": return <ReviewWidget items={data.review} />;
      case "memos": return <MemosWidget items={data.memos} />;
      case "weekms": return <WeekMsWidget items={data.weekms} />;
      case "overdue": return <OverdueWidget items={data.overdue} />;
      case "stats": return <StatsWidget s={data.stats} />;
      case "rsvp": return editing ? <p className="wg-bare-note">🙋 응답을 기다리는 일정 — 참석 확인·촬영 가능 여부를 물으면 여기 보여요.</p> : <RsvpPending />;
      case "checkups": return <CheckupsWidget items={data.checkups} />;
      case "meetings": return <MeetingsWidget items={data.meetings} />;
      case "weekreport": return <WeekReportWidget r={data.weekreport} />;
    }
  }

  return (
    <div>
      <div className="wg-bar">
        <span className="wg-bar-label">내 위젯</span>
        {editing ? (
          <>
            {err && <span className="err-msg" style={{ margin: 0 }}>{err}</span>}
            <button className="btn btn-ghost btn-sm" onClick={() => { setLayout(snapshot); setEditing(false); setErr(""); }}>취소</button>
            <button className="btn btn-primary btn-sm" disabled={saving} onClick={save}>{saving ? "저장 중…" : "저장"}</button>
          </>
        ) : (
          <button className="btn btn-ghost btn-sm" onClick={() => { setSnapshot(layout); setEditing(true); }}>
            <Icon name="admin" size={14} /> 위젯 편집
          </button>
        )}
      </div>

      <div className="wgrid">
        {layout.map((w, i) => (
          <section
            key={w.id}
            className={`${BARE_WIDGETS.includes(w.id) && !editing ? "wg-bare" : "card dash-card"} wg${w.size === 2 ? " wg-2" : ""}${editing ? " wg-editing" : ""}${dragIdx === i ? " wg-dragging" : ""}${overIdx === i && dragIdx !== null && dragIdx !== i ? " wg-over" : ""}`}
            draggable={editing}
            onDragStart={(e) => { setDragIdx(i); e.dataTransfer.effectAllowed = "move"; }}
            onDragOver={(e) => { if (dragIdx === null) return; e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (overIdx !== i) setOverIdx(i); }}
            onDragLeave={() => { if (overIdx === i) setOverIdx(null); }}
            onDrop={(e) => { e.preventDefault(); if (dragIdx !== null) moveTo(dragIdx, i); setDragIdx(null); setOverIdx(null); }}
            onDragEnd={() => { setDragIdx(null); setOverIdx(null); }}
          >
            {editing && (
              <div className="wg-ctrl">
                <button title="앞으로" aria-label="위젯 앞으로 이동" disabled={i === 0} onClick={() => move(i, -1)}><Icon name="chevronL" size={13} /></button>
                <button title="뒤로" aria-label="위젯 뒤로 이동" disabled={i === layout.length - 1} onClick={() => move(i, 1)}><Icon name="chevronR" size={13} /></button>
                <button className="wg-ctrl-size" title="크기 전환" onClick={() => resize(i)}>{w.size === 2 ? "반폭" : "전폭"}</button>
                <button className="wg-ctrl-x" title="제거" aria-label="위젯 제거" onClick={() => remove(i)}>✕</button>
              </div>
            )}
            <div className="wg-body">{renderWidget(w.id)}</div>
          </section>
        ))}
      </div>

      {editing && (
        <div className="wg-gallery">
          <div className="wg-gallery-label">위젯 추가</div>
          {available.length === 0 ? (
            <span className="wg-gallery-empty">추가할 수 있는 위젯을 모두 사용 중이에요.</span>
          ) : (
            <div className="wg-gallery-row">
              {available.map((id) => (
                <button key={id} className="wg-add" onClick={() => add(id)}>
                  <Icon name="plus" size={13} strokeWidth={2.6} />
                  <span>
                    <b>{WIDGET_META[id].label}</b>
                    <em>{WIDGET_META[id].desc}</em>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
