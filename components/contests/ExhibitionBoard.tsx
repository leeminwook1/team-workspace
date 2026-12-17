"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { MapLinks, type MapPoint } from "./mapLinks";
import { useMyTeamId, pickMyTeam } from "@/components/useMyTeam";
import { useSession } from "next-auth/react";
import { ModalClose } from "@/components/ModalClose";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { VoteBar, type Voter } from "./VoteBar";
import { FieldChips, FieldTags } from "./FieldChips";
import { type FieldKey } from "@/lib/fields";

const SeoulMap = dynamic(() => import("./SeoulMap"), { ssr: false, loading: () => <div className="smap" /> });
const PAGE = 60; // 한 번에 그리는 카드 수

export type ExhibitionItem = {
  id: string;
  title: string;
  subtitle: string;
  venue: string;
  address: string;
  gu: string;
  fields: string[]; // 분야 (사진·영상·디자인·음악 — 없으면 그 밖의 전시)
  lat: number | null; // 위치 (지도·로드뷰)
  lng: number | null;
  start: string | null;
  end: string | null;
  fee: string;
  free: boolean | null;
  hours: string;
  summary: string;
  image: string;
  homepage: string;
  sources: { site: string; url: string }[];
  firstSeenAt: string;
  voters: Voter[]; // 가고 싶어요 체크한 사람
  starred: boolean; // 내가 체크
  outings: Outing[]; // 같이 가기로 잡은 모임
};
type Outing = { taskId: string; date: string; teamName: string };

