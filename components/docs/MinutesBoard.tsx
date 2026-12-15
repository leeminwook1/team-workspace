"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { parseTodoLines, isTodoSection, type ParsedTodo } from "@/lib/minutesTodos";
import { ModalClose } from "@/components/ModalClose";
import { DateField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import { Icon } from "@/components/icons";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import "./minutes.css";

// 회의록 — 양식(관리자 > 양식 관리)을 골라 항목별로 채운다.
// 부장단·관리자는 모든 과 회의록 + 과 밖 회의(부장단 회의), 그 외는 우리 과·내가 참석·내가 쓴 회의록
type Team = { id: string; name: string; color: string };
type Person = { id: string; name: string };
type Section = { title: string; body: string };
type Template = { id: string; name: string; isDefault: boolean; sections: { title: string; hint: string }[] };
type Todo = { title: string; userName: string; directiveId: string; done: boolean; gone: boolean };
type Item = {
  id: string; title: string; date: string; location: string; team: Team | null; templateName: string;
  attendees: Person[]; guests: string; author: Person | null; sections?: Section[]; preview?: string; canEdit: boolean;
  taskId?: string | null; todos?: Todo[];
};
// 달력 일정에서 쓸 때 채워 넣는 값
type Draft = { title: string; date: string; location: string; teamId: string | null; attendees: Person[]; taskId: string ; agenda?: string };
const SENDERS = ["admin", "manager", "deputy", "secretary", "leader", "vice_leader"]; // TODO를 보낼 수 있는 직급

const fmt = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric", weekday: "short" });
const todayKst = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

export default function MinutesBoard({ teams, seesAll }: { teams: Team[]; seesAll: boolean }) {
  const [list, setList] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState(false);
  const [team, setTeam] = useState(""); // 부장단: "" 전체 / id / "none" 과 밖 회의
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Item | null>(null);
  const [edit, setEdit] = useState<Item | "new" | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null); // 달력 일정에서 열었을 때

  // /minutes?task=… — 달력 일정에서 왔으면 그 일정의 회의록(있으면) 열기, 없으면 채운 초안으로 쓰기
  useEffect(() => {
    const task = new URLSearchParams(window.location.search).get("task");
    if (!task) return;
    fetch(`/api/minutes/prefill?task=${task}`).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (d?.existing) openItem(d.existing);
      else if (d?.draft) { setDraft(d.draft); setEdit("new"); }
    }).catch(() => {});
    window.history.replaceState(null, "", "/minutes");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    try {
      const sp = new URLSearchParams();
      if (team) sp.set("team", team);
      if (q.trim()) sp.set("q", q.trim());
      const res = await fetch(`/api/minutes?${sp}`);
      if (!res.ok) throw new Error();
      setList((await res.json()).minutes ?? []);
      setLoadErr(false);
    } catch { setLoadErr(true); } finally { setLoading(false); }
  }, [team, q]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);
  useAutoRefresh(load, ["minutes"]);

  async function openItem(id: string) {
    const res = await fetch(`/api/minutes/${id}`);
    if (res.ok) setOpen((await res.json()).minutes);
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">회의록</h1>
          <p className="page-sub">양식에 맞춰 회의 내용을 남겨요. {seesAll ? "모든 과 회의록과 부장단 회의록을 볼 수 있어요." : "우리 과 회의록과 내가 참석한 회의록이 보여요."}</p>
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => setEdit("new")}><Icon name="plus" size={16} strokeWidth={2.4} /> 회의록 쓰기</button>
      </div>

      <div className="mn-filters">
        {seesAll && (
          <div className="tf-chips">
            <button type="button" className={`chip chip-btn${team === "" ? " sel" : ""}`} onClick={() => setTeam("")}>전체</button>
            <button type="button" className={`chip chip-btn${team === "none" ? " sel" : ""}`} onClick={() => setTeam("none")}>부장단·과 밖 회의</button>
            {teams.map((t) => (
              <button type="button" key={t.id} className={`chip chip-btn${team === t.id ? " sel" : ""}`} onClick={() => setTeam(t.id)}>
                <span className="dot" style={{ background: t.color }} />{t.name}
              </button>
            ))}
          </div>
        )}
        <input className="mn-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목·내용 검색" />
      </div>

      {loading ? <p className="muted-note">불러오는 중…</p> : loadErr ? <LoadError onRetry={load} /> : list.length === 0 ? (
        q || team ? <p className="muted-note">{q ? `‘${q}’에 맞는 회의록이 없어요.` : "이 회의 회의록이 아직 없어요."}</p> : (
          <div className="card mn-intro">
            <b>아직 회의록이 없어요</b>
            <p>회의에서 나온 이야기·정한 것·할 일을 양식에 맞춰 남겨 두는 곳이에요. 우리 과 사람과 참석자가 나중에 다시 찾아볼 수 있어요.</p>
            <ul>
              <li>📅 달력의 회의·모임 일정에서 <b>📝 회의록</b>을 누르면 제목·날짜·참석자·안건이 채워져서 열려요.</li>
              <li>✅ <b>할 일</b> 칸에 <code>· 포스터 시안 · 홍길동 · 12/20</code>처럼 적으면 저장한 뒤 담당자에게 TODO로 보낼 수 있어요.</li>
              <li>💾 쓰다가 창을 닫아도 이 기기에 임시 저장돼요.</li>
            </ul>
            <button className="btn btn-primary btn-sm" onClick={() => setEdit("new")}><Icon name="plus" size={15} strokeWidth={2.4} /> 첫 회의록 쓰기</button>
          </div>
        )
      ) : (
        <div className="mn-list">
          {list.map((m) => (
            <button key={m.id} className="card mn-item" onClick={() => openItem(m.id)}>
              <div className="mn-item-top">
                <span className="mn-date">{fmt(m.date)}</span>
                {m.team ? <span className="dept-badge"><span className="dot" style={{ background: m.team.color }} />{m.team.name}</span> : <span className="dept-badge">부장단·과 밖</span>}
                {m.templateName && <span className="mn-tpl">{m.templateName}</span>}
              </div>
              <b className="mn-title">{m.title}</b>
              {m.preview && <p className="mn-preview">{m.preview}</p>}
              <span className="mn-meta">{m.author?.name ?? ""} 작성{m.attendees.length ? ` · 참석 ${m.attendees.length}명` : ""}</span>
            </button>
          ))}
        </div>
      )}

      {open && <MinutesView m={open} onClose={() => setOpen(null)} onEdit={() => { setEdit(open); setOpen(null); }} onDeleted={() => { setOpen(null); load(); }} onReload={() => openItem(open.id)} />}
      {edit && <MinutesEditor initial={edit === "new" ? null : edit} draft={edit === "new" ? draft : null} teams={teams} seesAll={seesAll} onClose={() => { setEdit(null); setDraft(null); }} onSaved={(id) => { setEdit(null); setDraft(null); load(); openItem(id); }} />}
    </div>
  );
}

