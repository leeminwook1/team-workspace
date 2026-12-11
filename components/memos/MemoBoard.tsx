"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { DateField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";

// 확인·논의·결정 필요 메모 — "누구에게 물어볼 것"을 적어 두고 사람별로 모아 본다.
// 받는 사람에게 알림이 가고(선택), 확인되면 닫거나 일정(미정)·할 일로 바꾼다.
type Person = { id: string; name: string; team?: string; role?: string };
type Memo = {
  id: string; kind: "check" | "discuss" | "decide"; text: string; ask: Person | null; author: Person | null;
  event: { id: string; title: string } | null; dueDate: string | null; visibility: "me" | "leads" | "all";
  status: "open" | "resolved"; resolution: string; resolvedAt: string | null; convertedTo: string; createdAt: string;
  mine: boolean; askedMe: boolean; canEdit: boolean; canResolve: boolean;
};
const KIND: Record<Memo["kind"], { label: string; emoji: string; color: string }> = {
  check: { label: "확인", emoji: "🔍", color: "#3182f6" },
  discuss: { label: "논의", emoji: "💬", color: "#12b3a6" },
  decide: { label: "결정", emoji: "⚖️", color: "#f0466e" },
};
const VIS: Record<Memo["visibility"], string> = { me: "🔒 나만(받는 사람 포함)", leads: "👔 과장 이상", all: "👀 모두" };
const ROLE_KO: Record<string, string> = { leader: "과장", vice_leader: "부과장", member: "과원", manager: "부장", deputy: "총교관", secretary: "서무" };
const md = (iso: string) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()}`; };
const overdue = (m: Memo) => m.status === "open" && !!m.dueDate && new Date(m.dueDate).getTime() < new Date().setHours(0, 0, 0, 0);

export default function MemoBoard() {
  const [list, setList] = useState<Memo[] | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [tab, setTab] = useState<"people" | "tome" | "done">("people");
  const [kindF, setKindF] = useState<"" | Memo["kind"]>("");
  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/memos");
      if (!r.ok) throw new Error();
      setList((await r.json()).memos ?? []); setLoadErr(false);
    } catch { setLoadErr(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["memo"]);

  const all = (list ?? []).filter((m) => !kindF || m.kind === kindF);
  const openMine = all.filter((m) => m.status === "open" && m.mine);
  const toMe = all.filter((m) => m.status === "open" && m.askedMe && !m.mine);
  const done = all.filter((m) => m.status === "resolved");
  // 사람별 묶음 — 받는 사람마다 (없으면 "나 혼자 메모")
  const groups = useMemo(() => {
    const g = new Map<string, { person: Person | null; items: Memo[] }>();
    for (const m of openMine) {
      const k = m.ask?.id ?? "_";
      if (!g.has(k)) g.set(k, { person: m.ask, items: [] });
      g.get(k)!.items.push(m);
    }
    return Array.from(g.values()).sort((a, b) => (a.person ? 0 : 1) - (b.person ? 0 : 1) || b.items.length - a.items.length);
  }, [openMine]);

  return (
    <div className="memo-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">확인 필요</h1>
          <p className="page-sub">누구에게 확인·논의·결정할 것을 적어 두고 사람별로 모아 봐요. 받는 사람에게 알림이 가고, 확인되면 닫거나 일정·할 일로 바꿔요.</p>
        </div>
      </div>
      <MemoForm onSaved={load} />
      <div className="memo-bar">
        <div className="seg" role="tablist">
          <button className={tab === "people" ? "on" : ""} onClick={() => setTab("people")}>사람별 <b>{openMine.length}</b></button>
          <button className={tab === "tome" ? "on" : ""} onClick={() => setTab("tome")}>나에게 온 요청 <b>{toMe.length}</b></button>
          <button className={tab === "done" ? "on" : ""} onClick={() => setTab("done")}>닫힌 것 <b>{done.length}</b></button>
        </div>
        <div className="tf-chips">
          <button className={`chip chip-btn${!kindF ? " sel" : ""}`} onClick={() => setKindF("")}>전체</button>
          {(Object.keys(KIND) as Memo["kind"][]).map((k) => <button key={k} className={`chip chip-btn${kindF === k ? " sel" : ""}`} onClick={() => setKindF(k)}>{KIND[k].emoji} {KIND[k].label}</button>)}
        </div>
      </div>
      {loadErr ? <LoadError onRetry={load} /> : !list ? <p className="muted-note">불러오는 중…</p> : (
        <>
          {tab === "people" && (groups.length === 0 ? <p className="muted-note">열린 메모가 없어요. 위에서 확인할 것을 적어 보세요.</p> : (
            <div className="memo-groups">
              {groups.map((g) => (
                <section key={g.person?.id ?? "_"} className="card memo-group">
                  <h2>{g.person ? <>👤 {g.person.name}<em>에게</em></> : <>📝 나 혼자 메모</>} <span>{g.items.length}</span></h2>
                  {g.items.map((m) => <MemoRow key={m.id} m={m} onChanged={load} />)}
                </section>
              ))}
            </div>
          ))}
          {tab === "tome" && (toMe.length === 0 ? <p className="muted-note">나에게 온 확인 요청이 없어요.</p> : (
            <section className="card memo-group">{toMe.map((m) => <MemoRow key={m.id} m={m} onChanged={load} />)}</section>
          ))}
          {tab === "done" && (done.length === 0 ? <p className="muted-note">닫힌 메모가 없어요.</p> : (
            <section className="card memo-group">{done.map((m) => <MemoRow key={m.id} m={m} onChanged={load} />)}</section>
          ))}
        </>
      )}
    </div>
  );
}

function MemoRow({ m, onChanged }: { m: Memo; onChanged: () => void }) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const k = KIND[m.kind];
  async function call(body: any, method = "PATCH") {
    setBusy(true);
    const r = await fetch(`/api/memos/${m.id}`, { method, headers: { "Content-Type": "application/json" }, ...(method === "PATCH" ? { body: JSON.stringify(body) } : {}) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { await confirm({ title: "알림", message: d.error ?? "처리하지 못했어요.", confirmText: "확인", alert: true }); return null; }
    onChanged();
    return d;
  }
  const [cType, cId] = m.convertedTo.split(":");
  return (
    <div className={`memo-row${m.status === "resolved" ? " done" : ""}${overdue(m) ? " late" : ""}`}>
      <span className="memo-kind" style={{ color: k.color, background: `color-mix(in srgb, ${k.color} 12%, transparent)` }}>{k.emoji} {k.label}</span>
      <div className="memo-body">
        <p className="memo-text">{m.text}</p>
        <p className="memo-meta">
          {m.askedMe && !m.mine && m.author && <span>✍️ {m.author.name}님 요청</span>}
          {m.mine && m.ask && m.status === "resolved" && <span>👤 {m.ask.name}</span>}
          {m.event && <Link href={`/events/${m.event.id}`}>🎯 {m.event.title}</Link>}
          {m.dueDate && <span className={overdue(m) ? "memo-late" : ""}>⏰ {md(m.dueDate)}까지{overdue(m) ? " 지남" : ""}</span>}
          {m.mine && <span>{VIS[m.visibility]}</span>}
        </p>
        {m.status === "resolved" && (m.resolution || cType) && (
          <p className="memo-res">
            {m.resolution && <>→ {m.resolution}</>}
            {cType === "task" && <Link href={`/calendar?task=${cId}`}> 📅 일정으로 바꿈</Link>}
            {cType === "todo" && <Link href="/directives"> ☑ 할 일로 바꿈</Link>}
          </p>
        )}
      </div>
      <div className="memo-acts">
        {m.status === "open" && m.canResolve && (
          <button className="btn btn-primary btn-xs" disabled={busy} onClick={() => {
            const t = window.prompt(m.askedMe && !m.mine ? "답을 남겨 주세요 (요청한 사람에게 알림이 가요)" : "확인 결과를 남겨 주세요 (선택)", "");
            if (t !== null) call({ resolve: true, resolution: t });
          }}>✅ {m.askedMe && !m.mine ? "답하기" : "확인됨"}</button>
        )}
        {m.status === "open" && m.canEdit && !m.convertedTo && (
          <>
            <button className="btn btn-line btn-xs" disabled={busy} onClick={async () => {
              if (await confirm({ title: "일정으로", message: "‘미정’ 일정으로 만들어요(점선·알림 없음). 달력에서 다듬고 확정하세요.", confirmText: "만들기" })) {
                const d = await call({ convert: "task" });
                if (d?.convertedTo) window.location.href = `/calendar?task=${d.convertedTo.split(":")[1]}`;
              }
            }}>📅 일정으로</button>
            <button className="btn btn-line btn-xs" disabled={busy} onClick={async () => {
              if (await confirm({ title: "할 일로", message: m.ask ? `${m.ask.name}님에게 TODO로 보내요 (지시할 수 없으면 내 직접 할 일로).` : "내 직접 할 일(TODO)로 만들어요.", confirmText: "만들기" })) call({ convert: "todo" });
            }}>☑ 할 일로</button>
          </>
        )}
        {m.status === "resolved" && m.canResolve && <button className="btn btn-ghost btn-xs" disabled={busy} onClick={() => call({ reopen: true })}>다시 열기</button>}
        {m.canEdit && <button className="btn btn-ghost btn-xs" disabled={busy} onClick={async () => { if (await confirm({ title: "메모 지우기", message: "이 메모를 지울까요?", confirmText: "지우기", danger: true })) call({}, "DELETE"); }}>지우기</button>}
      </div>
    </div>
  );
}

function MemoForm({ onSaved }: { onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Memo["kind"]>("check");
  const [text, setText] = useState("");
  const [ask, setAsk] = useState<Person | null>(null);
  const [q, setQ] = useState("");
  const [people, setPeople] = useState<Person[]>([]);
  const [events, setEvents] = useState<{ id: string; title: string }[]>([]);
  const [eventId, setEventId] = useState("");
  const [due, setDue] = useState("");
  const [vis, setVis] = useState<Memo["visibility"]>("me");
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (!open || people.length) return;
    fetch("/api/users").then((r) => r.json()).then((d) => setPeople((d.users ?? []).filter((u: any) => u.role !== "admin"))).catch(() => {});
    fetch("/api/events").then((r) => r.json()).then((d) => setEvents((d.events ?? []).filter((e: any) => !e.closedAt).map((e: any) => ({ id: e.id, title: e.title })))).catch(() => {});
  }, [open, people.length]);
  const matches = q.trim() ? people.filter((p) => p.name.includes(q.trim()) || (p.team ?? "").includes(q.trim())).slice(0, 8) : [];

  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr("");
    if (!text.trim()) { setErr("내용을 적어 주세요."); return; }
    setBusy(true);
    const r = await fetch("/api/memos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, text, askUserId: ask?.id ?? null, eventId: eventId || null, dueDate: due ? `${due}T23:59:00+09:00` : null, visibility: vis, notify }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setErr(d.error ?? "저장하지 못했어요."); return; }
    setText(""); setAsk(null); setQ(""); setEventId(""); setDue(""); onSaved();
  }

  if (!open) return <button className="memo-add" onClick={() => setOpen(true)}>+ 확인할 것 적기 <span>예) 김과장에게 — 리허설 음향 장비 대여 가능한지</span></button>;
  return (
    <form className="card memo-form" onSubmit={save}>
      <div className="tf-chips">
        {(Object.keys(KIND) as Memo["kind"][]).map((k) => <button type="button" key={k} className={`chip chip-btn${kind === k ? " sel" : ""}`} onClick={() => setKind(k)}>{KIND[k].emoji} {KIND[k].label} 필요</button>)}
      </div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="무엇을 확인·논의·결정해야 하나요?" rows={2} maxLength={1000} autoFocus />
      <div className="memo-form-grid">
        <div className="field">
          <label>누구에게</label>
          {ask ? <span className="chip">{ask.name}{ask.team ? ` · ${ask.team}` : ""}<button type="button" onClick={() => setAsk(null)} aria-label="빼기">×</button></span> : (
            <>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름 검색 (없으면 나 혼자 메모)" />
              {matches.length > 0 && <div className="mn-suggest">{matches.map((p) => <button type="button" key={p.id} onClick={() => { setAsk(p); setQ(""); }}>{p.name}<em>{[p.team, ROLE_KO[p.role ?? ""]].filter(Boolean).join(" · ")}</em></button>)}</div>}
            </>
          )}
        </div>
        <div className="field">
          <label>행사 (선택)</label>
          <select value={eventId} onChange={(e) => setEventId(e.target.value)}>
            <option value="">없음</option>
            {events.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
          </select>
        </div>
        <div className="field"><label>언제까지 (선택)</label><DateField value={due} onChange={setDue} clearable placeholder="기한 없음" /></div>
        <div className="field">
          <label>공개 범위</label>
          <select value={vis} onChange={(e) => setVis(e.target.value as Memo["visibility"])}>
            <option value="me">🔒 나만 (받는 사람 포함)</option>
            <option value="leads">👔 과장 이상</option>
            <option value="all">👀 모두</option>
          </select>
        </div>
      </div>
      {ask && <label className="memo-notify"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> {ask.name}님에게 알리기 (텔레그램 포함)</label>}
      {err && <p className="err-msg">{err}</p>}
      <div className="modal-actions">
        <button type="button" className="btn btn-line" onClick={() => setOpen(false)}>닫기</button>
        <button className="btn btn-primary" disabled={busy}>{busy ? "저장 중…" : "저장"}</button>
      </div>
    </form>
  );
}
