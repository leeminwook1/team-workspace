"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { MapLinks, type MapPoint } from "./mapLinks";
import { useSession } from "next-auth/react";
import { VoteBar, type Voter } from "./VoteBar";
import { FieldChips, FieldTags } from "./FieldChips";
import { type FieldKey } from "@/lib/fields";

const SeoulMap = dynamic(() => import("./SeoulMap"), { ssr: false, loading: () => <div className="smap" /> });
const PAGE = 60; // 한 번에 그리는 카드 수

export type ClassItem = {
  id: string;
  site: string;
  title: string;
  category: string;
  fields: string[]; // 분야 (사진·영상·디자인·음악 — 없으면 그 밖의 클래스)
  lat: number | null; // 위치 (지도·로드뷰)
  lng: number | null;
  place: string;
  gu: string;
  target: string;
  fee: string;
  free: boolean | null;
  start: string | null; // 진행 기간
  end: string | null;
  applyStart: string | null; // 신청 기간
  applyEnd: string | null;
  status: string;
  phase: "open" | "soon" | "closed"; // 신청 중 / 신청 전 / 마감
  image: string;
  url: string;
  firstSeenAt: string;
  voters: Voter[]; // 듣고 싶어요 체크한 사람
  starred: boolean;
};

const SITE_LABEL: Record<string, string> = { "yeyak-edu": "서울시 공공서비스예약", "yeyak-culture": "서울시 공공서비스예약", "seoul-event": "서울문화포털" };
const NEW_DAYS = 3;
const day = (t: number) => Math.floor((t + 9 * 3600_000) / 86_400_000); // KST 날짜 번호
const daysFromToday = (iso: string | null) => (iso ? day(new Date(iso).getTime()) - day(Date.now()) : null);
function md(iso: string | null) {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}.${d.getUTCDate()}`;
}
function mdhm(iso: string | null) {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  const hm = d.getUTCHours() || d.getUTCMinutes() ? ` ${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}` : "";
  return `${d.getUTCMonth() + 1}.${d.getUTCDate()}${hm}`;
}

type Tab = "open" | "soon" | "star";

export default function ClassBoard({ items: initial, fields, myFields = [], switcher }: { items: ClassItem[]; fields: FieldKey[]; myFields?: FieldKey[]; switcher?: React.ReactNode }) {
  const [items, setItems] = useState(initial);
  const me = useSession().data?.user as { id?: string; name?: string } | undefined;
  const [tab, setTab] = useState<Tab>("open");
  const [freeOnly, setFreeOnly] = useState(false);
  const [field, setField] = useState<FieldKey[]>(myFields); // 처음엔 우리 과 분야, 비우면 전체
  const [gu, setGu] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"due" | "new" | "votes">("due");
  const [view, setView] = useState<"list" | "map">("list");
  const [limit, setLimit] = useState(PAGE);

  const inField = (k: ClassItem) => field.length === 0 || k.fields.some((f) => field.includes(f as FieldKey));
  const counts = {
    open: items.filter((k) => inField(k) && k.phase === "open").length,
    soon: items.filter((k) => inField(k) && k.phase === "soon").length,
    star: items.filter((k) => inField(k) && k.voters.length > 0).length,
  };
  const gus = Array.from(new Set(items.map((k) => k.gu).filter(Boolean))).sort();

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = items.filter((k) => {
      if (tab === "open" && k.phase !== "open") return false;
      if (tab === "soon" && k.phase !== "soon") return false;
      if (tab === "star" && k.voters.length === 0) return false;
      if (freeOnly && k.free !== true) return false;
      if (!inField(k)) return false;
      if (gu && k.gu !== gu) return false;
      const hay = `${k.title} ${k.category} ${k.place} ${k.gu} ${k.target}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    const t = (iso: string | null) => (iso ? new Date(iso).getTime() : Infinity);
    if (sort === "votes" || tab === "star") return list.sort((a, b) => b.voters.length - a.voters.length || t(a.applyEnd ?? a.end) - t(b.applyEnd ?? b.end));
    if (sort === "new") return list.sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt));
    if (tab === "soon") return list.sort((a, b) => t(a.applyStart) - t(b.applyStart));
    return list.sort((a, b) => t(a.applyEnd ?? a.end) - t(b.applyEnd ?? b.end));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, tab, freeOnly, field, gu, q, sort]);
  useEffect(() => setLimit(PAGE), [tab, freeOnly, field, gu, q, sort]); // 조건이 바뀌면 처음부터
  const points: MapPoint[] = useMemo(() => shown.filter((k) => k.lat != null && k.lng != null).map((k) => ({
    id: k.id, lat: k.lat!, lng: k.lng!, title: k.title, place: k.place,
    sub: [k.applyEnd ? `신청 ~${md(k.applyEnd)}` : k.start ? `${md(k.start)}~` : "", k.free === true ? "무료" : ""].filter(Boolean).join(" · "),
    href: k.url,
  })), [shown]);

  async function toggleStar(k: ClassItem) {
    const set = (on: boolean, voters: Voter[]) => setItems((all) => all.map((x) => (x.id === k.id ? { ...x, starred: on, voters } : x)));
    const meV: Voter = { id: me?.id ?? "me", name: me?.name ?? "나" };
    set(!k.starred, k.starred ? k.voters.filter((v) => v.id !== meV.id) : [...k.voters, meV]);
    const res = await fetch(`/api/classes/${k.id}/star`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { set(k.starred, k.voters); return; }
    set(data.starred, data.voters ?? []);
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "open", label: "신청 가능" },
    { id: "soon", label: "곧 신청" },
    { id: "star", label: "🙋 듣고 싶은" },
  ];

  return (
    <div className="contests">
      {switcher}
      <div className="page-head">
        <div>
          <h1 className="page-title">클래스</h1>
          <p className="page-sub">서울시 공공서비스예약·서울문화포털의 강좌와 체험(무료·유료)을 매일 아침 모두 모아 와요. 새 클래스 알림은 우리 과 관심 분야만 가요.</p>
        </div>
      </div>

      <FieldChips fields={fields} value={field} onChange={setField} />
      <div className="notice-tabs" role="tablist" aria-label="클래스 구분">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`notice-tab${tab === t.id ? " on" : ""}`} onClick={() => setTab(t.id)}>
            {t.label}
            <span className="notice-tab-n">{counts[t.id]}</span>
          </button>
        ))}
      </div>

      <div className="ct-tools">
        <input className="ct-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="강좌명·장소·대상 검색" aria-label="클래스 검색" />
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
        <select className="ct-sort" value={sort} onChange={(e) => setSort(e.target.value as "due" | "new" | "votes")} aria-label="정렬">
          <option value="due">{tab === "soon" ? "신청 시작 빠른순" : "신청 마감 임박순"}</option>
          <option value="new">새로 올라온 순</option>
          <option value="votes">체크 많은 순</option>
        </select>
      </div>

      {shown.length === 0 ? (
        <><p className="muted-note">
          {tab === "star" ? "아직 아무도 체크하지 않았어요. 듣고 싶은 클래스에 🙋 듣고 싶어요를 눌러 주세요." : freeOnly || gu || q || field.length ? "조건에 맞는 클래스가 없어요." : tab === "soon" ? "곧 신청을 받는 클래스가 없어요." : "지금 신청할 수 있는 클래스가 없어요."}
        </p>{field.length > 0 && <button type="button" className="btn btn-line btn-xs" onClick={() => setField([])}>전체 분야 보기</button>}</>
      ) : view === "map" ? (
        <>
          <SeoulMap points={points} />
          <p className="smap-note">점을 누르면 그 장소의 클래스와 카카오맵·로드뷰 링크가 나와요. 위치를 모르는 클래스 {shown.length - points.length}건은 지도에 없어요.</p>
        </>
      ) : (
        <>
          <div className="ct-list">
            {shown.slice(0, limit).map((k) => <ClassCard key={k.id} k={k} onStar={() => toggleStar(k)} />)}
          </div>
          {shown.length > limit && <button type="button" className="btn btn-line ct-more" onClick={() => setLimit(limit + PAGE)}>더 보기 ({shown.length - limit}건 더)</button>}
        </>
      )}
      <p className="ct-foot">
        서울시 공공서비스예약(교육강좌·문화체험)과 서울문화포털(교육/체험)의 클래스를 모두 모아요. 분야는 제목·분류의 단어(사진·카메라·영상·디자인·음악 등)로 붙여요. 신청 조건·인원·일정은 꼭 원문에서 다시 확인하세요.
      </p>
    </div>
  );
}

