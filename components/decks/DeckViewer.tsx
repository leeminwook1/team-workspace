"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { STEP, type DeckHost, type DeckLive, type DeckPoint } from "@/lib/deckShared";
import type { Pages } from "./file";
import HostModal from "./HostModal";
import { useFrame } from "./useFrame";
import { useLive } from "./useLive";
import "./decks.css";

type Props = {
  title: string; onClose: () => void;
  html?: string; // HTML 자료의 주소
  pages?: Pages;
  live?: { id: string; me: string; tick?: number; first: DeckLive; host: DeckHost; canManage: boolean }; // 올린 자료일 때만
};
const WIDE = 1280; // 휴대폰에서 'PC 화면으로' 볼 때의 폭

/** 자료 보기 — 화면을 가득 채운다 */
export default function DeckViewer({ title, onClose, html, pages, live: L }: Props) {
  const root = useRef<HTMLDivElement>(null), stage = useRef<HTMLDivElement>(null), confirm = useConfirm();
  const inner = useRef<HTMLIFrameElement>(null);
  // pos — 서로 주고받는 자리. PDF는 쪽 번호, HTML은 장 × STEP + 펼친 단계
  const [pos, setPos] = useState(() => { const p = Math.max(0, L?.first?.page ?? 0); return pages ? Math.min(p, Math.max(0, pages.count - 1)) : p; });
  const frame = useFrame(inner, (p, byUser) => {
    if (byUser && followRef.current && Math.floor(p / STEP) !== Math.floor((liveRef.current?.page ?? 0) / STEP)) { setFollow(false); setNote("혼자 넘겨 보는 중이에요."); }
    setPos(p);
  });
  const { nav, jump } = frame;
  const count = pages?.count ?? nav?.n ?? 0, page = pages ? pos : Math.floor(pos / STEP), at = (p: number) => (pages ? p : Math.floor(p / STEP));
  const [shown, setShown] = useState<{ i: number; url: string } | null>(null);
  const [err, setErr] = useState("");
  const [again, setAgain] = useState(0);
  const [bars, setBars] = useState(true);
  const [follow, setFollow] = useState(true);
  const [big, setBig] = useState(false); // 전체 화면
  const [note, setNote] = useState("");
  const [pick, setPick] = useState(false); // 발표자 정하기 창
  const { live, presenting, host, turn, lost, gone, start, end, applyHost, aim, point } = useLive(L && (pages || nav) ? L.id : null, L?.first ?? null, L?.host ?? null, L?.me ?? "", pos, L?.tick);
  const following = !!live && follow, notMe = !!host && host.by !== L?.me;
  const followRef = useRef(following), liveRef = useRef(live); followRef.current = following; liveRef.current = live;

  // 쪽 그림 — 받는 동안 앞 쪽을 그대로 두고, 다음 쪽은 미리 받아 둔다
  useEffect(() => {
    if (!pages) return;
    let on = true;
    setErr("");
    pages.get(page).then(async (url) => { if (!on) return; setShown({ i: page, url }); for (const k of [page + 1, page + 2, page - 1]) if (on && k >= 0 && k < count) await pages.get(k).catch(() => {}); }, (e: Error) => on && setErr(e.message));
    return () => { on = false; };
  }, [pages, page, count, again]);

  const move = useCallback((p: number) => { setPos(p); if (!pages) jump(p); }, [pages, jump]);
  useEffect(() => { if (following && live && count) move(pages ? Math.min(live.page, count - 1) : live.page); }, [following, live, pages, count, move, nav?.key]);
  // 발표하던 사람이 새로고침하면 보여 주던 장부터 — 첫 장이 다른 사람에게 나가지 않게
  const posRef = useRef(pos), onRef = useRef(presenting); posRef.current = pos; onRef.current = presenting;
  if (html && presenting && !nav) frame.hold.current = true;
  useEffect(() => { if (nav?.key && onRef.current) jump(posRef.current); }, [nav?.key, jump]);
  // 보는 동안 발표자로 정해지면 보던 자리에서 이어서 시작한다
  useEffect(() => {
    if (!turn) return;
    if (turn.page !== null) move(turn.page);
    start(false, turn.page ?? undefined).then((r) => setNote(r.ok ? "발표자가 되었어요. 넘기면 다른 사람 화면도 따라와요." : r.error ?? ""));
  }, [turn]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (L && frame.none) setNote("쪽을 나누지 않은 HTML이라 각자 넘겨 봐요."); }, [frame.none]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!live) setFollow(true); }, [live]); // 다음 발표는 다시 따라간다
  useEffect(() => { if (lost) setNote(`${lost} 님이 발표를 이어받았어요.`); }, [lost]);
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(""), 4000); return () => clearTimeout(t); }, [note]);

  const go = useCallback((to: number) => {
    const k = Math.min(count - 1, Math.max(0, to));
    if (k === page) return;
    if (following) { setFollow(false); setNote("혼자 넘겨 보는 중이에요."); }
    setPos(k);
  }, [count, page, following]);
  const flip = (d: number) => (pages ? go(page + d) : frame.step(d));

  useEffect(() => {
    if (!pages && !nav) return;
    const key = (e: KeyboardEvent) => {
      if (document.querySelector(".modal-overlay") || (e.target as HTMLElement)?.tagName === "INPUT") return;
      const d = ["ArrowRight", "ArrowDown", "PageDown", " "].includes(e.key) ? 1 : ["ArrowLeft", "ArrowUp", "PageUp"].includes(e.key) ? -1 : 0;
      if (d) { e.preventDefault(); if (pages) go(page + d); else frame.step(d); } else if (!pages) return; else if (e.key === "Home") go(0); else if (e.key === "End") go(count - 1);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [pages, page, count, go, nav, frame]);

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
  // 가리키기 — 발표하는 사람이 꾹 누르고 있으면 과원 화면의 같은 자리에 점이 보인다 (쪽 그림이 있는 자료만)
  const [dot, setDot] = useState<DeckPoint>(null), [ratio, setRatio] = useState(0);
  const press = useRef(0), fade = useRef(0), aiming = useRef(false), last = useRef({ x: 0, y: 0 });
  const put = (p: DeckPoint) => { setDot(p); aim(p); };
  const spot = (x: number, y: number, clamp: boolean): DeckPoint => {
    const im = stage.current?.querySelector("img"); if (!im?.naturalWidth) return null;
    const r = im.getBoundingClientRect(), z = Math.min(r.width / im.naturalWidth, r.height / im.naturalHeight), w = im.naturalWidth * z, h = im.naturalHeight * z;
    const a = (x - r.left - (r.width - w) / 2) / w, b = (y - r.top - (r.height - h) / 2) / h;
    if (!clamp && (a < 0 || a > 1 || b < 0 || b > 1)) return null;
    return [a, b].map((n) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000) as [number, number];
  };
  const letGo = () => { window.clearTimeout(press.current); if (!aiming.current) return false; aiming.current = false; fade.current = window.setTimeout(() => put(null), 2000); return true; }; // 짧게 가리켜도 과원이 볼 수 있게 조금 남긴다
  const downAt = (e: React.PointerEvent) => {
    touches.current++;
    letGo();
    if (touches.current > 1) { down.current = null; return; }
    down.current = { x: e.clientX, y: e.clientY, id: e.pointerId }; last.current = { x: e.clientX, y: e.clientY };
    if (!presenting || zoomed()) return;
    const el = e.currentTarget, id = e.pointerId;
    press.current = window.setTimeout(() => {
      const p = down.current && spot(last.current.x, last.current.y, false);
      if (!p) return;
      window.clearTimeout(fade.current); aiming.current = true; put(p);
      try { el.setPointerCapture(id); } catch { /* 이미 뗐다 */ }
    }, 350);
  };
  const moveAt = (e: React.PointerEvent) => {
    last.current = { x: e.clientX, y: e.clientY };
    if (aiming.current) put(spot(e.clientX, e.clientY, true));
    else if (down.current && Math.hypot(e.clientX - down.current.x, e.clientY - down.current.y) > 10) window.clearTimeout(press.current);
  };
  useEffect(() => { window.clearTimeout(fade.current); setDot((d) => { if (d) aim(null); return null; }); }, [pos, presenting, aim]); // 쪽이 바뀌면 지운다
  useEffect(() => () => { window.clearTimeout(press.current); window.clearTimeout(fade.current); }, []);
  const up = (e: React.PointerEvent) => {
    touches.current = Math.max(0, touches.current - 1);
    if (letGo()) { down.current = null; return; }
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
    if (nav && !nav.sure && !(await frame.test())) { setNote("이 HTML은 허브에서 넘길 수 없어 각자 넘겨 봐요."); return; }
    let r = await start();
    if (!r.ok && r.name && await confirm({ title: "발표 넘겨받기", message: `지금 ${r.name} 님이 발표 중이에요. 넘겨받을까요?`, confirmText: "넘겨받기" })) r = await start(true);
    else if (!r.ok && r.name) return;
    setNote(r.ok ? "같이 보기를 시작했어요. 넘기면 다른 사람 화면도 따라와요." : r.error ?? "");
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
  const mark = presenting ? dot : following && live?.page === pos ? point : null, pw = Math.min(box.w, box.h * ratio); // 점은 쪽 그림 안의 자리로 받아 이 화면 크기에 맞춘다

  return (
    <div ref={root} className={`dk${bars ? "" : " bare"}`} role="dialog" aria-label={title}>
      <header className="dk-top">
        <button type="button" onClick={close} aria-label="닫기">✕</button>
        <b>{title}</b>
        {html && narrow && <button type="button" className="dk-word" aria-pressed={wide} onClick={() => setWide(!wide)}>{wide ? "휴대폰 맞춤" : "PC 화면으로"}</button>}
        <button type="button" className="dk-word" onClick={full}>{big ? "전체 화면 끝" : "전체 화면"}</button>
      </header>
      <div ref={stage} className="dk-stage">
        {html && <iframe ref={inner} title={title} src={html} sandbox="allow-scripts" allow="fullscreen" onLoad={(e) => e.currentTarget.focus()} style={k < 1 ? { width: WIDE, height: box.h / k, transform: `scale(${k})` } : undefined} />}
        {pages && (
          <div className="dk-page" style={near ? { touchAction: "auto" } : undefined} onPointerDown={downAt} onPointerMove={moveAt} onPointerUp={up} onPointerCancel={() => { touches.current = 0; down.current = null; letGo(); }} onContextMenu={(e) => e.preventDefault()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {shown && <img src={shown.url} alt={`${shown.i + 1}쪽`} draggable={false} onLoad={(e) => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} className={shown.i === page ? "" : "old"} />}
            {mark && ratio > 0 && shown?.i === page && <i className="dk-dot" style={{ left: (box.w - pw) / 2 + mark[0] * pw, top: (box.h - pw / ratio) / 2 + (mark[1] * pw) / ratio }} />}
            {!err && shown?.i !== page && <p className="dk-wait" role="status">{shown ? `${page + 1}쪽 받는 중…` : "자료 여는 중…"}</p>}
            {err && <div className="dk-wait"><p role="alert">{err}</p><button type="button" className="btn btn-primary btn-sm" onClick={() => setAgain(again + 1)}>다시 시도</button></div>}
          </div>
        )}
      </div>
      {!bars && <button type="button" className="dk-show" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : setBars(true))} aria-label="메뉴 보기">{big ? "✕" : "메뉴"}</button>}
      {(note || gone) && <p className="dk-note" role="status">{gone ? "이 자료는 지워졌어요." : note}</p>}
      {live && !follow && <button type="button" className="dk-follow" onClick={() => { setFollow(true); setNote(""); }}>{live.name} 님 화면 따라가기 ({at(live.page) + 1}쪽)</button>}
      {count > 0 && (
        <footer className="dk-bottom">
          {L && <p>
            <span className={presenting || following ? "on" : ""}>{presenting ? (pages ? "● 넘기면 같이 넘어가요 · 꾹 누르면 가리켜요" : "● 넘기면 다른 사람 화면도 넘어가요") : following ? `● ${live!.name} 님을 따라 보는 중` : host && !live ? (notMe ? `발표자 ${host.name} 님을 기다리는 중` : "내가 발표자예요 — 같이 보기를 눌러 시작") : ""}</span>
            {L.canManage && <button type="button" onClick={async () => { if (document.fullscreenElement) await document.exitFullscreen().catch(() => {}); setPick(true); }}>{host ? "발표자 바꾸기" : "발표자 정하기"}</button>}
          </p>}
          <div>
            <button type="button" className="dk-step" disabled={pos === 0} onClick={() => flip(-1)} aria-label="이전 쪽">‹</button>
            <span>{page + 1} / {count}</span>
            <button type="button" className="dk-step" disabled={!!pages && page >= count - 1} onClick={() => flip(1)} aria-label="다음 쪽">›</button>
            {L && !notMe && <button type="button" className={`dk-live${presenting ? " on" : live ? " take" : ""}`} onClick={present}>{presenting ? "같이 보기 끝" : live ? "넘겨받기" : "같이 보기"}</button>}
          </div>
        </footer>
      )}
      {pick && L && <HostModal id={L.id} me={L.me} host={host} onClose={() => setPick(false)} onDone={(h) => { setPick(false); setNote(h ? (h.by === L.me ? "" : `${h.name} 님을 발표자로 정했어요.`) : "이제 누구나 같이 보기를 시작할 수 있어요."); applyHost(h); }} />}
    </div>
  );
}
