"use client";

import { useEffect, useMemo, useState } from "react";
import { useMyTeamId, pickMyTeam } from "@/components/useMyTeam";
import { ModalClose } from "@/components/ModalClose";
import { DateField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { useSession } from "next-auth/react";
import { VoteBar, type Voter } from "./VoteBar";
import { FieldChips, FieldTags } from "./FieldChips";
import { type FieldKey } from "@/lib/fields";

const PAGE = 60; // 한 번에 그리는 카드 수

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
  entries: Entry[]; // 출품 (우리 과 · 부장단은 전체)
};
export type Entry = { teamId: string; teamName: string; taskId: string; result: "" | "submitted" | "award" | "none"; note: string; assignees: string[]; deadline: string | null };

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

export default function ContestBoard({ items: initial, fields, myFields = [], canSync, lastFound, switcher, entryDepts = [], myTeamId = null }: { items: ContestItem[]; fields: FieldKey[]; myFields?: FieldKey[]; canSync: boolean; lastFound: string | null; switcher?: React.ReactNode; entryDepts?: { id: string; name: string }[]; myTeamId?: string | null }) {
  const confirm = useConfirm();
  const me = useSession().data?.user as { id?: string; name?: string } | undefined;
  const [items, setItems] = useState(initial);
  const [tab, setTab] = useState<Tab>("open");
  const [seoulOnly, setSeoulOnly] = useState(false);
  const [field, setField] = useState<FieldKey[]>(myFields); // 처음엔 우리 과 분야, 비우면 전체
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<"end" | "new" | "votes">("end");
  const [syncing, setSyncing] = useState(false);

  const isPast = (c: ContestItem) => (daysLeft(c.end) ?? 0) < 0;
  const inField = (c: ContestItem) => field.length === 0 || c.fields.some((f) => field.includes(f as FieldKey));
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
  const [limit, setLimit] = useState(PAGE);
  useEffect(() => setLimit(PAGE), [tab, seoulOnly, field, q, sort]); // 조건이 바뀌면 처음부터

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
          <h1 className="page-title">공모전</h1>
          <p className="page-sub">
            위비티·콘테스트코리아에서 접수 중인 공모전을 매일 아침 모두 모아 와요. 새 공모전 알림은 우리 과 관심 분야만 가요.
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
        <><p className="muted-note">
          {tab === "star" ? "아직 아무도 체크하지 않았어요. 해보고 싶은 공모전에 🙋 하고 싶어요를 눌러 주세요." : seoulOnly || q || field.length ? "조건에 맞는 공모전이 없어요." : tab === "past" ? "최근 마감한 공모전이 없어요." : "지금 접수 중인 사진 공모전이 없어요."}
        </p>{field.length > 0 && <button type="button" className="btn btn-line btn-xs" onClick={() => setField([])}>전체 분야 보기</button>}</>
      ) : (
        <div className="ct-list">
          {shown.slice(0, limit).map((c) => (
            <ContestCard key={c.id} c={c} onStar={() => toggleStar(c)} entryDepts={entryDepts} myTeamId={myTeamId} onEntries={(entries) => setItems((all) => all.map((x) => (x.id === c.id ? { ...x, entries } : x)))} />
          ))}
        </div>
      )}
      {shown.length > limit && <button type="button" className="btn btn-line ct-more" onClick={() => setLimit(limit + PAGE)}>더 보기 ({shown.length - limit}건 더)</button>}
      <p className="ct-foot">
        접수 중인 공모전을 분야와 상관없이 모아요. 분야는 제목의 단어(사진·영상·디자인·음악 등)로 붙여요. 접수 조건·일정은 꼭 원문에서 다시 확인하세요. &lsquo;서울&rsquo; 표시는 대회 지역·주최·소개로 판단한 것이라 틀릴 수 있어요.
      </p>
    </div>
  );
}

function ContestCard({ c, onStar, entryDepts, myTeamId, onEntries }: { c: ContestItem; onStar: () => void; entryDepts: { id: string; name: string }[]; myTeamId: string | null; onEntries: (e: Entry[]) => void }) {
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
        <EntryBox c={c} entryDepts={entryDepts} myTeamId={myTeamId} onEntries={onEntries} />
      </div>
    </article>
  );
}

const RESULT_LABEL: Record<Entry["result"], string> = { "": "준비 중", submitted: "출품함", award: "🏆 입상", none: "미입상" };

