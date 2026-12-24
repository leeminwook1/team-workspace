"use client";
import { useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import { photoUrl } from "@/lib/imageResize";
import type { Idea } from "@/lib/snsShared";

/** 과제 사진에서 고르기 */
export default function PhotoPicker({ ideas, room, have, onClose, onPick }: { ideas: Idea[]; room: number; have: string[]; onClose: () => void; onPick: (paths: string[]) => void }) {
  const [id, setId] = useState(ideas[0]?.id ?? ""), [sel, setSel] = useState<string[]>([]), it = ideas.find((x) => x.id === id);
  return (
    <div className="modal-overlay"><div className="modal modal-lg" role="dialog" aria-modal="true" aria-label="과제 사진에서 고르기">
      <ModalClose onClose={onClose} />
      <h2>과제 사진에서 고르기</h2>
      <div className="field"><label htmlFor="sns-asg">과제</label><select id="sns-asg" value={id} onChange={(e) => setId(e.target.value)}>{ideas.map((i) => <option key={i.id} value={i.id}>{i.title} ({i.photos.length}장)</option>)}</select></div>
      <ul className="sns-pick">{it?.photos.map((p) => { const n = sel.indexOf(p.pathname), had = have.includes(p.pathname); return <li key={p.pathname}>
        <button type="button" aria-pressed={n >= 0} disabled={had || (n < 0 && sel.length >= room)} onClick={() => setSel(n >= 0 ? sel.filter((x) => x !== p.pathname) : [...sel, p.pathname])}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photoUrl(p.pathname, "thumb")} alt={`${p.who} 사진`} loading="lazy" />
          {n >= 0 && <i>{n + 1}</i>}<small>{p.best && "★ "}{p.who}{had ? " · 넣은 사진" : p.used ? " · 전에 씀" : ""}</small>
        </button></li>; })}</ul>
      <div className="modal-actions"><button className="btn btn-ghost" onClick={onClose}>취소</button><button className="btn btn-primary" disabled={!sel.length} onClick={() => onPick(sel)}>{sel.length ? `${sel.length}장 넣기` : "사진을 골라 주세요"}</button></div>
    </div></div>
  );
}
