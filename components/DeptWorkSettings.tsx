"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PIPELINE_STEPS, type StepKey } from "@/lib/pipeline";

/** 촬영 진행 단계 (과장 — 관리자 → 우리 과). 바로 저장, 과 사람 모두에게 적용 */
export default function DeptWorkSettings({ teamId, teamName, initialSteps }: { teamId: string; teamName: string; initialSteps: StepKey[] }) {
  const router = useRouter();
  const [steps, setSteps] = useState<StepKey[]>(initialSteps);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function toggleStep(k: StepKey) {
    const next = steps.includes(k) ? steps.filter((x) => x !== k) : [...steps, k];
    setBusy(true); setMsg(null);
    try {
      const res = await fetch(`/api/teams/${teamId}/work`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pipelineSteps: next }) });
      const d = await res.json().catch(() => ({} as any));
      if (!res.ok) { setMsg({ ok: false, text: d.error ?? "저장하지 못했어요." }); return; }
      if (d.pipelineSteps) setSteps(d.pipelineSteps);
      setMsg({ ok: true, text: "촬영 진행 단계를 바꿨어요. 이미 체크한 기록은 그대로 남아요." });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card settings-card menu-settings">
      <h2 className="settings-h">촬영 진행 단계 <span className="menu-team">{teamName}</span></h2>
      <div className="dws-block">
        <p className="settings-desc">우리 과가 촬영 뒤에 거치는 단계를 고르세요. 「촬영」과 「보고」는 항상 있어요. (예: 사진과 — 백업·셀렉·보정 / 영상과 — 백업·편집)</p>
        <div className="dws-steps">
          {PIPELINE_STEPS.map((s, i) => {
            const fixed = s.key === "shoot" || s.key === "report";
            const on = steps.includes(s.key as StepKey);
            return (
              <span key={s.key} className="dws-step-wrap">
                {i > 0 && on && <span className="dws-arrow" aria-hidden>→</span>}
                <button type="button" aria-pressed={on} disabled={busy || fixed}
                  className={`chip chip-btn${on ? " sel" : ""}${!on ? " dws-off" : ""}`}
                  title={fixed ? "항상 있는 단계" : on ? "빼기" : "넣기"}
                  onClick={() => toggleStep(s.key as StepKey)}>
                  {on ? "✓ " : "+ "}{s.label}
                </button>
              </span>
            );
          })}
        </div>
      </div>
      {msg && <p className={msg.ok ? "ok-msg" : "err-msg"} style={{ marginTop: 8 }}>{msg.text}</p>}
    </section>
  );
}
