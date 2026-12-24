"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DeckHost, DeckLive, DeckPoint } from "@/lib/deckShared";

const rest = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/** 같이 보기 — 발표자는 쪽 번호를 보내고, 보는 사람은 tick(0.7~1.5초, livePace)마다 확인한다 (화면이 꺼져 있으면 쉰다) */
export function useLive(id: string | null, first: DeckLive, firstHost: DeckHost, me: string, page: number, tick = 1500) {
  const [live, setLive] = useState<DeckLive>(first);
  const [presenting, setPresenting] = useState(!!first && first.by === me);
  const [host, setHost] = useState<DeckHost>(firstHost); // 정해 둔 발표자
  const [turn, setTurn] = useState<{ page: number | null } | null>(null); // 보는 동안 내가 발표자로 정해졌다 — 이어서 보여 줄 쪽
  const [lost, setLost] = useState(""); // 다른 사람이 넘겨받음
  const [gone, setGone] = useState(false);
  const [point, setPoint] = useState<DeckPoint>(null); // 발표자가 가리키는 곳 — live에 넣으면 점이 움직일 때마다 쪽도 다시 맞추게 되어 따로 둔다
  const spot = useRef<DeckPoint>(null), told = useRef<DeckPoint>(null);
  const on = useRef(presenting), want = useRef(page), busy = useRef(false), sent = useRef(-1), now = useRef(live), who = useRef(host);
  on.current = presenting; want.current = page; now.current = live;

  const applyHost = useCallback((h: DeckHost) => {
    const was = who.current;
    if (was?.at === h?.at) return;
    who.current = h; setHost(h);
    if (!h) return;
    if (h.by !== me) { if (on.current) { on.current = false; setPresenting(false); setLive(null); setLost(h.name); } }
    else if (!on.current) setTurn({ page: now.current?.page ?? null });
  }, [me]);

  const post = useCallback(async (body: object) => {
    const r = await fetch(`/api/decks/${id}/live`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    return { status: r?.status ?? 0, d: await r?.json().catch(() => null) };
  }, [id]);

  // 빨리 넘겨도 순서가 뒤바뀌지 않게 한 번에 하나씩, 끝나면 마지막 쪽을 보낸다
  const push = useCallback(async () => {
    if (!id || busy.current || !on.current) return;
    busy.current = true;
    try {
      do {
        const p = want.current, s = spot.current, { status, d } = await post({ page: p, point: s });
        if (status === 200) { sent.current = p; told.current = s; if (d.host?.by === me) { who.current = d.host; setHost(d.host); } }
        else {
          if (status === 409 && on.current) { on.current = false; setPresenting(false); setLive(d.live); setLost(d.host?.name ?? d.live?.name ?? ""); who.current = d.host; setHost(d.host); }
          if (status === 404) { setPresenting(false); setGone(true); }
          break; // 연결이 끊긴 것이면 다음 신호 때 다시
        }
        await rest(250); // 올린 HTML이 쪽을 마구 바꿔도 요청이 몰리지 않게
      } while (on.current && (sent.current !== want.current || told.current !== spot.current));
    } finally { busy.current = false; }
  }, [id, me, post]);
  useEffect(() => { if (presenting && sent.current !== page) push(); }, [presenting, page, push]);
  useEffect(() => {
    if (!presenting) return;
    const t = setInterval(push, 5_000), wake = () => { if (!document.hidden) push(); };
    document.addEventListener("visibilitychange", wake);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", wake); };
  }, [presenting, push]);

  /** 가리키기 — null이면 지운다 */
  const aim = useCallback((p: DeckPoint) => { spot.current = p; push(); }, [push]);

  // 보는 사람
  const pace = live && point ? 700 : live ? tick : host ? 2500 : 5000;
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
          const d: { live: DeckLive; host: DeckHost; point: DeckPoint } = await r.json(), l = d.live;
          if (stop) return;
          applyHost(d.host); // 끊기기 전 쪽을 알아야 하므로 live보다 먼저
          setPoint((o) => (o?.[0] === d.point?.[0] && o?.[1] === d.point?.[1] ? o : d.point));
          setLive((o) => (o?.by === l?.by && o?.page === l?.page ? o : l));
        }
      }
      if (!stop) t = window.setTimeout(ask, pace);
    };
    t = window.setTimeout(ask, Math.min(pace, 3000));
    const wake = () => { if (!document.hidden) ask(); };
    document.addEventListener("visibilitychange", wake);
    return () => { stop = true; window.clearTimeout(t); document.removeEventListener("visibilitychange", wake); };
  }, [id, presenting, gone, pace, applyHost]);

  /** 발표 시작 — 다른 사람이 발표 중이면 그 이름 */
  const start = useCallback(async (take = false, at?: number): Promise<{ ok: boolean; name?: string; error?: string }> => {
    const { status, d } = await post({ page: at ?? want.current, take });
    if (status === 200) { sent.current = d.live.page; on.current = true; setLost(""); setLive(d.live); setPresenting(true); return { ok: true }; }
    if (status === 409 && d.host && d.host.by !== me) { who.current = d.host; setHost(d.host); return { ok: false, error: d.error }; }
    return { ok: false, name: status === 409 ? d.live?.name : undefined, error: d?.error ?? "연결을 확인하고 다시 눌러 주세요." };
  }, [post, me]);
  const end = useCallback(async () => { on.current = false; setPresenting(false); setLive(null); await post({ stop: true }); }, [post]);

  return { live: presenting ? null : live, presenting, host, turn, lost, gone, start, end, applyHost, aim, point: presenting ? null : point };
}
