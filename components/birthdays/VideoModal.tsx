"use client";
import "./maker.css";

import { useEffect, useRef, useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import { dayText, wishes } from "@/lib/birthday";
import { sendReel } from "@/lib/sendReel";
import type { Person } from "./people";

// 축하 영상 — 사진·영상·글을 편집대(영상 편집기)로 넘기면 자동으로 조립된다. 파일은 서버를 거치지 않고 이 브라우저에서 바로 넘어간다.
type Item = { id: string; file: File; url: string; video: boolean };
const MAX = 40, MAX_VIDEOS = 12, PHOTO_BYTES = 20e6, VIDEO_BYTES = 5e8;
const STYLES: [string, string][] = [["party", "파티"], ["soft", "감성"], ["pop", "신나게"], ["film", "필름"]];
/** "민수: 생일 축하해!" → 이름과 글. 이름처럼 짧을 때만 나눈다 */
export function parseNotes(s: string) {
  return s.split(/\n+/).map((l) => l.trim()).filter(Boolean).slice(0, 20).map((l) => { const m = l.match(/^([^:：]{1,12})\s*[:：]\s*(\S.*)$/); return m && !/https?$/i.test(m[1]) ? { from: m[1].trim(), text: m[2].slice(0, 300) } : { from: "", text: l.slice(0, 300) }; });
}

export default function VideoModal({ person: p, team, onMade, onClose }: { person: Person; team: string; onMade: () => void; onClose: () => void }) {
  const [items, setItems] = useState<Item[]>([]);
  const [notes, setNotes] = useState("");
  const [title, setTitle] = useState(`${p.name} 님 생일 축하해요`);
  const [style, setStyle] = useState("party");
  const [wide, setWide] = useState(false);
  const [secs, setSecs] = useState(3);
  const [clipSecs, setClipSecs] = useState(15);
  const [step, setStep] = useState<"" | "wait" | "sent">("");
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const live = useRef(items); live.current = items;
  const stop = useRef<() => void>();
  useEffect(() => () => { stop.current?.(); live.current.forEach((x) => URL.revokeObjectURL(x.url)); }, []);

  function add(files: File[]) {
    const bad: string[] = [], out: Item[] = []; let videos = items.filter((x) => x.video).length;
    for (const f of files) {
      const video = /^video\/(mp4|quicktime|webm|x-m4v)$/.test(f.type), photo = /^image\/(jpeg|png|webp)$/.test(f.type);
      if (!video && !photo) { bad.push(`${f.name}: JPG·PNG 사진이나 MP4·MOV 영상만 넣을 수 있어요.`); continue; }
      if (f.size > (video ? VIDEO_BYTES : PHOTO_BYTES)) { bad.push(`${f.name}: 너무 커요 (${video ? "영상 500MB" : "사진 20MB"}까지).`); continue; }
      if (items.length + out.length >= MAX || (video && videos >= MAX_VIDEOS)) { bad.push(`${f.name}: 사진과 영상은 모두 ${MAX}개, 영상은 ${MAX_VIDEOS}개까지예요.`); continue; }
      if (video) videos++;
      out.push({ id: `${Date.now()}-${out.length}`, file: f, url: URL.createObjectURL(f), video });
    }
    setItems((v) => [...v, ...out]);
    setErr(bad.length > 3 ? `${bad.slice(0, 3).join(" ")} 외 ${bad.length - 3}개도 뺐어요.` : bad.join(" "));
  }
  const drop = (x: Item) => { URL.revokeObjectURL(x.url); setItems((v) => v.filter((y) => y !== x)); };
  const front = (i: number) => setItems((v) => { const n = [...v]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n; });
  const list = parseNotes(notes), photos = items.filter((x) => !x.video).length, videos = items.length - photos;

  function make() {
    setErr(""); setStep("wait"); stop.current?.();
    stop.current = sendReel({
      title: title.trim() || "생일 축하해요", sub: p.on ? dayText(p.on).replace(/ ?\(.*/, "") : "", credits: "생일 축하해요!", footer: team ? `${team} 일동` : "",
      wide, secs, style, opening: true, grid: true, showBest: false, clipSecs, sound: true, notes: list,
      photos: items.map((x) => ({ file: x.file, name: x.file.name, label: "", note: "", info: "", best: false })),
    }, { sent: () => setStep("sent"), fail: (why) => { setStep(""); setErr(why); } });
  }
  const seg = <T,>(v: T, set: (x: T) => void, opts: [T, string][]) => <div className="seg">{opts.map(([k, l]) => <button type="button" key={l} className={v === k ? "on" : ""} aria-pressed={v === k} onClick={() => set(k)}>{l}</button>)}</div>;

  return (
    <div className="modal-overlay">
      <div className="modal modal-lg mk" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{p.name} 님 축하 영상</h2>
        {step === "sent" ? (
          <div className="mk-done">
            <p>새 창에서 영상이 만들어지고 있어요.<br />그 창에서 스타일을 바꾸고, 음악을 넣고, <b>영상 저장</b>을 누르면 MP4로 저장돼요.</p>
            <button className="btn btn-primary" onClick={() => { onMade(); onClose(); }}>영상 준비 끝으로 체크</button>
            <button className="btn btn-ghost" onClick={() => setStep("")}>다시 만들기</button>
          </div>
        ) : (
          <fieldset className="mk-form" disabled={step === "wait"}>
            <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm" multiple hidden onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; if (l.length) add(l); }} />
            <section>
              <div className="mk-head"><h3>사진·영상 {items.length > 0 && `${items.length}개`}</h3>{items.length > 0 && <button type="button" className="btn btn-line btn-sm" onClick={() => input.current?.click()}>더 넣기</button>}</div>
              {items.length ? (
                <ul className="mk-shots">
                  {items.map((x, i) => (
                    <li key={x.id}>
                      <span className="mk-lead">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {x.video ? <video src={`${x.url}#t=0.3`} muted playsInline preload="metadata" /> : <img src={x.url} alt="" />}{x.video && <em>영상</em>}
                      </span>
                      {i > 0 && <button type="button" className="mk-front" aria-label={`${i + 1}번을 앞으로`} onClick={() => front(i)}>◀ 앞으로</button>}
                      <button type="button" className="mk-x" aria-label={`${i + 1}번 빼기`} onClick={() => drop(x)}>×</button>
                    </li>
                  ))}
                </ul>
              ) : <button type="button" className="mk-pick" onClick={() => input.current?.click()}><b>사진·영상 고르기</b><small>축하 인사 영상과 사진을 한 번에 골라 주세요. 서버에 올리지 않아요.</small></button>}
            </section>
            <section>
              <div className="field"><label htmlFor="vd-n">축하 글 {list.length > 0 && `${list.length}개`}</label><textarea id="vd-n" rows={4} value={notes} placeholder={"한 줄에 하나씩 적어 주세요\n민수: 생일 축하해!\n과장: 늘 고마워요"} onChange={(e) => setNotes(e.target.value)} /></div>
              <button type="button" className="btn btn-line btn-sm" onClick={() => setNotes((v) => [v.trim(), wishes({ name: p.name, team })[0].text].filter(Boolean).join("\n"))}>추천 문구 넣기</button>
              <p className="mk-hint">‘이름: 글’처럼 적으면 이름이 함께 나와요. 글은 사진 사이사이에 들어가요.</p>
            </section>
            <section><div className="field"><label htmlFor="vd-t">첫 화면 제목</label><input id="vd-t" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} /></div></section>
            <section className="mk-row">
              <div><h3>스타일</h3>{seg(style, setStyle, STYLES)}</div>
              <div><h3>화면</h3>{seg(wide, setWide, [[false, "세로"], [true, "가로"]])}</div>
              <div><h3>사진 한 장</h3>{seg(secs, setSecs, [[2, "2초"], [3, "3초"], [4, "4초"]])}</div>
              {videos > 0 && <div><h3>영상 하나</h3>{seg(clipSecs, setClipSecs, [[8, "8초"], [15, "15초"], [30, "30초"], [90, "길게"]])}</div>}
            </section>
          </fieldset>
        )}
        {step !== "sent" && (
          <div className="modal-actions mk-actions">
            {err && <p className="err-msg" role="alert">{err}</p>}
            <button className="btn btn-primary" disabled={!items.length || step === "wait"} onClick={make}>{step === "wait" ? "새 창으로 보내는 중…" : items.length ? `${[photos && `사진 ${photos}장`, videos && `영상 ${videos}개`, list.length && `글 ${list.length}개`].filter(Boolean).join("·")}로 만들기` : "사진이나 영상을 골라 주세요"}</button>
          </div>
        )}
      </div>
    </div>
  );
}
