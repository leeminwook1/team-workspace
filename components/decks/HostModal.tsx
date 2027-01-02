"use client";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ModalClose } from "@/components/ModalClose";
import type { DeckHost } from "@/lib/deckShared";

/** 발표자 정하기 — 올린 사람·과장 */
export default function HostModal({ id, me, host, onClose, onDone }: { id: string; me: string; host: DeckHost; onClose: () => void; onDone: (h: DeckHost) => void }) {
  const [people, setPeople] = useState<{ id: string; name: string; team?: string }[] | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch(`/api/decks/${id}/people`, { cache: "no-store" }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setPeople(d.people); }).catch((e) => setErr(e?.message || "불러오지 못했어요. 닫고 다시 열어 주세요."));
  }, [id]);
  async function pick(userId: string | null) {
    setBusy(true); setErr("");
    const r = await fetch(`/api/decks/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "host", userId }) }).catch(() => null), d = await r?.json().catch(() => null);
    setBusy(false);
    if (r?.ok) onDone(d.host); else setErr(d?.error ?? "연결을 확인하고 다시 해 주세요.");
  }
  const row = (key: string | null, name: string, sub?: string) => {
    const on = (host?.by ?? null) === key;
    return <li key={key ?? "all"}><button type="button" aria-pressed={on} disabled={busy} onClick={() => pick(key)}><span>{name}{sub && <small>{sub}</small>}</span>{on && <b>✓</b>}</button></li>;
  };
  return createPortal(
    <div className="modal-overlay">
      <div className="modal" role="dialog" aria-modal="true" aria-label="발표자 정하기">
        <ModalClose onClose={onClose} />
        <h2>발표자 정하기</h2>
        <p className="dk-hint">정한 사람이 넘기면 보고 있는 사람들 화면이 같이 넘어가요. 다른 사람은 넘겨받을 수 없어요.</p>
        {err && <p className="err-msg" role="alert">{err}</p>}
        {!people && !err && <p className="muted-note">불러오는 중…</p>}
        {people && <ul className="dk-people">{row(null, "정하지 않음", "누구나 같이 보기를 시작할 수 있어요")}{people.map((p) => row(p.id, p.id === me ? `${p.name} (나)` : p.name, p.team))}</ul>}
      </div>
    </div>, document.body);
}
