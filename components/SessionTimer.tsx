"use client";

import { useEffect, useState } from "react";
import { signOut, useSession } from "next-auth/react";

// 로그인 남은 시간 — 세션은 마지막 활동 후 2시간 (lib/auth.ts). 10분 남으면 강조 + [연장], 끝나면 로그인 화면으로.
// 세션 조회(화면 이동·창 다시 보기) 때마다 만료가 2시간 뒤로 밀린다.
export default function SessionTimer({ compact = false, warnOnly = false }: { compact?: boolean; warnOnly?: boolean }) {
  const { data, update } = useSession();
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const exp = data?.expires ? new Date(data.expires).getTime() : null;
  const left = exp ? exp - now : null;
  useEffect(() => {
    if (left !== null && left <= 0) signOut({ callbackUrl: "/login" });
  }, [left]);
  if (left === null || left <= 0) return null;

  const min = Math.min(120, Math.max(1, Math.floor(left / 60_000))); // 막 연장된 직후 2:00을 넘지 않게
  const label = min >= 60 ? `${Math.floor(min / 60)}시간 ${String(min % 60).padStart(2, "0")}분` : `${min}분`;
  const short = `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}`; // 모바일 — 1:59
  const warn = min <= 10;
  if (warnOnly && !warn) return null; // 모바일 상단 — 10분 남았을 때만 보인다 (평소엔 프로필 메뉴 안)
  return (
    <span className={`sess-timer${warn ? " warn" : ""}${compact ? " compact" : ""}`} title="로그인 유지 시간 — 2시간 동안 아무것도 안 하면 로그아웃돼요">
      <span aria-hidden>⏱</span>
      <span>{compact ? short : `로그인 ${label} 남음`}</span>
      {warn && (
        <button type="button" disabled={busy} onClick={async () => { setBusy(true); await update(); setNow(Date.now()); setBusy(false); }}>
          연장
        </button>
      )}
    </span>
  );
}