const SITE_LABEL: Record<string, string> = { seoul: "서울문화포털", museumhanmi: "뮤지엄한미", kpgallery: "KP갤러리", groundseesaw: "그라운드시소" };
const NEW_DAYS = 3;
const day = (t: number) => Math.floor((t + 9 * 3600_000) / 86_400_000); // KST 날짜 번호
const daysFromToday = (iso: string | null) => (iso ? day(new Date(iso).getTime()) - day(Date.now()) : null);
function md(iso: string | null) {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}.${d.getUTCDate()}`;
}

type Tab = "now" | "soon" | "star";

export default function ExhibitionBoard({ items: initial, fields, myFields = [], switcher, outingDepts = [] }: { items: ExhibitionItem[]; fields: FieldKey[]; myFields?: FieldKey[]; switcher?: React.ReactNode; outingDepts?: { id: string; name: string }[] }) {
  const [items, setItems] = useState(initial);
  const me = useSession().data?.user as { id?: string; name?: string } | undefined;
  const [tab, setTab] = useState<Tab>("now");
  const [freeOnly, setFreeOnly] = useState(false);
  const [field, setField] = useState<FieldKey[]>(myFields); // 처음엔 우리 과 분야, 비우면 전체
  const [gu, setGu] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"end" | "new" | "votes">("end");
  const [view, setView] = useState<"list" | "map">("list");
  const [limit, setLimit] = useState(PAGE);

  const upcoming = (e: ExhibitionItem) => (daysFromToday(e.start) ?? 0) > 0;
  const inField = (e: ExhibitionItem) => field.length === 0 || e.fields.some((f) => field.includes(f as FieldKey));
  const counts = { now: items.filter((e) => inField(e) && !upcoming(e)).length, soon: items.filter((e) => inField(e) && upcoming(e)).length, star: items.filter((e) => inField(e) && e.voters.length > 0).length };
  const gus = Array.from(new Set(items.map((e) => e.gu).filter(Boolean))).sort();

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = items.filter((e) => {
      if (tab === "now" && upcoming(e)) return false;
      if (tab === "soon" && !upcoming(e)) return false;
      if (tab === "star" && e.voters.length === 0) return false;
      if (freeOnly && e.free !== true) return false;
      if (!inField(e)) return false;
      if (gu && e.gu !== gu) return false;
      const hay = `${e.title} ${e.subtitle} ${e.venue} ${e.gu} ${e.summary}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    const t = (iso: string | null) => (iso ? new Date(iso).getTime() : Infinity);
    if (sort === "votes" || tab === "star") return list.sort((a, b) => b.voters.length - a.voters.length || t(a.end) - t(b.end));
    if (sort === "new") return list.sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt));
    if (tab === "soon") return list.sort((a, b) => t(a.start) - t(b.start));
    return list.sort((a, b) => t(a.end) - t(b.end));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, tab, freeOnly, field, gu, q, sort]);
  useEffect(() => setLimit(PAGE), [tab, freeOnly, field, gu, q, sort]); // 조건이 바뀌면 처음부터
  const points: MapPoint[] = useMemo(() => shown.filter((e) => e.lat != null && e.lng != null).map((e) => ({
    id: e.id, lat: e.lat!, lng: e.lng!, title: e.title, place: e.venue,
    sub: [e.start || e.end ? `${md(e.start)} ~ ${md(e.end)}` : "", e.free === true ? "무료" : ""].filter(Boolean).join(" · "),
    href: e.sources[0]?.url || e.homepage,
  })), [shown]);

  async function toggleStar(e: ExhibitionItem) {
    const set = (on: boolean, voters: Voter[]) => setItems((all) => all.map((x) => (x.id === e.id ? { ...x, starred: on, voters } : x)));
    const meV: Voter = { id: me?.id ?? "me", name: me?.name ?? "나" };
    set(!e.starred, e.starred ? e.voters.filter((v) => v.id !== meV.id) : [...e.voters, meV]);
    const res = await fetch(`/api/exhibitions/${e.id}/star`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { set(e.starred, e.voters); return; }
    set(data.starred, data.voters ?? []);
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "now", label: "진행 중" },
    { id: "soon", label: "곧 시작" },
    { id: "star", label: "🙋 가고 싶은" },
  ];

  return (
    <div className="contests">
      {switcher}
      <div className="page-head">
        <div>
          <h1 className="page-title">서울 전시</h1>
          <p className="page-sub">서울문화포털과 사진 전시 공간(뮤지엄한미·KP갤러리·그라운드시소)의 서울 전시를 매일 아침 모두 모아 와요. 새 전시 알림은 우리 과 관심 분야만 가요.</p>
        </div>
      </div>

      <FieldChips fields={fields} value={field} onChange={setField} />
      <div className="notice-tabs" role="tablist" aria-label="전시 구분">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`notice-tab${tab === t.id ? " on" : ""}`} onClick={() => setTab(t.id)}>
            {t.label}
            <span className="notice-tab-n">{counts[t.id]}</span>
          </button>
        ))}
      </div>

      <div className="ct-tools">
        <input className="ct-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="전시명·작가·장소 검색" aria-label="전시 검색" />
        <button type="button" className={`chip chip-btn${freeOnly ? " sel" : ""}`} aria-pressed={freeOnly} onClick={() => setFreeOnly(!freeOnly)}>무료만</button>
        {gus.length > 1 && (
          <select className="ct-sort" value={gu} onChange={(e) => setGu(e.target.value)} aria-label="자치구">
            <option value="">모든 구</option>
            {gus.map((g) => <option key={g} value={g}>{g}</option>)}
          </select>
        )}
        <div className="ct-view" role="group" aria-label="보기">
          <button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>목록</button>
          <button type="button" aria-pressed={view === "map"} onClick={() => setView("map")}>🗺 지도</button>
        </div>
        <select className="ct-sort" value={sort} onChange={(e) => setSort(e.target.value as "end" | "new" | "votes")} aria-label="정렬">
          <option value="end">{tab === "soon" ? "시작 빠른순" : "종료 임박순"}</option>
          <option value="new">새로 올라온 순</option>
          <option value="votes">체크 많은 순</option>
        </select>
      </div>

      {shown.length === 0 ? (
        <><p className="muted-note">
          {tab === "star" ? "아직 아무도 체크하지 않았어요. 보러 가고 싶은 전시에 🙋 가고 싶어요를 눌러 주세요." : freeOnly || gu || q || field.length ? "조건에 맞는 전시가 없어요." : tab === "soon" ? "곧 시작하는 전시가 없어요." : "지금 열리는 전시가 없어요."}
        </p>{field.length > 0 && <button type="button" className="btn btn-line btn-xs" onClick={() => setField([])}>전체 분야 보기</button>}</>
      ) : view === "map" ? (
        <>
          <SeoulMap points={points} />
          <p className="smap-note">점을 누르면 그 장소의 전시와 카카오맵·로드뷰 링크가 나와요. 위치를 모르는 전시 {shown.length - points.length}건은 지도에 없어요(목록에서 📍 지도로 찾을 수 있어요).</p>
        </>
      ) : (
        <>
        <div className="ct-list">
          {shown.slice(0, limit).map((e) => (
            <ExhibitionCard key={e.id} e={e} onStar={() => toggleStar(e)} outingDepts={outingDepts}
              onOuting={(o) => setItems((all) => all.map((x) => (x.id === e.id ? { ...x, outings: [...x.outings, o] } : x)))} />
          ))}
        </div>
        {shown.length > limit && <button type="button" className="btn btn-line ct-more" onClick={() => setLimit(limit + PAGE)}>더 보기 ({shown.length - limit}건 더)</button>}
        </>
      )}
      <p className="ct-foot">
        서울문화포털에 올라온 서울 전시와 뮤지엄한미·KP갤러리·그라운드시소(서울 지점 사진전)의 전시를 모아요. 분야는 제목·장소·작가의 단어로 붙여요. 그 밖의 작은 갤러리 전시는 빠질 수 있어요. 관람 시간·휴관일은 원문에서 다시 확인하세요.
      </p>
    </div>
  );
}

