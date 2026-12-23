"use client";
import "./reel.css";

import { useEffect, useMemo, useRef, useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import { photoUrl } from "@/lib/imageResize";
import { VIDEO_EDITOR } from "@/lib/videoEditor";
import type { Photo } from "./PhotoUploader";

// 영상 만들기 — 과제에 올린 사진을 골라 편집대(영상 편집기)로 넘기면 이름·장소·날짜가 들어간 영상으로 조립된다.
// 사진은 서버를 거치지 않고 이 브라우저에서 새 창으로 바로 넘긴다(postMessage). 받는 쪽 주소와 창을 확인한다.

type Person = { id: string; name: string };
type Sub = { id: string; user: Person | null; photos: Photo[]; members?: Person[] };
type Plan = { id: string; createdBy: Person; members: Person[]; startAt: string; place: string };

const MAX = 40;
const SHOW: [string, string][] = [["name", "이름"], ["place", "장소"], ["date", "날짜"], ["note", "사진 설명"], ["credits", "끝에 함께한 사람"]];
const dayText = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric" });
const uniq = (l: string[]) => Array.from(new Set(l.filter(Boolean)));

export default function ReelModal({ assignment: a, submissions, onClose }: {
  assignment: { id: string; title: string; team: { name: string } | null }; submissions: Sub[]; onClose: () => void;
}) {
  const all = useMemo(() => submissions.flatMap((s) => s.photos.map((p) => ({ ...p, sub: s }))), [submissions]);
  const best = useMemo(() => all.filter((p) => p.best), [all]);
  const [picked, setPicked] = useState<Set<string>>(() => new Set((best.length >= 3 ? best : all).slice(0, MAX).map((p) => p.pathname)));
  const [title, setTitle] = useState(a.title);
  const [wide, setWide] = useState(true);
  const [secs, setSecs] = useState(3);
  const [show, setShow] = useState<Set<string>>(new Set(["name", "place", "date", "credits"]));
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [chosen, setChosen] = useState<Record<string, string>>({}); // 제출 → 출사 계획 (여러 번 간 사람)
  const [step, setStep] = useState<"" | "photos" | "wait" | "sent">("");
  const [got, setGot] = useState(0);
  const [err, setErr] = useState("");
  const stopRef = useRef<(() => void) | null>(null);
  useEffect(() => () => stopRef.current?.(), []);

  useEffect(() => {
    let on = true;
    fetch(`/api/assignments/${a.id}/plans`).then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => { if (on) setPlans(d.plans ?? []); }, () => { if (on) { setPlans([]); setErr("출사 계획을 불러오지 못해 장소와 날짜는 빠져요. 창을 닫고 다시 열어 보세요."); } });
    return () => { on = false; };
  }, [a.id]);

  /** 이 제출에 해당하는 출사 계획 — 올렸거나 같이 간 계획, 최근 것 먼저 */
  const plansOf = (s: Sub) => {
    const ids = new Set([s.user?.id, ...(s.members ?? []).map((m) => m.id)]);
    return (plans ?? []).filter((p) => ids.has(p.createdBy.id) || p.members.some((m) => ids.has(m.id))).sort((x, y) => y.startAt.localeCompare(x.startAt));
  };
  const planOf = (s: Sub) => { const l = plansOf(s); return l.find((p) => p.id === chosen[s.id]) ?? l[0] ?? null; };

  const photos = all.filter((p) => picked.has(p.pathname));
  const total = Math.round(2.5 + photos.length * secs + 3.2);
  const toggle = (p: string) => setPicked((v) => { const n = new Set(v); if (n.has(p)) n.delete(p); else if (n.size < MAX) n.add(p); else setErr(`사진은 ${MAX}장까지 고를 수 있어요.`); return n; });
  const choose = (l: { pathname: string }[]) => { setErr(l.length > MAX ? `사진은 ${MAX}장까지라 앞에서부터 골랐어요.` : ""); setPicked(new Set(l.slice(0, MAX).map((p) => p.pathname))); };

  async function make() {
    setErr("");
    stopRef.current?.();
    const job = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;
    // 누른 바로 그 순간에 열어야 팝업 차단에 걸리지 않는다. 사진은 그동안 받아 둔다
    const win = window.open(`${VIDEO_EDITOR}/?from=hub&job=${job}`, "_blank");
    if (!win) { setErr("새 창이 막혔어요. 주소창 옆에서 팝업을 허용한 뒤 다시 눌러 주세요."); return; }

    let ready = false, done = false, data: object | null = null;
    const send = () => { if (ready && data && !done) win.postMessage(data, VIDEO_EDITOR); };
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== VIDEO_EDITOR || e.source !== win || e.data?.job !== job) return;
      if (e.data.type === "ready") { ready = true; send(); }
      if (e.data.type === "received") { done = true; stop(); setStep("sent"); }
    };
    const watch = setInterval(() => { if (win.closed && !done) { stop(); setStep(""); setErr("영상 편집 창이 닫혔어요. 다시 만들려면 버튼을 눌러 주세요."); } }, 1000);
    const limit = setTimeout(() => { if (!done) { stop(); setStep(""); setErr("영상 편집기가 응답하지 않아요. 열린 창을 닫고 다시 눌러 주세요."); } }, 110_000);
    const stop = () => { window.removeEventListener("message", onMessage); clearInterval(watch); clearTimeout(limit); stopRef.current = null; done = true; };
    window.addEventListener("message", onMessage);
    stopRef.current = stop;
    setStep("photos"); setGot(0);

    // 사진 받기 — 네 장씩. 못 받은 사진은 빼고 만든다
    const files: (Blob | null)[] = photos.map(() => null);
    let next = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let i = next++; i < photos.length; i = next++) {
        try { const r = await fetch(photoUrl(photos[i].pathname)); if (r.ok) files[i] = await r.blob(); } catch { /* 아래에서 빠진다 */ }
        setGot((n) => n + 1);
      }
    }));
    if (done) return;
    if (!files.some(Boolean)) { stop(); win.close(); setStep(""); setErr("사진을 불러오지 못했어요. 잠시 뒤 다시 눌러 주세요."); return; }
    const missed = files.filter((f) => !f).length;
    if (missed) setErr(`사진 ${missed}장은 불러오지 못해서 뺐어요.`);

    const subs = submissions.filter((s) => photos.some((p) => p.sub.id === s.id));
    const used = subs.map(planOf).filter((p): p is Plan => !!p);
    const names = (s: Sub) => uniq(s.members?.length ? s.members.map((m) => m.name) : [s.user?.name ?? ""]);
    const places = uniq(used.map((p) => p.place)), days = uniq(used.map((p) => p.startAt).sort().map(dayText));
    data = {
      app: "hub", type: "reel", v: 1, job, title: title.trim() || a.title, wide, secs,
      // 첫 화면 — 여러 곳·여러 날이면 줄여 적는다
      sub: [show.has("date") && (days.length > 2 ? `${days[0]} ~ ${days[days.length - 1]}` : days.join(", ")), show.has("place") && (places.length > 2 ? `${places[0]} 외 ${places.length - 1}곳` : places.join(", "))].filter(Boolean).join(" · "),
      credits: show.has("credits") ? uniq([...subs.flatMap(names), ...used.flatMap((p) => p.members.map((m) => m.name))]).join(" · ") : "",
      footer: a.team?.name ?? "",
      photos: photos.flatMap((p, i) => {
        if (!files[i]) return [];
        const plan = planOf(p.sub);
        return [{ file: files[i], label: [show.has("name") && names(p.sub).join(", "), show.has("place") && plan?.place, show.has("date") && plan && dayText(plan.startAt)].filter(Boolean).join(" · "), note: show.has("note") ? p.caption : "" }];
      }),
    };
    setStep("wait");
    send();
  }

  const busy = step === "photos" || step === "wait";
  return (
    <div className="modal-overlay">
      <div className="modal modal-lg reel" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>영상 만들기</h2>
        {step === "sent" ? (
          <>
            <p className="reel-sent">사진을 영상 편집 창으로 보냈어요. 그 창에서 음악을 넣고 <b>영상 저장</b>을 누르면 MP4로 저장돼요.</p>
            {err && <p className="err-msg">{err}</p>}
            <div className="modal-actions">
              <button className="btn btn-ghost" onClick={() => { setStep(""); setErr(""); }}>다르게 또 만들기</button>
              <button className="btn btn-primary" onClick={onClose}>닫기</button>
            </div>
          </>
        ) : (
          <fieldset className="reel-form" disabled={busy}>
            <section>
              <div className="reel-head"><h3>사진 <b>{photos.length}</b>장</h3>
                <div className="tf-chips">
                  <button type="button" className="chip chip-btn" onClick={() => choose(all)}>모두</button>
                  {best.length > 0 && <button type="button" className="chip chip-btn" onClick={() => choose(best)}>★ 베스트 컷</button>}
                  <button type="button" className="chip chip-btn" onClick={() => choose([])}>모두 빼기</button>
                </div>
              </div>
              <div className="reel-photos">
                {submissions.filter((s) => s.photos.length).map((s) => {
                  const l = plansOf(s);
                  return (
                    <div key={s.id}>
                      <div className="reel-who"><b>{s.user?.name ?? "?"}</b>
                        {l.length > 1 ? (
                          <select aria-label={`${s.user?.name ?? ""} 출사 고르기`} value={planOf(s)?.id} onChange={(e) => setChosen((v) => ({ ...v, [s.id]: e.target.value }))}>
                            {l.map((p) => <option key={p.id} value={p.id}>{dayText(p.startAt)} {p.place || "장소 없음"}</option>)}
                          </select>
                        ) : <span>{l[0] ? [dayText(l[0].startAt), l[0].place].filter(Boolean).join(" · ") : plans ? "출사 계획 없음" : ""}</span>}
                      </div>
                      <div className="reel-grid">
                        {s.photos.map((p, i) => (
                          <button type="button" key={p.pathname} aria-pressed={picked.has(p.pathname)} aria-label={`${s.user?.name ?? ""} 사진 ${i + 1}`} onClick={() => toggle(p.pathname)}>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={photoUrl(p.pathname, "thumb")} alt="" loading="lazy" />
                            {p.best && <i>★</i>}<span aria-hidden>✓</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
            <section>
              <div className="field"><label htmlFor="reel-title">첫 화면 제목</label><input id="reel-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} /></div>
              <div className="reel-opts">
                <div><h3>화면</h3><div className="seg">
                  <button type="button" className={wide ? "on" : ""} aria-pressed={wide} onClick={() => setWide(true)}>가로</button>
                  <button type="button" className={!wide ? "on" : ""} aria-pressed={!wide} onClick={() => setWide(false)}>세로(릴스)</button>
                </div></div>
                <div><h3>사진 한 장</h3><div className="seg">{[2, 3, 4].map((n) => <button type="button" key={n} className={secs === n ? "on" : ""} aria-pressed={secs === n} onClick={() => setSecs(n)}>{n}초</button>)}</div></div>
              </div>
              <h3>영상에 넣을 내용</h3>
              <div className="tf-chips">{SHOW.map(([k, l]) => <button type="button" key={k} className={`chip chip-btn${show.has(k) ? " sel" : ""}`} aria-pressed={show.has(k)} onClick={() => setShow((v) => { const n = new Set(v); if (!n.delete(k)) n.add(k); return n; })}>{l}</button>)}</div>
              <p className="reel-hint">인스타그램처럼 밖에 올릴 영상이면 이름과 장소를 빼도 돼요.</p>
            </section>
          </fieldset>
        )}
        {step !== "sent" && (
          <>
            {err && <p className="err-msg" role="alert">{err}</p>}
            <div className="modal-actions reel-actions">
              <p>{busy ? (step === "photos" ? `사진 준비 중 ${got}/${photos.length}` : "편집 창에 보내는 중") : photos.length ? `약 ${total >= 60 ? `${Math.floor(total / 60)}분 ` : ""}${total % 60}초 영상` : "사진을 골라 주세요"}<small>새 창에서 만들어요. PC의 Chrome을 권해요.</small></p>
              <button className="btn btn-primary" disabled={busy || !photos.length || !plans} onClick={make}>{busy ? "보내는 중…" : "영상 만들기"}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
