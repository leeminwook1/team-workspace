"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { DateField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import "./memos.css";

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
  const [tab, setTab] = useState<"people" | "tome" | "shared" | "done">("people");
  const firstLoad = useRef(true);
  const [kindF, setKindF] = useState<"" | Memo["kind"]>("");
  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/memos");
      if (!r.ok) throw new Error();
      const memos: Memo[] = (await r.json()).memos ?? [];
      setList(memos); setLoadErr(false);
      // 처음 열 때 나에게 온 요청이 있으면 그 탭부터 — 받은 사람이 바로 답하게
      if (firstLoad.current) { firstLoad.current = false; if (memos.some((m) => m.status === "open" && m.askedMe && !m.mine)) setTab("tome"); }
    } catch { setLoadErr(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["memo"]);

  const all = (list ?? []).filter((m) => !kindF || m.kind === kindF);
  const openMine = all.filter((m) => m.status === "open" && m.mine);
  const toMe = all.filter((m) => m.status === "open" && m.askedMe && !m.mine);
  // 다른 사람이 공개 범위(과장 이상·모두)로 열어 둔 메모 — 내 것도, 나에게 온 것도 아니지만 볼 수 있는 것
  const shared = all.filter((m) => m.status === "open" && !m.mine && !m.askedMe);
  const done = all.filter((m) => m.status === "resolved" && (m.mine || m.askedMe));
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
          <p className="page-sub">누구에게 물어볼 것·정할 것을 메모해 두는 곳이에요. 받는 사람에게 알림이 가고, 답이 오면 알려 드려요.</p>
        </div>
      </div>
      <MemoForm onSaved={load} />
      <div className="memo-bar">
        <div className="seg" role="tablist">
          <button className={tab === "people" ? "on" : ""} onClick={() => setTab("people")}>사람별 <b>{openMine.length}</b></button>
          <button className={tab === "tome" ? "on" : ""} onClick={() => setTab("tome")}>나에게 온 요청 <b className={toMe.length ? "memo-cnt-hot" : ""}>{toMe.length}</b></button>
          {shared.length > 0 && <button className={tab === "shared" ? "on" : ""} onClick={() => setTab("shared")}>공유된 것 <b>{shared.length}</b></button>}
          <button className={tab === "done" ? "on" : ""} onClick={() => setTab("done")}>닫힌 것 <b>{done.length}</b></button>
        </div>
        <div className="tf-chips">
          <button className={`chip chip-btn${!kindF ? " sel" : ""}`} onClick={() => setKindF("")}>전체</button>
          {(Object.keys(KIND) as Memo["kind"][]).map((k) => <button key={k} className={`chip chip-btn${kindF === k ? " sel" : ""}`} onClick={() => setKindF(k)}>{KIND[k].emoji} {KIND[k].label}</button>)}
        </div>
      </div>
      {loadErr ? <LoadError onRetry={load} /> : !list ? <p className="muted-note">불러오는 중…</p> : (
        <>
          {tab === "people" && (groups.length === 0 ? (list.some((m) => m.mine) ? <p className="muted-note">열린 메모가 없어요. 다 확인했어요 👍</p> : <MemoIntro />) : (
            <div className="memo-groups">
              {groups.map((g) => (
                <section key={g.person?.id ?? "_"} className="card memo-group">
                  <h2>{g.person ? <>👤 {g.person.name}<em>에게</em></> : <>📝 나 혼자 메모</>} <span>{g.items.length}</span></h2>
                  {g.items.map((m) => <MemoRow key={m.id} m={m} onChanged={load} />)}
                </section>
              ))}
            </div>
          ))}
          {tab === "tome" && (toMe.length === 0 ? <p className="muted-note">나에게 온 확인 요청이 없어요. 누가 나에게 물어보면 여기와 텔레그램으로 알려 드려요.</p> : (
            <section className="card memo-group">{toMe.map((m) => <MemoRow key={m.id} m={m} onChanged={load} />)}</section>
          ))}
          {tab === "shared" && (shared.length === 0 ? <p className="muted-note">공유된 메모가 없어요.</p> : (
            <section className="card memo-group">{shared.map((m) => <MemoRow key={m.id} m={m} onChanged={load} />)}</section>
          ))}
          {tab === "done" && (done.length === 0 ? <p className="muted-note">닫힌 메모가 없어요.</p> : (
            <section className="card memo-group">{done.map((m) => <MemoRow key={m.id} m={m} onChanged={load} />)}</section>
          ))}
        </>
      )}
    </div>
  );
}

