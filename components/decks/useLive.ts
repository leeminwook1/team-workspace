"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DeckLive } from "@/lib/deckShared";

/** 같이 보기 — 발표자는 쪽 번호를 보내고, 보는 사람은 1.5초마다 확인한다 (화면이 꺼져 있으면 쉰다) */
export function useLive(id: string | null, first: DeckLive, me: string, page: number) {
  const [live, setLive] = useState<DeckLive>(first);
  const [presenting, setPresenting] = useState(!!first && first.by === me);
  const [lost, setLost] = useState(""); // 다른 사람이 넘겨받음
  const [gone, setGone] = useState(false);
  const on = useRef(presenting), want = useRef(page), busy = useRef(false), sent = useRef(-1);
  on.current = presenting; want.current = page;

  const post = useCallback(async (body: object) => {
    const r = await fetch(`/api/decks/${id}/live`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    return { status: r?.status ?? 0, d: await r?.json().catch(() => null) };
  }, [id]);

  // 빨리 넘겨도 순서가 뒤바뀌지 않게 한 번에 하나씩, 끝나면 마지막 쪽을 보낸다
  const push = useCallback(async () => {
    if (busy.current || !on.current) return;
    busy.current = true;
    try {
      do {
        const p = want.current, { status, d } = await post({ page: p });
        if (status === 200) sent.current = p;
        else {
          if (status === 409) { setPresenting(false); setLive(d.live); setLost(d.live?.name ?? ""); }
          if (status === 404) { setPresenting(false); setGone(true); }
          break; // 연결이 끊긴 것이면 다음 신호 때 다시
        }
      } while (on.current && sent.current !== want.current);
    } finally { busy.current = false; }
  }, [post]);
  useEffect(() => { if (presenting && sent.current !== page) push(); }, [presenting, page, push]);
  useEffect(() => {
    if (!presenting) return;
    const t = setInterval(push, 15_000), wake = () => { if (!document.hidden) push(); };
    document.addEventListener("visibilitychange", wake);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", wake); };
  }, [presenting, push]);

  // 보는 사람
  const active = !!live;
  useEffect(() => {
    if (!id || presenting || gone) return;
    let stop = false, t = 0;
    const ask = async () => {
      window.clearTimeout(t);
      if (!document.hidden) {
        const r = await fetch(`/api/decks/${id}/live`, { cache: "no-store" }).catch(() => null);
        if (stop) return;
        if (r?.status === 404) { setGone(true); return; }
        if (r?.ok) {
          const l: DeckLive = (await r.json()).live;
          if (stop) return;
          setLive((o) => (o?.by === l?.by && o?.page === l?.page ? o : l));
        }
      }
      if (!stop) t = window.setTimeout(ask, active ? 1500 : 5000);
    };
    t = window.setTimeout(ask, active ? 1500 : 3000);
    const wake = () => { if (!document.hidden) ask(); };
    document.addEventListener("visibilitychange", wake);
    return () => { stop = true; window.clearTimeout(t); document.removeEventListener("visibilitychange", wake); };
  }, [id, presenting, gone, active]);

  /** 발표 시작 — 다른 사람이 발표 중이면 그 이름 */
  const start = useCallback(async (take = false): Promise<{ ok: boolean; name?: string; error?: string }> => {
    const { status, d } = await post({ page: want.current, take });
    if (status === 200) { sent.current = d.live.page; setLost(""); setLive(d.live); setPresenting(true); return { ok: true }; }
    return { ok: false, name: status === 409 ? d.live?.name : undefined, error: d?.error ?? "연결을 확인하고 다시 눌러 주세요." };
  }, [post]);
  const end = useCallback(async () => { on.current = false; setPresenting(false); setLive(null); await post({ stop: true }); }, [post]);

  return { live: presenting ? null : live, presenting, lost, gone, start, end };
}
