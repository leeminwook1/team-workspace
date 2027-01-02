"use client";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { ModalClose } from "@/components/ModalClose";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icons";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import EventTimeline from "@/components/events/EventTimeline";
import { EVENT_STAGES, EVENT_TEMPLATES, EVENT_TYPES, type EventType } from "@/lib/eventTemplates";

type Team = { id: string; name: string; color: string };
type EventSummary = {
  id: string;
  title: string;
  teams: Team[];
  eventDate: string | null;
  location: string;
  meetTime: string;
  positionsTotal: number;
  myPositions: string[];
  itemsTotal: number;
  itemsDone: number;
  closedAt: string | null;
  childCount?: number;
  joined?: boolean;
  type?: string; stage?: string; milestonesTotal?: number; milestonesDone?: number;
  color?: string; ongoing?: boolean; onHold?: boolean;
};
type Dup = { id: string; title: string; eventDate: string | null; teams: Team[]; joined: boolean };

function ddayOf(iso: string | null) {
  if (!iso) return null;
  const t = new Date(); t.setHours(0, 0, 0, 0);
  const d = new Date(iso); d.setHours(0, 0, 0, 0);
  const diff = Math.round((d.getTime() - t.getTime()) / 86400000);
  if (diff === 0) return { label: "D-DAY", tone: "urgent" as const };
  if (diff > 0) return { label: `D-${diff}`, tone: (diff <= 3 ? "urgent" : diff <= 14 ? "soon" : "far") as "urgent" | "soon" | "far" };
  return { label: `D+${-diff}`, tone: "past" as const };
}
function fmtDate(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString("ko-KR", { month: "long", day: "numeric" }) : "";
}

