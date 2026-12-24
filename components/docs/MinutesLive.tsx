"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useConfirm } from "@/components/ConfirmProvider";
import { Icon } from "@/components/icons";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { dueName, KINDS, kindOf, MAX_PASTE, MAX_TEXT, type Carry, type Line, type LineKind, type Person } from "@/lib/minutesShared";
import MinutesTodos, { type MinutesTodoDoc } from "./MinutesTodos";
import { FinishSheet, InfoSheet, LineSheet, WhoWhen, type Info, type Someone } from "./MinutesSheets";
import "./minutes.css";

// 회의하면서 한 줄씩 적는 화면. 여럿이 같이 적고(다른 사람 줄은 5초 안에), 인터넷이 끊겨도 적은 줄은 기기에 남아 다시 보낸다.
type Doc = MinutesTodoDoc & {
  title: string; date: string; location: string; guests: string; attendees: Person[]; author: Person | null; taskId: string | null; templateName: string;
  lines: Line[]; finishedAt: string | null; summaryAt: string | null; since: number; canEdit: boolean; canAdd: boolean; canSend: boolean;
};
type Wait = { key: string; kind: LineKind; text: string; userId?: string | null; userName?: string; due?: string; err?: string };
type Patch = { user?: Person | null; due?: string };
const newKey = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short" });
const hm = (iso: string) => new Date(iso).toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hour12: false });

