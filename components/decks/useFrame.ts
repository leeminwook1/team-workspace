"use client";
import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { MAX_HTML, STEP } from "@/lib/deckShared";

export type Nav = { n: number; sure: boolean; key: number }; // key — 창이 새로 열릴 때마다 바뀐다
/**
 * 올린 HTML과 이야기하기 (안쪽 스크립트는 lib/deckFrame.ts).
 * 안의 코드는 믿을 수 없다 — 우리 창에서 온 것인지, 숫자가 범위 안인지 확인하고 쪽 번호로만 쓴다.
 */
export function useFrame(frame: RefObject<HTMLIFrameElement>, onPos: (pos: number, byUser: boolean) => void) {
  const [nav, setNav] = useState<Nav | null>(null), [none, setNone] = useState(false);
  const cb = useRef(onPos); cb.current = onPos;
  const hold = useRef(false), tested = useRef<((ok: boolean) => void) | null>(null);
  const send = useCallback((m: object) => frame.current?.contentWindow?.postMessage(m, "*"), [frame]); // 격리된 창은 주소가 없어 "*" — 숫자만 보낸다
  useEffect(() => {
    const hear = (e: MessageEvent) => {
      const m = e.data;
      if (!frame.current || e.source !== frame.current.contentWindow || !m || typeof m.hubDeck !== "string") return;
      if (m.hubDeck === "none") return setNone(true);
      const { n, i, s } = m;
      if (![n, i, s].every(Number.isInteger) || n < 2 || n > MAX_HTML || i < 0 || i >= n || s < 0) return;
      const pos = i * STEP + Math.min(STEP - 1, s);
      if (m.hubDeck === "on") { setNone(false); setNav((o) => ({ n, sure: m.sure === true, key: (o?.key ?? 0) + 1 })); if (!hold.current) cb.current(pos, false); }
      if (m.hubDeck === "test") { tested.current?.(m.ok === true); tested.current = null; cb.current(pos, false); }
      if (m.hubDeck === "done") { hold.current = false; cb.current(pos, false); }
      if (m.hubDeck === "at") {
        setNav((o) => (o && o.n !== n ? { ...o, n } : o));
        if (m.user === true) hold.current = false;
        if (!hold.current) cb.current(pos, m.user === true);
      }
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [frame]);
  /** 그 쪽까지 넘기기 — 다 갈 때까지 중간 쪽은 알리지 않는다 */
  const jump = useCallback((pos: number) => { hold.current = true; send({ hubDeck: "to", i: Math.floor(pos / STEP), s: pos % STEP }); }, [send]);
  const step = useCallback((d: number) => { hold.current = false; send({ hubDeck: "go", d }); }, [send]);
  /** 허브가 넘길 수 있는 자료인지 — 한 쪽 넘겼다 돌아와 본다 */
  const test = useCallback(() => new Promise<boolean>((ok) => { tested.current = ok; send({ hubDeck: "test" }); setTimeout(() => { if (tested.current === ok) { tested.current = null; ok(false); } }, 9000); }), [send]);
  return { nav, none, jump, step, test, hold };
}
