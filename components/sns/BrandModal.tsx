"use client";
import { useEffect, useRef, useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import { loadLogo, newCanvas, type Logo } from "@/lib/snsDraw";
import type { Brand } from "@/lib/snsShared";
import LookFields from "./LookFields";

/** 로고를 PNG로 — 투명한 배경을 지키려고 사진 줄이기(JPG)와 따로 한다 */
async function toPng(f: File): Promise<Blob> {
  const url = URL.createObjectURL(f);
  try {
    const img = new Image(); img.src = url;
    await img.decode().catch(() => { throw new Error("열 수 없는 파일이에요. PNG 파일로 올려 주세요."); });
    const w = img.naturalWidth || 1000, h = img.naturalHeight || 1000, k = f.type === "image/svg+xml" ? 1200 / Math.max(w, h) : Math.min(1, 1200 / Math.max(w, h));
    const { c, g } = newCanvas(w * k, h * k); g.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("로고를 읽지 못했어요."))), "image/png"));
  } finally { URL.revokeObjectURL(url); }
}

export default function BrandModal({ brand, onClose, onChange }: { brand: Brand; onClose: () => void; onChange: () => void }) {
  const [look, setLook] = useState(brand.look), [tags, setTags] = useState(brand.tags), [path, setPath] = useState(brand.logo), [logo, setLogo] = useState<Logo | null>(null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState(""), pick = useRef<HTMLInputElement>(null), show = useRef<HTMLDivElement>(null), can = brand.canEdit;
  useEffect(() => { let on = true; loadLogo(path, brand.teamName).then((l) => { if (on) setLogo(l); }).catch((e) => { if (on) setErr((e as Error).message); }); return () => { on = false; }; }, [path, brand.teamName]);
  useEffect(() => { if (logo) show.current?.replaceChildren(logo.img); }, [logo]);
  async function send(run: () => Promise<Response>, then: (d: any) => void) {
    setBusy(true); setErr("");
    try { const r = await run(), d = await r.json(); if (!r.ok) throw new Error(d.error); then(d); onChange(); } catch (e) { setErr((e as Error).message || "저장하지 못했어요."); }
    setBusy(false);
  }
  return (
    <div className="modal-overlay"><div className="modal sns-brand" role="dialog" aria-modal="true" aria-label="로고·기본 모양">
      <ModalClose onClose={onClose} />
      <h2>로고·기본 모양</h2>
      <div className="logo" ref={show} aria-label="지금 로고" />
      {logo?.flat && <p className="sns-hint warn">배경이 투명하지 않은 로고예요. 사진 위에 네모로 보일 수 있으니 배경이 투명한 PNG를 추천해요.</p>}
      {!path && <p className="sns-hint">과 이름으로 만든 임시 로고예요. 로고 파일을 올리면 바뀌어요.</p>}
      {can && <div className="sns-btns">
        <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => pick.current?.click()}>{path ? "로고 바꾸기" : "로고 올리기"}</button>
        {path && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => send(() => fetch(`/api/sns/logo?team=${brand.teamId}`, { method: "DELETE" }), () => setPath(""))}>임시 로고로</button>}
        <input ref={pick} type="file" hidden accept="image/png,image/svg+xml,image/webp,image/jpeg" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) send(async () => fetch(`/api/sns/logo?team=${brand.teamId}`, { method: "POST", body: await toPng(f) }), (d) => setPath(d.logo)); }} />
      </div>}
      <h3>새 게시물의 기본 모양</h3>
      <LookFields look={look} set={(p) => setLook({ ...look, ...p })} disabled={!can} flat={logo?.flat} />
      <div className="field"><label htmlFor="sns-tags">늘 붙이는 해시태그</label><input id="sns-tags" value={tags} disabled={!can} maxLength={300} placeholder="예: #사진과 #출사" onChange={(e) => setTags(e.target.value)} /></div>
      {!can && <p className="sns-hint">과장·부과장만 바꿀 수 있어요.</p>}
      {err && <p className="err-msg" role="alert">{err}</p>}
      <div className="modal-actions"><button className="btn btn-ghost" onClick={onClose}>닫기</button>{can && <button className="btn btn-primary" disabled={busy} onClick={() => send(() => fetch("/api/sns", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ team: brand.teamId, look, tags }) }), onClose)}>저장</button>}</div>
    </div></div>
  );
}
