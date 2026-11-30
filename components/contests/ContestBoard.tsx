"use client";

import { useMemo, useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { useSession } from "next-auth/react";
import { VoteBar, type Voter } from "./VoteBar";
import { FieldChips, FieldTags } from "./FieldChips";
import { fieldLabel, type FieldKey } from "@/lib/fields";

export type ContestItem = {
  id: string;
  title: string;
  host: string;
  target: string;
  region: string;
  seoul: boolean;
  fields: string[]; // 분야 (내 과 관심 분야 중)
  start: string | null;
  end: string | null;
  prize: string;
  summary: string;
  image: string;
  homepage: string;
  sources: { site: string; url: string }[];
  firstSeenAt: string;
  voters: Voter[]; // 하고 싶어요 체크한 사람
  starred: boolean; // 내가 체크
};

const SITE_LABEL: Record<string, string> = { wevity: "위비티", contestkorea: "콘테스트코리아", seoul: "서울시 문화행사" };
const NEW_DAYS = 3;

/** 마감까지 남은 날 (KST 날짜 기준, 오늘 마감 = 0) — lib/contests.ts daysLeft와 같은 계산 */
function daysLeft(end: string | null): number | null {
  if (!end) return null;
  const day = (t: number) => Math.floor((t + 9 * 3600_000) / 86_400_000);
  return day(new Date(end).getTime()) - day(Date.now());
}
function md(iso: string | null) {
  if (!iso) return "";
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}.${d.getUTCDate()}`;
}

type Tab = "open" | "star" | "past";

export default function ContestBoard({ items: initial, fields, canSync, lastFound, switcher }: { items: ContestItem[]; fields: FieldKey[]; canSync: boolean; lastFound: string | null; switcher?: React.ReactNode }) {
  const confirm = useConfirm();
  const me = useSession().data?.user as { id?: string; name?: string } | undefined;
  const [items, setItems] = useState(initial);
  const [tab, setTab] = useState<Tab>("open");
  const [seoulOnly, setSeoulOnly] = useState(false);
  const [field, setField] = useState<FieldKey | "">("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"end" | "new" | "votes">("end");
  const [syncing, setSyncing] = useState(false);

  const isPast = (c: ContestItem) => (daysLeft(c.end) ?? 0) < 0;
  const inField = (c: ContestItem) => !field || c.fields.includes(field);
  const counts = {
    open: items.filter((c) => inField(c) && !isPast(c)).length,
    star: items.filter((c) => inField(c) && c.voters.length > 0 && !isPast(c)).length,
    past: items.filter((c) => inField(c) && isPast(c)).length,
  };

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = items.filter((c) => {
      if (tab === "past" ? !isPast(c) : isPast(c)) return false;
      if (tab === "star" && c.voters.length === 0) return false;
      if (seoulOnly && !c.seoul) return false;
      if (!inField(c)) return false;
      const hay = `${c.title} ${c.host} ${c.region} ${c.summary}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    const endKey = (c: ContestItem) => (c.end ? new Date(c.end).getTime() : Infinity);
    if (tab === "past") return list.sort((a, b) => endKey(b) - endKey(a));
    if (sort === "votes" || tab === "star") return list.sort((a, b) => b.voters.length - a.voters.length || endKey(a) - endKey(b));
    if (sort === "new") return list.sort((a, b) => b.firstSeenAt.localeCompare(a.firstSeenAt));
    return list.sort((a, b) => endKey(a) - endKey(b));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, tab, seoulOnly, field, q, sort]);

  async function toggleStar(c: ContestItem) {
    // 바로 반영하고(내 이름 추가·제거), 서버 응답으로 체크한 사람 목록을 맞춘다. 실패하면 되돌린다
    const set = (on: boolean, voters: Voter[]) => setItems((all) => all.map((x) => (x.id === c.id ? { ...x, starred: on, voters } : x)));
    const meV: Voter = { id: me?.id ?? "me", name: me?.name ?? "나" };
    set(!c.starred, c.starred ? c.voters.filter((v) => v.id !== meV.id) : [...c.voters, meV]);
    const res = await fetch(`/api/contests/${c.id}/star`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { set(c.starred, c.voters); return; }
    set(data.starred, data.voters ?? []);
  }

  async function sync() {
    setSyncing(true);
    const res = await fetch("/api/contests/sync", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    setSyncing(false);
    if (!res.ok) {
      await confirm({ title: "확인 실패", message: data.error ?? "공모전 사이트를 확인하지 못했어요.", confirmText: "확인", alert: true });
      return;
    }
    const failed = (data.sites ?? []).filter((s: any) => s.error).map((s: any) => SITE_LABEL[s.site] ?? s.site);
    await confirm({
      title: "공모전 확인 완료",
      message: `${data.added > 0 ? `새 공모전 ${data.added}건을 찾았어요.` : "새로 올라온 사진 공모전이 없어요."}${data.exAdded > 0 ? ` 새 사진 전시도 ${data.exAdded}건 찾았어요.` : ""}${failed.length ? `\n${failed.join("·")}은(는) 읽지 못했어요.` : ""}`,
      confirmText: "확인",
      alert: true,
    });
    if (data.added > 0 || data.exAdded > 0) window.location.reload();
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: "open", label: "접수 중" },
    { id: "star", label: "🙋 하고 싶은" },
    { id: "past", label: "지난 공모전" },
  ];

  return (
    <div className="contests">
      {switcher}
      <div className="page-head">
        <div>
          <h1 className="page-title">{fields.length === 1 ? `${fieldLabel(fields)} 공모전` : "공모전"}</h1>
          <p className="page-sub">
            위비티·콘테스트코리아에서 {fieldLabel(fields)} 공모전을 매일 아침 모아 와요. 새 공모전이 생기면 알림이 가요.
            {lastFound && <> · 마지막으로 새 공모전을 찾은 날 {md(lastFound)}</>}
          </p>
        </div>
        {canSync && (
          <button className="btn btn-line btn-sm" disabled={syncing} onClick={sync}>
            {syncing ? "확인 중…" : "지금 확인"}
          </button>
        )}
      </div>

      <FieldChips fields={fields} value={field} onChange={setField} />
      <div className="notice-tabs" role="tablist" aria-label="공모전 구분">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} className={`notice-tab${tab === t.id ? " on" : ""}`} onClick={() => setTab(t.id)}>
            {t.label}
            <span className="notice-tab-n">{counts[t.id]}</span>
          </button>
        ))}
      </div>

      <div className="ct-tools">
        <input className="ct-search" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목·주최·지역 검색" aria-label="공모전 검색" />
        <button type="button" className={`chip chip-btn${seoulOnly ? " sel" : ""}`} aria-pressed={seoulOnly} onClick={() => setSeoulOnly(!seoulOnly)}>
          서울만
        </button>
        {tab !== "past" && (
          <select className="ct-sort" value={sort} onChange={(e) => setSort(e.target.value as "end" | "new" | "votes")} aria-label="정렬">
            <option value="end">마감 임박순</option>
            <option value="new">새로 올라온 순</option>
            <option value="votes">체크 많은 순</option>
          </select>
        )}
      </div>

      {shown.length === 0 ? (
        <p className="muted-note">
          {tab === "star" ? "아직 아무도 체크하지 않았어요. 해보고 싶은 공모전에 🙋 하고 싶어요를 눌러 주세요." : seoulOnly || q ? "조건에 맞는 공모전이 없어요." : tab === "past" ? "최근 마감한 공모전이 없어요." : "지금 접수 중인 사진 공모전이 없어요."}
        </p>
      ) : (
        <div className="ct-list">
          {shown.map((c) => (
            <ContestCard key={c.id} c={c} onStar={() => toggleStar(c)} />
          ))}
        </div>
      )}
      <p className="ct-foot">
        제목에 분야 단어(사진·영상·디자인·음악 등)가 들어간 공모전만 모아요. 접수 조건·일정은 꼭 원문에서 다시 확인하세요. &lsquo;서울&rsquo; 표시는 대회 지역·주최·소개로 판단한 것이라 틀릴 수 있어요.
      </p>
    </div>
  );
}