function ExhibitionCard({ e, onStar, outingDepts, onOuting }: { e: ExhibitionItem; onStar: () => void; outingDepts: { id: string; name: string }[]; onOuting: (o: Outing) => void }) {
  const [open, setOpen] = useState(false);
  const [planning, setPlanning] = useState(false);
  const [imgOk, setImgOk] = useState(!!e.image);
  const toStart = daysFromToday(e.start);
  const toEnd = daysFromToday(e.end);
  const isNew = Date.now() - new Date(e.firstSeenAt).getTime() < NEW_DAYS * 86_400_000;
  const link = e.sources[0]?.url || e.homepage;
  const status =
    toStart !== null && toStart > 0
      ? { text: `${md(e.start)} 시작`, tone: "" }
      : toEnd === null
        ? { text: "상설", tone: "" }
        : toEnd === 0
          ? { text: "오늘 종료", tone: " hot" }
          : { text: `종료 D-${toEnd}`, tone: toEnd <= 7 ? " hot" : toEnd <= 14 ? " warm" : "" };

  return (
    <article className="ct-card">
      {imgOk && (
        <a className="ct-poster" href={link} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={e.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgOk(false)} />
        </a>
      )}
      <div className="ct-body">
        <div className="ct-badges">
          <span className={`ct-dday${status.tone}`}>{status.text}</span>
          {e.free === true && <span className="ct-tag seoul">무료</span>}
          <FieldTags fields={e.fields} />
          {isNew && <span className="badge notice-new">NEW</span>}
        </div>
        <h3 className="ct-title">{e.title}</h3>
        <dl className="ct-meta">
          {e.subtitle && (<><dt>작가</dt><dd>{e.subtitle}</dd></>)}
          {e.venue && (<><dt>장소</dt><dd>{e.venue}{e.gu ? ` · ${e.gu}` : ""}</dd></>)}
          {(e.start || e.end) && (<><dt>기간</dt><dd>{md(e.start)} ~ {md(e.end)}</dd></>)}
          {e.hours && (<><dt>시간</dt><dd>{e.hours}</dd></>)}
          {e.fee && e.fee !== "무료" && (<><dt>관람료</dt><dd>{e.fee}</dd></>)}
        </dl>
        {e.summary && (
          <>
            <p className={`ct-summary${open ? "" : " clamp"}`}>{e.summary}</p>
            {e.summary.length > 90 && <button type="button" className="notice-more" onClick={() => setOpen(!open)}>{open ? "접기" : "더 보기"}</button>}
          </>
        )}
        <div className="ct-links">
          {e.sources.map((s) => (
            <a key={s.site} className="btn btn-primary btn-xs" href={s.url} target="_blank" rel="noopener noreferrer">{SITE_LABEL[s.site] ?? s.site} 상세 ↗</a>
          ))}
          {e.homepage && <a className="btn btn-line btn-xs" href={e.homepage} target="_blank" rel="noopener noreferrer">홈페이지 ↗</a>}
          <MapLinks place={e.venue} lat={e.lat} lng={e.lng} />
        </div>
        <VoteBar label="가고 싶어요" voters={e.voters} mine={e.starred} onToggle={onStar} />
        <div className="ct-entry">
          {e.outings.map((o) => (
            <a key={o.taskId} className="ct-entry-row r-prep ct-entry-info" href={`/calendar?task=${o.taskId}`}>
              🖼 {o.teamName && <b>{o.teamName} </b>}{whenLabel(o.date)} 같이 가요<span>참석 확인 보기 →</span>
            </a>
          ))}
          <button type="button" className="btn btn-line btn-xs" onClick={() => setPlanning(true)}>
            🗓 같이 가기{e.voters.length >= 2 ? ` (${e.voters.length}명 관심)` : ""}
          </button>
        </div>
      </div>
      {planning && <OutingModal e={e} depts={outingDepts} onClose={() => setPlanning(false)} onCreated={(o) => { setPlanning(false); onOuting(o); }} />}
    </article>
  );
}

