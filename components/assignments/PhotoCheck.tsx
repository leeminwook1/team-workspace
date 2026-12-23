"use client";

import { useEffect, useState } from "react";
import { photoUrl } from "@/lib/imageResize";
import { draftOf, feedbackOf, measure, type Face, type Measure, type Tip } from "@/lib/photoCheck";
import type { Photo } from "./PhotoUploader";

// 자동 피드백 — 보는 사람의 브라우저에서 바로 잰다. 사진·결과를 서버에 저장하거나 밖으로 보내지 않는다.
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
async function tipsOf(p: Photo, refs: Photo[]): Promise<Tip[]> {
  const me = await lookOnce(p.pathname, true);
  const rs = (await Promise.all(refs.map((r) => lookOnce(r.pathname, false).catch(() => null)))).filter((r): r is Look => !!r);
  return feedbackOf(me.m, me.face, rs.map((r) => r.m), p.caption);
}

/** 피드백 초안 글 — 과장이 피드백 쓸 때 */
export async function feedbackDraft(photos: Photo[], refs: Photo[]) {
  const all: Tip[][] = [];
  for (const p of photos) all.push(await tipsOf(p, refs).catch(() => []));
  return draftOf(all);
}

/** 사진마다 잘된 점·해볼 점 */
export default function PhotoCheck({ photos, refs }: { photos: Photo[]; refs: Photo[] }) {
  const [res, setRes] = useState<Record<string, Tip[] | "err">>({});
  const key = photos.map((p) => `${p.pathname}|${p.caption}`).join() + "#" + refs.map((p) => p.pathname).join();
  useEffect(() => {
    let on = true;
    (async () => {
      for (const p of photos) {
        const r = await tipsOf(p, refs).catch(() => "err" as const);
        if (!on) return;
        setRes((o) => ({ ...o, [p.pathname]: r }));
      }
    })();
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  if (!photos.length) return null;
  const done = photos.filter((p) => res[p.pathname]).length;
  return (
    <section className="pc" aria-label="자동 피드백">
      <div className="pc-head">
        <b>자동 피드백</b>
        <span role="status">{done < photos.length ? `사진을 보는 중 ${done}/${photos.length}` : "밝기·초점·색·얼굴을 재서 알려드려요"}</span>
      </div>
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
                  : r.length === 0 ? <p className="pc-wait">특별히 고칠 점이 보이지 않아요.</p>
                  : r.map((t) => <p key={t.key} className={t.good ? "pc-good" : "pc-tip"}><span>{t.good ? "잘된 점" : "해볼 점"}</span>{t.text}</p>)}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="pc-foot">참고용이에요. 일부러 한 표현이라면 그대로 두세요. 사진은 이 기기 안에서만 확인해요.</p>
    </section>
  );
}