export default function EventList({ teams, canManage, multiDept = false, allTeams = [] }: { teams: Team[]; canManage: boolean; multiDept?: boolean; allTeams?: Team[] }) {
  const [view, setView] = useState<"list" | "year">("list"); // 목록 / 연간 흐름(간트)
  const [events, setEvents] = useState<EventSummary[]>([]);
  const [mineOnly, setMineOnly] = useState(false); // 우리 과가 합류한 행사만
  // 종료된 행사 — 기본은 접어 두고, 펼친 상태는 이 기기에 기억 (목록이 길어지지 않게)
  const [showClosed, setShowClosed] = useState(false);
  useEffect(() => { try { setShowClosed(localStorage.getItem("ev-show-closed") === "1"); } catch {} }, []);
  const toggleClosed = () => setShowClosed((v) => { try { localStorage.setItem("ev-show-closed", v ? "0" : "1"); } catch {} return !v; });
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const router = useRouter();

  const [loadErr, setLoadErr] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/events");
      if (!res.ok) throw new Error(String(res.status));
      setEvents((await res.json()).events ?? []);
      setLoadErr(false);
    } catch {
      setLoadErr(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["event"]); // 다른 사람 변경 자동 반영

  return (
    <div className="events">
      <div className="page-head">
        <div>
          <h1 className="page-title">프로젝트</h1>
          <p className="page-sub">모든 과가 같은 프로젝트 목록을 봐요 — 같은 프로젝트는 하나만 만들고, 관련 과는 프로젝트 안에서 <b>합류</b>하세요.</p>
        </div>
        {canManage && (
          <button className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size={16} strokeWidth={2.4} /> 프로젝트 추가
          </button>
        )}
      </div>

      <div className="seg" style={{ marginBottom: 14 }}>
        <button className={view === "list" ? "on" : ""} onClick={() => setView("list")}>목록</button>
        <button className={view === "year" ? "on" : ""} onClick={() => setView("year")}>간트</button>
        <Link href="/events/board" className="seg-link">한눈에 보기</Link>
      </div>

      {view === "year" ? (
        <EventTimeline teams={allTeams.length ? allTeams : teams} />
      ) : loading ? (
        <p className="muted-note">불러오는 중…</p>
      ) : loadErr ? (
        <LoadError onRetry={() => { setLoading(true); load(); }} />
      ) : events.length === 0 ? (
        <div className="card ev-empty">
          <b>아직 등록된 프로젝트가 없어요</b>
          <p>프로젝트를 만들면 할 일·포지션·식순·자료를 한곳에서 챙길 수 있어요.</p>
          {canManage && <button className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}><Icon name="plus" size={15} strokeWidth={2.4} /> 첫 프로젝트 만들기</button>}
        </div>
      ) : (
        (() => {
          // 종료(보관)된 행사와 지난 행사(행사일이 지난 것)는 아래 섹션으로 분리
          const t0 = new Date(); t0.setHours(0, 0, 0, 0);
          const isPast = (ev: EventSummary) => !!ev.eventDate && new Date(ev.eventDate).getTime() < t0.getTime();
          const shown = mineOnly ? events.filter((e) => e.joined) : events;
          const closed = shown.filter((e) => e.closedAt);
          const held = shown.filter((e) => !e.closedAt && e.onHold);
          const always = shown.filter((e) => !e.closedAt && !e.onHold && e.ongoing && !e.eventDate);
          const active = shown.filter((e) => !e.closedAt && !e.onHold && !(e.ongoing && !e.eventDate));
          // 행사일이 가까운 것 먼저 (등록순 X) — 날짜 없는 것은 뒤로. 지난 행사는 최근에 지난 것 먼저
          const at = (e: EventSummary) => (e.eventDate ? new Date(e.eventDate).getTime() : Infinity);
          const ongoing = active.filter((e) => !isPast(e)).sort((a, b) => at(a) - at(b));
          const past = active.filter(isPast).sort((a, b) => at(b) - at(a));
          const renderCard = (ev: EventSummary) => {
            const dday = ddayOf(ev.eventDate);
            const pct = ev.itemsTotal ? Math.round((ev.itemsDone / ev.itemsTotal) * 100) : 0;
            const allDone = ev.itemsTotal > 0 && ev.itemsDone === ev.itemsTotal;
            return (
              <Link href={`/events/${ev.id}`} key={ev.id} className="ev-item" style={ev.color ? { borderTop: `4px solid ${ev.color}` } : undefined}>
                <div className="ev-item-top">
                  {/* 과가 많이 합류한 행사는 칩이 서너 줄이 돼 제목이 밀리던 것 — 2개 + 나머지 수 */}
                  {multiDept && (ev.teams.length > 3 ? ev.teams.slice(0, 2) : ev.teams).map((t) => <span key={t.id} className="dept-badge"><span className="dot" style={{ background: t.color }} />{t.name}</span>)}
                  {multiDept && ev.teams.length > 3 && <span className="dept-badge" title={ev.teams.map((t) => t.name).join(", ")}>+{ev.teams.length - 2}개 과</span>}
                  {dday && <span className={`kb-dday ${dday.tone}`}>{dday.label}</span>}
                  {ev.myPositions.length > 0 && <span className="ev-mypos">🎯 내 포지션 · {ev.myPositions.join(", ")}</span>}
                  {!ev.closedAt && <span className={`evp-stage-badge st-${ev.stage ?? "plan"}`} style={dday ? undefined : { marginLeft: "auto" }}>{EVENT_STAGES.find((x) => x.key === (ev.stage ?? "plan"))?.label}</span>}
                </div>
                <div className="ev-item-title">{ev.type && ev.type in EVENT_TEMPLATES ? `${EVENT_TEMPLATES[ev.type as EventType].emoji} ` : ""}{ev.title}</div>
                <div className="ev-item-meta">
                  {/* 앞 항목이 없을 때 '· ◆ 0/6'처럼 점부터 나오던 것 — 있는 것만 모아 점으로 잇는다 */}
                  {[
                    ev.eventDate ? fmtDate(ev.eventDate) : ev.ongoing ? "상시" : "날짜 미정",
                    ev.meetTime && `집합 ${ev.meetTime}`,
                    ev.location,
                    ev.positionsTotal > 0 && `포지션 ${ev.positionsTotal}`,
                    !!ev.childCount && `세부 프로젝트 ${ev.childCount}`,
                    !!ev.milestonesTotal && `◆ ${ev.milestonesDone}/${ev.milestonesTotal}`,
                  ].filter(Boolean).map((x, i) => <span key={i}>{i > 0 ? "· " : ""}{x}</span>)}
                </div>
                <div className="ev-item-foot">
                  <div className="kb-check-bar"><span style={{ width: `${pct}%` }} /></div>
                  {ev.itemsTotal ? (
                    <span className={`ev-item-count${allDone ? " done" : ""}`}>
                      {allDone ? "완료" : <><b>{pct}%</b> · {ev.itemsDone}/{ev.itemsTotal}</>}
                    </span>
                  ) : (
                    <span className="ev-item-count">할 일 없음</span>
                  )}
                </div>
              </Link>
            );
          };
          return (
            <>
              {multiDept && teams.length <= 1 && ( /* 부장단(여러 과)에게 &ldquo;우리 과&rdquo;는 어색해 숨김 */
                <div className="tf-chips" style={{ marginBottom: 12 }}>
                  <button type="button" className={`chip chip-btn${!mineOnly ? " sel" : ""}`} onClick={() => setMineOnly(false)}>전체 프로젝트</button>
                  <button type="button" className={`chip chip-btn${mineOnly ? " sel" : ""}`} onClick={() => setMineOnly(true)}>우리 과 합류 프로젝트</button>
                </div>
              )}
              <div className="ev-grid">{ongoing.map(renderCard)}</div>
              {ongoing.length === 0 && <p className="muted-note">진행 중인 프로젝트가 없습니다.</p>}
              {always.length > 0 && (
                <>
                  <div className="admin-section-title" style={{ marginTop: 28 }}>상시 프로젝트 {always.length}</div>
                  <div className="ev-grid">{always.map(renderCard)}</div>
                </>
              )}
              {held.length > 0 && (
                <>
                  <div className="admin-section-title" style={{ marginTop: 28 }}>⏸ 보류 {held.length}</div>
                  <div className="ev-grid ev-grid-past">{held.map(renderCard)}</div>
                </>
              )}
              {past.length > 0 && (
                <>
                  <div className="admin-section-title" style={{ marginTop: 28 }}>지난 프로젝트 {past.length}</div>
                  <div className="ev-grid ev-grid-past">{past.map(renderCard)}</div>
                </>
              )}
              {closed.length > 0 && (
                <>
                  <button type="button" className="admin-section-title ev-closed-toggle" style={{ marginTop: 28 }} aria-expanded={showClosed} onClick={toggleClosed}>
                    종료된 프로젝트 {closed.length} <span>{showClosed ? "숨기기 ▴" : "보기 ▾"}</span>
                  </button>
                  {showClosed && <div className="ev-grid ev-grid-past">{closed.map(renderCard)}</div>}
                </>
              )}
            </>
          );
        })()
      )}

      {createOpen && (
        <EventFormModal teams={teams} onClose={() => setCreateOpen(false)}
          onSaved={(id) => { setCreateOpen(false); if (id) router.push(`/events/${id}`); else load(); }} /* 만든 행사로 바로 — 목록에서 다시 찾지 않게 */ />
      )}
    </div>
  );
}

