"use client";

import { FIELDS, isFieldKey, type FieldKey } from "@/lib/fields";

/** 분야 고르기 — 관심 분야가 둘 이상인 과·부장단에게만 보인다 */
export function FieldChips({ fields, value, onChange }: { fields: FieldKey[]; value: FieldKey | ""; onChange: (v: FieldKey | "") => void }) {
  if (fields.length < 2) return null;
  return (
    <div className="ct-fields" role="radiogroup" aria-label="분야">
      <button type="button" role="radio" aria-checked={value === ""} className={`chip chip-btn${value === "" ? " sel" : ""}`} onClick={() => onChange("")}>전체</button>
      {fields.map((k) => (
        <button type="button" role="radio" key={k} aria-checked={value === k} className={`chip chip-btn${value === k ? " sel" : ""}`} onClick={() => onChange(k)}>
          {FIELDS[k].emoji} {FIELDS[k].label}
        </button>
      ))}
    </div>
  );
}

/** 카드의 분야 표시 (관심 분야가 하나뿐인 과는 페이지에서 빈 배열을 넘겨 표시하지 않는다) */
export function FieldTags({ fields }: { fields: string[] }) {
  return (
    <>
      {fields.filter(isFieldKey).map((k) => (
        <span key={k} className="ct-tag ct-field">{FIELDS[k].emoji} {FIELDS[k].label}</span>
      ))}
    </>
  );
}
