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

type Account = { id: string; name: string; role: string };
type State = { kind: "loading" } | { kind: "choose"; accounts: Account[] } | { kind: "notLinked" } | { kind: "external"; name: string } | { kind: "error"; msg: string };

export default function TelegramEntry() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [ready, setReady] = useState(false);

  const [accountId, setAccountId] = useState<string | null>(null);
  const start = useCallback(async (chosen?: string) => {
    const wa = window.Telegram?.WebApp;
    if (!wa?.initData) { window.location.replace("/login"); return; } // 텔레그램 밖
    wa.ready();
    wa.expand(); // 화면 가득
    try { wa.setHeaderColor?.("#3182f6"); } catch {}
    const res = await fetch("/api/tg/webapp", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ initData: wa.initData, accountId: chosen ?? undefined }) });
    const d = await res.json().catch(() => ({}));
    // 이 텔레그램에 연동된 계정이 여럿 — 열 때마다 고른다 (내 계정 / 관리자 계정을 바꿔 가며 쓸 수 있게)
    if (res.ok && d.choose) { setState({ kind: "choose", accounts: d.choose }); return; }
    if (chosen) setAccountId(chosen);
    if (res.ok) {
      // 쿠키가 실제로 먹었는지 확인 — 텔레그램 PC·웹은 미니 앱을 iframe으로 띄워 쿠키가 막히기도 한다
      const s = await fetch("/api/auth/session", { credentials: "include", cache: "no-store" }).then((r) => r.json()).catch(() => null);
      if (s?.user) { window.location.replace("/home"); return; }
      setState({ kind: "external", name: d.name ?? "" });
      return;
    }
    if (d.linked === false) { setState({ kind: "notLinked" }); return; }
    setState({ kind: "error", msg: d.error ?? "열지 못했어요. 잠시 후 다시 시도해 주세요." });
  }, []);

  useEffect(() => { if (ready) start(); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // 브라우저 새 창으로 로그인된 채 열기 — 누를 때마다 새 1회용 링크(2분)를 받는다
  const openInBrowser = async () => {
    const wa = window.Telegram?.WebApp;
    const res = await fetch("/api/tg/webapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ initData: wa?.initData ?? "", accountId: accountId ?? undefined }) });
    const d = await res.json().catch(() => ({}));
    if (!d.handoff) { setState({ kind: "error", msg: d.error ?? "링크를 만들지 못했어요." }); return; }
    if (wa?.openLink) wa.openLink(d.handoff); else window.open(d.handoff, "_blank");
  };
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
          {state.kind === "choose" && (
            <>
              <img src="/chq-icon.svg" alt="" width={56} height={56} style={{ margin: "0 auto 12px", display: "block" }} />
              <h1>어느 계정으로 열까요?</h1>
              <p className="sub">이 텔레그램에 계정이 {state.accounts.length}개 연동돼 있어요.</p>
              <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                {state.accounts.map((a) => (
                  <button key={a.id} className="btn btn-line" style={{ justifyContent: "space-between", display: "flex" }}
                    onClick={() => { setState({ kind: "loading" }); start(a.id); }}>
                    <b>{a.name}</b><span style={{ color: "var(--ink-faint)", fontSize: 13 }}>{a.role}</span>
                  </button>
                ))}
              </div>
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
          {state.kind === "external" && (
            <>
              <img src="/chq-icon.svg" alt="" width={56} height={56} style={{ margin: "0 auto 12px", display: "block" }} />
              <h1>{state.name ? `${state.name} 님, ` : ""}브라우저에서 열어 주세요</h1>
              <p className="sub">
                이 텔레그램(PC·웹)에서는 앱 안에서 로그인을 유지할 수 없어요.
                <br />아래 버튼을 누르면 <b>로그인된 채로</b> 브라우저에서 열려요. 휴대폰 텔레그램에서는 바로 열려요.
              </p>
              <button className="btn btn-primary" onClick={openInBrowser}>브라우저에서 열기</button>
            </>
          )}
          {state.kind === "error" && (
            <>
              <div className="icon-badge wait"><Icon name="clock" size={30} strokeWidth={1.9} /></div>
              <h1>열지 못했어요</h1>
              <p className="sub">{state.msg}</p>
              <button className="btn btn-primary" onClick={() => { setState({ kind: "loading" }); start(accountId ?? undefined); }}>다시 시도</button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
