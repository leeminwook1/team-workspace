"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { photoUrl } from "@/lib/imageResize";
import { Lightbox } from "./ShootHighlights";

export type ArchiveShoot = {
  id: string; title: string; date: string; location: string; people: string[];
  photos: { pathname: string; caption: string }[];
};

const k = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000);
const monthKey = (iso: string) => { const d = k(iso); return `${d.getUTCFullYear()}년 ${d.getUTCMonth() + 1}월`; };
const dayLabel = (iso: string) => { const d = k(iso); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${"일월화수목금토"[d.getUTCDay()]})`; };

export default function ArchiveGallery({ shoots }: { shoots: ArchiveShoot[] }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<{ s: ArchiveShoot; i: number } | null>(null);
  const shown = useMemo(() => {
    const w = q.trim();
    return w ? shoots.filter((s) => `${s.title} ${s.location} ${s.people.join(" ")} ${s.photos.map((p) => p.caption).join(" ")}`.includes(w)) : shoots;
  }, [shoots, q]);
  const months = useMemo(() => {
    const m = new Map<string, ArchiveShoot[]>();
    for (const s of shown) m.set(monthKey(s.date), [...(m.get(monthKey(s.date)) ?? []), s]);
    return Array.from(m.entries());
  }, [shown]);
  const total = shoots.reduce((n, s) => n + s.photos.length, 0);

  return (
    <div className="ar-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">촬영 아카이브</h1>
          <p className="page-sub">촬영 {shoots.length}건 · 대표컷 {total}장. 일정 상세의 &lsquo;📸 대표컷&rsquo;에서 올린 사진이 여기 모여요.</p>
        </div>
      </div>
      {shoots.length > 0 && (
        <input className="ar-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="행사명·장소·사람·설명으로 찾기" aria-label="아카이브 검색" />
      )}
      {shoots.length === 0 ? (
        <p className="muted-note">아직 올린 대표컷이 없어요. 촬영을 보고할 때 일정 상세에서 잘 나온 컷 몇 장을 올려주세요.</p>
      ) : shown.length === 0 ? (
        <p className="muted-note">찾는 촬영이 없어요.</p>
      ) : months.map(([month, list]) => (
        <section key={month} className="ar-month">
          <h2 className="ar-month-title">{month} <span>{list.length}건</span></h2>
          {list.map((s) => (
            <article key={s.id} className="card ar-shoot">
              <div className="ar-shoot-head">
                <Link href={`/calendar?task=${s.id}`} className="ar-shoot-title">{s.title}</Link>
                <span className="ar-shoot-meta">{dayLabel(s.date)}{s.location && ` · ${s.location}`}{s.people.length > 0 && ` · ${s.people.join(", ")}`}</span>
              </div>
              <div className="ar-strip">
                {s.photos.map((p, i) => (
                  <button type="button" key={p.pathname} className="ar-thumb" onClick={() => setOpen({ s, i })} aria-label={p.caption || `${s.title} ${i + 1}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photoUrl(p.pathname)} alt={p.caption} loading="lazy" />
                  </button>
                ))}
              </div>
            </article>
          ))}
        </section>
      ))}
      {open && <Lightbox photos={open.s.photos} index={open.i} title={open.s.title} onIndex={(i) => setOpen({ s: open.s, i })} onClose={() => setOpen(null)} />}
    </div>
  );
}
