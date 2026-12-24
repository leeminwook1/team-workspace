"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { dayGap, dayName, kstDay, type SnsCard } from "@/lib/snsShared";

const dayOf = (p: SnsCard) => (p.status === "posted" && p.postedAt ? kstDay(p.postedAt) : p.planOn);
/** 월별 달력 — 올린 것은 사진으로, 올릴 예정은 점선으로 */
export default function SnsCalendar({ team }: { team: string }) {
  const today = kstDay(), [month, setMonth] = useState(today.slice(0, 7)), [day, setDay] = useState(today), [err, setErr] = useState("");
  const [data, setData] = useState<{ month: string; posts: SnsCard[]; last: string | null } | null>(null);
  const load = useCallback(async () => {
    try { const r = await fetch(`/api/sns/calendar?month=${month}&team=${team}`, { cache: "no-store" }), d = await r.json(); if (!r.ok) throw new Error(d.error); setData({ month, posts: d.posts, last: d.last }); setErr(""); } catch { setErr("달력을 불러오지 못했어요."); }
  }, [month, team]);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["sns"]);
  const [y, m] = month.split("-").map(Number), blank = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const posts = data?.month === month ? data.posts : [], done = posts.filter((p) => p.status === "posted").length, wait = posts.length - done;
  const go = (n: number) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); setMonth(d); setDay(d === today.slice(0, 7) ? today : `${d}-01`); };
  const rest = data?.last ? dayGap(data.last, today) : null, picked = posts.filter((p) => dayOf(p) === day);
  return (
    <section className="card sns-cal" aria-label="SNS 달력">
      <div className="head"><button type="button" aria-label="지난달" onClick={() => go(-1)}><Icon name="chevronL" size={18} /></button><h2>{y}년 {m}월</h2><button type="button" aria-label="다음 달" onClick={() => go(1)}><Icon name="chevronR" size={18} /></button></div>
      <p className="sum">{m}월 <b>{done}개</b> 올림{wait > 0 && <> · 예정 <b>{wait}개</b></>}{rest !== null && <> · 마지막 게시 <b>{rest === 0 ? "오늘" : `${rest}일 전`}</b></>}</p>
      {err && <p className="err-msg" role="alert">{err} <button type="button" className="btn btn-line btn-xs" onClick={load}>다시 시도</button></p>}
      <div className="grid">
        {["일", "월", "화", "수", "목", "금", "토"].map((w) => <span key={w} className="w">{w}</span>)}
        {Array.from({ length: blank }, (_, i) => <span key={`b${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const d = `${month}-${String(i + 1).padStart(2, "0")}`, list = posts.filter((p) => dayOf(p) === d), p = list.find((x) => x.status === "posted") ?? list[0], up = p?.status === "posted", late = !!p && !up && d < today;
          return <button type="button" key={d} className={`d${d === day ? " sel" : ""}${d === today ? " today" : ""}${p ? (up ? " up" : late ? " late" : " plan") : ""}`} aria-pressed={d === day}
            aria-label={`${m}월 ${i + 1}일${list.length ? ` — ${list.filter((x) => x.status === "posted").length}개 올림, ${list.filter((x) => x.status !== "posted").length}개 예정` : ""}`} onClick={() => setDay(d)}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {p?.cover && <img src={p.cover} alt="" />}<i>{i + 1}</i>{p && !up && <em>{late ? "지남" : "예정"}</em>}{list.length > 1 && <u>+{list.length - 1}</u>}
          </button>;
        })}
      </div>
      <h3>{dayName(day)}</h3>
      {!data && !err ? <p className="sns-hint">불러오는 중…</p> : !picked.length ? <p className="sns-hint">{day < today ? "올린 게시물이 없어요." : "정해 둔 게시물이 없어요. 게시물 화면에서 올릴 날을 정하면 여기에 보여요."}</p>
        : <ul>{picked.map((p) => <li key={p.id}><Link href={`/sns/${p.id}`}><b>{p.title}</b><small>{p.status === "posted" ? `올림${p.postedBy && ` · ${p.postedBy}`}` : `${day < today ? "예정일이 지났어요" : "올릴 예정"} · ${p.owner} · ${p.status === "ready" ? "올릴 준비 됨" : "확정 전"}`}</small></Link>{p.link && <a href={p.link} target="_blank" rel="noreferrer">인스타 보기</a>}</li>)}</ul>}
    </section>
  );
}
