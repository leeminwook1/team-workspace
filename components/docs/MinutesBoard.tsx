"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { isTodoSection } from "@/lib/minutesTodos";
import { ModalClose } from "@/components/ModalClose";
import Link from "next/link";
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
type Item = {
  id: string; title: string; date: string; location: string; team: Team | null; templateName: string;
  attendees: Person[]; guests: string; author: Person | null; sections?: Section[]; preview?: string; canEdit: boolean;
  taskId?: string | null; rev?: number; finished?: boolean; count?: { decision: number; todo: number; all: number };
};
// 달력 일정에서 쓸 때 채워 넣는 값
type Draft = { title: string; date: string; location: string; teamId: string | null; attendees: Person[]; taskId: string ; agenda?: string };

const fmt = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric", weekday: "short" });
const todayKst = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);

export default function MinutesBoard({ teams, seesAll }: { teams: Team[]; seesAll: boolean }) {
  const [list, setList] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState(false);
  const [team, setTeam] = useState(""); // 부장단: "" 전체 / id / "none" 과 밖 회의
  const [q, setQ] = useState("");
  const [start, setStart] = useState(false); // 회의록 쓰기 — 어느 회의인지 고르기
  const router = useRouter();
  const [edit, setEdit] = useState<Item | "new" | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null); // 달력 일정에서 열었을 때

  // ?edit= 양식 칸 고치기 · ?form=new|일정 양식으로 쓰기 (달력에서 오는 ?task=는 서버에서 /minutes/live로 보낸다)
  useEffect(() => {
    const sp = new URLSearchParams(window.location.search), id = sp.get("edit"), form = sp.get("form");
    if (!id && !form) return;
    window.history.replaceState(null, "", "/minutes");
    if (id) fetch(`/api/minutes/${id}`).then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.minutes?.canEdit) setEdit(d.minutes); }).catch(() => {});
    else if (form === "new") setEdit("new");
    else fetch(`/api/minutes/prefill?task=${form}`).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (d?.existing) router.replace(`/minutes/${d.existing}`);
      else if (d?.draft) { setDraft(d.draft); setEdit("new"); }
    }).catch(() => {});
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

  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">회의록</h1>
          <p className="page-sub">회의하면서 한 줄씩 적어 두면, 정한 것과 할 일이 정리돼요. {seesAll ? "모든 과 회의록과 부장단 회의록을 볼 수 있어요." : "우리 과 회의록과 내가 참석한 회의록이 보여요."}</p>
        </div>
        <button className="btn btn-primary btn-sm" onClick={() => setStart(true)}><Icon name="plus" size={16} strokeWidth={2.4} /> 회의록 쓰기</button>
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
            <p>회의에서 정한 것과 할 일을 남겨 두는 곳이에요. 우리 과 사람과 참석자가 나중에 다시 찾아볼 수 있어요.</p>
            <ul>
              <li>✍️ 한 줄 적고 <b>정한 것 · 할 일 · 메모</b> 가운데 하나를 누르면 끝이에요. 여럿이 같이 적을 수 있어요.</li>
              <li>📨 회의를 마치면 참석한 분께 정한 것과 각자 맡은 일이 텔레그램으로 가요.</li>
              <li>💬 텔레그램 회의 안내에 <b>답장</b>으로 적어 보내도 돼요.</li>
            </ul>
            <button className="btn btn-primary btn-sm" onClick={() => setStart(true)}><Icon name="plus" size={15} strokeWidth={2.4} /> 첫 회의록 쓰기</button>
          </div>
        )
      ) : (
        <div className="mn-list">
          {list.map((m) => (
            <button key={m.id} className="card mn-item" onClick={() => router.push(`/minutes/${m.id}`)}>
              <div className="mn-item-top">
                <span className="mn-date">{fmt(m.date)}</span>
                {m.team ? <span className="dept-badge"><span className="dot" style={{ background: m.team.color }} />{m.team.name}</span> : <span className="dept-badge">부장단·과 밖</span>}
                {m.templateName && <span className="mn-tpl">{m.templateName}</span>}
              </div>
              <b className="mn-title">{m.title}</b>
              {m.preview && <p className="mn-preview">{m.preview}</p>}
              {!!m.count?.all && <span className="mn-count">{m.count.decision > 0 && <b>정한 것 {m.count.decision}</b>}{m.count.todo > 0 && <b>할 일 {m.count.todo}</b>}{!m.finished && <b className="on">적는 중</b>}</span>}
              <span className="mn-meta">{m.author?.name ?? ""} 작성{m.attendees.length ? ` · 참석 ${m.attendees.length}명` : ""}</span>
            </button>
          ))}
        </div>
      )}

      {start && <StartSheet onClose={() => setStart(false)} onForm={() => { setStart(false); setEdit("new"); }} />}
      {edit && <MinutesEditor initial={edit === "new" ? null : edit} draft={edit === "new" ? draft : null} teams={teams} seesAll={seesAll} onClose={() => { setEdit(null); setDraft(null); }} onSaved={(id) => { setEdit(null); setDraft(null); router.push(`/minutes/${id}`); }} />}
    </div>
  );
}

