"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Dept = { id: string; name: string; color: string; partners: string[] };

/** 관리자 → 협력 과 (부장단·관리자) — 어느 과끼리든 협력 과로 묶고 풀기. 양쪽에 함께 저장되고 두 과 과장·부과장에게 알림 */
export default function BoardPartnerSettings({ depts: initial }: { depts: Dept[] }) {
  const router = useRouter();
  const [depts, setDepts] = useState<Dept[]>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const name = (id: string) => depts.find((d) => d.id === id)?.name ?? "";

  async function toggle(a: string, b: string) {
    const d = depts.find((x) => x.id === a);
    if (!d) return;
    const on = d.partners.includes(b);
    const next = on ? d.partners.filter((x) => x !== b) : [...d.partners, b];
    setBusy(true); setMsg(null);
    try {
      const res = await fetch(`/api/teams/${a}/work`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ partners: next }) });
      const r = await res.json().catch(() => ({} as any));
      if (!res.ok) { setMsg({ ok: false, text: r.error ?? "저장하지 못했어요." }); return; }
      const saved: string[] = r.partners ?? next;
      // 양쪽에 함께 저장되므로 상대 과 목록도 맞춘다
      setDepts((all) => all.map((x) => x.id === a ? { ...x, partners: saved }
        : { ...x, partners: saved.includes(x.id) ? Array.from(new Set([...x.partners, a])) : x.partners.filter((p) => p !== a) }));
      setMsg({ ok: true, text: on ? `${name(a)} ↔ ${name(b)} 협력 과를 풀었어요.` : `${name(a)} ↔ ${name(b)} 협력 과로 묶었어요. 두 과 과장·부과장에게 알림이 가요.` });
      router.refresh();
    } finally { setBusy(false); }
  }

  // 묶인 쌍 (한 번씩만)
  const pairs: [Dept, Dept][] = [];
  depts.forEach((a, i) => depts.slice(i + 1).forEach((b) => { if (a.partners.includes(b.id)) pairs.push([a, b]); }));

  return (
    <section className="card settings-card menu-settings">
      <h2 className="settings-h">과 협력 관계 <span className="menu-team">모든 과</span></h2>
      <p className="settings-desc">자주 같이 하는 과끼리 묶으면 일정 등록에서 <b>공동 일정</b>을 만들고, 두 과 사람을 담당자로 함께 배치하고,
        상대 과 장비를 바로 <b>대여 요청</b>할 수 있어요. 양쪽 과에 함께 적용되고, 각 과 과장도 관리자 → 협력 과에서 우리 과 것을 바꿀 수 있어요.</p>

      <div className="dws-block">
        <b className="dws-title">지금 묶인 과 {pairs.length ? `(${pairs.length})` : ""}</b>
        {pairs.length === 0 ? <p className="muted-note" style={{ padding: 0 }}>아직 묶인 과가 없어요.</p> : (
          <div className="tf-chips">
            {pairs.map(([a, b]) => (
              <button type="button" key={a.id + b.id} className="chip chip-btn sel" disabled={busy} onClick={() => toggle(a.id, b.id)} title="눌러서 풀기">
                <span className="dot" style={{ background: a.color }} />{a.name} 🤝 <span className="dot" style={{ background: b.color }} />{b.name} ✕
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="dws-block">
        <b className="dws-title">과별로 고르기</b>
        <div className="bps-rows">
          {depts.map((a) => (
            <div key={a.id} className="bps-row">
              <span className="bps-name"><span className="dot" style={{ background: a.color }} />{a.name}</span>
              <div className="tf-chips" role="group" aria-label={`${a.name} 협력 과`}>
                {depts.filter((b) => b.id !== a.id).map((b) => {
                  const on = a.partners.includes(b.id);
                  return (
                    <button type="button" key={b.id} aria-pressed={on} disabled={busy} className={`chip chip-btn${on ? " sel" : ""}`} onClick={() => toggle(a.id, b.id)}>
                      {on ? "🤝 " : ""}{b.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>
      {msg && <p className={msg.ok ? "ok-msg" : "err-msg"} style={{ marginTop: 10 }}>{msg.text}</p>}
    </section>
  );
}
