"use client";

// 앱(홈 화면 설치) 지원 — 서비스 워커 등록 + 설치 안내
//  · 안드로이드·PC 크롬: 브라우저의 설치 창을 버튼으로 바로 띄움 (beforeinstallprompt)
//  · 아이폰 Safari: 설치 창이 없어 "공유 → 홈 화면에 추가" 안내
//  · 카카오톡·네이버 등 앱 안 브라우저: 설치 불가 → Safari/Chrome으로 열라고 안내
//  · 이미 앱으로 실행 중이면 아무것도 안 보임

import { useEffect, useState, useSyncExternalStore } from "react";

type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

// 설치 창 이벤트는 페이지 초기에 한 번만 오므로 모듈에서 받아 둔다
let deferred: BIPEvent | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e as BIPEvent; emit(); });
  window.addEventListener("appinstalled", () => { deferred = null; emit(); });
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

// prompt = 설치 창을 버튼으로 띄울 수 있음 / samsung·android·ios = 브라우저 메뉴로 직접 설치 / manual = PC 등
export type InstallEnv = "installed" | "prompt" | "ios" | "samsung" | "android" | "inapp" | "manual" | "unknown";

function detect(): InstallEnv {
  if (typeof window === "undefined") return "unknown";
  const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
  if (standalone) return "installed";
  const ua = navigator.userAgent;
  if (/KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\/|DaumApps|everytimeApp/i.test(ua)) return "inapp";
  if (deferred) return "prompt";
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  if (ios) return "ios";
  if (/SamsungBrowser/i.test(ua)) return "samsung"; // 갤럭시 기본 브라우저 — 메뉴가 아래쪽 ≡
  if (/Android/i.test(ua)) return "android"; // 안드로이드 Chrome 등 — 메뉴가 오른쪽 위 ⋮
  return "manual";
}

/** 현재 설치 환경 + 설치 창 띄우기 */
export function useInstall() {
  const ready = useSyncExternalStore(subscribe, () => !!deferred, () => false);
  const [env, setEnv] = useState<InstallEnv>("unknown");
  useEffect(() => { setEnv(detect()); }, [ready]);
  async function install() {
    if (!deferred) return false;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    deferred = null; emit();
    if (outcome === "accepted") setEnv("installed");
    return outcome === "accepted";
  }
  return { env, install };
}

/** 서비스 워커 등록 — 운영 빌드에서만 (개발 중엔 캐시가 화면 갱신을 방해) */
export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    const reg = () => navigator.serviceWorker.register("/sw.js").catch(() => {});
    if (document.readyState === "complete") reg();
    else { window.addEventListener("load", reg, { once: true }); return () => window.removeEventListener("load", reg); }
  }, []);
  return null;
}

/** 설치 안내 문구 — 설정 카드·하단 배너 공용 */
export function InstallSteps({ env }: { env: InstallEnv }) {
  if (env === "ios") return <>Safari 아래쪽 <b>공유 버튼(□↑)</b> → <b>홈 화면에 추가</b>를 누르세요.</>;
  if (env === "samsung") return <>아래쪽 <b>≡ 메뉴</b> → <b>현재 페이지 추가</b> → <b>홈 화면</b>을 누르세요. 주소창에 설치 아이콘이 보이면 그걸 눌러도 돼요.</>;
  if (env === "android") return <>Chrome 오른쪽 위 <b>⋮ 메뉴</b> → <b>앱 설치</b>(또는 <b>홈 화면에 추가</b>) → <b>설치</b>를 누르세요.</>;
  if (env === "inapp") return <>카카오톡 같은 앱 안에서는 설치할 수 없어요. <b>⋯ 메뉴 → 다른 브라우저로 열기</b>(아이폰은 Safari, 안드로이드는 Chrome)로 연 뒤 설치하세요.</>;
  if (env === "manual") return <>주소창 오른쪽의 <b>설치 아이콘</b>이나 브라우저 메뉴(<b>⋮</b>) → <b>앱 설치</b>를 누르세요.</>;
  return null;
}

const DISMISS_KEY = "chq-install-dismissed";
const DISMISS_DAYS = 14;

/** 모바일 하단 설치 배너 — 계정마다 한 번만 (보여 주면 바로 저장). 텔레그램·카톡 안 브라우저는 저장소가 자꾸 지워져서
 *  기기 저장(localStorage)만으로는 매번 다시 떴다 — 계정에도 저장한다. 설치 방법은 설정의 '앱으로 설치'에서 언제든 */
export function InstallBanner({ seen = false }: { seen?: boolean }) {
  const { env, install } = useInstall();
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    let dismissedAt = 0;
    try { dismissedAt = Number(localStorage.getItem(DISMISS_KEY) ?? 0); } catch {}
    const mobile = window.matchMedia("(max-width: 880px)").matches;
    setHidden(seen || !mobile || Date.now() - dismissedAt < DISMISS_DAYS * 86_400_000);
  }, [seen]);
  // 한 번 보여 주면 계정에 저장 — 다음 접속부터는 안 뜬다
  const shown = !hidden && env !== "installed" && env !== "unknown";
  useEffect(() => {
    if (!shown) return;
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch {}
    fetch("/api/me/guide", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seen: "install-banner" }) }).catch(() => {});
  }, [shown]);
  // manual = 설치 창을 띄울 수 없는 브라우저(삼성 인터넷 등) — 메뉴에서 설치하라고 안내
  if (hidden || env === "installed" || env === "unknown") return null;

  const close = () => {
    setHidden(true);
    try { localStorage.setItem(DISMISS_KEY, String(Date.now())); } catch {}
  };
  return (
    <div className="pwa-banner" role="dialog" aria-label="앱으로 설치">
      <img src="/icon-192.png" alt="" className="pwa-banner-icon" />
      <div className="pwa-banner-body">
        <b>HCH를 앱으로 설치하세요</b>
        <span>{env === "prompt" ? "홈 화면에서 바로 열리고 더 빨라요." : <InstallSteps env={env} />}</span>
      </div>
      {env === "prompt" && <button type="button" className="pwa-banner-btn" onClick={async () => { if (await install()) close(); }}>설치</button>}
      <button type="button" className="pwa-banner-x" aria-label="닫기" onClick={close}>✕</button>
    </div>
  );
}

/** 설정 화면 카드 — 언제든 다시 설치 방법을 볼 수 있게 */
export function InstallCard() {
  const { env, install } = useInstall();
  if (env === "unknown") return null;
  return (
    <div className="card pwa-card">
      <div className="pwa-card-head">
        <img src="/icon-192.png" alt="" className="pwa-banner-icon" />
        <div>
          <b>앱으로 설치</b>
          <span>홈 화면에 아이콘이 생기고, 주소창 없이 앱처럼 열려요.</span>
        </div>
      </div>
      {env === "installed" ? (
        <p className="pwa-card-ok">✅ 지금 앱으로 실행 중이에요.</p>
      ) : env === "prompt" ? (
        <button type="button" className="btn btn-primary" onClick={install}>앱 설치하기</button>
      ) : (
        <p className="pwa-card-steps"><InstallSteps env={env} /></p>
      )}
    </div>
  );
}