export default function MinutesLive({ id: id0 = "", task = "" }: { id?: string; task?: string }) {
  const { data: session } = useSession(), me = ((session?.user as any)?.id ?? "") as string;
  const router = useRouter(), confirm = useConfirm();
  const [doc, setDoc] = useState<Doc | null>(null), [carry, setCarry] = useState<Carry>(null), [fail, setFail] = useState("");
  const [draft, setDraft] = useState<{ title: string; date: string; location: string; attendees: Person[]; agenda: string } | null>(null); // 첫 줄을 적기 전
  const [wait, setWait] = useState<Wait[]>([]), [stuck, setStuck] = useState(""), [text, setText] = useState(""), [ask, setAsk] = useState("");
  const [people, setPeople] = useState<Someone[]>([]), [view, setView] = useState<"time" | "kind" | "">(""), [edit, setEdit] = useState<Line | null>(null), [sheet, setSheet] = useState<"" | "info" | "finish">("");
  const [note, setNote] = useState(""), [more, setMore] = useState(false), [openCarry, setOpenCarry] = useState<boolean | null>(null), [follow, setFollow] = useState("");
  const now = useRef({ id: id0, wait: [] as Wait[], sending: false, seq: 0, startKey: "", later: {} as Record<string, Patch>, timer: 0, gone: false }).current;
  const from = useRef<string[]>([]), composing = useRef(false); // 회의 정보를 열었을 때의 참석자 / 한글 조합 중
  const input = useRef<HTMLTextAreaElement>(null), bar = useRef<HTMLDivElement>(null);
  const store = () => (now.id ? `mnl:${now.id}` : task ? `mnl:t-${task}` : "mnl:new");

  // 아직 못 보낸 줄은 이 기기에 남긴다
  const put = useCallback((l: Wait[]) => {
    now.wait = l; setWait(l);
    try { if (l.length) localStorage.setItem(store(), JSON.stringify({ l, startKey: now.startKey })); else localStorage.removeItem(store()); } catch { /* 저장소 막힘 */ }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const patchLine = useCallback(async (lineId: string, p: Record<string, unknown>, minutesId = now.id): Promise<string> => {
    try {
      const r = await fetch(`/api/minutes/${minutesId}/lines/${lineId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(p) });
      return r.ok ? "" : (await r.json().catch(() => ({}))).error ?? "저장하지 못했어요.";
    } catch { return "인터넷 연결을 확인해 주세요."; }
  }, [now]);

  const load = useCallback(async (first = false) => {
    if (!now.id) return;
    const seq = ++now.seq;
    try {
      const r = await fetch(`/api/minutes/${now.id}${first ? "?carry=1" : ""}`, { cache: "no-store" }), d = await r.json().catch(() => ({}));
      if (seq !== now.seq) return; // 더 새로운 요청이 있다
      if (!r.ok) { if (r.status === 404) setFail(d.error ?? "회의록을 찾을 수 없어요."); return; }
      const m: Doc = d.minutes, keys = new Set(m.lines.map((l) => l.key));
      setDoc(m); setFail("");
      if (first) setCarry(d.carry ?? null);
      if (now.wait.some((w) => keys.has(w.key))) put(now.wait.filter((w) => !keys.has(w.key)));
      // 보내는 사이 고른 담당·기한
      for (const l of m.lines) {
        const p = now.later[l.key];
        if (!p) continue;
        delete now.later[l.key];
        const e = await patchLine(l.id, { ...(p.user !== undefined ? { userId: p.user?.id ?? null } : {}), ...(p.due !== undefined ? { due: p.due } : {}) });
        if (e) setNote(e); else load();
      }
    } catch { if (first) setFail("불러오지 못했어요. 인터넷 연결을 확인해 주세요."); }
  }, [now, put, patchLine]);

  const send = useCallback(async () => {
    window.clearTimeout(now.timer);
    const batch = now.wait.filter((w) => !w.err).slice(0, MAX_PASTE);
    if (now.sending || !batch.length || now.gone) return;
    now.sending = true;
    let again = 0;
    try {
      const r = await fetch("/api/minutes/lines", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        ...(now.id ? { id: now.id } : task ? { task } : { startKey: now.startKey }),
        lines: batch.map(({ key, kind, text, userId, due }) => ({ key, kind, text, userId, due })),
      }) });
      const d = await r.json().catch(() => ({}));
      if (!now.id && d.id) { // 회의록이 생겼다 — 주소를 바꿔 새로고침해도 이어지게
        const left = now.wait; put([]); now.id = d.id; put(left);
        if (!now.gone) window.history.replaceState(null, "", `/minutes/${d.id}`);
      }
      if (r.ok) { setStuck(""); await load(); if (now.wait.some((w) => !w.err)) again = 50; }
      else if (r.status === 401) setStuck("로그인이 풀렸어요. 다시 로그인하고 이 회의록을 열면 이어서 보내요. 적은 줄은 이 기기에 남아 있어요.");
      else if (r.status === 429 || r.status >= 500) { setStuck("보내지 못한 줄이 있어요. 잠시 뒤 저절로 다시 보내요."); again = 8000; }
      else { const ks = new Set(batch.map((b) => b.key)); put(now.wait.map((w) => (ks.has(w.key) ? { ...w, err: d.error ?? "적지 못했어요." } : w))); }
    } catch { setStuck("인터넷이 끊겼어요. 적은 줄은 남아 있고, 연결되면 저절로 보내요."); again = 5000; }
    now.sending = false;
    if (again && !now.gone) now.timer = window.setTimeout(send, again);
  }, [now, load, put, task]);

  useEffect(() => {
    now.gone = false;
    try { const s = JSON.parse(localStorage.getItem(store()) ?? "null"); if (s?.l?.length) { put(s.l); now.startKey = s.startKey ?? ""; } } catch { /* 없음 */ }
    if (!now.startKey) now.startKey = newKey();
    (async () => {
      if (now.id) { await load(true); send(); return; }
      try {
        const r = await fetch(`/api/minutes/prefill?${task ? `task=${task}` : "new=1"}`, { cache: "no-store" }), d = await r.json().catch(() => ({}));
        if (!r.ok) { setFail(d.error ?? "불러오지 못했어요."); return; }
        if (d.existing) { const left = now.wait; put([]); now.id = d.existing; put(left); window.history.replaceState(null, "", `/minutes/${d.existing}`); await load(true); send(); return; }
        setDraft(d.draft); setCarry(d.carry ?? null); send();
      } catch { setFail("불러오지 못했어요. 인터넷 연결을 확인해 주세요."); }
    })();
    fetch("/api/users").then((r) => r.json()).then((d) => setPeople(d.users ?? [])).catch(() => {});
    window.addEventListener("online", send);
    return () => { now.gone = true; window.clearTimeout(now.timer); window.removeEventListener("online", send); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useAutoRefresh(() => load(), ["minutes", "directive"]);
  // 첫 줄을 적기 전에 다른 사람이 먼저 시작했으면 그 회의록으로
  useAutoRefresh(async () => {
    if (now.id || !task || now.sending) return;
    const d = await fetch(`/api/minutes/prefill?task=${task}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    if (!d?.existing || now.id) return;
    const left = now.wait; put([]); now.id = d.existing; put(left); window.history.replaceState(null, "", `/minutes/${d.existing}`); load(true);
  }, ["minutes"]);
  useEffect(() => { if (!note) return; const t = window.setTimeout(() => setNote(""), 7000); return () => window.clearTimeout(t); }, [note]);

  // 휴대폰 자판 — 화면 높이는 그대로이고 보이는 부분만 줄어드는 휴대폰이 많다. 가려진 높이만큼 입력칸을 올린다
  useEffect(() => {
    const v = window.visualViewport, root = document.documentElement;
    if (!v) return;
    const fit = () => { const kb = v.scale > 1.05 ? 0 : Math.round(window.innerHeight - v.height - v.offsetTop); root.style.setProperty("--kb", `${kb > 80 ? kb : 0}px`); };
    fit(); v.addEventListener("resize", fit); v.addEventListener("scroll", fit);
    return () => { v.removeEventListener("resize", fit); v.removeEventListener("scroll", fit); root.style.removeProperty("--kb"); };
  }, []);

  // 방금 적은 줄이 입력칸 뒤에 가려지지 않게 — 입력칸 바로 위까지 올린다
  useEffect(() => {
    if (!follow) return;
    const go = () => {
      const li = document.querySelector(`.mnl-lines li[data-key="${follow}"]`), b = bar.current;
      if (!li || !b) return;
      const over = li.getBoundingClientRect().bottom + 12 - b.getBoundingClientRect().top;
      if (over > 0) window.scrollBy({ top: over });
    };
    const a = window.setTimeout(go, 30), c = window.setTimeout(go, 400); // 자판·담당 고르기가 열리며 자리가 바뀐 뒤 한 번 더
    return () => { window.clearTimeout(a); window.clearTimeout(c); };
  }, [follow]);

  function write(kind: LineKind) {
    // 한글을 조합하는 중에 누르면 마지막 글자가 다음 줄에 남는 휴대폰이 있다 — 조합을 먼저 끝낸다
    if (composing.current) { input.current?.blur(); composing.current = false; }
    const typed = input.current?.value ?? text;
    input.current?.focus();
    const rows = typed.split(/\r?\n/).map((l) => l.replace(/^\s*[·•\-*]\s+/, "").trim()).filter(Boolean).slice(0, MAX_PASTE);
    if (!rows.length) return;
    const l = rows.map((t) => ({ key: newKey(), kind, text: t.slice(0, MAX_TEXT) }));
    put([...now.wait, ...l]); setText(""); setAsk(kind === "todo" && l.length === 1 ? l[0].key : "");
    if (input.current) input.current.style.height = "";
    setFollow(l[l.length - 1].key);
    send();
  }
  /** 방금 적은 할 일의 담당·기한 — 아직 보내는 중이면 도착한 뒤에 */
  async function tell(key: string, p: Patch) {
    const l = doc?.lines.find((x) => x.key === key);
    if (l) {
      setDoc((d) => d && { ...d, lines: d.lines.map((x) => (x.key === key ? { ...x, ...(p.user !== undefined ? { user: p.user } : {}), ...(p.due !== undefined ? { due: p.due } : {}) } : x)) });
      now.seq++; // 고치기 전 모습을 받아 오던 요청은 버린다
      const e = await patchLine(l.id, { ...(p.user !== undefined ? { userId: p.user?.id ?? null } : {}), ...(p.due !== undefined ? { due: p.due } : {}) });
      if (e) setNote(e);
      load();
    } else {
      now.later[key] = { ...now.later[key], ...p };
      put(now.wait.map((w) => (w.key === key ? { ...w, ...(p.user !== undefined ? { userId: p.user?.id ?? null, userName: p.user?.name } : {}), ...(p.due !== undefined ? { due: p.due } : {}) } : w)));
    }
  }
  async function check(l: Line) {
    setDoc((d) => d && { ...d, lines: d.lines.map((x) => (x.id === l.id ? { ...x, done: !l.done } : x)) });
    const e = await patchLine(l.id, { done: !l.done });
    if (e) setNote(e);
    load();
  }
  async function checkCarry(minutesId: string, lineId: string) {
    const e = await patchLine(lineId, { done: true }, minutesId);
    if (e) { setNote(e); return; }
    setCarry((c) => c && { ...c, todos: c.todos.filter((t) => t.lineId !== lineId) });
    setNote("지난 할 일을 완료로 표시했어요.");
  }
  async function saveInfo(v: Info): Promise<string> {
    try {
      const r = await fetch(`/api/minutes/${now.id}/meta`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: v.title, date: v.date, location: v.location, guests: v.guests, attendeeIds: v.attendees.map((a) => a.id), attendeesFrom: from.current }) });
      if (!r.ok) return (await r.json().catch(() => ({}))).error ?? "저장하지 못했어요.";
      await load(); return "";
    } catch { return "인터넷 연결을 확인해 주세요."; }
  }
  async function finish(o: { todos: boolean; summary: boolean }): Promise<string> {
    try {
      const r = await fetch(`/api/minutes/${now.id}/finish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...o, seen: doc?.summaryAt ?? null }) }), d = await r.json().catch(() => ({}));
      if (!r.ok) return d.error ?? "마치지 못했어요.";
      setNote([d.already ? "요약은 그사이 다른 분이 보냈어요." : d.people ? `${d.people}명에게 보냈어요.${d.telegram < d.people ? ` 텔레그램이 연결되지 않은 ${d.people - d.telegram}명은 허브 알림으로 갔어요.` : ""}` : "회의를 마쳤어요.", d.sentTodos ? `할 일 ${d.sentTodos}개를 TODO로 보냈어요.` : "", d.failed?.length ? `회의록에만 남은 할 일: ${d.failed.map((f: any) => `${f.text} (${f.reason})`).join(", ")}` : ""].filter(Boolean).join(" "));
      setMore(false); setView(""); await load(); window.scrollTo({ top: 0, behavior: "smooth" }); return "";
    } catch { return "인터넷 연결을 확인해 주세요."; }
  }
  async function del() {
    if (!doc || !(await confirm({ title: "회의록 삭제", message: `「${doc.title}」 회의록을 지울까요?${doc.lines.some((l) => l.sent) ? " 이미 보낸 TODO는 그대로 남아요." : ""}`, confirmText: "삭제", danger: true }))) return;
    const r = await fetch(`/api/minutes/${doc.id}`, { method: "DELETE" }).catch(() => null);
    if (r?.ok) router.push("/minutes"); else setNote("지우지 못했어요.");
  }

  const head = doc ?? draft;
  const pend: Line[] = useMemo(() => wait.filter((w) => !doc?.lines.some((l) => l.key === w.key)).map((w) => ({ id: "", kind: w.kind, text: w.text, user: w.userId ? { id: w.userId, name: w.userName ?? "" } : null, due: w.due ?? "", done: false, sent: false, gone: false, by: null, at: "", mine: true, key: w.key })), [wait, doc]);
  if (fail) return <div className="mnl"><Link href="/minutes" className="mnl-back"><Icon name="chevronL" size={18} /> 회의록</Link><p className="muted-note">{fail}</p></div>;
  if (!head) return <div className="mnl"><p className="muted-note">불러오는 중…</p></div>;

  const lines = [...(doc?.lines ?? []), ...pend], done = !!doc?.finishedAt, mode = view || (done ? "kind" : "time"), canAdd = doc ? doc.canAdd : true;
  const sections = (doc?.sections ?? (draft?.agenda ? [{ title: "안건", body: draft.agenda }] : [])).filter((s) => s.body.trim()), asked = ask ? lines.find((l) => l.key === ask) : null;
  const showCarry = openCarry ?? (lines.length === 0), unsentTodo = lines.filter((l) => l.kind === "todo" && l.user && !l.sent && !l.done).length;
  const row = (l: Line) => {
    const w = l.id ? null : wait.find((x) => x.key === l.key), can = !!l.id && !l.sent && (l.mine || doc!.canEdit), k = kindOf(l.kind);
    const body = <><span className="t">{l.text}</span>
      {l.kind === "todo" && <span className="who">{l.user ? <b>{l.user.id === me ? "나" : l.user.name}</b> : <i>담당 없음</i>}{l.due && <> · {dueName(l.due)}까지</>}{l.sent && <em>{l.gone ? "TODO 지워짐" : l.done ? "TODO 완료" : "TODO로 보냄"}</em>}</span>}
      <span className="by">{w ? (w.err ?? "보내는 중…") : `${l.mine ? "나" : l.by?.name ?? ""} · ${hm(l.at)}`}</span></>;
    return (
      <li key={l.key || l.id} data-key={l.key} className={`${l.kind}${l.done ? " done" : ""}${w ? " wait" : ""}${w?.err ? " err" : ""}`}>
        {l.kind === "todo" && l.id ? <input type="checkbox" checked={l.done} disabled={l.sent || !canAdd} aria-label={`${l.text} 완료`} onChange={() => check(l)} /> : <span className="k" role="img" aria-label={k.label}>{k.icon}</span>}
        {can ? <button type="button" className="b" onClick={() => setEdit(l)}>{body}</button> : <div className="b">{body}</div>}
        {w?.err && <button type="button" className="x" onClick={() => put(now.wait.filter((x) => x.key !== l.key))}>지우기</button>}
      </li>
    );
  };

  return (
    <div className={`mnl${canAdd && (!done || more) ? " writing" : ""}`}>
      <Link href="/minutes" className="mnl-back"><Icon name="chevronL" size={18} /> 회의록</Link>
      <header className="mnl-head">
        <div><h1>{head.title}</h1><span className={`st${done ? " ok" : ""}`}>{done ? "마친 회의" : doc ? "적는 중" : "시작 전"}</span></div>
        <p>{day(head.date)}{head.location && ` · ${head.location}`}</p>
        <p className="who">참석 {head.attendees.length}명{head.attendees.length > 0 && ` · ${head.attendees.map((a) => a.name).join(", ")}`}{doc?.guests && `, ${doc.guests}`}
          {doc?.canEdit && <button type="button" onClick={() => setSheet("info")}>고치기</button>}</p>
      </header>

      {note && <p className="mnl-toast" role="status">{note}</p>}
      {doc && done && (doc.since > 0 || (doc.canSend && unsentTodo > 0)) && doc.canEdit && !more && (
        <p className="mnl-again">{doc.since > 0 ? `보낸 뒤에 ${doc.since}줄이 더해졌어요.` : `아직 TODO로 보내지 않은 할 일이 ${unsentTodo}개 있어요.`}<button type="button" onClick={() => setSheet("finish")}>정리해서 보내기</button></p>)}

      {carry && (
        <section className="mnl-carry">
          <button type="button" className="h" aria-expanded={showCarry} onClick={() => setOpenCarry(!showCarry)}><b>지난 회의에서 이어진 것</b><em>{[carry.decisions.length && `정한 것 ${carry.decisions.length}`, carry.todos.length && `안 끝난 할 일 ${carry.todos.length}`].filter(Boolean).join(" · ")}</em><Icon name={showCarry ? "chevronL" : "chevronR"} size={16} /></button>
          {showCarry && <div>
            {carry.todos.length > 0 && <><h3>아직 안 끝난 할 일</h3><ul>{carry.todos.map((t, i) => <li key={t.lineId ?? i}>
              {t.canCheck && t.lineId ? <input type="checkbox" checked={false} aria-label={`${t.text} 완료`} onChange={() => checkCarry(t.minutesId, t.lineId!)} /> : <span className="k" aria-hidden>👉</span>}
              <span>{t.text}<em>{[t.user || "담당 없음", t.due && `${dueName(t.due)}까지`, `${t.from} 회의`, !t.canCheck && "TODO에서 완료하면 사라져요"].filter(Boolean).join(" · ")}</em></span></li>)}</ul></>}
            {carry.decisions.length > 0 && <><h3>지난번에 정한 것</h3><ul>{carry.decisions.map((d, i) => <li key={i}><span className="k" aria-hidden>✅</span><span>{d}</span></li>)}</ul></>}
            <Link href={`/minutes/${carry.id}`}>{day(carry.date)} 「{carry.title}」 보기</Link>
          </div>}
        </section>
      )}

      {sections.map((s, i) => <section className="mnl-sec" key={i}><h2>{s.title}</h2><p>{s.body}</p></section>)}
      {doc && <MinutesTodos m={doc} onDone={() => load()} />}

      {lines.length > 0 ? <>
        <div className="mnl-view"><div className="seg" role="group" aria-label="보는 방법">
          <button type="button" className={mode === "time" ? "on" : ""} aria-pressed={mode === "time"} onClick={() => setView("time")}>적은 순서</button>
          <button type="button" className={mode === "kind" ? "on" : ""} aria-pressed={mode === "kind"} onClick={() => setView("kind")}>정리해서</button>
        </div></div>
        {mode === "time" ? <ul className="mnl-lines">{lines.map(row)}</ul>
          : KINDS.map((k) => { const l = lines.filter((x) => x.kind === k.key); return l.length > 0 && <section key={k.key} className="mnl-group"><h2>{k.label} <em>{l.length}</em></h2><ul className="mnl-lines">{l.map(row)}</ul></section>; })}
      </> : !done && canAdd && !(doc && sections.length) ? (
        <div className="mnl-empty"><b>한 줄 적고, 무엇인지 골라 주세요</b><p>정한 것·할 일·메모 가운데 하나를 누르면 바로 적혀요. 참석한 분들도 같이 적을 수 있어요.</p>
          {!doc && <Link href={task ? `/minutes?form=${task}` : "/minutes?form=new"}>양식 칸을 채워서 쓰기</Link>}</div>) : null}

      {doc && <div className="mnl-tools">
        {doc.taskId && <a href={`/calendar?task=${doc.taskId}`}>달력 일정 보기</a>}
        {doc.canEdit && (doc.templateName || doc.sections!.some((s) => s.body.trim())) && <Link href={`/minutes?edit=${doc.id}`}>{doc.templateName ? "양식 칸 고치기" : "안건 고치기"}</Link>}
        <button type="button" onClick={() => window.print()}>인쇄</button>
        {doc.canEdit && <button type="button" className="danger" onClick={del}>회의록 삭제</button>}
      </div>}

      {canAdd && (done && !more ? <div className="mnl-bar slim"><button type="button" className="btn btn-line" onClick={() => { flushSync(() => setMore(true)); input.current?.focus(); /* 누른 그 순간에 잡아야 아이폰에서 자판이 열린다 */ }}><Icon name="plus" size={16} /> 더 적기</button></div> : (
        // 단추를 누를 때 글쓰기 칸에서 벗어나지 않게 — 휴대폰 자판이 닫히며 화면이 밀려 눌림이 빗나가지 않는다
        <div ref={bar} className="mnl-bar" onMouseDown={(e) => { if ((e.target as HTMLElement).closest("button")) e.preventDefault(); }}>
          {stuck && <p className="mnl-stuck" role="alert">{stuck}{stuck.startsWith("로그인") && <a href="/login">로그인</a>}</p>}
          {asked && asked.kind === "todo" && !asked.sent && <div className="mnl-ask"><p><span>「{asked.text}」</span><button type="button" onClick={() => setAsk("")}>닫기</button></p>
            <WhoWhen key={ask} user={asked.user} due={asked.due} attendees={head.attendees} people={people} me={me} onChange={(p) => tell(ask, p)} /></div>}
          <textarea ref={input} value={text} rows={1} placeholder="회의 내용을 한 줄 적어 주세요" aria-label="회의 내용 한 줄"
            onChange={(e) => { setText(e.target.value); e.target.style.height = "auto"; e.target.style.height = `${Math.min(140, e.target.scrollHeight + 2)}px`; }}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); write("memo"); } }} />
          <div className="mnl-kinds">
            {KINDS.map((k) => <button type="button" key={k.key} className={`${k.key}${text.trim() ? " on" : ""}`} onClick={() => write(k.key)}>{k.icon} {k.label}</button>)}
          </div>
          {doc?.canEdit && !done && !(asked && asked.kind === "todo") && (doc.lines.length > 0 || sections.length > 0) && <button type="button" className="mnl-fin" disabled={pend.length > 0} onClick={() => setSheet("finish")}>회의 마치기</button>}
        </div>))}

      {edit && <LineSheet key={edit.id} line={edit} attendees={head.attendees} people={people} me={me} onClose={() => setEdit(null)}
        onSave={async (p) => { const e = await patchLine(edit.id, p); if (!e) load(); return e; }}
        onDelete={async () => { try { const r = await fetch(`/api/minutes/${now.id}/lines/${edit.id}`, { method: "DELETE" }); if (!r.ok) return (await r.json().catch(() => ({}))).error ?? "지우지 못했어요."; load(); return ""; } catch { return "인터넷 연결을 확인해 주세요."; } }} />}
      {sheet === "info" && doc && <InfoSheet onOpen={() => { from.current = doc.attendees.map((a) => a.id); }} info={{ title: doc.title, date: doc.date, location: doc.location, guests: doc.guests, attendees: doc.attendees }} people={people} onSave={saveInfo} onClose={() => setSheet("")} />}
      {sheet === "finish" && doc && <FinishSheet lines={doc.lines} attendees={doc.attendees} me={me} canSend={doc.canSend} again={!!doc.summaryAt} since={doc.since} onRun={finish} onClose={() => setSheet("")} />}
    </div>
  );
}