// 아직 메모가 없을 때 — 무엇에 쓰는지 예시로
function MemoIntro() {
  return (
    <div className="card memo-intro">
      <b>이럴 때 적어 두세요</b>
      <ul>
        <li><span>🔍 확인</span> 김과장님께 — 리허설 날 음향 장비 빌릴 수 있는지</li>
        <li><span>💬 논의</span> 부과장님과 — 다음 주 촬영 인원 나누기</li>
        <li><span>⚖️ 결정</span> 과장님께 — 포스터 시안 A·B 중 하나 고르기</li>
      </ul>
      <p>받는 사람을 고르면 알림(텔레그램 포함)이 가고, 답이 오면 알려 드려요. 사람을 안 고르면 나만 보는 메모가 돼요.<br />텔레그램에서 <code>/확인 내용 @이름</code>으로도 보낼 수 있어요.</p>
    </div>
  );
}

function MemoRow({ m, onChanged }: { m: Memo; onChanged: () => void }) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [ans, setAns] = useState<string | null>(null); // 답·확인 결과 입력 중
  const [sent, setSent] = useState(false); // 답·확인 처리됨 — 목록이 다시 불러와질 때까지 표시
  const k = KIND[m.kind];
  const answering = m.askedMe && !m.mine; // 받은 사람이 답하기 (쓴 사람은 확인됨으로 닫기)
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
        {m.status === "open" && sent && <span className="memo-ok">✅ {answering ? "답을 보냈어요" : "닫았어요"}</span>}
        {m.status === "open" && m.canResolve && ans === null && !sent && (
          <button className="btn btn-primary btn-xs" disabled={busy} onClick={() => setAns("")}>{answering ? "답하기" : "확인됨"}</button>
        )}
        {m.status === "open" && m.canEdit && !m.convertedTo && ans === null && !sent && (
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
        {m.canEdit && ans === null && <button className="btn btn-ghost btn-xs" disabled={busy} onClick={async () => { if (await confirm({ title: "메모 지우기", message: "이 메모를 지울까요?", confirmText: "지우기", danger: true })) call({}, "DELETE"); }}>지우기</button>}
      </div>
      {ans !== null && (
        <form className="memo-answer" onSubmit={async (e) => {
          e.preventDefault();
          if (answering && !ans.trim()) return;
          if (await call({ resolve: true, resolution: ans.trim() })) { setAns(null); setSent(true); }
        }}>
          <textarea value={ans} onChange={(e) => setAns(e.target.value)} rows={2} maxLength={1000} autoFocus
            placeholder={answering ? `${m.author?.name ?? "요청한 사람"}님에게 보낼 답을 적어 주세요` : "어떻게 됐는지 적어 두면 좋아요 (안 적어도 돼요)"}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); if (e.key === "Escape") setAns(null); }} />
          <div className="memo-answer-acts">
            <button type="button" className="btn btn-line btn-xs" onClick={() => setAns(null)}>취소</button>
            <button className="btn btn-primary btn-xs" disabled={busy || (answering && !ans.trim())}>{busy ? "보내는 중…" : answering ? "답 보내기" : "확인됨으로 닫기"}</button>
          </div>
        </form>
      )}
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
  const [more, setMore] = useState(false); // 행사·기한·공개 범위 펼치기
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  useEffect(() => {
    if (!open || people.length) return;
    fetch("/api/users").then((r) => r.json()).then((d) => setPeople((d.users ?? []).filter((u: any) => u.role !== "admin"))).catch(() => {});
    fetch("/api/events").then((r) => r.json()).then((d) => setEvents((d.events ?? []).filter((e: any) => !e.closedAt).map((e: any) => ({ id: e.id, title: e.title })))).catch(() => {});
  }, [open, people.length]);
  const matches = q.trim() ? people.filter((p) => p.name.includes(q.trim()) || (p.team ?? "").includes(q.trim())).slice(0, 8) : [];

  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(""); setOk("");
    if (!text.trim()) { setErr("내용을 적어 주세요."); return; }
    setBusy(true);
    const r = await fetch("/api/memos", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, text, askUserId: ask?.id ?? null, eventId: eventId || null, dueDate: due ? `${due}T23:59:00+09:00` : null, visibility: vis, notify }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setErr(d.error ?? "저장하지 못했어요."); return; }
    setOk(ask ? (notify ? `${ask.name}님에게 보냈어요. 답이 오면 알려 드릴게요.` : `${ask.name}님 앞으로 메모했어요 (알림은 안 보냈어요).`) : "나만 보는 메모로 남겼어요.");
    setText(""); setAsk(null); setQ(""); setEventId(""); setDue(""); onSaved();
  }

  if (!open) return <button className="memo-add" onClick={() => setOpen(true)}>+ 확인할 것 적기 <span>예) 김과장에게 — 리허설 음향 장비 대여 가능한지</span>{ok && <em className="memo-ok">✅ {ok}</em>}</button>;
  const extras = [events.find((x) => x.id === eventId)?.title && `🎯 ${events.find((x) => x.id === eventId)!.title}`, due && `⏰ ${Number(due.slice(5, 7))}/${Number(due.slice(8))}까지`, vis !== "me" && VIS[vis]].filter(Boolean);
  return (
    <form className="card memo-form" onSubmit={save}>
      <div className="tf-chips">
        {(Object.keys(KIND) as Memo["kind"][]).map((k) => <button type="button" key={k} className={`chip chip-btn${kind === k ? " sel" : ""}`} onClick={() => setKind(k)}>{KIND[k].emoji} {KIND[k].label} 필요</button>)}
      </div>
      <textarea value={text} onChange={(e) => { setText(e.target.value); if (ok) setOk(""); }} placeholder="무엇을 확인·논의·결정해야 하나요?" rows={2} maxLength={1000} autoFocus
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.form?.requestSubmit(); }} />
      <div className="field memo-ask">
          <label>누구에게 <em className="tf-label-sub">안 고르면 나만 보는 메모</em></label>
          {ask ? <span className="chip">{ask.name}{ask.team ? ` · ${ask.team}` : ""}<button type="button" onClick={() => setAsk(null)} aria-label="빼기">×</button></span> : (
            <>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름이나 과로 찾기" />
              {q.trim() && people.length === 0 && <p className="memo-hint">사람 목록 불러오는 중…</p>}
              {q.trim() && people.length > 0 && matches.length === 0 && <p className="memo-hint">‘{q.trim()}’에 맞는 사람이 없어요.</p>}
              {matches.length > 0 && <div className="mn-suggest">{matches.map((p) => <button type="button" key={p.id} onClick={() => { setAsk(p); setQ(""); }}>{p.name}<em>{[p.team, ROLE_KO[p.role ?? ""]].filter(Boolean).join(" · ")}</em></button>)}</div>}
            </>
          )}
      </div>
      {ask && <label className="memo-notify"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> {ask.name}님에게 알리기 (텔레그램 포함)</label>}
      <button type="button" className="memo-more" aria-expanded={more} onClick={() => setMore((v) => !v)}>
        {more ? "▾" : "▸"} 프로젝트·기한·공개 범위 {!more && (extras.length ? <span>{extras.join(" · ")}</span> : <span>안 정해도 돼요</span>)}
      </button>
      {more && (
      <div className="memo-form-grid">
        <div className="field">
          <label>프로젝트 (선택)</label>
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
      )}
      {err && <p className="err-msg">{err}</p>}
      {ok && <p className="memo-ok">✅ {ok}</p>}
      <div className="modal-actions">
        <button type="button" className="btn btn-line" onClick={() => { setOpen(false); setErr(""); }}>접기</button>
        <button className="btn btn-primary" disabled={busy || !text.trim()}>{busy ? "저장 중…" : ask && notify ? "보내기" : "저장"}</button>
      </div>
    </form>
  );
}
