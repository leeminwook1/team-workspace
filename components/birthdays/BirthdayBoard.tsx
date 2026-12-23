"use client";
import "./birthday.css";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LoadError } from "@/components/LoadError";
import { ModalClose } from "@/components/ModalClose";
import { birthText, dayText, dday, PREP, wishes } from "@/lib/birthday";
import { ROLE, usePeople, type Person } from "./people";
import dynamic from "next/dynamic";
import ProfileModal from "./ProfileModal";

const PosterModal = dynamic(() => import("./PosterModal"), { ssr: false });
const VideoModal = dynamic(() => import("./VideoModal"), { ssr: false });

const SOON = 31;

export default function BirthdayBoard({ initialWho }: { initialWho: string }) {
  const { data, setData, failed, load } = usePeople();
  const [team, setTeam] = useState("");
  const [who, setWho] = useState(initialWho);
  const [edit, setEdit] = useState(false);
  const [make, setMake] = useState<"" | "poster" | "video">("");
  const [err, setErr] = useState("");
  if (!data) return failed ? <LoadError onRetry={load} /> : <p className="bd-hint">불러오는 중…</p>;
  const teamOf = (p: Person) => data.depts.find((d) => d.id === p.teamId);
  const all = data.people.filter((p) => !team || p.teamId === team);
  // 내 생일은 다른 분이 챙기므로 목록에서 뺀다
  const list = all.filter((p) => p.on && !p.me).sort((a, b) => a.left! - b.left! || a.name.localeCompare(b.name, "ko"));
  const soon = list.filter((p) => p.left! <= SOON), later = list.filter((p) => p.left! > SOON), none = all.filter((p) => !p.birth && !p.me).length;
  const months = Array.from(new Set(later.map((p) => p.on!.slice(0, 7))));
  const sel = data.people.find((p) => p.id === who && !p.me);

  async function patch(p: Person, change: { key?: string; done?: boolean; note?: string }) {
    const old = data;
    setErr("");
    setData((v) => v && { ...v, people: v.people.map((x) => (x.id !== p.id ? x : { ...x, note: change.note ?? x.note, done: change.key ? (change.done ? [...x.done, change.key] : x.done.filter((k) => k !== change.key)) : x.done })) });
    try {
      const r = await fetch(`/api/birthdays/${p.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ on: p.on, ...change }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error);
    } catch (e: any) { setData(old); setErr(e?.message || "저장하지 못했어요. 다시 눌러 주세요."); }
  }

  return (
    <div className="bd">
      <h1 className="page-title">생일관리</h1>
      <p className="page-sub bd-sub">다가오는 생일을 보고, 축하 준비를 해요. 부장단과 과장만 볼 수 있어요.</p>
      {data.depts.length > 1 && (
        <div className="dept-tabs" role="group" aria-label="과 선택">
          <button type="button" className={`chip chip-btn${team ? "" : " sel"}`} aria-pressed={!team} onClick={() => setTeam("")}>전체 과</button>
          {data.depts.map((d) => <button type="button" key={d.id} className={`chip chip-btn${team === d.id ? " sel" : ""}`} aria-pressed={team === d.id} onClick={() => setTeam(d.id)}><span className="dot" style={{ background: d.color }} />{d.name}</button>)}
        </div>
      )}
      {none > 0 && <Link href="/admin/people" className="bd-none">생일이 안 적힌 사람이 {none}명 있어요 <b>적으러 가기</b></Link>}

      <h2 className="bd-h">한 달 안에 생일 <b>{soon.length}</b></h2>
      {soon.length ? (
        <ul className="bd-soon">
          {soon.map((p) => (
            <li key={p.id}>
              <button type="button" className={`card bd-card${p.left === 0 ? " today" : ""}`} onClick={() => setWho(p.id)}>
                <strong>{dday(p.left!)}</strong>
                <span className="bd-who"><b>{p.name}</b><small>{[dayText(p.on!), p.birth!.lunar && birthText(p.birth!), data.depts.length > 1 && teamOf(p)?.name].filter(Boolean).join(" · ")}</small></span>
                {p.quiet ? <em className="none">조용히</em> : <em className={p.done.length === PREP.length ? "ok" : ""}>준비 {p.done.length}/{PREP.length}</em>}
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="bd-empty card">한 달 안에 생일인 사람이 없어요.</p>}

      {months.map((m) => (
        <section key={m}>
          <h2 className="bd-h">{m.slice(0, 4) !== data.today.slice(0, 4) && `${m.slice(0, 4)}년 `}{Number(m.slice(5))}월</h2>
          <div className="bd-month">
            {later.filter((p) => p.on!.startsWith(m)).map((p) => <button type="button" key={p.id} className="card" onClick={() => setWho(p.id)}><b>{p.name}</b><small>{dayText(p.on!)}</small></button>)}
          </div>
        </section>
      ))}

      {sel && !edit && !make && <Detail key={sel.id} person={sel} team={teamOf(sel)?.name ?? ""} err={err} onPatch={(c) => patch(sel, c)} onEdit={() => setEdit(true)} onMake={setMake} onClose={() => { setWho(""); setErr(""); }} />}
      {sel && make === "poster" && <PosterModal person={sel} team={teamOf(sel)?.name ?? ""} onMade={() => { if (sel.on && !sel.done.includes("poster")) patch(sel, { key: "poster", done: true }); }} onClose={() => setMake("")} />}
      {sel && make === "video" && <VideoModal person={sel} team={teamOf(sel)?.name ?? ""} onMade={() => { if (sel.on && !sel.done.includes("video")) patch(sel, { key: "video", done: true }); }} onClose={() => setMake("")} />}
      {sel && edit && <ProfileModal person={sel} onClose={() => setEdit(false)} onSaved={() => { setEdit(false); load(); }} />}
    </div>
  );
}

function Detail({ person: p, team, err, onPatch, onEdit, onMake, onClose }: { person: Person; team: string; err: string; onPatch: (c: { key?: string; done?: boolean; note?: string }) => void; onEdit: () => void; onMake: (k: "poster" | "video") => void; onClose: () => void }) {
  const [note, setNote] = useState(p.note);
  const [copied, setCopied] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const facts = ([["성격", [p.mbti, p.personality].filter(Boolean).join(" · ")], ["좋아하는 것", p.likes], ["피하는 것", p.dislikes], ["참고", p.memo]] as const).filter(([, v]) => v);
  async function copy(i: number, t: string) {
    try { await navigator.clipboard.writeText(t); setCopied(i); clearTimeout(timer.current); timer.current = setTimeout(() => setCopied(-1), 1500); } catch { /* 복사가 막힌 환경 — 글을 길게 눌러 복사 */ }
  }
  return (
    <div className="modal-overlay">
      <div className="modal bd-detail" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{p.name} <small>{[team, ROLE[p.role]].filter(Boolean).join(" · ")}</small></h2>
        {p.on && p.birth && <p className="bd-when"><strong>{dday(p.left!)}</strong> {dayText(p.on)}{p.birth.lunar && ` (${birthText(p.birth)})`}</p>}
        {p.quiet && <p className="bd-quiet">조용히 지나가고 싶어해요. 가볍게 인사만 전해 주세요.</p>}

        <section>
          <div className="bd-head"><h3>기본정보</h3><button type="button" className="btn btn-line btn-sm" onClick={onEdit}>고치기</button></div>
          {facts.length ? <dl>{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl> : <p className="bd-hint">아직 적은 내용이 없어요. 좋아하는 것을 적어 두면 선물 고르기 쉬워요.</p>}
        </section>

        <section>
          <h3>만들기</h3>
          <div className="bd-make"><button type="button" className="btn btn-primary" onClick={() => onMake("video")}>축하 영상 만들기</button><button type="button" className="btn btn-primary" onClick={() => onMake("poster")}>포스터 만들기</button></div>
        </section>

        {p.on && (
          <section>
            <h3>준비</h3>
            <div className="bd-prep">{PREP.map((x) => { const on = p.done.includes(x.key); return <button type="button" key={x.key} aria-pressed={on} onClick={() => onPatch({ key: x.key, done: !on })}><i aria-hidden>{on ? "✓" : ""}</i>{x.label}</button>; })}</div>
            <div className="field bd-note"><input aria-label="준비 메모" placeholder="누가 무엇을 맡았는지 적어 두세요" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note.trim() !== p.note && onPatch({ note: note.trim() })} /></div>
            {err && <p className="err-msg" role="alert">{err}</p>}
          </section>
        )}

        <section>
          <h3>축하 문구</h3>
          <ul className="bd-wish">{wishes({ name: p.name, likes: p.likes, team }).map((w, i) => <li key={w.tone}><p><b>{w.tone}</b>{w.text}</p><button type="button" className="btn btn-ghost btn-sm" onClick={() => copy(i, w.text)}>{copied === i ? "복사됨" : "복사"}</button></li>)}</ul>
        </section>
      </div>
    </div>
  );
}