function MinutesView({ m, onClose, onEdit, onDeleted, onReload }: { m: Item; onClose: () => void; onEdit: () => void; onDeleted: () => void; onReload: () => void }) {
  const confirm = useConfirm();
  async function del() {
    if (!(await confirm({ title: "회의록 삭제", message: `「${m.title}」 회의록을 지울까요?`, confirmText: "삭제", danger: true }))) return;
    const res = await fetch(`/api/minutes/${m.id}`, { method: "DELETE" });
    if (res.ok) onDeleted();
  }
  return (
    <div className="modal-overlay">
      <div className="modal modal-wide mn-view" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <p className="mn-date">{fmt(m.date)}{m.location ? ` · ${m.location}` : ""}{m.team ? ` · ${m.team.name}` : " · 부장단·과 밖"}</p>
        <h2 style={{ marginTop: 2 }}>{m.title}</h2>
        <dl className="mn-dl">
          <dt>참석</dt>
          <dd>{[...m.attendees.map((a) => a.name), m.guests].filter(Boolean).join(", ") || "—"}</dd>
          <dt>작성</dt>
          <dd>{m.author?.name ?? "—"}{m.templateName ? ` · ${m.templateName} 양식` : ""}</dd>
        </dl>
        {m.taskId && <p className="mn-linked">📅 달력 일정과 연결된 회의록 · <a href={`/calendar?task=${m.taskId}`}>일정 보기</a></p>}
        {(m.sections ?? []).map((s, i) => (
          <section key={i} className="mn-sec">
            <h3>{s.title}</h3>
            {s.body.trim() ? <p>{s.body}</p> : <p className="mn-empty">—</p>}
          </section>
        ))}
        <MinutesTodos m={m} onDone={onReload} />
        <div className="modal-actions">
          <button className="btn btn-line" onClick={() => window.print()}>인쇄</button>
          {m.canEdit && <button className="btn btn-danger" onClick={del}>삭제</button>}
          {m.canEdit && <button className="btn btn-primary" onClick={onEdit}>수정</button>}
        </div>
      </div>
    </div>
  );
}

