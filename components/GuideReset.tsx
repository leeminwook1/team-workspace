"use client";

import { useState } from "react";

/** 도움말 — 화면별 첫 방문 안내·홈 시작하기를 처음부터 다시 (lib/guides.ts) */
export default function GuideReset() {
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={async () => {
      setBusy(true);
      await fetch("/api/me/guide", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reset: true }) }).catch(() => {});
      window.location.href = "/home";
    }}>
      {busy ? "여는 중…" : "🧭 화면 안내 처음부터 다시 보기"}
    </button>
  );
}
