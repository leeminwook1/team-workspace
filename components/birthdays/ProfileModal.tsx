"use client";
import { useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import BirthFields, { toBirth, toValue } from "./BirthFields";
import type { Person } from "./people";

/** 과원 기본정보 적기 — 관리자 → 과원 정보, 생일관리에서 함께 쓴다 */
export default function ProfileModal({ person: p, onClose, onSaved }: { person: Person; onClose: () => void; onSaved: () => void }) {
  const [birth, setBirth] = useState(() => toValue(p.birth));
  const [f, setF] = useState({ mbti: p.mbti, personality: p.personality, likes: p.likes, dislikes: p.dislikes, memo: p.memo });
  const [quiet, setQuiet] = useState(p.quiet);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((v) => ({ ...v, [k]: e.target.value }));
  async function save() {
    setBusy(true); setErr("");
    try {
      const res = await fetch(`/api/birthdays/${p.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...f, birth: toBirth(birth), quiet }) });
      const d = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(d.error ?? "저장하지 못했어요."); return; }
      onSaved();
    } catch { setErr("네트워크 오류로 저장하지 못했어요."); } finally { setBusy(false); }
  }
  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{p.name} 님 기본정보</h2>
        <div className="field"><label htmlFor="pf-birth">생일</label><BirthFields id="pf-birth" value={birth} onChange={setBirth} /></div>
        <label className="bd-check"><input type="checkbox" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} />조용히 지나가고 싶어해요</label>
        <div className="field"><label htmlFor="pf-p">성격</label><textarea id="pf-p" rows={2} maxLength={300} placeholder="예: 차분하고 꼼꼼해요. 먼저 말 걸어 주면 좋아해요." value={f.personality} onChange={set("personality")} /></div>
        <div className="field"><label htmlFor="pf-m">MBTI</label><input id="pf-m" className="bd-mbti" maxLength={4} placeholder="ENFP" value={f.mbti} onChange={set("mbti")} /></div>
        <div className="field"><label htmlFor="pf-l">좋아하는 것</label><input id="pf-l" maxLength={300} placeholder="예: 필름 사진, 딸기 케이크, 고양이" value={f.likes} onChange={set("likes")} /></div>
        <div className="field"><label htmlFor="pf-d">피하는 것</label><input id="pf-d" maxLength={300} placeholder="예: 깜짝 파티, 커피" value={f.dislikes} onChange={set("dislikes")} /></div>
        {!p.me && <div className="field"><label htmlFor="pf-n">챙겨줄 때 참고할 점</label><textarea id="pf-n" rows={2} maxLength={500} value={f.memo} onChange={set("memo")} /></div>}
        <p className="bd-hint">부장단과 그 과 과장만 봐요. 주민번호·연락처·주소·건강·종교·가정사는 적지 말아 주세요.</p>
        {err && <p className="err-msg" role="alert">{err}</p>}
        <div className="modal-actions"><button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "저장 중…" : "저장"}</button></div>
      </div>
    </div>
  );
}
