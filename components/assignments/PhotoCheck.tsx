"use client";
import "./retouch.css";

import { useEffect, useState } from "react";
import { photoUrl } from "@/lib/imageResize";
import { compareOf, draftOf, feedbackOf, measure, type Axis, type Face, type Measure, type Tip } from "@/lib/photoCheck";
import type { Photo } from "./PhotoUploader";

// 자동 피드백 — 보는 사람의 브라우저에서 바로 잰다. 이 화면의 결과는 저장하지 않는다 (성장 기록·레퍼런스 모음은 서버가 따로 잰다: lib/measurePhotos.ts).
type Look = { m: Measure; face: Face | null };
const EDGE = 1024;
const looks = new Map<string, Promise<Look>>(); // 같은 사진은 한 번만 (pathname은 업로드마다 고유)
let line: Promise<unknown> = Promise.resolve(); // 휴대폰이 버벅이지 않게 한 장씩

async function look(pathname: string, withFace: boolean): Promise<Look> {
  const res = await fetch(photoUrl(pathname));
  if (!res.ok) throw new Error("사진을 불러오지 못했어요.");
  const bmp = await createImageBitmap(await res.blob());
  const s = Math.min(1, EDGE / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.max(8, Math.round(bmp.width * s)); c.height = Math.max(8, Math.round(bmp.height * s));
  const x = c.getContext("2d", { willReadFrequently: true })!;
  x.imageSmoothingQuality = "high";
  x.drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const m = measure(x.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  const face = withFace ? await import("@/lib/faceCheck").then((f) => f.findFace(c)).catch(() => null) : null;
  return { m, face };
}
function lookOnce(pathname: string, withFace: boolean) {
  const key = `${withFace ? "f" : "r"}:${pathname}`;
  let p = looks.get(key);
  if (!p) {
    p = line.then(() => look(pathname, withFace));
    line = p.catch(() => {});
    p.catch(() => looks.delete(key));
    looks.set(key, p);
  }
  return p;
}
type Checked = { tips: Tip[]; axes: Axis[] };
async function check(p: Photo, refs: Photo[]): Promise<Checked> {
  const me = await lookOnce(p.pathname, true);
  const rs = (await Promise.all(refs.map((r) => lookOnce(r.pathname, false).catch(() => null)))).filter((r): r is Look => !!r);
  const ms = rs.map((r) => r.m);
  return { tips: feedbackOf(me.m, me.face, ms, p.caption), axes: compareOf(me.m, ms) };
}

/** 피드백 초안 글 — 과장이 피드백 쓸 때 */
export async function feedbackDraft(photos: Photo[], refs: Photo[]) {
  const all: Tip[][] = [];
  for (const p of photos) all.push(await check(p, refs).then((c) => c.tips, () => []));
  return draftOf(all);
}

/** 사진마다 잘된 점·해볼 점 */
export default function PhotoCheck({ photos, refs, onRetouch }: {
  photos: Photo[]; refs: Photo[]; onRetouch?: (start: string | undefined, tips: Record<string, string[]>) => void; // 고칠 수 있을 때만
}) {
  const [res, setRes] = useState<Record<string, Checked | "err">>({});
  const key = photos.map((p) => `${p.pathname}|${p.caption}`).join() + "#" + refs.map((p) => p.pathname).join();
  useEffect(() => {
    let on = true;
    (async () => {
      for (const p of photos) {
        const r = await check(p, refs).catch(() => "err" as const);
        if (!on) return;
        setRes((o) => ({ ...o, [p.pathname]: r }));
      }
    })();
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!photos.length) return null;
  const done = photos.filter((p) => res[p.pathname]).length;
  const go = (start?: string) => onRetouch?.(start, Object.fromEntries(photos.map((p) => { const r = res[p.pathname]; return [p.pathname, r && r !== "err" ? r.tips.filter((t) => !t.good).map((t) => t.text) : []]; })));
  return (
    <section className="pc" aria-label="자동 피드백">
      <div className="pc-head">
        <b>자동 피드백</b>
        <span role="status">{done < photos.length ? `사진을 보는 중 ${done}/${photos.length}` : "밝기·초점·색·얼굴을 재서 알려드려요"}</span>
      </div>
      {onRetouch && <button type="button" className="btn btn-primary pc-go" onClick={() => go()}>{photos.length > 1 ? `사진 ${photos.length}장 보정하기` : "보정하기"}</button>}
      {refs.length > 0 && (
        <div className="pc-refs">
          <span>레퍼런스</span>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {refs.map((r) => <img key={r.pathname} src={photoUrl(r.pathname, "thumb")} alt="" loading="lazy" />)}
          <span>막대의 <u style={{ display: "inline-block", verticalAlign: "middle" }} /> 부분이 레퍼런스예요</span>
        </div>
      )}
      <ul>
        {photos.map((p, i) => {
          const r = res[p.pathname];
          return (
            <li key={p.pathname}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(p.pathname, "thumb")} alt={`${i + 1}번 사진`} loading="lazy" />
              <div>
                {!r ? <p className="pc-wait">보는 중…</p>
                  : r === "err" ? <p className="pc-wait">이 사진은 확인하지 못했어요.</p>
                  : (
                    <>
                      {r.axes.length > 0 && (
                        <div className="pc-cmp">
                          {r.axes.map((a) => (
                            <div key={a.name} className={`pc-axis${a.same ? " same" : ""}`}>
                              <span>{a.name}</span>
                              <i aria-hidden><u style={{ left: `${a.lo * 100}%`, width: `${Math.max(4, (a.hi - a.lo) * 100)}%` }} /><s style={{ left: `${a.x * 100}%` }} /></i>
                              <em>{a.word}</em>
                            </div>
                          ))}
                        </div>
                      )}
                      {r.tips.every((t) => t.key.startsWith("ref")) && r.axes.every((a) => a.same) && <p className="pc-wait">특별히 고칠 점이 보이지 않아요.</p>}
                      {r.tips.filter((t) => !t.key.startsWith("ref")).map((t) => <p key={t.key} className={t.good ? "pc-good" : "pc-tip"}><span>{t.good ? "잘된 점" : "해볼 점"}</span>{t.text}</p>)}
                    </>
                  )}
                {onRetouch && photos.length > 1 && <button type="button" className="btn btn-line btn-sm pc-one" onClick={() => go(p.pathname)}>이 사진 보정</button>}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="pc-foot">참고용이에요. 일부러 한 표현이라면 그대로 두세요. 사진은 이 기기 안에서만 확인해요.</p>
    </section>
  );
}
