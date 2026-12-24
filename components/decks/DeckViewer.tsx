"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import type { DeckLive } from "@/lib/deckShared";
import type { Pages } from "./file";
import { useLive } from "./useLive";
import "./decks.css";

type Props = {
  title: string; onClose: () => void;
  html?: string; // HTML 자료의 주소
  pages?: Pages;
  live?: { id: string; me: string; first: DeckLive }; // 올린 자료일 때만
};
const WIDE = 1280; // 휴대폰에서 'PC 화면으로' 볼 때의 폭

/** 자료 보기 — 화면을 가득 채운다 */
export default function DeckViewer({ title, onClose, html, pages, live: L }: Props) {
  const root = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), confirm = useConfirm();
  const count = pages?.count ?? 0;
  const [page, setPage] = useState(() => Math.min(Math.max(0, L?.first?.page ?? 0), Math.max(0, count - 1)));
  const [shown, setShown] = useState<{ i: number; url: string } | null>(null);
  const [err, setErr] = useState("");
  const [again, setAgain] = useState(0);
  const [bars, setBars] = useState(true);
  const [follow, setFollow] = useState(true);
  const [big, setBig] = useState(false); // 전체 화면
  const [note, setNote] = useState("");
  const { live, presenting, lost, gone, start, end } = useLive(L && pages ? L.id : null, L?.first ?? null, L?.me ?? "", page);
  const following = !!live && follow;

  // 쪽 그림 — 받는 동안 앞 쪽을 그대로 두고, 다음 쪽은 미리 받아 둔다
  useEffect(() => {
    if (!pages) return;
    let on = true;
    setErr("");
    pages.get(page).then(async (url) => { if (!on) return; setShown({ i: page, url }); for (const k of [page + 1, page + 2, page - 1]) if (on && k >= 0 && k < count) await pages.get(k).catch(() => {}); }, (e: Error) => on && setErr(e.message));
    return () => { on = false; };
  }, [pages, page, count, again]);

  useEffect(() => { if (following && live) setPage(Math.min(live.page, count - 1)); }, [following, live, count]);
  useEffect(() => { if (!live) setFollow(true); }, [live]); // 다음 발표는 다시 따라간다
  useEffect(() => { if (lost) setNote(`${lost} 님이 발표를 넘겨받았어요.`); }, [lost]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(""), 4000); return () => clearTimeout(t); }, [note]);

  const go = useCallback((to: number) => {
    const k = Math.min(count - 1, Math.max(0, to));
    if (k === page) return;
    if (following) { setFollow(false); setNote("혼자 넘겨 보는 중이에요."); }
    setPage(k);
  }, [count, page, following]);

  useEffect(() => {
    if (!pages) return;
    const key = (e: KeyboardEvent) => {
      if (document.querySelector(".modal-overlay") || (e.target as HTMLElement)?.tagName === "INPUT") return;
      const d = ["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key) ? 1 : ["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key) ? -1 : 0;
      if (d) { e.preventDefault(); go(page + d); } else if (e.key === "Home") go(0); else if (e.key === "End") go(count - 1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [pages, page, count, go]);

  // 뒤 화면이 같이 움직이지 않게 + 보는 동안 화면이 꺼지지 않게
  useEffect(() => {
    const o = document.body.style.overflow; document.body.style.overflow = "hidden";
    let lock: { release: () => Promise<void> } | null = null, on = true;
    const hold = async () => { if (document.hidden) return; try { const l = await (navigator as unknown as { wakeLock?: { request: (k: string) => Promise<typeof lock> } }).wakeLock?.request("screen"); if (on) lock = l ?? null; else l?.release(); } catch { /* 지원하지 않는 기기 */ } };
    hold(); document.addEventListener("visibilitychange", hold);
    return () => { on = false; document.body.style.overflow = o; document.removeEventListener("visibilitychange", hold); lock?.release().catch(() => {}); };
  }, []);

  useEffect(() => { const f = () => { const on = !!document.fullscreenElement; setBig(on); setBars(!on); }; document.addEventListener("fullscreenchange", f); return () => document.removeEventListener("fullscreenchange", f); }, []);
  const canFull = typeof document !== "undefined" && !!document.documentElement.requestFullscreen;
  const full = () => { if (document.fullscreenElement) document.exitFullscreen(); else if (canFull) root.current?.requestFullscreen().catch(() => setBars(false)); else setBars(false); };

  // 넘기기 — 옆으로 밀기, 양옆 누르기. 가운데를 누르면 메뉴를 숨기거나 보인다
  const down = useRef<{ x: number; y: number; id: number } | null>(null), touches = useRef(0);
  const zoomed = () => (window.visualViewport?.scale ?? 1) > 1.05;
  const [near, setNear] = useState(false); // 확대했을 때는 한 손가락으로 움직여 볼 수 있게
  useEffect(() => { const v = window.visualViewport, f = () => setNear(zoomed()); v?.addEventListener("resize", f); return () => v?.removeEventListener("resize", f); }, []);
  const up = (e: React.PointerEvent) => {
    touches.current = Math.max(0, touches.current - 1);
    const s = down.current; down.current = null;
    if (!s || s.id !== e.pointerId || zoomed()) return;
    const dx = e.clientX - s.x, dy = e.clientY - s.y;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) return go(page + (dx < 0 ? 1 : -1));
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const x = e.clientX / window.innerWidth;
    if (x < 0.28) go(page - 1); else if (x > 0.72) go(page + 1); else setBars((b) => !b);
  };

  async function present() {
    if (presenting) { await end(); setNote("같이 보기를 끝냈어요."); return; }
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    let r = await start();
    if (!r.ok && r.name && await confirm({ title: "발표 넘겨받기", message: `지금 ${r.name} 님이 발표 중이에요. 넘겨받을까요?`, confirmText: "넘겨받기" })) r = await start(true);
    else if (!r.ok && r.name) return;
    setNote(r.ok ? "같이 보기를 시작했어요. 넘기면 과원 화면도 따라와요." : r.error ?? "");
  }
  async function close() {
    if (presenting) await end();
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    onClose();
  }

  // HTML — PC용으로 만든 자료는 휴대폰에서 잘리므로 넓은 화면으로 그려 줄여 보여 준다
  const [box, setBox] = useState({ w: 0, h: 0 }), [wide, setWide] = useState(false), narrow = box.w > 0 && box.w < 900;
  useEffect(() => { const el = stage.current; if (!el) return; const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight })); ro.observe(el); return () => ro.disconnect(); }, []);
  const k = html && wide && narrow ? box.w / WIDE : 1;

  return (
    <div ref={root} className={`dk${bars ? "" : " bare"}`} role="dialog" aria-label={title}>
      <header className="dk-top">
        <button type="button" onClick={close} aria-label="닫기">✕</button>
        <b>{title}</b>
        {html && narrow && <button type="button" className="dk-word" aria-pressed={wide} onClick={() => setWide(!wide)}>{wide ? "휴대폰 맞춤" : "PC 화면으로"}</button>}
        <button type="button" className="dk-word" onClick={full}>{big ? "전체 화면 끝" : "전체 화면"}</button>
      </header>
      <div ref={stage} className="dk-stage">
        {html && <iframe title={title} src={html} sandbox="allow-scripts" allow="fullscreen" onLoad={(e) => e.currentTarget.focus()} style={k < 1 ? { width: WIDE, height: box.h / k, transform: `scale(${k})` } : undefined} />}
        {pages && (
          <div className="dk-page" style={near ? { touchAction: "auto" } : undefined} onPointerDown={(e) => { touches.current++; down.current = touches.current === 1 ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null; }} onPointerUp={up} onPointerCancel={() => { touches.current = 0; down.current = null; }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {shown && <img src={shown.url} alt={`${shown.i + 1}쪽`} draggable={false} className={shown.i === page ? "" : "old"} />}
            {!err && shown?.i !== page && <p className="dk-wait" role="status">{shown ? `${page + 1}쪽 받는 중…` : "자료 여는 중…"}</p>}
            {err && <div className="dk-wait"><p role="alert">{err}</p><button type="button" className="btn btn-primary btn-sm" onClick={() => setAgain(again + 1)}>다시 시도</button></div>}
          </div>
        )}
      </div>
      {!bars && <button type="button" className="dk-show" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : setBars(true))} aria-label="메뉴 보기">{big ? "✕" : "메뉴"}</button>}
      {(note || gone) && <p className="dk-note" role="status">{gone ? "이 자료는 지워졌어요." : note}</p>}
      {live && !follow && <button type="button" className="dk-follow" onClick={() => setFollow(true)}>{live.name} 님 화면 따라가기 ({live.page + 1}쪽)</button>}
      {pages && (
        <footer className="dk-bottom">
          {L && <p className={presenting ? "on" : ""}>{presenting ? "● 같이 보는 중 — 넘기면 과원 화면도 넘어가요" : following ? `● ${live!.name} 님을 따라 보는 중` : "\u00a0"}</p>}
          <div>
            <button type="button" className="dk-step" disabled={page === 0} onClick={() => go(page - 1)} aria-label="이전 쪽">‹</button>
            <span>{page + 1} / {count}</span>
            <button type="button" className="dk-step" disabled={page >= count - 1} onClick={() => go(page + 1)} aria-label="다음 쪽">›</button>
            {L && <button type="button" className={`dk-live${presenting ? " on" : live ? " take" : ""}`} onClick={present}>{presenting ? "같이 보기 끝" : live ? "넘겨받기" : "같이 보기"}</button>}
          </div>
        </footer>
      )}
    </div>
  );
}