function ContestCard({ c, onStar }: { c: ContestItem; onStar: () => void }) {
  const [open, setOpen] = useState(false);
  const [imgOk, setImgOk] = useState(!!c.image);
  const left = daysLeft(c.end);
  const upcoming = c.start ? new Date(c.start).getTime() > Date.now() : false;
  const isNew = Date.now() - new Date(c.firstSeenAt).getTime() < NEW_DAYS * 86_400_000;
  const tone = left === null ? "" : left < 0 ? " past" : left <= 7 ? " hot" : left <= 14 ? " warm" : "";
  const dday = left === null ? "상시" : left < 0 ? "마감" : left === 0 ? "오늘 마감" : `D-${left}`;

  return (
    <article className={`ct-card${left !== null && left < 0 ? " is-past" : ""}`}>
      {imgOk && (
        <a className="ct-poster" href={c.homepage || c.sources[0]?.url} target="_blank" rel="noopener noreferrer" tabIndex={-1} aria-hidden>
          {/* 외부 포스터 — 출처 사이트가 리퍼러를 막을 수 있어 no-referrer, 실패하면 숨김 */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={c.image} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setImgOk(false)} />
        </a>
      )}
      <div className="ct-body">
        <div className="ct-badges">
          <span className={`ct-dday${tone}`}>{dday}</span>
          {upcoming && <span className="ct-tag">접수 예정</span>}
          {c.seoul && <span className="ct-tag seoul">서울</span>}
          <FieldTags fields={c.fields} />
          {isNew && <span className="badge notice-new">NEW</span>}
        </div>
        <h3 className="ct-title">{c.title}</h3>
        <dl className="ct-meta">
          {c.host && (<><dt>주최</dt><dd>{c.host}</dd></>)}
          {(c.start || c.end) && (<><dt>접수</dt><dd>{md(c.start)} ~ {md(c.end)}</dd></>)}
          {c.region && (<><dt>지역</dt><dd>{c.region}</dd></>)}
          {c.target && (<><dt>대상</dt><dd>{c.target}</dd></>)}
          {c.prize && (<><dt>시상</dt><dd>{c.prize}</dd></>)}
        </dl>
        {c.summary && (
          <>
            <p className={`ct-summary${open ? "" : " clamp"}`}>{c.summary}</p>
            {c.summary.length > 90 && (
              <button type="button" className="notice-more" onClick={() => setOpen(!open)}>{open ? "접기" : "더 보기"}</button>
            )}
          </>
        )}
        <div className="ct-links">
          {c.homepage && (
            <a className="btn btn-primary btn-xs" href={c.homepage} target="_blank" rel="noopener noreferrer">접수 페이지 ↗</a>
          )}
          {c.sources.map((s) => (
            <a key={s.site} className="btn btn-line btn-xs" href={s.url} target="_blank" rel="noopener noreferrer">{SITE_LABEL[s.site] ?? s.site} ↗</a>
          ))}
        </div>
        <VoteBar label="하고 싶어요" voters={c.voters} mine={c.starred} onToggle={onStar} />
      </div>
    </article>
  );
}