export function EventFormModal({
  teams, ev, parent, onClose, onSaved,
}: {
  teams: Team[]; ev?: any; parent?: { id: string; title: string; eventDate?: string | null; teams?: Team[] }; onClose: () => void; onSaved: (newId?: string) => void;
}) {
  const [dups, setDups] = useState<Dup[]>([]);
  const [joining, setJoining] = useState("");
  const isEdit = !!ev;
  const toDate = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 10) : "");
  const [title, setTitle] = useState(ev?.title ?? "");
  const [eventDate, setEventDate] = useState(toDate(ev?.eventDate ?? parent?.eventDate ?? null));
  const [location, setLocation] = useState(ev?.location ?? "");
  const [endDate, setEndDate] = useState(toDate(ev?.endDate ?? null));
  const [prepStart, setPrepStart] = useState(toDate(ev?.prepStart ?? null));
  const [meetTime, setMeetTime] = useState(ev?.meetTime ?? "");
  const [meetPlace, setMeetPlace] = useState(ev?.meetPlace ?? "");
  const [dress, setDress] = useState(ev?.brief?.dress ?? "");
  const [caution, setCaution] = useState(ev?.brief?.caution ?? "");
  const [delivery, setDelivery] = useState(ev?.brief?.delivery ?? "");
  const [contact, setContact] = useState(ev?.brief?.contact ?? "");
  const [description, setDescription] = useState(ev?.description ?? "");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // 행사 과 — 새 행사만 고른다 (과장·부과장은 자기 과 하나)
  const [teamId, setTeamId] = useState(teams.length === 1 ? teams[0].id : "");
  const [type, setType] = useState<EventType | "">(""); // 새 행사 — 유형을 고르면 마일스톤·기본 할 일이 깔린다
  const [color, setColor] = useState<string>(ev?.color ?? ""); // 프로젝트 색 (비면 과 색)
  const [ongoing, setOngoing] = useState<boolean>(!!ev?.ongoing); // 상시 프로젝트 — 행사일 없이
  // 알아야 할 내용(주의·복장·연락처·납품·메모) — 새 행사에선 접어 두고 필요할 때 펼친다 (만들기 창이 화면 세 개 길이였던 것)
  const [briefOpen, setBriefOpen] = useState<boolean>(isEdit || !!(ev?.description || ev?.brief?.dress || ev?.brief?.caution || ev?.brief?.delivery || ev?.brief?.contact));
  // 날짜 겹침 경고 — 같은 기간 다른 행사 (막지는 않는다)
  const [overlaps, setOverlaps] = useState<{ id: string; title: string; eventDate: string; teams: string[] }[]>([]);
  useEffect(() => {
    if (!eventDate) { setOverlaps([]); return; }
    const t = setTimeout(() => {
      fetch(`/api/events/overlap?date=${eventDate}${endDate ? `&end=${endDate}` : ""}${ev?.id ? `&exclude=${ev.id}` : ""}`)
        .then((r) => (r.ok ? r.json() : { overlaps: [] })).then((d) => setOverlaps(d.overlaps ?? [])).catch(() => {});
    }, 300);
    return () => clearTimeout(t);
  }, [eventDate, endDate, ev?.id]);

  // 비슷한 행사에 합류 — 새로 만들지 않는다
  async function joinDup(d: Dup) {
    setJoining(d.id); setErr("");
    const res = await fetch(`/api/events/${d.id}/join`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ teamId: teamId || undefined }) });
    const data = await res.json().catch(() => ({}));
    setJoining("");
    if (!res.ok && res.status !== 409) { setErr(data.error ?? "합류하지 못했어요."); return; }
    window.location.href = `/events/${d.id}`;
  }

  async function save(e: React.FormEvent, force = false) {
    e.preventDefault();
    setErr("");
    if (!isEdit && teams.length > 1 && !teamId) { setErr("어느 과 프로젝트인지 골라주세요."); return; }
    setBusy(true);
    // 네트워크 오류·비정상(비-JSON) 응답에도 항상 로딩을 풀고 오류를 표시한다.
    try {
      const res = await fetch(isEdit ? `/api/events/${ev.id}` : "/api/events", {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title, eventDate: eventDate || null, endDate: endDate || null, prepStart: prepStart || null, location, meetTime, meetPlace, description,
          brief: { dress, caution, delivery, contact },
          color, ongoing,
          ...(isEdit ? {} : { teamIds: teamId ? [teamId] : [], parentId: parent?.id ?? null, force, type }),
        }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (res.status === 409 && data.duplicates) { setDups(data.duplicates); return; }
      if (!res.ok) { setErr(data.error ?? "저장하지 못했어요."); return; }
      onSaved(isEdit ? undefined : data.id);
    } catch {
      setErr("네트워크 오류로 저장하지 못했어요. 잠시 후 다시 시도해주세요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{isEdit ? "프로젝트 수정" : parent ? "세부 프로젝트 추가" : "프로젝트 추가"}</h2>
        {parent && !isEdit && <p className="page-sub" style={{ marginTop: -6 }}>「{parent.title}」 안에 들어가는 프로젝트예요.</p>}
        <form onSubmit={save}>
          {!isEdit && teams.length > 1 && (
            <div className="field">
              <label>과</label>
              <div className="tf-chips" role="radiogroup" aria-label="과">
                {teams.map((t) => (
                  <button type="button" role="radio" key={t.id} aria-checked={teamId === t.id} className={`chip chip-btn${teamId === t.id ? " sel" : ""}`} onClick={() => setTeamId(t.id)}>
                    <span className="dot" style={{ background: t.color }} />{t.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {!isEdit && !parent && (
            <div className="field">
              <label>프로젝트 유형 <em className="evf-opt">고르면 마일스톤·기본 할 일이 깔려요</em></label>
              <div className="tf-chips" role="radiogroup" aria-label="프로젝트 유형">
                <button type="button" role="radio" aria-checked={type === ""} className={`chip chip-btn${type === "" ? " sel" : ""}`} onClick={() => setType("")}>빈 프로젝트</button>
                {EVENT_TYPES.map((t) => (
                  <button type="button" role="radio" key={t} aria-checked={type === t} className={`chip chip-btn${type === t ? " sel" : ""}`} onClick={() => setType(t)}>
                    {EVENT_TEMPLATES[t].emoji} {EVENT_TEMPLATES[t].label}
                  </button>
                ))}
              </div>
              {type && <p className="evf-tpl-hint">◆ {EVENT_TEMPLATES[type].milestones.map(([m]) => m).join(" → ")}<br />할 일 {EVENT_TEMPLATES[type].items.length}개 ({EVENT_TEMPLATES[type].items.slice(0, 3).join(", ")} …)</p>}
            </div>
          )}
          <div className="field">
            <label>프로젝트명</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 2026 연말 행사" required />
          </div>
          <div className="field">
            <label>프로젝트 색 <em className="evf-opt">간트·카드에 쓰여요 (비우면 과 색)</em></label>
            <div className="evf-colors">
              <button type="button" className={`evf-color none${!color ? " on" : ""}`} onClick={() => setColor("")} aria-label="과 색">과 색</button>
              {["#3182f6", "#7c5cff", "#f0466e", "#e8951b", "#12b3a6", "#22c55e", "#0ea5e9", "#64748b"].map((c) => (
                <button type="button" key={c} className={`evf-color${color === c ? " on" : ""}`} style={{ background: c }} onClick={() => setColor(c)} aria-label={c} />
              ))}
            </div>
          </div>
          <div className="form-grid-2">
            <div className="field">
              <label>행사일</label>
              <DateField value={eventDate} onChange={(v) => setEventDate(v)} clearable placeholder="날짜 미정" />
            </div>
            <div className="field">
              <label>장소</label>
              <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="예: 6층 대강당" />
            </div>
          </div>
          <label className="evf-check" style={{ marginTop: -4, marginBottom: 12 }}><input type="checkbox" checked={ongoing} onChange={(e) => setOngoing(e.target.checked)} /> 상시 <em className="evf-opt">행사일 없이 계속 진행해요</em></label>
          {overlaps.length > 0 && (
            <p className="evf-overlap">⚠ 같은 날 다른 프로젝트가 있어요: {overlaps.map((o) => `${o.title}${o.teams.length ? `(${o.teams.join("·")})` : ""} ${new Date(o.eventDate).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" })}`).join(", ")} — 사람·장비가 겹치지 않는지 확인하세요.</p>
          )}
          {eventDate && (
            <div className="form-grid-2">
              <div className="field">
                <label>끝나는 날 <em className="evf-opt">여러 날 프로젝트면</em></label>
                <DateField value={endDate} onChange={(v) => setEndDate(v)} min={eventDate} clearable placeholder="하루 프로젝트" />
              </div>
              <div className="field">
                <label>준비 시작 <em className="evf-opt">연간 흐름에 표시</em></label>
                <DateField value={prepStart} onChange={(v) => setPrepStart(v)} max={eventDate} clearable placeholder="정하지 않음" />
              </div>
            </div>
          )}
          <div className="form-grid-2">
            <div className="field">
              <label>집합 시간</label>
              <TimeField value={meetTime} onChange={(v) => setMeetTime(v)} placeholder="정하지 않음" />
            </div>
            <div className="field">
              <label>집합 장소</label>
              <input value={meetPlace} onChange={(e) => setMeetPlace(e.target.value)} placeholder="예: 6층 로비" maxLength={120} />
            </div>
          </div>

          {!briefOpen ? (
            <button type="button" className="evf-more" onClick={() => setBriefOpen(true)}>
              + 📌 알아야 할 내용 적기 <em>촬영 주의·복장·연락처·납품·메모 — 나중에 써도 돼요</em>
            </button>
          ) : <>
          <div className="evf-section">📌 알아야 할 내용 <em>비워둔 항목은 표시되지 않아요</em></div>
          <div className="field">
            <label>촬영 주의</label>
            <textarea value={caution} onChange={(e) => setCaution(e.target.value)} maxLength={1000} rows={2}
              placeholder="예: 예배 중 플래시 금지 / 강단 위 진입 불가 / 2부 시작 전 셔터음 무음" />
          </div>
          <div className="form-grid-2">
            <div className="field">
              <label>복장</label>
              <input value={dress} onChange={(e) => setDress(e.target.value)} maxLength={300} placeholder="예: 검정 상하의, 운동화 금지" />
            </div>
            <div className="field">
              <label>현장 연락처</label>
              <input value={contact} onChange={(e) => setContact(e.target.value)} maxLength={300} placeholder="예: 진행팀 홍길동 010-0000-0000" />
            </div>
          </div>
          <div className="field">
            <label>납품</label>
            <input value={delivery} onChange={(e) => setDelivery(e.target.value)} maxLength={500} placeholder="예: 12/22까지 · 셀렉 50컷 · JPG 장변 3000px" />
          </div>
          <div className="field">
            <label>자유 메모</label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} placeholder="그 밖에 알아둘 것" />
          </div>
          </>}
          {dups.length > 0 && (
            <div className="dup-warn">
              <p className="dup-warn-head">⚠️ 같은 날 비슷한 프로젝트가 이미 있어요 — 같은 프로젝트면 새로 만들지 말고 합류하세요</p>
              {dups.map((d) => (
                <div className="dup-row" key={d.id}>
                  <div className="dup-info">
                    <b>{d.title}</b>
                    <span className="dup-meta">{d.eventDate ? fmtDate(d.eventDate) : "날짜 미정"}{d.teams.length ? ` · ${d.teams.map((t) => t.name).join("·")}` : ""}</span>
                  </div>
                  {d.joined ? (
                    <a className="btn btn-line btn-xs" href={`/events/${d.id}`}>열기</a>
                  ) : (
                    <button type="button" className="btn btn-primary btn-xs" disabled={!!joining} onClick={() => joinDup(d)}>{joining === d.id ? "합류 중…" : "우리 과도 합류"}</button>
                  )}
                </div>
              ))}
              <p className="dup-hint">다른 프로젝트가 맞으면 <button type="button" className="link-btn" onClick={(e) => save(e as any, true)}>그래도 새로 만들기</button></p>
            </div>
          )}
          {err && <p className="err-msg">{err}</p>}
          <div className="modal-actions">
            <button type="button" className="btn btn-line" onClick={onClose}>취소</button>
            <button className="btn btn-primary" disabled={busy}>{busy ? "저장 중…" : isEdit ? "저장" : "만들기"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
