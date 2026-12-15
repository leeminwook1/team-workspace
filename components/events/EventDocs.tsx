"use client";

import { useRef, useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import { useConfirm } from "@/components/ConfirmProvider";
import { resizeImage } from "@/lib/imageResize";
import { FILE_CATS, MAX_FILE, MAX_EVENT_TOTAL, fmtSize, isImage, isPdf, type DocBlock } from "@/lib/eventFiles";

// 행사 자료 탭 — 문서(글·표: 마스터플랜·대본 일정표) + 자료(파일·링크, 분류별)
export type EvDoc = { id: string; title: string; blocks: DocBlock[]; updatedAt: string; updatedBy: string };
export type EvFile = { id: string; kind: "file" | "link"; name: string; category: string; size: number; contentType: string; url: string; at: string; uploadedBy: { id: string; name: string } | null };

const fileUrl = (eventId: string, f: EvFile, thumb = false) => `/api/events/${eventId}/file?f=${f.id}${thumb ? "&s=thumb" : ""}`;
const md = (iso: string) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}`; };

export default function EventDocs({ eventId, docs, files, canEdit, meId, onChanged }: {
  eventId: string; docs: EvDoc[]; files: EvFile[]; canEdit: boolean; meId?: string; onChanged: () => void;
}) {
  const confirm = useConfirm();
  const [open, setOpen] = useState<EvDoc | "new" | null>(null);
  const [view, setView] = useState<EvDoc | null>(null);
  const [catF, setCatF] = useState("");
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState("");
  const [upCat, setUpCat] = useState("plan");
  const [linkOpen, setLinkOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const used = files.reduce((n, f) => n + (f.size ?? 0), 0);
  const shown = files.filter((f) => !catF || f.category === catF);

  async function upload(list: FileList | null) {
    if (!list?.length) return;
    setErr("");
    for (const f0 of Array.from(list).slice(0, 10)) {
      setBusy((n) => n + 1);
      try {
        // 사진은 올리기 전에 줄인다 (웹에서 보는 용도) — 그 밖의 파일은 그대로
        let body: Blob = f0, name = f0.name;
        if (/^image\/(jpeg|png|webp|heic|heif)$/i.test(f0.type) && f0.size > 600 * 1024) {
          body = await resizeImage(f0); name = name.replace(/\.(png|webp|heic|heif|jpe?g)$/i, "") + ".jpg";
        }
        if (body.size > MAX_FILE) throw new Error(`"${f0.name}"은(는) 4MB가 넘어요. 드라이브에 올리고 링크로 붙여 주세요.`);
        const fd = new FormData();
        fd.append("file", body, name); fd.append("name", name); fd.append("category", upCat);
        const r = await fetch(`/api/events/${eventId}/files`, { method: "POST", body: fd });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error ?? "올리지 못했어요.");
      } catch (e: any) { setErr(e?.message ?? "올리지 못했어요."); }
      finally { setBusy((n) => n - 1); }
    }
    onChanged();
  }
  async function removeFile(f: EvFile) {
    if (!(await confirm({ title: "자료 지우기", message: `“${f.name}”을(를) 지울까요?`, confirmText: "지우기", danger: true }))) return;
    await fetch(`/api/events/${eventId}/files?f=${f.id}`, { method: "DELETE" });
    onChanged();
  }
  async function removeDoc(d: EvDoc) {
    if (!(await confirm({ title: "문서 지우기", message: `“${d.title}” 문서를 지울까요?`, confirmText: "지우기", danger: true }))) return;
    await fetch(`/api/events/${eventId}/docs?doc=${d.id}`, { method: "DELETE" });
    setView(null); onChanged();
  }

  return (
    <div className="evdoc">
      {/* 문서 */}
      <section className="card evd-card">
        <div className="evd-card-head">
          <h2>📄 문서{docs.length > 0 && <span className="evd-count">{docs.length}</span>}</h2>
          {canEdit && <button className="evd-link" onClick={() => setOpen("new")}>+ 새 문서</button>}
        </div>
        {docs.length === 0 ? <p className="evd-empty">마스터플랜·대본 일정표·큐시트처럼 글과 표로 정리할 내용을 여기 써요. 행사를 복제하면 문서도 틀로 복사돼요.</p> : (
          <ul className="evdoc-list">
            {docs.map((d) => (
              <li key={d.id}>
                <button className="evdoc-item" onClick={() => setView(d)}>
                  <b>📄 {d.title}</b>
                  <span>{d.blocks.filter((b) => b.type === "table").length > 0 ? `표 ${d.blocks.filter((b) => b.type === "table").length} · ` : ""}{md(d.updatedAt)} {d.updatedBy}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 자료 */}
      <section className="card evd-card">
        <div className="evd-card-head">
          <h2>📎 자료{files.length > 0 && <span className="evd-count">{files.length}</span>}</h2>
          {used > 0 && <span className="evdoc-used">{fmtSize(used)} / {fmtSize(MAX_EVENT_TOTAL)}</span>}
        </div>
        {canEdit && (
          <div className="evdoc-up">
            <select value={upCat} onChange={(e) => setUpCat(e.target.value)} aria-label="분류">
              {FILE_CATS.map((c) => <option key={c.key} value={c.key}>{c.emoji} {c.label}</option>)}
            </select>
            <button className="btn btn-primary btn-sm" disabled={busy > 0} onClick={() => inputRef.current?.click()}>{busy ? `올리는 중… (${busy})` : "+ 파일 올리기"}</button>
            <button className="btn btn-line btn-sm" onClick={() => setLinkOpen(true)}>🔗 링크</button>
            <input ref={inputRef} type="file" multiple hidden accept="image/*,.pdf,.hwp,.hwpx,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.key,.pages,.numbers"
              onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
            <span className="evdoc-hint">파일당 4MB · 사진은 자동으로 줄여요 · 큰 원본(영상·사진 전체)은 드라이브 링크로</span>
          </div>
        )}
        {err && <p className="err-msg">{err}</p>}
        {files.length > 0 && (
          <div className="tf-chips evdoc-cats">
            <button className={`chip chip-btn${!catF ? " sel" : ""}`} onClick={() => setCatF("")}>전체 {files.length}</button>
            {FILE_CATS.map((c) => { const n = files.filter((f) => f.category === c.key).length; return n ? <button key={c.key} className={`chip chip-btn${catF === c.key ? " sel" : ""}`} onClick={() => setCatF(c.key)}>{c.emoji} {c.label} {n}</button> : null; })}
          </div>
        )}
        {files.length === 0 ? <p className="evd-empty">기획안·섭외 자료·디자인 시안·결과물·정산 서류를 분류별로 모아 둬요. 이미지는 미리보기, PDF는 바로 열려요.</p> : (
          <div className="evdoc-grid">
            {shown.map((f) => {
              const c = FILE_CATS.find((x) => x.key === f.category) ?? FILE_CATS[FILE_CATS.length - 1];
              const href = f.kind === "link" ? f.url : fileUrl(eventId, f);
              return (
                <div key={f.id} className="evdoc-file">
                  <a href={href} target="_blank" rel="noopener noreferrer" className="evdoc-thumb">
                    {f.kind === "file" && isImage(f.contentType)
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={fileUrl(eventId, f, true)} alt={f.name} loading="lazy" />
                      : <span className="evdoc-ico">{f.kind === "link" ? "🔗" : isPdf(f.contentType) ? "📕" : /\.(hwp|hwpx)$/i.test(f.name) ? "📘" : /\.(xlsx?|csv)$/i.test(f.name) ? "📗" : /\.(pptx?|key)$/i.test(f.name) ? "📙" : "📄"}</span>}
                  </a>
                  <div className="evdoc-meta">
                    <a href={href} target="_blank" rel="noopener noreferrer" className="evdoc-name" title={f.name}>{f.name}</a>
                    <span>{c.emoji} {c.label} · {f.kind === "link" ? "링크" : fmtSize(f.size)} · {md(f.at)}{f.uploadedBy ? ` ${f.uploadedBy.name}` : ""}</span>
                  </div>
                  {(canEdit || f.uploadedBy?.id === meId) && <button className="evdoc-x" aria-label="지우기" onClick={() => removeFile(f)}>✕</button>}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {linkOpen && <LinkModal eventId={eventId} cat={upCat} onClose={() => setLinkOpen(false)} onSaved={() => { setLinkOpen(false); onChanged(); }} />}
      {view && (
        <div className="modal-overlay">
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <ModalClose onClose={() => setView(null)} />
            <h2>📄 {view.title}</h2>
            <p className="page-sub" style={{ marginTop: -6 }}>{md(view.updatedAt)} {view.updatedBy} 고침</p>
            <DocView blocks={view.blocks} />
            <div className="modal-actions">
              <button className="btn btn-line" onClick={() => window.print()}>인쇄</button>
              {canEdit && <button className="btn btn-danger" onClick={() => removeDoc(view)}>삭제</button>}
              {canEdit && <button className="btn btn-primary" onClick={() => { setOpen(view); setView(null); }}>수정</button>}
            </div>
          </div>
        </div>
      )}
      {open && <DocEditor eventId={eventId} doc={open === "new" ? null : open} onClose={() => setOpen(null)} onSaved={() => { setOpen(null); onChanged(); }} />}
    </div>
  );
}

function DocView({ blocks }: { blocks: DocBlock[] }) {
  if (!blocks.length) return <p className="muted-note">내용이 없어요.</p>;
  return (
    <div className="evdoc-view">
      {blocks.map((b, i) => b.type === "text"
        ? <p key={i} className="evdoc-text">{b.text}</p>
        : (
          <div key={i} className="evdoc-tblwrap">
            <table className="evdoc-tbl"><tbody>
              {b.rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => ri === 0 ? <th key={ci}>{c}</th> : <td key={ci}>{c}</td>)}</tr>)}
            </tbody></table>
          </div>
        ))}
    </div>
  );
}

function DocEditor({ eventId, doc, onClose, onSaved }: { eventId: string; doc: EvDoc | null; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(doc?.title ?? "");
  const [blocks, setBlocks] = useState<DocBlock[]>(doc?.blocks?.length ? doc.blocks : [{ type: "text", text: "" }]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const setB = (i: number, b: DocBlock) => setBlocks((bs) => bs.map((x, j) => (j === i ? b : x)));
  const move = (i: number, d: number) => setBlocks((bs) => { const j = i + d; if (j < 0 || j >= bs.length) return bs; const n = [...bs]; [n[i], n[j]] = [n[j], n[i]]; return n; });

  async function save() {
    setErr("");
    if (!title.trim()) { setErr("문서 제목을 적어 주세요."); return; }
    setBusy(true);
    try {
      const r = await fetch(`/api/events/${eventId}/docs`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: doc?.id, title, blocks, baseUpdatedAt: doc?.updatedAt }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(d.error ?? "저장하지 못했어요."); return; }
      onSaved();
    } catch { setErr("네트워크 오류로 저장하지 못했어요. 잠시 후 다시 해 주세요."); } finally { setBusy(false); }
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{doc ? "문서 고치기" : "새 문서"}</h2>
        <div className="field"><label>제목</label><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 마스터플랜, 대본 일정표" maxLength={100} /></div>
        {blocks.map((b, i) => (
          <div key={i} className="evdoc-block">
            <div className="evdoc-block-bar">
              <span>{b.type === "text" ? "글" : `표 ${b.rows.length}×${b.rows[0]?.length ?? 0}`}</span>
              <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="위로">↑</button>
              <button type="button" onClick={() => move(i, 1)} disabled={i === blocks.length - 1} aria-label="아래로">↓</button>
              <button type="button" onClick={() => setBlocks((bs) => bs.filter((_, j) => j !== i))} aria-label="지우기">✕</button>
            </div>
            {b.type === "text" ? (
              <textarea value={b.text} rows={Math.min(16, Math.max(3, b.text.split("\n").length + 1))} onChange={(e) => setB(i, { type: "text", text: e.target.value })} placeholder="내용" maxLength={8000} />
            ) : (
              <TableEditor rows={b.rows} onChange={(rows) => setB(i, { type: "table", rows })} />
            )}
          </div>
        ))}
        <div className="evdoc-add">
          <button type="button" className="btn btn-line btn-sm" onClick={() => setBlocks((bs) => [...bs, { type: "text", text: "" }])}>+ 글</button>
          <button type="button" className="btn btn-line btn-sm" onClick={() => setBlocks((bs) => [...bs, { type: "table", rows: [["시간", "내용", "담당", "비고"], ["", "", "", ""], ["", "", "", ""]] }])}>+ 표</button>
        </div>
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-line" onClick={onClose}>취소</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "저장 중…" : "저장"}</button>
        </div>
      </div>
    </div>
  );
}

/** 표 편집 — 첫 줄은 머리줄. 행·열 더하기/빼기 */
function TableEditor({ rows, onChange }: { rows: string[][]; onChange: (rows: string[][]) => void }) {
  const w = rows[0]?.length ?? 1;
  const set = (r: number, c: number, v: string) => onChange(rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)));
  return (
    <div className="evdoc-tblwrap">
      <table className="evdoc-tbl edit"><tbody>
        {rows.map((row, r) => (
          <tr key={r}>
            {row.map((cell, c) => (
              <td key={c} className={r === 0 ? "head" : ""}>
                <input value={cell} onChange={(e) => set(r, c, e.target.value)} maxLength={200} placeholder={r === 0 ? "머리" : ""} />
              </td>
            ))}
            <td className="evdoc-tbl-x">{rows.length > 1 && <button type="button" onClick={() => onChange(rows.filter((_, i) => i !== r))} aria-label="행 지우기">✕</button>}</td>
          </tr>
        ))}
        <tr className="evdoc-tbl-colx">
          {Array.from({ length: w }, (_, c) => <td key={c}>{w > 1 && <button type="button" onClick={() => onChange(rows.map((row) => row.filter((_, j) => j !== c)))} aria-label="열 지우기">✕ 열</button>}</td>)}
          <td />
        </tr>
      </tbody></table>
      <div className="evdoc-tbl-add">
        <button type="button" className="btn btn-ghost btn-xs" disabled={rows.length >= 60} onClick={() => onChange([...rows, Array(w).fill("")])}>+ 행</button>
        <button type="button" className="btn btn-ghost btn-xs" disabled={w >= 12} onClick={() => onChange(rows.map((row, i) => [...row, i === 0 ? "새 열" : ""]))}>+ 열</button>
      </div>
    </div>
  );
}

function LinkModal({ eventId, cat, onClose, onSaved }: { eventId: string; cat: string; onClose: () => void; onSaved: () => void }) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [category, setCategory] = useState(cat);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false); // 두 번 눌러 같은 링크가 두 개 붙던 것
  async function save() {
    if (busy) return;
    if (!url.trim()) { setErr("링크 주소를 붙여 넣어 주세요."); return; }
    setBusy(true); setErr("");
    try {
      const r = await fetch(`/api/events/${eventId}/files`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "link", url, name, category }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setErr(d.error ?? "저장하지 못했어요."); return; }
      onSaved();
    } catch { setErr("네트워크 오류로 저장하지 못했어요."); } finally { setBusy(false); }
  }
  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>🔗 링크 붙이기</h2>
        <p className="page-sub" style={{ marginTop: -6 }}>구글 드라이브·네이버 MYBOX·노션 등 큰 원본은 링크로 모아 두세요.</p>
        <div className="field"><label>주소</label><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" autoFocus inputMode="url" onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); save(); } }} /></div>
        <div className="field"><label>이름 (선택)</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 리허설 영상 원본" maxLength={200} /></div>
        <div className="field"><label>분류</label>
          <select value={category} onChange={(e) => setCategory(e.target.value)}>{FILE_CATS.map((c) => <option key={c.key} value={c.key}>{c.emoji} {c.label}</option>)}</select>
        </div>
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions">
          <button className="btn btn-line" onClick={onClose}>취소</button>
          <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "붙이는 중…" : "붙이기"}</button>
        </div>
      </div>
    </div>
  );
}