/** 회의록 쓰기 — 가까운 회의를 고르거나 일정 없이 바로 */
function StartSheet({ onClose, onForm }: { onClose: () => void; onForm: () => void }) {
  const [list, setList] = useState<{ id: string; title: string; date: string; allDay: boolean; location: string; minutesId: string | null; finished: boolean }[] | null>(null);
  useEffect(() => { fetch("/api/minutes/start").then((r) => r.json()).then((d) => setList(d.meetings ?? [])).catch(() => setList([])); }, []);
  const when = (iso: string, all: boolean) => new Date(iso).toLocaleString("ko-KR", { timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short", ...(all ? {} : { hour: "numeric", minute: "2-digit" }) });
  return (
    <div className="modal-overlay"><div className="modal mn-start" role="dialog" aria-label="회의록 쓰기">
      <ModalClose onClose={onClose} />
      <h2>어떤 회의인가요?</h2>
      {list === null ? <p className="muted-note">가까운 회의를 찾는 중…</p> : list.length > 0 && <><h3>달력에 있는 회의</h3><ul>{list.map((m) => (
        <li key={m.id}><Link href={m.minutesId ? `/minutes/${m.minutesId}` : `/minutes/live?task=${m.id}`}><span><b>{m.title}</b><em>{when(m.date, m.allDay)}{m.location && ` · ${m.location}`}</em></span>{m.minutesId ? <i>{m.finished ? "마친 회의" : "이어 적기"}</i> : <Icon name="chevronR" size={16} />}</Link></li>))}</ul></>}
      <Link href="/minutes/live" className="btn btn-primary btn-block">{list?.length ? "다른 회의 바로 시작" : "바로 시작"}</Link>
      <button type="button" className="mn-form" onClick={onForm}>양식 칸을 채워서 쓰기</button>
    </div></div>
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
  const [old, setOld] = useState<Section[]>([]); // 다른 사람이 고치기 전에 내가 적던 것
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
      try { localStorage.setItem(draftKey, JSON.stringify({ title, date, location, teamId, attendees, guests, sections, rev: initial?.rev, at: Date.now() })); } catch { /* 저장소 막힘 */ }
    }, 600);
    return () => clearTimeout(t);
  }, [draftKey, title, date, location, teamId, attendees, guests, sections]);
  function restoreLocal(): boolean {
    try {
      const raw = localStorage.getItem(draftKey);
      if (!raw) return false;
      const d = JSON.parse(raw);
      if (!d || Date.now() - (d.at ?? 0) > 7 * 86_400_000 || !(d.sections ?? []).some((x: Section) => x.body?.trim())) return false;
      // 그사이 다른 사람이 고친 회의록 — 옛 내용으로 덮지 않고 따로 보여 준다
      if (initial && (d.rev ?? 0) !== (initial.rev ?? 0)) { localStorage.setItem(`${draftKey}:old`, raw); localStorage.removeItem(draftKey); return false; }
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
      try { const o = JSON.parse(localStorage.getItem(`${draftKey}:old`) ?? "null"); if (o?.sections) setOld(o.sections.filter((x: Section) => x.body?.trim())); } catch { /* 없음 */ }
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
      ...(initial ? { rev: initial.rev ?? 0, attendeesFrom: initial.attendees.map((a) => a.id) } : {}),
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
        {old.length > 0 && (
          <details className="mn-old"><summary>그사이 다른 분이 고쳤어요. 내가 적던 내용 보기</summary>
            {old.map((s, i) => <div key={i}><b>{s.title}</b><p>{s.body}</p></div>)}
            <button type="button" onClick={() => { try { localStorage.removeItem(`${draftKey}:old`); } catch { /* 무시 */ } setOld([]); }}>다 옮겼어요, 지우기</button>
          </details>
        )}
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
