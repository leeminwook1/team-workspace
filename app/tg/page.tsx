"use client";

import Script from "next/script";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/icons";

// 텔레그램 미니 앱 입구 — 봇 대화방 ☰ 메뉴 버튼으로 열린다.
// 텔레그램이 넘겨준 initData로 자동 로그인(/api/tg/webapp)한 뒤 홈 대시보드로 이동.
// 텔레그램 밖(일반 브라우저)에서 열면 로그인 화면으로.

declare global {
  interface Window { Telegram?: { WebApp?: any } }
}

type State = { kind: "loading" } | { kind: "notLinked" } | { kind: "error"; msg: string };

export default function TelegramEntry() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [ready, setReady] = useState(false);

  const start = useCallback(async () => {
    const wa = window.Telegram?.WebApp;
    if (!wa?.initData) { window.location.replace("/login"); return; } // 텔레그램 밖
    wa.ready();
    wa.expand(); // 화면 가득
    try { wa.setHeaderColor?.("#3182f6"); } catch {}
    const res = await fetch("/api/tg/webapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ initData: wa.initData }) });
    const d = await res.json().catch(() => ({}));
    if (res.ok) { window.location.replace("/home"); return; }
    if (d.linked === false) { setState({ kind: "notLinked" }); return; }
    setState({ kind: "error", msg: d.error ?? "열지 못했어요. 잠시 후 다시 시도해 주세요." });
  }, []);

  useEffect(() => { if (ready) start(); }, [ready, start]);

  const openWeb = () => {
    const url = `${window.location.origin}/login`;
    const wa = window.Telegram?.WebApp;
    if (wa?.openLink) wa.openLink(url); else window.open(url, "_blank");
  };

  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" onReady={() => setReady(true)} onError={() => window.location.replace("/login")} />
      <div className="auth-wrap">
        <div className="card auth-card" style={{ textAlign: "center" }}>
          {state.kind === "loading" && (
            <>
              <img src="/chq-icon.svg" alt="" width={56} height={56} style={{ margin: "0 auto 12px", display: "block" }} />
              <h1>CHQ 여는 중…</h1>
              <p className="sub">텔레그램 계정으로 로그인하고 있어요.</p>
            </>
          )}
          {state.kind === "notLinked" && (
            <>
              <div className="icon-badge wait"><Icon name="bell" size={30} strokeWidth={1.9} /></div>
              <h1>텔레그램 연동이 필요해요</h1>
              <p className="sub">
                웹에서 로그인한 뒤 <b>내 계정 → 텔레그램 연동</b>에서 코드를 받아
                <br />이 봇에게 <b>/link 코드</b>를 보내 주세요. 그다음부터는 ☰ 버튼으로 바로 열려요.
              </p>
              <button className="btn btn-primary" onClick={openWeb}>웹에서 로그인하기</button>
            </>
          )}
          {state.kind === "error" && (
            <>
              <div className="icon-badge wait"><Icon name="clock" size={30} strokeWidth={1.9} /></div>
              <h1>열지 못했어요</h1>
              <p className="sub">{state.msg}</p>
              <button className="btn btn-primary" onClick={() => { setState({ kind: "loading" }); start(); }}>다시 시도</button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
