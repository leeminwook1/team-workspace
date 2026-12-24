"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { ModalClose } from "@/components/ModalClose";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { photoUrl } from "@/lib/imageResize";
import { dayName, kstDay, type Brand, type Idea, type SnsCard } from "@/lib/snsShared";
import BrandModal from "./BrandModal";
import SnsCalendar from "./SnsCalendar";
import "./sns.css";

type Data = { posts: SnsCard[]; brand: Brand; depts: { id: string; name: string }[] };
const md = (iso: string) => dayName(kstDay(iso));
const SECTIONS: { title: string; of: (p: SnsCard) => boolean }[] = [
  { title: "확인 기다리는 중", of: (p) => p.asked },
  { title: "올릴 준비 됨", of: (p) => p.status === "ready" },
  { title: "만드는 중", of: (p) => p.status === "draft" && !p.asked },
  { title: "올린 게시물", of: (p) => p.status === "posted" },
];

export default function SnsBoard() {
  const [data, setData] = useState<Data | null>(null), [ideas, setIdeas] = useState<Idea[]>([]), [team, setTeam] = useState("");
  const [err, setErr] = useState(""), [make, setMake] = useState<Idea | "new" | null>(null), [brand, setBrand] = useState(false), [cal, setCal] = useState(false);
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/sns?team=${team}`, { cache: "no-store" }), d = await r.json();
      if (!r.ok) throw new Error(d.error);
      setData(d); setErr("");
    } catch (e) { setErr((e as Error).message || "불러오지 못했어요."); }
    fetch(`/api/sns/ideas?team=${team}`).then((r) => r.json()).then((d) => setIdeas(d.ideas ?? [])).catch(() => {});
  }, [team]);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["sns"]);

  // 아직 안 올린 베스트 컷이 있는 과제를 먼저, 없으면 최근 출사
  const fresh = ideas.map((i) => ({ i, best: i.photos.filter((p) => p.best && !p.used), left: i.photos.filter((p) => !p.used) })).filter((x) => x.best.length || (x.left.length === x.i.photos.length && x.i.date))
    .sort((a, b) => Number(b.best.length > 0) - Number(a.best.length > 0)).slice(0, 3);

  return (
    <div className="sns-board">
      <div className="page-head"><div><h1 className="page-title">SNS 관리</h1><p className="page-sub">올릴 사진을 고르면 우리 과 로고를 넣어 드려요.</p></div></div>
      {!!data?.depts.length && <div className="field"><label htmlFor="sns-team">어느 과</label><select id="sns-team" value={data.brand.teamId} onChange={(e) => setTeam(e.target.value)}>{data.depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>}
      {err && <div className="card sns-none"><p>{err}</p><button className="btn btn-line btn-sm" onClick={load}>다시 시도</button></div>}
      {!data && !err && <p className="muted-note">불러오는 중…</p>}
      {data && <>
        <div className="sns-start">
          <button type="button" className="card" onClick={() => setMake("new")}><Icon name="plus" /><span><b>새 게시물 만들기</b><small>사진 고르기 → 꾸미기 → 확정 → 저장</small></span></button>
          <button type="button" className="card" onClick={() => setBrand(true)}><Icon name="gear" /><span><b>로고·기본 모양</b><small>{data.brand.logo ? "우리 과 로고를 쓰고 있어요" : "지금은 과 이름으로 만든 임시 로고예요"}</small></span></button>
        </div>
        <div className="seg sns-tabs" role="group" aria-label="보기"><button type="button" className={cal ? "" : "on"} aria-pressed={!cal} onClick={() => setCal(false)}>목록</button><button type="button" className={cal ? "on" : ""} aria-pressed={cal} onClick={() => setCal(true)}>달력</button></div>
        {cal ? <SnsCalendar key={data.brand.teamId} team={data.brand.teamId} /> : <>
        {!!fresh.length && <section className="sns-sec">
          <h2>이 사진들 어때요?</h2>
          <ul className="sns-ideas">{fresh.map(({ i, best, left }) => {
            const show = best.length ? best : left;
            return <li key={i.id} className="card"><button type="button" onClick={() => setMake(i)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <span className="pics">{show.slice(0, 3).map((p) => <img key={p.pathname} src={photoUrl(p.pathname, "thumb")} alt="" loading="lazy" />)}</span>
              <b>{i.title}</b><small>{best.length ? `아직 안 올린 베스트 컷 ${best.length}장` : `출사 사진 ${left.length}장`}{i.place && ` · ${i.place}`}</small>
              <em>이 사진으로 만들기</em>
            </button></li>;
          })}</ul>
        </section>}
        {!data.posts.length && <div className="card sns-none"><p>아직 만든 게시물이 없어요.</p><small>[새 게시물 만들기]를 눌러 시작해 보세요.</small></div>}
        {SECTIONS.map((s) => { const list = data.posts.filter(s.of); return !!list.length && <section className="sns-sec" key={s.title}>
          <h2>{s.title} <i>{list.length}</i></h2>
          <ul className="sns-list">{(s.title === "올린 게시물" ? [...list].sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? "")) : list).map((p) => <li key={p.id} className="card">
            <Link href={`/sns/${p.id}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <span className="cover">{p.cover ? <img src={p.cover} alt="" /> : <Icon name="image" />}</span>
              <span className="txt"><b>{p.title}</b><small>사진 {p.count}장 · {p.by}</small>{p.postedAt ? <small>{md(p.postedAt)} 올림{p.postedBy && ` · ${p.postedBy}`}</small> : p.planOn ? <small className={p.planOn < kstDay() ? "late" : "due"}>{dayName(p.planOn)} {p.planOn < kstDay() ? "예정일 지남" : "예정"} · {p.owner}</small> : <small>{md(p.updatedAt)} 고침</small>}</span>
            </Link>
            {p.link && <a className="insta" href={p.link} target="_blank" rel="noreferrer">인스타 보기</a>}
          </li>)}</ul>
        </section>; })}
        </>}
      </>}
      {make && data && <NewModal idea={make === "new" ? null : make} team={data.brand.teamId} onClose={() => setMake(null)} />}
      {brand && data && <BrandModal brand={data.brand} onClose={() => setBrand(false)} onChange={load} />}
    </div>
  );
}

