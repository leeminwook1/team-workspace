"use client";

import Script from "next/script";
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

// 텔레그램 미니 앱(PC·웹)으로 열었을 때 — 작은 모바일 화면 대신 [웹사이트에서 보기]로 브라우저 새 창에 로그인된 채 연다.
// 미니 앱 입구(/tg)가 sessionStorage에 표시를 남긴다. 휴대폰 텔레그램에서는 보이지 않는다.
export const TG_MINI_KEY = "chq-tg-platform";
const PHONE = new Set(["ios", "android", "android_x"]);

export default function TgOpenWeb() {
  const [platform, setPlatform] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const pathname = usePathname();

  useEffect(() => {
    try { setPlatform(sessionStorage.getItem(TG_MINI_KEY)); } catch { /* 저장소 막힘 — 표시 안 함 */ }
  }, []);
  if (!platform || PHONE.has(platform)) return null;

  async function open() {
    setBusy(true); setErr("");
    try {
      const next = pathname + window.location.search;
      const r = await fetch("/api/tg/handoff", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ next }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.url) { setErr(d.error ?? "링크를 만들지 못했어요."); return; }
      const wa = window.Telegram?.WebApp;
      if (wa?.openLink) wa.openLink(d.url); else window.open(d.url, "_blank");
    } catch {
      setErr("네트워크 오류예요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" />
      <div className="tg-openweb">
        <span>텔레그램 안에서는 작은 화면으로 보여요</span>
        <button type="button" onClick={open} disabled={busy}>{busy ? "여는 중…" : "🖥 웹사이트에서 보기"}</button>
        {err && <em>{err}</em>}
      </div>
    </>
  );
}
