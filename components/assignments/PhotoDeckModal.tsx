"use client";
import "./reel.css";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import { photoUrl } from "@/lib/imageResize";
import { MAX_PAGES } from "@/lib/deckShared";
import { upload } from "@/components/decks/file";
import { photoDeck } from "./photoDeck";
import { dayText, plansFor, type Person, type Plan } from "./plans";
import type { Photo } from "./PhotoUploader";

// 발표 자료 만들기 — 과제 사진을 골라 한 장씩 넘기는 자료로. 과모임에서 '같이 보기'로 함께 본다
type Sub = { id: string; user: Person | null; photos: Photo[]; members?: Person[] };
const MAX = MAX_PAGES - 2; // 표지·레퍼런스 자리
const SHOW: [string, string][] = [["name", "이름"], ["place", "장소"], ["date", "날짜"], ["note", "사진 설명"], ["ref", "레퍼런스"]];
const flip = (v: Set<string>, k: string) => { const n = new Set(v); if (!n.delete(k)) n.add(k); return n; };

export default function PhotoDeckModal({ assignment: a, submissions, onClose }: {
  assignment: { id: string; title: string; references: Photo[]; team: { id: string; name: string } | null }; submissions: Sub[]; onClose: () => void;
}) {
  const all = useMemo(() => submissions.flatMap((s) => s.photos.map((p) => ({ ...p, sub: s }))), [submissions]);
  const best = useMemo(() => all.filter((p) => p.best), [all]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set((best.length >= 3 ? best : all).slice(0, MAX).map((p) => p.pathname)));
  const [title, setTitle] = useState(a.title);
  const [show, setShow] = useState<Set<string>>(new Set(["name", "place", "date", "ref"]));
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [say, setSay] = useState(""), [err, setErr] = useState(""), [made, setMade] = useState<{ id: string; missed: number } | null>(null);
  useEffect(() => {
    let on = true;
    fetch(`/api/assignments/${a.id}/plans`).then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => { if (on) setPlans(d.plans ?? []); }, () => { if (on) { setPlans([]); setErr("출사 계획을 불러오지 못해 장소와 날짜는 빠져요."); } });
    return () => { on = false; };
  }, [a.id]);
  const photos = all.filter((p) => picked.has(p.pathname));
  const choose = (l: { pathname: string }[]) => { setErr(l.length > MAX ? `사진은 ${MAX}장까지라 앞에서부터 골랐어요.` : ""); setPicked(new Set(l.slice(0, MAX).map((p) => p.pathname))); };

  async function make() {
    setErr(""); setSay("사진 받는 중");
    try {
      const shots = photos.map((p) => {
        const plan = plansFor(plans, p.sub)[0], names = p.sub.members?.length ? p.sub.members.map((m) => m.name).join(" · ") : p.sub.user?.name ?? "";
        return { pathname: p.pathname, best: !!p.best, who: show.has("name") ? names : "", info: [show.has("place") && plan?.place, show.has("date") && plan && dayText(plan.startAt)].filter(Boolean).join(" · "), note: show.has("note") ? p.caption ?? "" : "" };
      });
      const refs = show.has("ref") ? a.references.slice(0, 6).map((p) => p.pathname) : [];
      const { opened, missed } = await photoDeck({ title: title.trim(), sub: a.team?.name ?? "", shots, refs }, (n, total) => setSay(`사진 받는 중 ${n}/${total}`));
      try { const { id } = await upload(opened, { title: title.trim(), notify: false, teamId: a.team?.id }, setSay); setMade({ id, missed }); } finally { if (opened.kind === "pages") opened.close(); }
    } catch (e) { setErr((e as Error).message); }
    setSay("");
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-lg reel" role="dialog" aria-modal="true" aria-label="발표 자료 만들기">
        {!say && <ModalClose onClose={onClose} />}
        <h2>발표 자료 만들기</h2>
        {made ? (
          <>
            <p className="reel-sent">자료를 만들었어요. 열어서 <b>같이 보기</b>를 누르면 과원 휴대폰도 같이 넘어가요. 7일 뒤 저절로 지워지니, 남기려면 발표 자료에서 보관을 눌러 주세요.</p>
            {made.missed > 0 && <p className="err-msg">사진 {made.missed}장은 불러오지 못해서 뺐어요.</p>}
            <div className="modal-actions"><button className="btn btn-ghost" onClick={onClose}>닫기</button><Link className="btn btn-primary" href={`/decks/${made.id}`}>자료 열기</Link></div>
          </>
        ) : (
          <>
            <fieldset className="reel-form" disabled={!!say}>
              <section>
                <div className="reel-head"><h3>사진 <b>{photos.length}</b>장</h3>
                  <div className="tf-chips">
                    <button type="button" className="chip chip-btn" onClick={() => choose(all)}>모두</button>
                    {best.length > 0 && <button type="button" className="chip chip-btn" onClick={() => choose(best)}>★ 베스트 컷</button>}
                    <button type="button" className="chip chip-btn" onClick={() => choose([])}>모두 빼기</button>
                  </div>
                </div>
                <div className="reel-photos">
                  {submissions.filter((s) => s.photos.length).map((s) => (
                    <div key={s.id}>
                      <div className="reel-who"><b>{s.user?.name ?? "?"}</b></div>
                      <div className="reel-grid">
                        {s.photos.map((p, i) => (
                          <button type="button" key={p.pathname} aria-pressed={picked.has(p.pathname)} aria-label={`${s.user?.name ?? ""} 사진 ${i + 1}`} onClick={() => { if (!picked.has(p.pathname) && picked.size >= MAX) setErr(`사진은 ${MAX}장까지 고를 수 있어요.`); else { setErr(""); setPicked((v) => flip(v, p.pathname)); } }}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={photoUrl(p.pathname, "thumb")} alt="" loading="lazy" />
                            {p.best && <i>★</i>}<span aria-hidden>✓</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
              <section>
                <div className="field"><label htmlFor="pd-title">제목</label><input id="pd-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></div>
                <h3>같이 넣을 내용</h3>
                <div className="tf-chips">{SHOW.filter(([k]) => k !== "ref" || a.references.length > 0).map(([k, l]) => <button type="button" key={k} className={`chip chip-btn${show.has(k) ? " sel" : ""}`} aria-pressed={show.has(k)} onClick={() => setShow((v) => flip(v, k))}>{l}</button>)}</div>
                <p className="reel-hint">우리 과 사람만 볼 수 있어요.</p>
              </section>
            </fieldset>
            {err && <p className="err-msg" role="alert">{err}</p>}
            <div className="modal-actions reel-actions">
              <p>{say || (photos.length ? "사진이 한 장씩 넘어가요" : "사진을 골라 주세요")}</p>
              <button className="btn btn-primary" disabled={!!say || !photos.length || !plans || !title.trim()} onClick={make}>{say ? "만드는 중…" : "만들기"}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