function whenLabel(iso: string) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${"일월화수목금토"[d.getUTCDay()]}) ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

/** 같이 가기 — 날짜·시간을 잡으면 모임 일정 + 참석 확인(텔레그램 버튼)이 간다 */
function OutingModal({ e, depts, onClose, onCreated }: { e: ExhibitionItem; depts: { id: string; name: string }[]; onClose: () => void; onCreated: (o: Outing) => void }) {
  const kday = (t: number) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10);
  const minDay = kday(Math.max(Date.now(), e.start ? new Date(e.start).getTime() : 0));
  const maxDay = e.end ? kday(new Date(e.end).getTime()) : undefined;
  const myTid = useMyTeamId();
  const [teamId, setTeamId] = useState(() => pickMyTeam(depts, myTid)); // 내 과 먼저
  const [date, setDate] = useState(minDay);
  const [time, setTime] = useState("14:00");
  const [who, setWho] = useState<"voters" | "all">(e.voters.length >= 2 ? "voters" : "all");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  async function submit() {
    setErr(""); setBusy(true);
    const res = await fetch(`/api/exhibitions/${e.id}/outing`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date, time, who, teamId: teamId || undefined }) });
    const d = await res.json().catch(() => ({} as any));
    setBusy(false);
    if (!res.ok) { setErr(d.error ?? "만들지 못했어요."); return; }
    onCreated({ taskId: d.taskId, date: d.date, teamName: depts.find((x) => x.id === teamId)?.name ?? "" });
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(ev) => ev.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>전시 같이 가기</h2>
        <p className="page-sub" style={{ margin: "-8px 0 14px" }}><b>{e.title}</b>{e.venue && ` · ${e.venue}`}<br />모임 일정이 생기고, 텔레그램으로 참석 확인 버튼이 가요.</p>
        {depts.length > 0 && (
          <div className="field"><label>어느 과 모임</label>
            <select value={teamId} onChange={(ev) => setTeamId(ev.target.value)}>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          </div>
        )}
        <div className="form-grid-2">
          <div className="field"><label>날짜</label><DateField value={date} min={minDay} max={maxDay} onChange={setDate} /></div>
          <div className="field"><label>만날 시각</label><TimeField value={time} onChange={setTime} /></div>
        </div>
        <div className="field"><label>누구에게 물어볼까요</label>
          <div className="tf-chips">
            <button type="button" className={`chip chip-btn${who === "voters" ? " sel" : ""}`} disabled={e.voters.length === 0} onClick={() => setWho("voters")}>
              가고 싶어요 누른 사람{e.voters.length ? ` (${e.voters.map((v) => v.name).join("·")})` : ""}
            </button>
            <button type="button" className={`chip chip-btn${who === "all" ? " sel" : ""}`} onClick={() => setWho("all")}>과 전체</button>
          </div>
        </div>
        {e.hours && <p className="muted-note" style={{ margin: "0 0 8px" }}>관람 시간: {e.hours}</p>}
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions"><button className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "만드는 중…" : "일정 만들고 참석 확인 보내기"}</button></div>
      </div>
    </div>
  );
}
