"use client";
import "./retouch.css";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { openBackClose } from "@/components/backClose";
import { useConfirm } from "@/components/ConfirmProvider";
import { PHOTO_EDGE, photoUrl, resizeImage } from "@/lib/imageResize";
import { PHOTO_EDITOR } from "@/lib/photoEditor";
import type { Photo } from "./PhotoUploader";

// 보정하기 — 과제 사진 여러 장을 사진 편집기(PixelForge)로 열고, 보정한 사진만 돌려받아 올린다.
// 새 창이 아니라 이 화면 안에 띄운다: 휴대폰에서 뒤에 있는 창이 꺼져 보정한 사진을 잃는 일이 없고, 홈 화면 앱·텔레그램에서도 된다.
// 사진은 이 브라우저 안에서 바로 주고받고(postMessage), 주소·창·작업 번호가 모두 맞는 메시지만 받는다.
const SAFE_BYTES = 3.7 * 1024 * 1024; // 업로드 한도(4MB) 안쪽

export type Retouched = { id: string; pathname: string };

/** onFiles를 주면 올리지 않고 보정한 파일을 그대로 돌려준다 (생일 포스터 — 이 기기 안의 사진). place는 편집기 버튼에 쓰는 이름 */
export default function RetouchModal({ title, photos, refs, start, tips, onDone, onFiles, place = "과제", edge, onClose }: {
  title: string; photos: (Photo & { blob?: Blob; name?: string })[]; refs: Photo[]; start?: string; tips: Record<string, string[]>;
  onDone?: (list: Retouched[]) => void; onFiles?: (list: { id: string; file: Blob }[]) => void; place?: string; edge?: number; onClose: () => void;
}) {
  const confirm = useConfirm();
  const frame = useRef<HTMLIFrameElement>(null);
  const job = useMemo(() => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`, []);
  const [state, setState] = useState<"load" | "open" | "save">("load");
  const [msg, setMsg] = useState("사진 편집기를 여는 중…");
  const [err, setErr] = useState("");
  const [turn, setTurn] = useState(0); // 뒤로 가기를 취소하면 다시 등록
  const edited = useRef(0);
  const saving = useRef(false);
  const cb = useRef({ onDone, onFiles, onClose });
  cb.current = { onDone, onFiles, onClose };

  async function tryClose() {
    if (saving.current) { setTurn((n) => n + 1); return; } // 올리는 중에는 닫지 않는다
    if (edited.current > 0 && !(await confirm({ title: `${place}로 돌아가기`, message: `보정한 ${edited.current}장을 아직 ${place}에 넣지 않았어요. 그냥 돌아가면 보정이 사라져요.`, confirmText: "그냥 돌아가기", danger: true }))) {
      setTurn((n) => n + 1);
      return;
    }
    cb.current.onClose();
  }
  const closeRef = useRef(tryClose);
  closeRef.current = tryClose;
  useEffect(() => { const b = openBackClose(() => closeRef.current()); return b.release; }, [turn]);
  useEffect(() => {
    const o = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = o; };
  }, []);

  useEffect(() => {
    let on = true;
    const post = (m: object) => frame.current?.contentWindow?.postMessage({ app: "hub", v: 1, job, ...m }, PHOTO_EDITOR);
    const get = async (p: Photo & { blob?: Blob }) => { if (p.blob) return p.blob; try { const r = await fetch(photoUrl(p.pathname)); return r.ok ? await r.blob() : null; } catch { return null; } };
    let sent = false;
    async function give() {
      if (sent) return;
      sent = true;
      const out: object[] = [], rs: object[] = [];
      let miss = 0;
      for (const [i, p] of Array.from(photos.entries())) {
        if (!on) return;
        setMsg(`사진 받는 중 ${i + 1}/${photos.length}`);
        const file = await get(p);
        if (file) out.push({ id: p.pathname, file, name: p.name ?? `사진 ${i + 1}`, tips: tips[p.pathname] ?? [] }); else miss++;
      }
      for (const file of await Promise.all(refs.map(get))) if (file) rs.push({ file });
      if (!on) return;
      if (!out.length) { setErr("사진을 불러오지 못했어요. 닫고 잠시 뒤 다시 눌러 주세요."); return; }
      if (miss) await confirm({ title: "빠진 사진이 있어요", message: `${miss}장은 불러오지 못해 빼고 열어요. ${place}에는 그대로 남아 있어요.`, alert: true });
      post({ type: "edit", title, start, place, edge, photos: out, refs: rs });
      setState("open");
    }
    async function take(items: unknown) {
      if (saving.current) return;
      const ids = new Set(photos.map((p) => p.pathname));
      const list = (Array.isArray(items) ? items : []).filter((x) => ids.has(x?.id) && x.file instanceof Blob && x.file.type === "image/jpeg").slice(0, photos.length);
      if (!list.length) { post({ type: "saved", ok: false, message: "보정한 사진을 받지 못했어요. 다시 눌러 주세요." }); return; }
      if (cb.current.onFiles) { post({ type: "saved", ok: true, n: list.length }); cb.current.onFiles(list.map((x) => ({ id: x.id, file: x.file }))); return; }
      saving.current = true; setState("save");
      const done: Retouched[] = [];
      setMsg(`과제에 넣는 중 0/${list.length}`);
      let next = 0;
      const lane = async () => {
        for (let i = next++; i < list.length; i = next++) {
          const x = list[i];
          const blob: Blob = x.file.size > SAFE_BYTES ? await resizeImage(new File([x.file], "photo.jpg", { type: "image/jpeg" }), PHOTO_EDGE) : x.file;
          const fd = new FormData();
          fd.append("file", blob, "photo.jpg");
          const res = await fetch("/api/assignments/upload", { method: "POST", body: fd });
          const d = await res.json().catch(() => ({} as any));
          if (!res.ok) throw new Error(d.error ?? "올리지 못했어요.");
          done.push({ id: x.id, pathname: d.pathname });
          setMsg(`과제에 넣는 중 ${done.length}/${list.length}`);
        }
      };
      try {
        // 세 장씩 — 하나라도 실패하면 모두 끝나기를 기다렸다가 알린다
        const bad = (await Promise.allSettled([lane(), lane(), lane()])).find((r): r is PromiseRejectedResult => r.status === "rejected");
        if (bad) throw bad.reason;
        saving.current = false;
        if (!on) return;
        post({ type: "saved", ok: true, n: done.length });
        cb.current.onDone?.(done);
      } catch (e: any) {
        // 편집기에 보정이 그대로 남아 있으니 다시 누르면 된다
        saving.current = false;
        if (!on) return;
        setState("open");
        post({ type: "saved", ok: false, message: `${e?.message ?? "올리지 못했어요."} 보정은 그대로 있으니 다시 눌러 주세요.` });
      }
    }
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== PHOTO_EDITOR || e.source !== frame.current?.contentWindow || e.data?.app !== "pixelforge" || e.data.job !== job) return;
      if (e.data.type === "ready") void give();
      if (e.data.type === "edited") edited.current = Number(e.data.n) || 0;
      if (e.data.type === "result") void take(e.data.items);
      if (e.data.type === "close" && !saving.current) cb.current.onClose(); // 확인은 편집기에서 이미 받았다
    };
    window.addEventListener("message", onMessage);
    const limit = setTimeout(() => { if (!sent) setErr("사진 편집기가 열리지 않아요. 인터넷 연결을 확인하고 다시 눌러 주세요."); }, 45_000);
    return () => { on = false; clearTimeout(limit); window.removeEventListener("message", onMessage); };
    // 열 때 넘긴 사진 그대로 한 번만 — 뒤에서 과제가 새로고침돼도 다시 보내지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job]);

  return createPortal(
    <div className="rt" role="dialog" aria-modal="true" aria-label="사진 보정">
      <iframe ref={frame} src={`${PHOTO_EDITOR}/?from=hub&job=${job}`} title="사진 편집기" />
      {(state !== "open" || err) && (
        <div className="rt-wait" role="status">
          <p>{err || msg}</p>
          {state !== "save" && <button className="btn btn-ghost" onClick={onClose}>닫기</button>}
        </div>
      )}
    </div>,
    document.body
  );
}