function ClassCard({ k, onStar }: { k: ClassItem; onStar: () => void }) {
  const [imgOk, setImgOk] = useState(!!k.image);
  const isNew = Date.now() - new Date(k.firstSeenAt).getTime() < NEW_DAYS * 86_400_000;
  const dueIn = daysFromToday(k.applyEnd);
  const badge =
    k.phase === "closed"
      ? { text: k.status || "신청 마감", tone: " past" }
      : k.phase === "soon"
        ? { text: k.applyStart ? `${md(k.applyStart)} 신청 시작` : k.status || "신청 전", tone: "" }
        : dueIn === null
          ? { text: k.status || "진행 중", tone: "" }
          : dueIn <= 0
            ? { text: "오늘 신청 마감", tone: " hot" }
            : { text: `신청 D-${dueIn}`, tone: dueIn <= 3 ? " hot" : dueIn <= 7 ? " warm" : "" };
  const sameDay = k.start && k.end && md(k.start) === md(k.end);

  return (
    <article className={`ct-card${k.phase === "closed" ? " is-past" : ""}`}>
      {imgOk && (
        <a className="ct-poster" href={k.url || undefined} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden>
          {/* 외부 이미지 — 실패하면 숨김 */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={k.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgOk(false)} />
        </a>
      )}
      <div className="ct-body">
        <div className="ct-badges">
          <span className={`ct-dday${badge.tone}`}>{badge.text}</span>
          {k.free === true && <span className="ct-tag seoul">무료</span>}
          {k.free === false && <span className="ct-tag">유료</span>}
          <FieldTags fields={k.fields} />
          {isNew && <span className="badge notice-new">NEW</span>}
        </div>
        <h3 className="ct-title">{k.title}</h3>
        <dl className="ct-meta">
          {k.category && (<><dt>분류</dt><dd>{k.category}</dd></>)}
          {(k.place || k.gu) && (<><dt>장소</dt><dd>{k.place}{k.gu && !k.place.includes(k.gu) ? ` · ${k.gu}` : ""}</dd></>)}
          {(k.start || k.end) && (<><dt>일정</dt><dd>{sameDay ? md(k.start) : `${md(k.start)} ~ ${md(k.end)}`}</dd></>)}
          {(k.applyStart || k.applyEnd) && (<><dt>신청</dt><dd>{mdhm(k.applyStart)} ~ {mdhm(k.applyEnd)}</dd></>)}
          {k.target && k.target !== "제한없음" && (<><dt>대상</dt><dd>{k.target}</dd></>)}
          {k.fee && k.fee !== "무료" && k.fee !== "유료" && (<><dt>비용</dt><dd>{k.fee}</dd></>)}
        </dl>
        <div className="ct-links">
          {k.url && (
            <a className="btn btn-primary btn-xs" href={k.url} target="_blank" rel="noopener noreferrer">
              {k.site.startsWith("yeyak") ? "신청 페이지 ↗" : "자세히 ↗"}
            </a>
          )}
          <MapLinks place={k.place} lat={k.lat} lng={k.lng} />
          {k.url && <span className="ct-src">{SITE_LABEL[k.site] ?? k.site}</span>}
        </div>
        <VoteBar label="듣고 싶어요" voters={k.voters} mine={k.starred} onToggle={onStar} />
      </div>
    </article>
  );
}
