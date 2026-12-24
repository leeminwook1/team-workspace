"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/** 잰 값이 필요한 화면 — 먼저 있는 것을 보여주고, 아직 안 잰 사진이 있으면 다 잴 때까지 이어서 부른다 */
export function useMeasured<T extends { left: number }>(url: string) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const load = useCallback(async () => {
    const me = ++turn.current, on = () => turn.current === me;
    const get = async (more: boolean): Promise<T> => {
      const r = await fetch(more ? `${url}${url.includes("?") ? "&" : "?"}measure=1` : url);
      const d = await r.json().catch(() => ({} as any));
      if (!r.ok) throw new Error(d.error ?? "불러오지 못했어요.");
      return d;
    };
    setErr(""); setData(null); setBusy(true);
    try {
      let d = await get(false);
      if (!on()) return;
      setData(d);
      while (d.left > 0) {
        const n = await get(true).catch(() => null); // 재는 도중 끊기면 있는 만큼만 보여준다
        if (!on()) return;
        if (!n) break;
        setData(n);
        if (n.left >= d.left) break;
        d = n;
      }
    } catch (e) { if (on()) setErr((e as Error).message); }
    finally { if (on()) setBusy(false); }
  }, [url]);
  useEffect(() => { void load(); return () => { turn.current++; }; }, [load]);
  return { data, err, busy, load };
}
