"use client";
import { PLACES, RATIOS, SIZES, TEMPLATES, TONES, type Look } from "@/lib/snsShared";

export function Chips<T extends string>({ label, list, value, onPick, disabled }: { label: string; list: readonly { id: T; label: string; hint?: string }[]; value: T; onPick: (v: T) => void; disabled?: boolean }) {
  return <div className="sns-row"><span id={`sns-l-${label}`}>{label}</span><div role="group" aria-labelledby={`sns-l-${label}`} className="sns-chips">{list.map((x) => <button key={x.id} type="button" className={`chip chip-btn${x.id === value ? " sel" : ""}`} aria-pressed={x.id === value} disabled={disabled} title={x.hint} onClick={() => onPick(x.id)}>{x.label}</button>)}</div></div>;
}
/** 크기·템플릿·로고 고르기 — 게시물과 과 기본 모양이 함께 쓴다 */
export default function LookFields({ look, set, disabled, flat }: { look: Look; set: (p: Partial<Look>) => void; disabled?: boolean; flat?: boolean }) {
  const t = TEMPLATES.find((x) => x.id === look.template)!;
  // 테두리가 있으면 로고는 아래 여백에만 들어간다
  const places = t.framed ? PLACES.filter((p) => p.id[0] === "b").map((p) => ({ ...p, label: p.label.replace(" 아래", "") })) : PLACES;
  const place = t.framed ? (look.place === "tl" ? "bl" : look.place === "tr" ? "br" : look.place) : look.place;
  return <>
    <Chips label="크기" list={RATIOS} value={look.ratio} onPick={(ratio) => set({ ratio })} disabled={disabled} />
    <Chips label="템플릿" list={TEMPLATES} value={look.template} onPick={(template) => set({ template })} disabled={disabled} />
    <Chips label="로고 자리" list={places} value={place} onPick={(p) => set({ place: p })} disabled={disabled} />
    <Chips label="로고 크기" list={SIZES} value={look.size} onPick={(size) => set({ size })} disabled={disabled} />
    {flat ? <p className="sns-hint">로고 배경이 투명하지 않아서 원래 색 그대로 들어가요.</p> : <Chips label="로고 색" list={TONES} value={look.tone} onPick={(tone) => set({ tone })} disabled={disabled} />}
  </>;
}
