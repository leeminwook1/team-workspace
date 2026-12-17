"use client";

import { FIELDS, isFieldKey, type FieldKey } from "@/lib/fields";

/** 분야 고르기 — 여러 개를 같이 켜고 끈다. 아무것도 안 고르면 전체 (처음엔 우리 과 분야가 골라져 있다) */
export function FieldChips({ fields, value, onChange }: { fields: FieldKey[]; value: FieldKey[]; onChange: (v: FieldKey[]) => void }) {
  if (fields.length < 2) return null;
  return (
    <div className="ct-fields" role="group" aria-label="분야">
      <button type="button" aria-pressed={value.length === 0} className={`chip chip-btn${value.length === 0 ? " sel" : ""}`} onClick={() => onChange([])}>전체</button>
      {fields.map((k) => {
        const on = value.includes(k);
        return (
          <button type="button" key={k} aria-pressed={on} className={`chip chip-btn${on ? " sel" : ""}`} onClick={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}>
            {FIELDS[k].emoji} {FIELDS[k].label}
          </button>
        );
      })}
    </div>
  );
}

/** 카드의 분야 표시 */
export function FieldTags({ fields }: { fields: string[] }) {
  return (
    <>
      {fields.filter(isFieldKey).map((k) => (
        <span key={k} className="ct-tag ct-field">{FIELDS[k].emoji} {FIELDS[k].label}</span>
      ))}
    </>
  );
}
