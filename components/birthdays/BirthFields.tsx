"use client";
import "./birthday.css";

import { useState } from "react";

export type BirthValue = { month: string; day: string; year: string; lunar: boolean };
type Saved = { month: number; day: number; year?: number | null; lunar?: boolean } | null;
export const toValue = (b: Saved): BirthValue => ({ month: b ? String(b.month) : "", day: b ? String(b.day) : "", year: b?.year ? String(b.year) : "", lunar: !!b?.lunar });
/** 비어 있으면 null (생일 지우기) */
export const toBirth = (v: BirthValue) => (v.month || v.day ? { month: Number(v.month), day: Number(v.day), year: v.year ? Number(v.year) : null, lunar: v.lunar } : null);

export default function BirthFields({ value: v, onChange, id }: { value: BirthValue; onChange: (v: BirthValue) => void; id: string }) {
  const nums = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));
  return (
    <div className="bd-birth">
      <select aria-label="월" id={id} value={v.month} onChange={(e) => onChange({ ...v, month: e.target.value })}><option value="">월</option>{nums(12).map((n) => <option key={n} value={n}>{n}월</option>)}</select>
      <select aria-label="일" value={v.day} onChange={(e) => onChange({ ...v, day: e.target.value })}><option value="">일</option>{nums(v.lunar ? 30 : 31).map((n) => <option key={n} value={n}>{n}일</option>)}</select>
      <input aria-label="태어난 해 (선택)" inputMode="numeric" placeholder="태어난 해 (선택)" maxLength={4} value={v.year} onChange={(e) => onChange({ ...v, year: e.target.value.replace(/\D/g, "") })} />
      <div className="seg" role="group" aria-label="양력·음력">
        <button type="button" className={v.lunar ? "" : "on"} aria-pressed={!v.lunar} onClick={() => onChange({ ...v, lunar: false })}>양력</button>
        <button type="button" className={v.lunar ? "on" : ""} aria-pressed={v.lunar} onClick={() => onChange({ ...v, lunar: true })}>음력</button>
      </div>
    </div>
  );
}

/** 설정 → 내 생일 */
export function MyBirthday({ initial, initialQuiet }: { initial: Saved; initialQuiet: boolean }) {
  const [v, setV] = useState(() => toValue(initial));
  const [quiet, setQuiet] = useState(initialQuiet);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save() {
    setBusy(true); setMsg(null);
    try {
      const res = await fetch("/api/me/birthday", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ birth: toBirth(v), quiet }) });
      const d = await res.json().catch(() => ({} as any));
      setMsg(res.ok ? { ok: true, text: "저장했어요." } : { ok: false, text: d.error ?? "저장하지 못했어요." });
    } catch { setMsg({ ok: false, text: "네트워크 오류로 저장하지 못했어요." }); } finally { setBusy(false); }
  }
  return (
    <div className="card settings-card bd-mine">
      <label htmlFor="my-birth"><b>🎂 내 생일</b></label>
      <p>적어 두면 생일을 챙겨 드려요. 부장단과 우리 과 과장만 볼 수 있어요.</p>
      <div className="field"><BirthFields id="my-birth" value={v} onChange={setV} /></div>
      <label className="bd-check"><input type="checkbox" checked={quiet} onChange={(e) => setQuiet(e.target.checked)} />조용히 지나가고 싶어요</label>
      <button className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? "저장 중…" : "저장"}</button>
      {msg && <p className={msg.ok ? "bd-ok" : "err-msg"} role="status">{msg.text}</p>}
    </div>
  );
}
