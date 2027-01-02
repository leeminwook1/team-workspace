"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/icons";
import { ModalClose } from "@/components/ModalClose";
import { openBackClose } from "@/components/backClose";
import { useConfirm } from "@/components/ConfirmProvider";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { leftText, SCOPE_LABEL, taskDay, type DeckItem, type DeckScope, type DeckTask } from "@/lib/deckShared";
import DeckViewer from "./DeckViewer";
import { localHtml, localPages, openFile, PptError, upload, type Opened, type Pages } from "./file";
import "./decks.css";

const ACCEPT = ".pdf,.html,.htm,.ppt,.pptx,application/pdf,text/html";
type Dept = { id: string; name: string };

export default function DeckBoard({ task, share }: { task: string; share: DeckScope }) {
  const [data, setData] = useState<{ decks: DeckItem[]; depts: Dept[]; share: string | null; org: boolean } | null>(null);
  const [edit, setEdit] = useState<DeckItem | null>(null);
  const [failed, setFailed] = useState(false), [note, setNote] = useState(""), [err, setErr] = useState("");
  const [busy, setBusy] = useState(false), [ppt, setPpt] = useState(false);
  const [up, setUp] = useState<Opened | null>(null);
  const [mine, setMine] = useState<{ title: string; html?: string; pages?: Pages; close: () => void } | null>(null);
  const pick = useRef<HTMLInputElement>(null), show = useRef<HTMLInputElement>(null), confirm = useConfirm();
  const load = useCallback(async () => {
    try { const r = await fetch("/api/decks", { cache: "no-store" }); if (!r.ok) throw 0; setData(await r.json()); setFailed(false); } catch { setFailed(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["deck"]);

  async function open(input: HTMLInputElement, only: boolean) {
    const f = input.files?.[0]; input.value = "";
    if (!f) return;
    setErr(""); setNote(""); setBusy(true);
    try {
      const o = await openFile(f);
      if (!only) setUp(o);
      else if (o.kind === "html") { const url = localHtml(o.html); setMine({ title: o.title, html: url, close: () => URL.revokeObjectURL(url) }); }
      else setMine({ title: o.title, pages: localPages(o), close: o.close });
    } catch (e) { if (e instanceof PptError) setPpt(true); else setErr((e as Error).message); }
    setBusy(false);
  }
  async function call(d: DeckItem, method: string, body: object | undefined, done: (r: { told?: number }) => string) {
    setErr(""); setNote("");
    const r = await fetch(`/api/decks/${d.id}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }).catch(() => null), j = await r?.json().catch(() => null);
    if (r?.ok) setNote(done(j)); else setErr(j?.error ?? "연결을 확인하고 다시 해 주세요.");
    load();
  }
  async function copy(d: DeckItem) {
    const url = `${location.origin}/decks/${d.id}`;
    try { await navigator.clipboard.writeText(url); setNote(`링크를 복사했어요. ${d.scope === "team" ? "우리 과 사람" : SCOPE_LABEL[d.scope]}만 열 수 있어요.`); } catch { await confirm({ title: "링크", message: url, alert: true }); }
  }

  return (
    <div className="dk-board">
      <div className="page-head">
        <div><h1 className="page-title">발표 자료</h1><p className="page-sub">모임 때 볼 PDF·HTML을 올려 {data?.org ? "부장단끼리, 또는 과장들과" : data?.share ? "과원과, 또는 과장들과" : "과원과"} 같이 봐요.</p></div>
      </div>
      <div className="dk-start">
        <button type="button" className="card" disabled={busy} onClick={() => pick.current?.click()}><Icon name="plus" /><span><b>자료 올리기</b><small>{data?.share ? "볼 사람을 골라" : "우리 과가"} 링크로 같이 봐요 · 7일 뒤 저절로 지워져요</small></span></button>
        <button type="button" className="card" disabled={busy} onClick={() => show.current?.click()}><Icon name="slides" /><span><b>내 화면에만 띄우기</b><small>올리지 않고 바로 열어요 · TV·빔 연결할 때, 큰 파일</small></span></button>
        <input ref={pick} type="file" hidden accept={ACCEPT} data-use="upload" onChange={(e) => open(e.target, false)} />
        <input ref={show} type="file" hidden accept={ACCEPT} data-use="local" onChange={(e) => open(e.target, true)} />
      </div>
      {task && !note && !busy && <p className="dk-msg">[자료 올리기]로 파일을 고르면 방금 보던 일정에 붙어요.</p>}
      {busy && <p className="dk-msg" role="status">파일 여는 중…</p>}
      {err && <p className="err-msg" role="alert">{err}</p>}
      {note && <p className="dk-msg ok" role="status">{note}</p>}
      {failed && !data && <div className="card dk-none"><p>자료를 불러오지 못했어요.</p><button className="btn btn-line btn-sm" onClick={load}>다시 시도</button></div>}
      {!data && !failed && <p className="muted-note">불러오는 중…</p>}
      {data && !data.decks.length && <div className="card dk-none"><p>아직 올린 자료가 없어요.</p><small>파워포인트는 PDF로 저장해서 올려 주세요.</small></div>}
      <ul className="dk-list">
        {data?.decks.map((d) => (
          <li key={d.id} className="card">
            <Link href={`/decks/${d.id}`} className="dk-open">
              <span className="dk-cover">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {d.cover ? <img src={d.cover} alt="" /> : <i>HTML</i>}
                {d.live && <em>지금 같이 보는 중</em>}
              </span>
              <span className="dk-info">
                <b>{d.title}</b>
                <small>{data.depts.length > 0 && `${data.depts.find((x) => x.id === d.teamId)?.name ?? ""} · `}{d.by} · {new Date(d.createdAt).toLocaleDateString("ko-KR", { month: "long", day: "numeric", timeZone: "Asia/Seoul" })}{d.kind === "pages" && ` · ${d.pages.length}쪽`}{d.host && ` · 발표자 ${d.host.name}`}</small>
                {d.scope !== "team" && <small className="scope">{SCOPE_LABEL[d.scope]} 같이 보는 자료</small>}
                {d.task && <small className="task">{taskDay(d.task)} {d.task.title}</small>}
                <small className={d.expiresAt ? "" : "keep"}>{leftText(d.expiresAt)}</small>
              </span>
            </Link>
            <div className="dk-acts">
              <button type="button" onClick={() => copy(d)}>링크 복사</button>
              {d.canManage && <>
                <button type="button" aria-pressed={!d.expiresAt} onClick={() => call(d, "PATCH", { action: "keep", on: !!d.expiresAt }, () => d.expiresAt ? "보관했어요. 지울 때까지 남아 있어요." : d.task ? "보관을 풀었어요. 모임이 끝나고 7일 뒤 지워져요." : "보관을 풀었어요. 7일 뒤 지워져요.")}>{d.expiresAt ? "보관" : "보관 풀기"}</button>
                <button type="button" onClick={() => setEdit(d)}>수정</button>
                <button type="button" onClick={async () => { if (await confirm({ title: "알리기", message: `‘${d.title}’ 링크를 ${d.scope === "team" ? "우리 과 사람들" : `${SCOPE_LABEL[d.scope]} 모두`}에게 알림으로 보낼까요?`, confirmText: "보내기" })) call(d, "PATCH", { action: "notify" }, (r) => `${r.told ?? 0}명에게 알렸어요.`); }}>알리기</button>
                <button type="button" className="del" onClick={async () => { if (await confirm({ title: "자료 지우기", message: `‘${d.title}’ 자료를 지울까요? 되돌릴 수 없어요.`, confirmText: "지우기", danger: true })) call(d, "DELETE", undefined, () => "지웠어요."); }}>지우기</button>
              </>}
            </div>
          </li>
        ))}
      </ul>
      {up && <UploadModal task={task} opened={up} depts={data?.depts ?? []} share={data?.share ?? null} org={!!data?.org} first={share} onClose={() => { if (up.kind === "pages") up.close(); setUp(null); }} onDone={(told) => { if (up.kind === "pages") up.close(); setUp(null); setNote(told ? `올렸어요. ${told}명에게 알렸어요.` : "올렸어요. 눌러서 열거나 링크를 복사해 보내세요."); load(); }} />}
      {edit && <EditModal deck={edit} canShare={edit.teamId === data?.share} org={!!data?.org} onClose={() => setEdit(null)} onDone={(s) => { setEdit(null); setErr(""); setNote(s); load(); }} />}
      {ppt && <PptHelp onClose={() => setPpt(false)} />}
      {mine && <LocalView {...mine} onClose={() => { mine.close(); setMine(null); }} />}
    </div>
  );
}

/** 올리지 않고 보기 — 뒤로 가기로도 닫힌다 */
function LocalView({ title, html, pages, onClose }: { title: string; html?: string; pages?: Pages; onClose: () => void }) {
  const fn = useRef(onClose); fn.current = onClose;
  useEffect(() => { const b = openBackClose(() => fn.current()); return b.release; }, []);
  return <DeckViewer title={title} html={html} pages={pages} onClose={onClose} />;
}

function UploadModal({ task, opened, depts, share, org, first, onClose, onDone }: { task: string; opened: Opened; depts: Dept[]; share: string | null; org: boolean; first: DeckScope; onClose: () => void; onDone: (told: number) => void }) {
  const [title, setTitle] = useState(opened.title), [notify, setNotify] = useState(false), [teamId, setTeamId] = useState("");
  const [scope, setScope] = useState<DeckScope>(first), canShare = !!share && (!depts.length || teamId === share), who = canShare ? scope : "team"; // 부장단·과장만 고른다
  const [say, setSay] = useState(""), [err, setErr] = useState("");
  const [tasks, setTasks] = useState<DeckTask[]>([]), [taskId, setTaskId] = useState(task);
  useEffect(() => { // 붙일 수 있는 모임 일정
    if (depts.length && !teamId) { setTasks([]); return; }
    let on = true;
    fetch(`/api/decks/tasks?team=${teamId}&task=${task}&scope=${who}`).then((r) => r.json()).then((d) => { if (on) setTasks(d.tasks ?? []); }).catch(() => {});
    return () => { on = false; };
  }, [teamId, task, who, depts.length]);
  const link = tasks.some((t) => t.id === taskId) ? taskId : "";
  async function go() {
    setErr(""); setSay("준비하는 중");
    try { onDone((await upload(opened, { title, notify, teamId, taskId: link, scope: who }, setSay)).told); } catch (e) { setErr((e as Error).message); setSay(""); }
  }
  return (
    <div className="modal-overlay">
      <div className="modal" role="dialog" aria-modal="true" aria-label="자료 올리기">
        {!say && <ModalClose onClose={onClose} />}
        <h2>자료 올리기</h2>
        <div className="field"><label htmlFor="dk-title">제목</label><input id="dk-title" value={title} maxLength={80} disabled={!!say} onChange={(e) => setTitle(e.target.value)} /></div>
        {depts.length > 0 && <div className="field"><label htmlFor="dk-dept">어느 과 자료인가요</label><select id="dk-dept" value={teamId} disabled={!!say} onChange={(e) => setTeamId(e.target.value)}><option value="">골라 주세요</option>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></div>}
        {canShare && <div className="field"><label htmlFor="dk-scope">누가 볼 수 있나요</label><ScopeSelect value={scope} org={org} disabled={!!say} onChange={setScope} /></div>}
        {tasks.length > 0 && <div className="field"><label htmlFor="dk-task">모임 일정에 붙이기</label><select id="dk-task" value={link} disabled={!!say} onChange={(e) => setTaskId(e.target.value)}><option value="">붙이지 않음</option>{tasks.map((t) => <option key={t.id} value={t.id}>{taskDay(t)} {t.title}</option>)}</select></div>}
        <label className="dk-tell"><input type="checkbox" checked={notify} disabled={!!say} onChange={(e) => setNotify(e.target.checked)} />다 올리면 {who !== "team" ? SCOPE_LABEL[who] : org && !depts.length ? "부장단" : "우리 과"}에 텔레그램으로 알리기</label>
        <p className="dk-hint">{opened.kind === "pages" ? `${opened.count}쪽이에요. 원본 대신 가볍게 줄인 그림으로 올라가요.` : "한 장씩 넘기는 HTML은 같이 넘겨 볼 수 있어요. 긴 글처럼 장이 없는 HTML은 각자 봐요."} {who === "team" ? "우리 과 사람" : SCOPE_LABEL[who]}만 볼 수 있고, {link ? "모임이 끝나고 7일 뒤" : "7일 뒤"} 저절로 지워져요.</p>
        {err && <p className="err-msg" role="alert">{err}</p>}
        <div className="modal-actions">
          {!say && <button className="btn btn-ghost" onClick={onClose}>취소</button>}
          <button className="btn btn-primary" disabled={!!say || !title.trim() || (depts.length > 0 && !teamId)} onClick={go}>{say || "올리기"}</button>
        </div>
      </div>
    </div>
  );
}

/** 볼 사람 고르기 */
function ScopeSelect({ value, org, disabled, onChange }: { value: DeckScope; org: boolean; disabled: boolean; onChange: (s: DeckScope) => void }) {
  return (
    <>
      <select id="dk-scope" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as DeckScope)}>
        <option value="team">{org ? "부장단만" : "우리 과만"}</option><option value="heads">부장단 + 각 과 과장</option><option value="leads">부장단 + 각 과 과장·부과장</option>
      </select>
      {!org && value !== "team" && <p className="dk-hint">우리 과 과원에게는 보이지 않아요.</p>}
    </>
  );
}

/** 올린 자료 고치기 — 제목·볼 사람 */
function EditModal({ deck, canShare, org, onClose, onDone }: { deck: DeckItem; canShare: boolean; org: boolean; onClose: () => void; onDone: (note: string) => void }) {
  const [title, setTitle] = useState(deck.title), [scope, setScope] = useState<DeckScope>(deck.scope), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  async function save() {
    setBusy(true); setErr("");
    const r = await fetch(`/api/decks/${deck.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "edit", title, ...(canShare ? { scope } : {}) }) }).catch(() => null), j = await r?.json().catch(() => null);
    setBusy(false);
    if (r?.ok) onDone(j?.unlinked ? "고쳤어요. 볼 사람이 바뀌어 붙어 있던 모임 일정에서는 떼었어요." : "고쳤어요."); else setErr(j?.error ?? "연결을 확인하고 다시 해 주세요.");
  }
  return (
    <div className="modal-overlay">
      <div className="modal" role="dialog" aria-modal="true" aria-label="자료 수정">
        <ModalClose onClose={onClose} />
        <h2>자료 수정</h2>
        <div className="field"><label htmlFor="dk-title">제목</label><input id="dk-title" value={title} maxLength={80} disabled={busy} onChange={(e) => setTitle(e.target.value)} /></div>
        {canShare && <div className="field"><label htmlFor="dk-scope">누가 볼 수 있나요</label><ScopeSelect value={scope} org={org} disabled={busy} onChange={setScope} /></div>}
        <p className="dk-hint">파일 내용을 바꾸려면 새로 올려 주세요.</p>
        {err && <p className="err-msg" role="alert">{err}</p>}
        <div className="modal-actions"><button className="btn btn-ghost" onClick={onClose}>취소</button><button className="btn btn-primary" disabled={busy || !title.trim()} onClick={save}>저장</button></div>
      </div>
    </div>
  );
}

function PptHelp({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-overlay">
      <div className="modal" role="dialog" aria-modal="true" aria-label="파워포인트 올리는 법">
        <ModalClose onClose={onClose} />
        <h2>파워포인트는 PDF로 저장해 주세요</h2>
        <ol className="dk-how">
          <li><b>PC</b> 파일 → 내보내기 → PDF 만들기</li>
          <li><b>휴대폰</b> 파워포인트 앱의 메뉴(⋯)에서 PDF로 내보내기</li>
          <li>저장한 PDF를 여기서 다시 골라요</li>
        </ol>
        <p className="dk-hint">PPT를 그대로 열면 글꼴과 배치가 틀어질 수 있어서 PDF로 받아요. 애니메이션은 빠져요.</p>
        <div className="modal-actions"><button className="btn btn-primary" onClick={onClose}>확인</button></div>
      </div>
    </div>
  );
}
