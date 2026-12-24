"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BOT_URL, reopenFixes, TG_KIND, type TgKind } from "@/lib/tgHealthText";
import "./tgBroken.css";

/** 텔레그램이 끊긴 본인에게만 — 이유와 푸는 방법. 풀고 [다시 확인]을 누르면 사라진다 */
export default function TgBroken({ kind }: { kind: TgKind }) {
  const router = useRouter(), [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  const reopen = reopenFixes(kind);
  async function check() {
    setBusy(true); setMsg("");
    const r = await fetch("/api/me/telegram-check", { method: "POST" }).catch(() => null), d = await r?.json().catch(() => null);
    if (r?.ok && d?.state === "ok") router.refresh();
    else setMsg(d?.error ?? (d?.state === "broken" ? "아직 닿지 않아요. 봇 대화방을 열어 차단을 풀었는지 확인해 주세요." : "지금은 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요."));
    setBusy(false);
  }
  return (
    <div className="tgb" role="status">
      <b>텔레그램 알림이 안 가고 있어요</b>
      <p>{TG_KIND[kind].why.replace("했어요", "한 상태예요")}. {reopen ? "봇 대화방을 열어 아래쪽 차단 해제(또는 시작)를 누른 뒤 다시 확인해 주세요." : "설정에서 연동 코드를 받아 다시 연결해 주세요."}</p>
      <div>
        {reopen ? <a className="btn btn-primary btn-sm" href={BOT_URL} target="_blank" rel="noopener noreferrer">봇 대화방 열기</a> : <Link className="btn btn-primary btn-sm" href="/settings">다시 연결하기</Link>}
        {reopen && <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={check}>{busy ? "확인 중…" : "다시 확인"}</button>}
      </div>
      {msg && <p role="alert">{msg}</p>}
    </div>
  );
}