function MinutesEditor({ initial, draft, teams, seesAll, onClose, onSaved }: {
  initial: Item | null; draft?: Draft | null; teams: Team[]; seesAll: boolean; onClose: () => void; onSaved: (id: string) => void;
}) {
  const kday = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [tplId, setTplId] = useState("");
  const [title, setTitle] = useState(initial?.title ?? draft?.title ?? "");
  const [date, setDate] = useState(initial ? kday(initial.date) : draft ? kday(draft.date) : todayKst());
  const [location, setLocation] = useState(initial?.location ?? draft?.location ?? "");
  const [teamId, setTeamId] = useState(initial?.team?.id ?? draft?.teamId ?? "");
  const [attendees, setAttendees] = useState<Person[]>(initial?.attendees ?? draft?.attendees ?? []);
  const [guests, setGuests] = useState(initial?.guests ?? "");
  const [sections, setSections] = useState<(Section & { hint?: string })[]>(initial?.sections ?? []);
  const [people, setPeople] = useState<Person[]>([]);
  const [pq, setPq] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState(false); // 임시 저장본을 불러왔는지
  const [tplLoaded, setTplLoaded] = useState(!!initial); // 양식(항목 칸) 불러왔는지
  const [mention, setMention] = useState<{ i: number; q: string } | null>(null); // @이름 자동완성 중인 칸
  const refs = useRef<(HTMLTextAreaElement | null)[]>([]);

  // 자동 임시 저장 — 창을 닫거나 화면이 꺼져도 이어 쓰기 (이 기기 브라우저에만, 저장하면 지움)
  const draftKey = `minutes-draft:${initial?.id ?? draft?.taskId ?? "new"}`;
  const loadedRef = useRef(false);
  useEffect(() => {
    if (!loadedRef.current) return;
    const t = setTimeout(() => {
      try { localStorage.setItem(draftKey, JSON.stringify({ title, date, location, teamId, attendees, guests, sections, at: Date.now() })); } catch { /* 저장소 막힘 */ }
    }, 600);
    return () => clearTimeout(t);
  }, [draftKey, title, date, location, teamId, attendees, guests, sections]);
  function restoreLocal(): boolean {
    try {
      const raw = localStorage.getItem(draftKey);
      if (!raw) return false;
      const d = JSON.parse(raw);
      if (!d || Date.now() - (d.at ?? 0) > 7 * 86_400_000 || !(d.sections ?? []).some((x: Section) => x.body?.trim())) return false;
      setTitle(d.title ?? ""); setDate(d.date ?? todayKst()); setLocation(d.location ?? ""); setTeamId(d.teamId ?? "");
      setAttendees(d.attendees ?? []); setGuests(d.guests ?? ""); setSections(d.sections ?? []);
      setRestored(true);
      return true;
    } catch { return false; }
  }
  function discardLocal() {
    try { localStorage.removeItem(draftKey); } catch { /* 무시 */ }
  }

  useEffect(() => {
    fetch("/api/templates?kind=minutes").then((r) => r.json()).then((d) => {
      const t: Template[] = d.templates ?? [];
      setTemplates(t);
      if (!initial) {
        const def = t.find((x) => x.isDefault) ?? t[0];
        // 일정에 적은 안건은 '안건' 칸에 미리 넣는다
        if (def) { setTplId(def.id); setSections(def.sections.map((s) => ({ title: s.title, body: draft?.agenda && /안건/.test(s.title) ? draft.agenda : "", hint: s.hint }))); }
        else setSections([{ title: "내용", body: draft?.agenda ?? "", hint: "회의에서 나온 이야기·정한 것" }]);
      }
      restoreLocal();
      loadedRef.current = true;
      setTplLoaded(true);
    }).catch(() => {
      if (!initial) setSections([{ title: "내용", body: draft?.agenda ?? "", hint: "회의에서 나온 이야기·정한 것" }]);
      loadedRef.current = true; setTplLoaded(true);
    });
    fetch("/api/users").then((r) => r.json()).then((d) => setPeople(d.users ?? [])).catch(() => {});
  }, [initial]);

  // 양식 바꾸기 — 같은 이름의 항목은 적은 내용을 그대로 옮긴다
  function pickTemplate(id: string) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    setTplId(id);
    setSections((cur) => t.sections.map((s) => ({ title: s.title, hint: s.hint, body: cur.find((c) => c.title === s.title)?.body ?? "" })));
  }

  const matches = useMemo(() => {
    const k = pq.trim();
    if (!k) return [];
    return people.filter((p) => p.name.includes(k) && !attendees.some((a) => a.id === p.id)).slice(0, 8);
  }, [pq, people, attendees]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setErr(""); setBusy(true);
    const body = {
      title, date: `${date}T00:00:00+09:00`, location, guests,
      teamId: seesAll ? teamId || null : undefined,
      templateName: initial?.templateName ?? templates.find((t) => t.id === tplId)?.name ?? "",
      attendeeIds: attendees.map((a) => a.id),
      sections: sections.map((s) => ({ title: s.title, body: s.body })),
      ...(!initial && draft?.taskId ? { taskId: draft.taskId } : {}),
    };
    const res = await fetch(initial ? `/api/minutes/${initial.id}` : "/api/minutes", { method: initial ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(d.error ?? "저장하지 못했어요."); return; }
    discardLocal();
    onSaved(initial?.id ?? d.id);
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{initial ? "회의록 수정" : "회의록 쓰기"}</h2>
        {draft && !initial && <p className="mn-linked">📅 달력 일정에서 열었어요 — 제목·날짜·장소·참석자를 채워 뒀어요.</p>}
        {restored && (
          <p className="mn-restored">✏️ 저장하지 않고 닫았던 내용을 불러왔어요.
            <button type="button" onClick={() => { discardLocal(); setRestored(false); window.location.reload(); }}>처음부터 쓰기</button>
          </p>
        )}
        <form onSubmit={save}>
          {!initial && templates.length > 1 && (
            <div className="field">
              <label>양식</label>
              <div className="tf-chips">
                {templates.map((t) => (
                  <button type="button" key={t.id} className={`chip chip-btn${tplId === t.id ? " sel" : ""}`} onClick={() => pickTemplate(t.id)}>{t.name}</button>
                ))}
              </div>
            </div>
          )}
          <div className="field"><label>회의 제목</label><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 12월 2주차 과장 회의" required maxLength={120} /></div>
          <div className="form-grid-2">
            <div className="field"><label>날짜</label><DateField value={date} onChange={setDate} /></div>
            <div className="field"><label>장소</label><input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="예: 3층 회의실" maxLength={120} /></div>
          </div>
          {seesAll && (
            <div className="field">
              <label>어느 회의</label>
              <select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                <option value="">부장단·과 밖 회의</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name} 회의</option>)}
              </select>
            </div>
          )}
          <div className="field">
            <label>참석자</label>
            <div className="mn-people">
              {attendees.map((a) => (
                <span key={a.id} className="chip">{a.name}<button type="button" aria-label={`${a.name} 빼기`} onClick={() => setAttendees(attendees.filter((x) => x.id !== a.id))}>×</button></span>
              ))}
              <input value={pq} onChange={(e) => setPq(e.target.value)} placeholder="이름으로 찾아 추가" />
            </div>
            {matches.length > 0 && (
              <div className="mn-suggest">
                {matches.map((p) => <button type="button" key={p.id} onClick={() => { setAttendees([...attendees, p]); setPq(""); }}>{p.name}</button>)}
              </div>
            )}
            <input style={{ marginTop: 6 }} value={guests} onChange={(e) => setGuests(e.target.value)} placeholder="그 밖의 참석자 (외부 손님 등)" maxLength={300} />
          </div>
          {sections.map((s, i) => {
            const todoSec = isTodoSection(s.title);
            const setBody = (body: string) => setSections((cur) => cur.map((x, j) => (j === i ? { ...x, body } : x)));
            const mentionList = mention?.i === i
              ? [...attendees, ...people.filter((p) => !attendees.some((a) => a.id === p.id))].filter((p) => p.name.includes(mention.q)).slice(0, 6)
              : [];
            return (
              <div className="field mn-field" key={`${s.title}-${i}`}>
                <label>{s.title}{todoSec && <em className="mn-hint"> 한 줄에 · 할 일 · 담당 · 12/15 — 저장하면 TODO로 보낼 수 있어요</em>}</label>
                <textarea ref={(el) => { refs.current[i] = el; }} rows={Math.min(14, Math.max(3, s.body.split("\n").length + 1))} value={s.body}
                  placeholder={todoSec ? "· 포스터 시안 · 홍길동 · 12/15\n· 대관 확인 @김철수 12/20" : (s.hint ?? "")} maxLength={8000}
                  onFocus={() => { if (!s.body) setBody("· "); }}
                  onBlur={() => { if (s.body.trim() === "·") setBody(""); setTimeout(() => setMention((m) => (m?.i === i ? null : m)), 150); }}
                  onKeyDown={(e) => {
                    // Enter — 글머리(· - 1.)를 다음 줄에 이어 붙이고, 빈 글머리 줄에서 Enter면 글머리를 지운다
                    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                    const ta = e.currentTarget, pos = ta.selectionStart;
                    const before = ta.value.slice(0, pos), after = ta.value.slice(ta.selectionEnd);
                    const lineStart = before.lastIndexOf("\n") + 1;
                    const cur = before.slice(lineStart);
                    const m = cur.match(/^(\s*)(·|-|•|\d+[.)])\s/);
                    if (!m) return;
                    e.preventDefault();
                    if (cur.trim() === m[2]) { const v = before.slice(0, lineStart) + after; setBody(v); requestAnimationFrame(() => ta.setSelectionRange(lineStart, lineStart)); return; }
                    const n = /^\d+/.test(m[2]) ? `${Number(m[2].match(/\d+/)![0]) + 1}${m[2].slice(-1)}` : m[2];
                    const ins = `\n${m[1]}${n} `;
                    setBody(before + ins + after);
                    requestAnimationFrame(() => ta.setSelectionRange(pos + ins.length, pos + ins.length));
                  }}
                  onChange={(e) => {
                    // 자동 글머리 뒤에 ·를 또 치면 "· · …"로 겹치던 것 — 줄 앞의 겹친 ·는 하나로 (QA 12/11)
                    setBody(e.target.value.replace(/^(\s*)·\s+·\s*/gm, "$1· "));
                    // @이름 자동완성 — 커서 앞이 "@글자"면 후보를 띄운다
                    const pre = e.target.value.slice(0, e.target.selectionStart);
                    const at = pre.match(/@([^\s@·]{0,10})$/);
                    setMention(at ? { i, q: at[1] } : null);
                  }} />
                {mentionList.length > 0 && (
                  <div className="mn-suggest mn-mention">
                    {mentionList.map((p) => (
                      <button type="button" key={p.id} onMouseDown={(e) => {
                        e.preventDefault();
                        const ta = refs.current[i]; if (!ta) return;
                        const pos = ta.selectionStart, v = ta.value;
                        const start = v.slice(0, pos).lastIndexOf("@");
                        const nv = `${v.slice(0, start)}@${p.name} ${v.slice(pos)}`;
                        setBody(nv); setMention(null);
                        requestAnimationFrame(() => { ta.focus(); const c = start + p.name.length + 2; ta.setSelectionRange(c, c); });
                      }}>@{p.name}</button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
          {!tplLoaded && <p className="muted-note">양식 불러오는 중…</p>}
          {err && <p className="err-msg">{err}</p>}
          <div className="modal-actions">
            <button type="button" className="btn btn-line" onClick={onClose}>취소</button>
            <button className="btn btn-primary" disabled={busy}>{busy ? "저장 중…" : "저장"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ── 할 일 → TODO — 할 일 칸에서 담당자가 있는 줄을 골라 보내고, 보낸 것은 완료 여부를 보여준다 ── */
function MinutesTodos({ m, onDone }: { m: Item; onDone: () => void }) {
  const { data: session } = useSession();
  const role = (session?.user as any)?.role ?? "";
  const [people, setPeople] = useState<Person[]>([]);
  const [pick, setPick] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { fetch("/api/users").then((r) => r.json()).then((d) => setPeople(d.users ?? [])).catch(() => {}); }, []);
  const sent = m.todos ?? [];
  const found: ParsedTodo[] = useMemo(() => {
    const txt = (m.sections ?? []).filter((s) => isTodoSection(s.title)).map((s) => s.body).join("\n");
    // 이미 보낸 것(같은 제목·담당)은 빼고
    return parseTodoLines(txt, people).filter((t) => !sent.some((x) => x.title === t.title && x.userName === t.userName));
  }, [m.sections, people, sent]);
  useEffect(() => { setPick(new Set(found.map((_, i) => i))); }, [found.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const canSend = m.canEdit && SENDERS.includes(role);
  if (sent.length === 0 && (found.length === 0 || !canSend)) return null;

  async function send() {
    setBusy(true); setMsg("");
    const made: { title: string; userId: string; directiveId: string }[] = [];
    const fails: string[] = [];
    const dl = new Date(new Date(m.date).getTime() + 9 * 3600_000);
    for (let i = 0; i < found.length; i++) {
      const t = found[i];
      if (!pick.has(i)) continue;
      const res = await fetch("/api/directives", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: t.title, body: `「${m.title}」 회의록(${dl.getUTCMonth() + 1}/${dl.getUTCDate()})에서 정한 할 일`,
          dueDate: t.due ? `${t.due}T23:59:00+09:00` : null, priority: "normal",
          assignments: [{ userId: t.userId, note: "" }], ...(m.team ? { teamId: m.team.id } : {}),
        }),
      }).catch(() => null);
      const d = await res?.json().catch(() => ({}));
      if (res?.ok && d?.id) made.push({ title: t.title, userId: t.userId, directiveId: d.id });
      else fails.push(`${t.title}(${t.userName}): ${d?.error ?? "실패"}`);
    }
    if (made.length) await fetch(`/api/minutes/${m.id}/todos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ todos: made }) }).catch(() => null);
    setBusy(false);
    setMsg(`${made.length}개를 TODO로 보냈어요.${fails.length ? ` 못 보낸 것: ${fails.join(", ")}` : ""}`);
    if (made.length) onDone();
  }

  return (
    <section className="mn-sec mn-todos">
      <h3>✅ 할 일 → TODO</h3>
      {sent.length > 0 && (
        <ul className="mn-todo-list">
          {sent.map((t) => (
            <li key={t.directiveId} className={t.done ? "done" : ""}>
              <span>{t.gone ? "🗑" : t.done ? "✅" : "⏳"}</span> {t.title} <em>· {t.userName}</em>{t.gone && <em> (TODO 삭제됨)</em>}
            </li>
          ))}
        </ul>
      )}
      {canSend && found.length > 0 && (
        <>
          <p className="mn-todo-hint">할 일 칸에서 담당자가 적힌 줄 {found.length}개를 찾았어요. 보내면 담당자에게 알림이 가고, 마감일 아침에 리마인더가 가요.</p>
          <ul className="mn-todo-list">
            {found.map((t, i) => (
              <li key={i}>
                <label>
                  <input type="checkbox" checked={pick.has(i)} onChange={() => setPick((p) => { const n = new Set(p); if (n.has(i)) n.delete(i); else n.add(i); return n; })} />
                  {t.title} <em>· {t.userName}{t.due ? ` · ${Number(t.due.slice(5, 7))}/${Number(t.due.slice(8))}까지` : ""}</em>
                </label>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy || pick.size === 0} onClick={send}>{busy ? "보내는 중…" : `선택한 ${pick.size}개 TODO로 보내기`}</button>
        </>
      )}
      {msg && <p className="rsvp-msg">{msg}</p>}
    </section>
  );
}