function NewModal({ idea, team, onClose }: { idea: Idea | null; team: string; onClose: () => void }) {
  const [title, setTitle] = useState(idea?.title ?? ""), [place, setPlace] = useState(idea?.place ?? ""), [date, setDate] = useState(idea?.date ?? "");
  const [busy, setBusy] = useState(false), [err, setErr] = useState(""), router = useRouter();
  async function go() {
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/sns", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title, team, info: [place.trim(), date.trim()].filter(Boolean).join(" · ") }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error);
      router.push(`/sns/${d.id}${idea ? `?from=${idea.id}` : ""}`);
    } catch (e) { setErr((e as Error).message || "만들지 못했어요."); setBusy(false); }
  }
  return (
    <div className="modal-overlay"><div className="modal" role="dialog" aria-modal="true" aria-label="새 게시물">
      {!busy && <ModalClose onClose={onClose} />}
      <h2>새 게시물</h2>
      <div className="field"><label htmlFor="sns-title">제목</label><input id="sns-title" value={title} maxLength={80} placeholder="예: 가을 경복궁 출사" onChange={(e) => setTitle(e.target.value)} /></div>
      <div className="field"><label htmlFor="sns-place">장소 (선택)</label><input id="sns-place" value={place} maxLength={30} placeholder="예: 경복궁" onChange={(e) => setPlace(e.target.value)} /></div>
      <div className="field"><label htmlFor="sns-date">날짜 (선택)</label><input id="sns-date" value={date} maxLength={25} placeholder="예: 2026년 11월 8일" onChange={(e) => setDate(e.target.value)} /></div>
      {err && <p className="err-msg" role="alert">{err}</p>}
      <div className="modal-actions"><button className="btn btn-ghost" disabled={busy} onClick={onClose}>취소</button><button className="btn btn-primary" disabled={busy || !title.trim()} onClick={go}>{busy ? "만드는 중…" : "만들기"}</button></div>
    </div></div>
  );
}