/** 출품 — [출품 준비]로 마감일 일정(담당자)을 만들고, 출품·입상 여부를 기록 */
function EntryBox({ c, entryDepts, myTeamId, onEntries }: { c: ContestItem; entryDepts: { id: string; name: string }[]; myTeamId: string | null; onEntries: (e: Entry[]) => void }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const past = (daysLeft(c.end) ?? 0) < 0;
  const org = entryDepts.length > 0;
  const canStart = !past && (org ? entryDepts.some((d) => !c.entries.some((e) => e.teamId === d.id)) : !!myTeamId && !c.entries.some((e) => e.teamId === myTeamId));

  async function record(e: Entry, result: Entry["result"]) {
    setErr("");
    let note = e.note;
    if (result === "award") {
      const v = window.prompt("어떤 상을 받았나요? (예: 장려상)", e.note);
      if (v === null) return;
      note = v;
    }
    const res = await fetch(`/api/contests/${c.id}/entry`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ teamId: e.teamId, result, note }) });
    const d = await res.json().catch(() => ({} as any));
    if (!res.ok) { setErr(d.error ?? "기록하지 못했어요."); return; }
    onEntries(c.entries.map((x) => (x.teamId === e.teamId ? { ...x, result, note } : x)));
  }

  if (c.entries.length === 0 && !canStart) return null;
  return (
    <div className="ct-entry">
      {c.entries.map((e) => (
        <div key={e.teamId} className={`ct-entry-row r-${e.result || "prep"}`}>
          <a className="ct-entry-info" href={`/calendar?task=${e.taskId}`}>
            📮 {org && <b>{e.teamName} </b>}{RESULT_LABEL[e.result]}{e.result === "award" && e.note ? ` · ${e.note}` : ""}
            <span>{e.assignees.length ? `담당 ${e.assignees.join("·")}` : "담당 미정"}{e.deadline ? ` · 마감 ${md(e.deadline)}` : ""}</span>
          </a>
          <select aria-label="출품 결과" value={e.result} onChange={(ev) => record(e, ev.target.value as Entry["result"])}>
            {(Object.keys(RESULT_LABEL) as Entry["result"][]).map((k) => <option key={k} value={k}>{RESULT_LABEL[k]}</option>)}
          </select>
        </div>
      ))}
      {canStart && <button type="button" className="btn btn-line btn-xs" onClick={() => setOpen(true)}>📮 출품 준비</button>}
      {err && <p className="err-msg">{err}</p>}
      {open && (
        <EntryModal c={c} depts={org ? entryDepts.filter((d) => !c.entries.some((e) => e.teamId === d.id)) : []} myTeamId={myTeamId}
          onClose={() => setOpen(false)} onCreated={(e) => { setOpen(false); onEntries([...c.entries, e]); }} />
      )}
    </div>
  );
}

function EntryModal({ c, depts, myTeamId, onClose, onCreated }: { c: ContestItem; depts: { id: string; name: string }[]; myTeamId: string | null; onClose: () => void; onCreated: (e: Entry) => void }) {
  const kstDay = (iso: string) => { const d = new Date(new Date(iso).getTime() + 9 * 3600_000); return d.toISOString().slice(0, 10); };
  const [teamId, setTeamId] = useState(() => pickMyTeam(depts, myTeamId)); // 내 과 먼저
  const [deadline, setDeadline] = useState(c.end ? kstDay(c.end) : "");
  const [members, setMembers] = useState<{ id: string; name: string }[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!teamId) return;
    setMembers(null); setPicked([]);
    fetch(`/api/users?team=${teamId}`).then((r) => (r.ok ? r.json() : { users: [] }))
      .then((d) => setMembers((d.users ?? []).filter((u: any) => ["leader", "vice_leader", "member"].includes(u.role))))
      .catch(() => setMembers([]));
  }, [teamId]);
  // 하고 싶어요 누른 사람을 먼저
  const voterIds = new Set(c.voters.map((v) => v.id));
  const sorted = (members ?? []).slice().sort((a, b) => Number(voterIds.has(b.id)) - Number(voterIds.has(a.id)));

  async function submit() {
    setErr("");
    if (!deadline) { setErr("마감일을 정해주세요."); return; }
    setBusy(true);
    const res = await fetch(`/api/contests/${c.id}/entry`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ teamId, assignees: picked, deadline }) });
    const d = await res.json().catch(() => ({} as any));
    setBusy(false);
    if (!res.ok) { setErr(d.error ?? "만들지 못했어요."); return; }
    const names = new Map((members ?? []).map((m) => [m.id, m.name]));
    onCreated({ teamId, teamName: depts.find((x) => x.id === teamId)?.name ?? "", taskId: d.taskId, result: "", note: "", assignees: picked.map((id) => names.get(id) ?? ""), deadline: new Date(deadline).toISOString() });
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>출품 준비</h2>
        <p className="page-sub" style={{ margin: "-8px 0 14px" }}><b>{c.title}</b><br />마감일에 일정이 생기고, 3일 전·당일 아침에 담당자에게 알림이 가요.</p>
        {depts.length > 0 && (
          <div className="field"><label>출품하는 과</label>
            <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
          </div>
        )}
        <div className="field"><label>마감일</label><DateField value={deadline} onChange={setDeadline} /></div>
        <div className="field"><label>담당자</label>
          {members === null ? <div className="tf-loading">불러오는 중…</div> : (
            <div className="tf-chips">
              {sorted.map((m) => (
                <button key={m.id} type="button" className={`chip chip-btn${picked.includes(m.id) ? " sel" : ""}`}
                  onClick={() => setPicked((p) => (p.includes(m.id) ? p.filter((x) => x !== m.id) : [...p, m.id]))}>
                  {m.name}{voterIds.has(m.id) && " 🙋"}
                </button>
              ))}
            </div>
          )}
        </div>
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions"><button className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "만드는 중…" : "출품 일정 만들기"}</button></div>
      </div>
    </div>
  );
}
