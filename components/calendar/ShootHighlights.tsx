"use client";

import { useState } from "react";
import Link from "next/link";
import PhotoUploader, { type Photo } from "@/components/assignments/PhotoUploader";
import { photoUrl } from "@/lib/imageResize";

// 촬영 대표컷 — 일정 상세에서 보기·올리기. 모아 보기는 /archive
export default function ShootHighlights({
  taskId, initial, canEdit, isShoot,
}: { taskId: string; initial: Photo[]; canEdit: boolean; isShoot: boolean }) {
  const [photos, setPhotos] = useState<Photo[]>(initial);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Photo[]>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [zoom, setZoom] = useState<number | null>(null);

  // 촬영이 아니고 사진도 없으면 자리 차지하지 않음
  if (!isShoot && photos.length === 0) return null;
  if (photos.length === 0 && !canEdit) return null;

  async function save() {
    setBusy(true); setErr("");
    const res = await fetch(`/api/tasks/${taskId}/highlights`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photos: draft.map((p) => ({ pathname: p.pathname, caption: p.caption })) }),
    });
    const d = await res.json().catch(() => ({} as any));
    setBusy(false);
    if (!res.ok) { setErr(d.error ?? "저장하지 못했어요."); return; }
    setPhotos(d.highlights ?? draft);
    setEditing(false);
  }

  return (
    <div className="sh-box">
      <div className="task-prog-head">
        <div className="detail-section-label" style={{ margin: 0 }}>📸 대표컷 {photos.length > 0 && photos.length}</div>
        <div className="task-prog-actions">
          {photos.length > 0 && <Link className="btn btn-ghost btn-sm" href="/archive">아카이브</Link>}
          {canEdit && !editing && (
            <button type="button" className="btn btn-line btn-sm" onClick={() => { setDraft(photos); setEditing(true); }}>
              {photos.length ? "편집" : "올리기"}
            </button>
          )}
        </div>
      </div>
      {editing ? (
        <>
          <PhotoUploader value={draft} onChange={setDraft} captionPlaceholder="한 줄 설명 (선택) — 보고서에 같이 나가요" />
          {err && <p className="err-msg">{err}</p>}
          <div className="sh-actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(false)} disabled={busy}>취소</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={save} disabled={busy}>{busy ? "저장 중…" : "저장"}</button>
          </div>
        </>
      ) : photos.length === 0 ? (
        <p className="sh-empty">보고할 때 잘 나온 컷 몇 장을 올려두면 촬영 아카이브·주간 보고에서 다시 볼 수 있어요.</p>
      ) : (
        <div className="sh-grid">
          {photos.map((p, i) => (
            <button type="button" key={p.pathname} className="sh-thumb" onClick={() => setZoom(i)} aria-label={p.caption || `대표컷 ${i + 1}`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(p.pathname)} alt={p.caption} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      {zoom !== null && photos[zoom] && <Lightbox photos={photos} index={zoom} onIndex={setZoom} onClose={() => setZoom(null)} />}
    </div>
  );
}

export function Lightbox({ photos, index, onIndex, onClose, title }: { photos: Photo[]; index: number; onIndex: (i: number) => void; onClose: () => void; title?: string }) {
  const p = photos[index];
  return (
    <div className="sh-light" role="dialog" aria-modal onClick={onClose}>
      <div className="sh-light-inner" onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photoUrl(p.pathname)} alt={p.caption} />
        <div className="sh-light-bar">
          <button type="button" disabled={index === 0} onClick={() => onIndex(index - 1)} aria-label="이전">‹</button>
          <span>{title && <b>{title} · </b>}{p.caption || `${index + 1} / ${photos.length}`}</span>
          <a href={photoUrl(p.pathname)} target="_blank" rel="noopener noreferrer">원본</a>
          <button type="button" disabled={index === photos.length - 1} onClick={() => onIndex(index + 1)} aria-label="다음">›</button>
          <button type="button" onClick={onClose} aria-label="닫기">✕</button>
        </div>
      </div>
    </div>
  );
}
