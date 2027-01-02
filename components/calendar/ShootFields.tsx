"use client";
import { useEffect, useState } from "react";
import { FORMATS, HOSTS, defaultFormat, shootFileName, type ShootRecord } from "@/lib/shootRecord";

// 촬영 기록 칸 — 일정 등록·수정 창에서 촬영 분류일 때 (촬영 목록 엑셀에 그대로 들어간다)
export const emptyShoot: ShootRecord = { host: "", summary: "", format: "", editor: "", hidden: false };

export function ShootFields({ value, onChange }: { value: ShootRecord; onChange: (v: ShootRecord) => void }) {
  const [used, setUsed] = useState<string[]>([]);
  useEffect(() => { let on = true; fetch("/api/shoots/hosts").then((r) => (r.ok ? r.json() : null)).then((d) => { if (on && d) setUsed(d.hosts); }).catch(() => {}); return () => { on = false; }; }, []);
  const set = (p: Partial<ShootRecord>) => onChange({ ...value, ...p });
  return (
    <fieldset className="sf-box">
      <legend>📸 촬영 기록 <em>(선택 · 촬영 목록 엑셀에 들어가요)</em></legend>
      <div className="form-grid-2">
        <div className="field"><label htmlFor="sf-host">주최</label>
          <input id="sf-host" list="sf-hosts" maxLength={60} value={value.host} onChange={(e) => set({ host: e.target.value })} placeholder="예: 지파 교육부" />
          <datalist id="sf-hosts">{Array.from(new Set([...used, ...HOSTS])).map((h) => <option key={h} value={h} />)}</datalist>
        </div>
        <div className="field"><label htmlFor="sf-format">파일형식</label>
          <input id="sf-format" list="sf-formats" maxLength={40} value={value.format} onChange={(e) => set({ format: e.target.value })} placeholder="예: JPG" />
          <datalist id="sf-formats">{FORMATS.map((f) => <option key={f} value={f} />)}</datalist>
        </div>
      </div>
      <div className="field"><label htmlFor="sf-summary">주요설명</label>
        <textarea id="sf-summary" rows={2} maxLength={500} value={value.summary} onChange={(e) => set({ summary: e.target.value })} placeholder="예: 인 맞음 확인 시험 진행" />
      </div>
      <div className="field"><label htmlFor="sf-editor">편집자</label>
        <input id="sf-editor" maxLength={100} value={value.editor} onChange={(e) => set({ editor: e.target.value })} placeholder="촬영자와 다를 때만 적어요" />
      </div>
      <label className="sf-check"><input type="checkbox" checked={value.hidden} onChange={(e) => set({ hidden: e.target.checked })} /> 노출불가 <em>파일 이름 끝에 _노출불가가 붙어요</em></label>
    </fieldset>
  );
}

/** 일정 상세 — 적어 둔 기록과 파일 이름 (보기만) */
export function ShootInfo({ task, dept }: { task: { title: string; startDate: string; endDate: string; allDay: boolean; shoot?: ShootRecord | null }; dept?: string }) {
  const [copied, setCopied] = useState(false), r = task.shoot, name = shootFileName(task, r?.hidden), format = r?.format || defaultFormat(dept);
  const rows = [["주최", r?.host], ["주요설명", r?.summary], ["파일형식", format], ["편집자", r?.editor]].filter(([, v]) => v);
  return (
    <>
      <div className="detail-section-label">📸 촬영 기록{r?.hidden && <span className="sf-hidden">노출불가</span>}</div>
      <dl className="sf-info">
        {rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
        <div><dt>파일 이름</dt><dd><code>{name}</code><button type="button" className="btn btn-line btn-xs" onClick={async () => { try { await navigator.clipboard.writeText(name); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* 복사 막힘 — 글자를 직접 고르면 된다 */ } }}>{copied ? "복사했어요" : "복사"}</button></dd></div>
      </dl>
    </>
  );
}
