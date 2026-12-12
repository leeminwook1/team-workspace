"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PIPELINE_STEPS, type StepKey } from "@/lib/pipeline";

type DeptOpt = { id: string; name: string; color: string };

/**
 * 우리 과 협업 (과장) — 협력 과·촬영 진행 단계 (바로 저장, 과 사람 모두에게 적용)
 * show: partners = 관리자 → 협력 과 탭 / steps = 내 계정 (촬영 진행 단계만)
 */
export default function DeptWorkSettings({
  teamId, teamName, others, initialPartners, hasPipeline, initialSteps, show = "all",
}: {
  teamId: string; teamName: string; others: DeptOpt[]; initialPartners: string[]; hasPipeline: boolean; initialSteps: StepKey[];
  show?: "all" | "partners" | "steps";
}) {
  const router = useRouter();
  const [partners, setPartners] = useState<string[]>(initialPartners);
  const [steps, setSteps] = useState<StepKey[]>(initialSteps);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(body: { partners?: string[]; pipelineSteps?: StepKey[] }, okText: string) {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch(`/api/teams/${teamId}/work`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({} as any));
      if (!res.ok) { setMsg({ ok: false, text: d.error ?? "저장하지 못했어요." }); return false; }
      if (d.partners) setPartners(d.partners);
      if (d.pipelineSteps) setSteps(d.pipelineSteps);
      setMsg({ ok: true, text: okText });
      router.refresh();
      return true;
    } finally {
      setBusy(false);
    }
  }

  const togglePartner = (id: string) => {
    const on = partners.includes(id);
    const next = on ? partners.filter((x) => x !== id) : [...partners, id];
    const name = others.find((o) => o.id === id)?.name ?? "";
    save({ partners: next }, on ? `${name}과 협력 과를 풀었어요.` : `${name}과 협력 과로 묶었어요. ${name} 과장·부과장에게 알림이 가요.`);
  };
  const toggleStep = (k: StepKey) => {
    const next = steps.includes(k) ? steps.filter((x) => x !== k) : [...steps, k];
    save({ pipelineSteps: next }, "촬영 진행 단계를 바꿨어요. 이미 체크한 기록은 그대로 남아요.");
  };

  return (
    <section className="card settings-card menu-settings">
      <h2 className="settings-h">{show === "steps" ? "촬영 진행 단계" : show === "partners" ? "협력 과" : "우리 과 협업"} <span className="menu-team">{teamName}</span></h2>

      {show !== "steps" && <div className="dws-block">
        {show !== "partners" && <b className="dws-title">협력 과</b>}
        <p className="settings-desc">행사 촬영처럼 자주 같이 하는 과를 고르세요. 일정 등록에서 「○○과와 같이」로 <b>공동 일정</b>을 만들고, 두 과 사람을 담당자로 함께 배치하고,
          상대 과 장비를 일정 화면에서 바로 <b>대여 요청</b>(그 과 과장 승인)할 수 있어요. 상대 과에도 함께 적용돼요.</p>
        {others.length === 0 ? <p className="muted-note" style={{ padding: 0 }}>다른 과가 없어요.</p> : (
          <div className="tf-chips" role="group" aria-label="협력 과">
            {others.map((o) => {
              const on = partners.includes(o.id);
              return (
                <button type="button" key={o.id} aria-pressed={on} disabled={busy} className={`chip chip-btn${on ? " sel" : ""}`} onClick={() => togglePartner(o.id)}>
                  <span className="dot" style={{ background: o.color }} />{on ? "🤝 " : ""}{o.name}
                </button>
              );
            })}
          </div>
        )}
      </div>}

      {hasPipeline && show !== "partners" && (
        <div className="dws-block">
          {show !== "steps" && <b className="dws-title">촬영 진행 단계</b>}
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
      )}
      {msg && <p className={msg.ok ? "ok-msg" : "err-msg"} style={{ marginTop: 8 }}>{msg.text}</p>}
    </section>
  );
}
