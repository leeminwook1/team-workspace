"use client";
import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import type { DeckItem } from "@/lib/deckShared";
import "./taskDecks.css";

/** 일정 창의 발표 자료 — 우리 과 자료와, 부장단이 과장들과 같이 보게 올린 자료만 보인다. 회의·모임이 아니면 붙은 자료가 있을 때만 */
export default function TaskDecks({ taskId, teamIds, meeting, audience }: { audience: string; taskId: string; teamIds: string[]; meeting: boolean }) {
  const me = useSession().data?.user as { teamId?: string | null; role?: string } | undefined;
  const ours = !!me && (me.role === "admin" || (!!me.teamId && teamIds.includes(String(me.teamId))));
  const lead = me?.role === "leader" || me?.role === "vice_leader"; // 과장단 모임 — 과장은 붙이기도, 부과장은 보기만
  const can = ours || (me?.role === "leader" && !!audience);
  const [decks, setDecks] = useState<DeckItem[] | null>(null), [pick, setPick] = useState<DeckItem[] | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (!ours && !lead) return;
    const r = await fetch(`/api/decks?task=${taskId}`, { cache: "no-store" }).catch(() => null);
    if (r?.ok) setDecks((await r.json()).decks);
  }, [ours, lead, taskId]);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["deck"]);
  if (!decks || (!(can && (meeting || !!audience)) && !decks.length)) return null;

  async function open() {
    if (pick) { setPick(null); return; }
    setErr("");
    const r = await fetch("/api/decks", { cache: "no-store" }).catch(() => null);
    if (!r?.ok) { setErr("자료를 불러오지 못했어요. 다시 눌러 주세요."); return; }
    setPick(((await r.json()).decks as DeckItem[]).filter((d) => d.canManage && d.task?.id !== taskId && (teamIds.includes(d.teamId) || (!!audience && d.scope !== "team"))));
  }
  async function set(d: DeckItem, on: boolean) {
    setBusy(true); setErr("");
    const r = await fetch(`/api/decks/${d.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "task", taskId: on ? taskId : null }) }).catch(() => null);
    if (!r?.ok) setErr((await r?.json().catch(() => null))?.error ?? "연결을 확인하고 다시 해 주세요.");
    else setPick(null);
    setBusy(false); load();
  }
  return (
    <div className="tdk">
      <div className="detail-section-label">발표 자료</div>
      {decks.map((d) => (
        <div key={d.id} className="tdk-row">
          <a href={`/decks/${d.id}`}><b>{d.title}</b><small>{d.by}{d.kind === "pages" ? ` · ${d.pages.length}쪽` : ""}{d.live ? " · 지금 같이 보는 중" : ""}</small></a>
          {d.canManage && <button type="button" disabled={busy} onClick={() => set(d, false)} aria-label={`${d.title} 일정에서 떼기`}>떼기</button>}
        </div>
      ))}
      {can && <div className="tdk-acts">
        <a className="btn btn-line btn-sm" href={`/decks?task=${taskId}${audience ? `&share=${audience}` : ""}`}>새로 올리기</a>
        <button type="button" className="btn btn-line btn-sm" aria-expanded={!!pick} onClick={open}>올린 자료 붙이기</button>
      </div>}
      {pick && (pick.length ? (
        <ul className="tdk-pick">{pick.map((d) => <li key={d.id}><button type="button" disabled={busy} onClick={() => set(d, true)}><b>{d.title}</b><small>{d.by}{d.task ? ` · 지금은 ‘${d.task.title}’에 붙어 있어요` : ""}</small></button></li>)}</ul>
      ) : <p className="muted-note">붙일 수 있는 자료가 없어요. {ours ? "내가 올린 자료만 붙일 수 있어요(과장은 모두)." : "과장단이 같이 보는 자료만 붙일 수 있어요."}</p>)}
      {err && <p className="err-msg" role="alert">{err}</p>}
    </div>
  );
}
