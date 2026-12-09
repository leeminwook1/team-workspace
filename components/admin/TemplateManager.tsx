"use client";

import { useCallback, useEffect, useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";

// 양식 관리 — 회의록·일간/주간/월간 업무 보고 양식 (부장단·관리자)
// 항목(제목 + 안내 문구)을 더하고 빼고 순서를 바꾼다. 이미 쓴 문서는 바뀌지 않는다.
type Kind = "minutes" | "daily" | "weekly" | "monthly";
type Sec = { title: string; hint: string };
type Tpl = { id: string; kind: Kind; name: string; isDefault: boolean; sections: Sec[]; updatedAt: string };
const KINDS: { key: Kind; label: string; desc: string }[] = [
  { key: "minutes", label: "회의록", desc: "회의록을 쓸 때 고르는 양식이에요. 여러 개 둘 수 있어요." },
  { key: "daily", label: "일간 보고", desc: "일간 업무 보고는 ‘기본’ 양식으로 써요." },
  { key: "weekly", label: "주간 보고", desc: "주간 업무 보고는 ‘기본’ 양식으로 써요." },
  { key: "monthly", label: "월간 보고", desc: "월간 업무 보고는 ‘기본’ 양식으로 써요." },
];

export default function TemplateManager() {
  const confirm = useConfirm();
  const [kind, setKind] = useState<Kind>("minutes");
  const [all, setAll] = useState<Tpl[]>([]);
  const [loadErr, setLoadErr] = useState(false);
  const [editing, setEditing] = useState<Tpl | null>(null);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/templates");
      if (!res.ok) throw new Error();
      setAll((await res.json()).templates ?? []); setLoadErr(false);
    } catch { setLoadErr(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const list = all.filter((t) => t.kind === kind);

  async function save() {
    if (!editing) return;
    setMsg("");
    const isNew = !editing.id;
    const body = { kind, name: editing.name, sections: editing.sections.filter((s) => s.title.trim()) };
    const res = await fetch(isNew ? "/api/templates" : `/api/templates/${editing.id}`, { method: isNew ? "POST" : "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setMsg(d.error ?? "저장하지 못했어요."); return; }
    setEditing(null); load();
  }
  async function makeDefault(t: Tpl) {
    await fetch(`/api/templates/${t.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ isDefault: true }) });
    load();
  }
  async function del(t: Tpl) {
    if (!(await confirm({ title: "양식 삭제", message: `「${t.name}」 양식을 지울까요? 이미 쓴 문서는 그대로예요.`, confirmText: "삭제", danger: true }))) return;
    const res = await fetch(`/api/templates/${t.id}`, { method: "DELETE" });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) setMsg(d.error ?? "지우지 못했어요.");
    load();
  }

  if (loadErr) return <LoadError onRetry={load} />;
  const meta = KINDS.find((k) => k.key === kind)!;
  const setSec = (i: number, p: Partial<Sec>) => editing && setEditing({ ...editing, sections: editing.sections.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  const move = (i: number, d: number) => {
    if (!editing) return;
    const s = [...editing.sections]; const j = i + d;
    if (j < 0 || j >= s.length) return;
    [s[i], s[j]] = [s[j], s[i]]; setEditing({ ...editing, sections: s });
  };

  return (
    <div>
      <div className="seg" style={{ marginBottom: 12 }}>
        {KINDS.map((k) => <button key={k.key} className={kind === k.key ? "on" : ""} onClick={() => { setKind(k.key); setEditing(null); setMsg(""); }}>{k.label}</button>)}
      </div>
      <p className="page-sub" style={{ margin: "0 0 12px" }}>{meta.desc} 양식을 바꿔도 이미 쓴 회의록·보고는 그대로예요.</p>

      {editing ? (
        <div className="card tm-edit">
          <div className="field"><label>양식 이름</label><input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} maxLength={60} /></div>
          <label className="tm-label">항목</label>
          {editing.sections.map((s, i) => (
            <div className="tm-row" key={i}>
              <span className="tm-no">{i + 1}</span>
              <input value={s.title} onChange={(e) => setSec(i, { title: e.target.value })} placeholder="항목 이름 (예: 결정 사항)" maxLength={60} />
              <input value={s.hint} onChange={(e) => setSec(i, { hint: e.target.value })} placeholder="안내 문구 (선택)" maxLength={300} />
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => move(i, -1)} aria-label="위로">↑</button>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => move(i, 1)} aria-label="아래로">↓</button>
              <button type="button" className="btn btn-ghost btn-xs" onClick={() => setEditing({ ...editing, sections: editing.sections.filter((_, j) => j !== i) })} aria-label="빼기">×</button>
            </div>
          ))}
          <button type="button" className="btn btn-line btn-xs" onClick={() => setEditing({ ...editing, sections: [...editing.sections, { title: "", hint: "" }] })}>+ 항목 추가</button>
          {msg && <p className="err-msg">{msg}</p>}
          <div className="modal-actions">
            <button className="btn btn-line" onClick={() => { setEditing(null); setMsg(""); }}>취소</button>
            <button className="btn btn-primary" onClick={save}>저장</button>
          </div>
        </div>
      ) : (
        <>
          <div className="tm-list">
            {list.map((t) => (
              <div className="card tm-item" key={t.id}>
                <div className="tm-item-head">
                  <b>{t.name}</b>{t.isDefault && <span className="chip">기본</span>}
                  <span className="tm-actions">
                    {!t.isDefault && <button className="btn btn-ghost btn-xs" onClick={() => makeDefault(t)}>기본으로</button>}
                    <button className="btn btn-line btn-xs" onClick={() => setEditing({ ...t, sections: t.sections.map((s) => ({ ...s })) })}>수정</button>
                    <button className="btn btn-ghost btn-xs" onClick={() => del(t)}>삭제</button>
                  </span>
                </div>
                <ol className="tm-secs">{t.sections.map((s, i) => <li key={i}>{s.title}{s.hint && <em> — {s.hint}</em>}</li>)}</ol>
              </div>
            ))}
          </div>
          {msg && <p className="err-msg">{msg}</p>}
          <button className="btn btn-primary btn-sm" style={{ marginTop: 10 }} onClick={() => setEditing({ id: "", kind, name: "", isDefault: false, sections: [{ title: "", hint: "" }], updatedAt: "" })}>+ 새 양식</button>
        </>
      )}
    </div>
  );
}
