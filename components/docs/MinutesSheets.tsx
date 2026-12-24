"use client";
import { useEffect, useMemo, useState } from "react";
import { DateField } from "@/components/DateTimePicker";
import { ModalClose } from "@/components/ModalClose";
import { dueName, KINDS, MAX_TEXT, type Line, type LineKind, type Person } from "@/lib/minutesShared";

export type Someone = Person & { team?: string };
const add = (n: number) => new Date(Date.now() + 9 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
const friday = (week: number) => { const d = new Date(`${add(0)}T00:00:00Z`).getUTCDay(); return add(((5 - d + 7) % 7) + week * 7); };

/** 할 일의 담당·기한 — 참석자는 눌러서, 다른 사람은 이름으로 */
export function WhoWhen({ user, due, attendees, people, me, onChange }: {
  user: Person | null; due: string; attendees: Person[]; people: Someone[]; me: string; onChange: (p: { user?: Person | null; due?: string }) => void;
}) {
  const [q, setQ] = useState("");
  const near = useMemo(() => {
    const l = [...attendees].sort((a, b) => Number(b.id === me) - Number(a.id === me));
    return user && !l.some((a) => a.id === user.id) ? [user, ...l] : l;
  }, [attendees, user, me]);
  const found = q.trim() ? people.filter((p) => p.name.includes(q.trim()) && !near.some((a) => a.id === p.id)).slice(0, 6) : [];
  const days = [["내일", add(1)], ["이번 금요일", friday(0)], ["다음 금요일", friday(1)]].filter(([, v], i, a) => v !== add(0) && a.findIndex((x) => x[1] === v) === i);
  return (
    <div className="mnl-ww">
      <div className="row"><b>누가</b><div className="chips">
        {near.map((p) => <button type="button" key={p.id} className={user?.id === p.id ? "on" : ""} aria-pressed={user?.id === p.id} onClick={() => onChange({ user: user?.id === p.id ? null : p })}>{p.id === me ? `나 (${p.name})` : p.name}</button>)}
        {found.map((p) => <button type="button" key={p.id} onClick={() => { onChange({ user: { id: p.id, name: p.name } }); setQ(""); }}>{p.name}{p.team && <em> {p.team}</em>}</button>)}
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="다른 사람 이름" aria-label="담당할 다른 사람 이름" />
      </div></div>
      <div className="row"><b>언제까지</b><div className="chips">
        {days.map(([n, v]) => <button type="button" key={v} className={due === v ? "on" : ""} aria-pressed={due === v} onClick={() => onChange({ due: due === v ? "" : v })}>{n} <em>{dueName(v)}</em></button>)}
        <span className="date"><DateField value={due} onChange={(v) => onChange({ due: v })} /></span>
      </div></div>
    </div>
  );
}

/** 적은 줄 고치기 */
export function LineSheet({ line, attendees, people, me, onSave, onDelete, onClose }: {
  line: Line; attendees: Person[]; people: Someone[]; me: string; onClose: () => void;
  onSave: (p: { kind: LineKind; text: string; userId: string | null; due: string }) => Promise<string>; onDelete: () => Promise<string>;
}) {
  const [kind, setKind] = useState(line.kind), [text, setText] = useState(line.text), [user, setUser] = useState(line.user), [due, setDue] = useState(line.due), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const run = async (f: () => Promise<string>) => { setBusy(true); setErr(""); const e = await f(); setBusy(false); if (e) setErr(e); else onClose(); };
  return (
    <div className="modal-overlay"><div className="modal" role="dialog" aria-label="적은 줄 고치기">
      <ModalClose onClose={onClose} />
      <h2>적은 줄 고치기</h2>
      <div className="mnl-kinds">{KINDS.map((k) => <button type="button" key={k.key} className={`${k.key}${kind === k.key ? " on" : ""}`} aria-pressed={kind === k.key} onClick={() => setKind(k.key)}>{k.icon} {k.label}</button>)}</div>
      <div className="field"><textarea value={text} maxLength={MAX_TEXT} rows={3} aria-label="내용" onChange={(e) => setText(e.target.value)} /></div>
      {kind === "todo" && <WhoWhen user={user} due={due} attendees={attendees} people={people} me={me} onChange={(p) => { if (p.user !== undefined) setUser(p.user); if (p.due !== undefined) setDue(p.due); }} />}
      {err && <p className="err-msg">{err}</p>}
      <div className="modal-actions">
        <button className="btn btn-danger" disabled={busy} onClick={() => run(onDelete)} style={{ marginRight: "auto" }}>지우기</button>
        <button className="btn btn-primary" disabled={busy || !text.trim()} onClick={() => run(() => onSave({ kind, text, userId: user?.id ?? null, due }))}>{busy ? "저장 중…" : "저장"}</button>
      </div>
    </div></div>
  );
}

export type Info = { title: string; date: string; location: string; guests: string; attendees: Person[] };
/** 제목·날짜·장소·참석자 */
export function InfoSheet({ info, people, onOpen, onSave, onClose }: { onOpen: () => void; info: Info; people: Someone[]; onSave: (i: Info) => Promise<string>; onClose: () => void }) {
  const [v, setV] = useState(info), [q, setQ] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  useEffect(onOpen, []); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (p: Partial<Info>) => setV({ ...v, ...p });
  const day = new Date(new Date(v.date).getTime() + 9 * 3600_000).toISOString().slice(0, 10);
  const found = q.trim() ? people.filter((p) => p.name.includes(q.trim()) && !v.attendees.some((a) => a.id === p.id)).slice(0, 8) : [];
  return (
    <div className="modal-overlay"><div className="modal" role="dialog" aria-label="회의 정보 고치기">
      <ModalClose onClose={onClose} />
      <h2>회의 정보</h2>
      <div className="field"><label htmlFor="mnl-t">회의 제목</label><input id="mnl-t" value={v.title} maxLength={120} onChange={(e) => set({ title: e.target.value })} /></div>
      <div className="form-grid-2">
        {/* 시각은 그대로 두고 날짜만 바꾼다 */}
        <div className="field"><label>날짜</label><DateField value={day} onChange={(d) => d && set({ date: new Date(new Date(v.date).getTime() + (Date.parse(d) - Date.parse(day))).toISOString() })} /></div>
        <div className="field"><label htmlFor="mnl-p">장소</label><input id="mnl-p" value={v.location} maxLength={120} onChange={(e) => set({ location: e.target.value })} /></div>
      </div>
      <div className="field"><label>참석자 {v.attendees.length}명</label>
        <div className="mn-people">
          {v.attendees.map((a) => <span key={a.id} className="chip">{a.name}<button type="button" aria-label={`${a.name} 빼기`} onClick={() => set({ attendees: v.attendees.filter((x) => x.id !== a.id) })}>×</button></span>)}
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름으로 찾아 추가" />
        </div>
        {found.length > 0 && <div className="mn-suggest">{found.map((p) => <button type="button" key={p.id} onClick={() => { set({ attendees: [...v.attendees, { id: p.id, name: p.name }] }); setQ(""); }}>{p.name}{p.team && <em>{p.team}</em>}</button>)}</div>}
        <input style={{ marginTop: 6 }} value={v.guests} onChange={(e) => set({ guests: e.target.value })} placeholder="그 밖의 참석자 (외부 손님 등)" maxLength={300} />
      </div>
      {err && <p className="err-msg">{err}</p>}
      <div className="modal-actions"><button className="btn btn-primary" disabled={busy || !v.title.trim()} onClick={async () => { setBusy(true); const e = await onSave(v); setBusy(false); if (e) setErr(e); else onClose(); }}>{busy ? "저장 중…" : "저장"}</button></div>
    </div></div>
  );
}

/** 회의 마치기 — 무엇이 누구에게 가는지 보여 주고 보낸다 */
export function FinishSheet({ lines, attendees, me, canSend, again, since, onRun, onClose }: {
  lines: Line[]; attendees: Person[]; me: string; canSend: boolean; again: boolean; since: number; onRun: (o: { todos: boolean; summary: boolean }) => Promise<string>; onClose: () => void;
}) {
  const open = lines.filter((l) => l.kind === "todo" && !l.done && !l.sent), ready = open.filter((l) => l.user), none = open.length - ready.length;
  const to = new Map(attendees.map((a) => [a.id, a.name]));
  for (const l of lines) if (l.kind === "todo" && l.user && !l.done) to.set(l.user.id, l.user.name);
  to.delete(me);
  const names = Array.from(to.values());
  const [todos, setTodos] = useState(true), [summary, setSummary] = useState(names.length > 0 && (!again || since > 0)), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  const dec = lines.filter((l) => l.kind === "decision").length;
  return (
    <div className="modal-overlay"><div className="modal" role="dialog" aria-label="회의 마치기">
      <ModalClose onClose={onClose} />
      <h2>{again ? "정리해서 다시 보내기" : "회의 마치기"}</h2>
      <p className="mnl-sum">정한 것 <b>{dec}</b> · 할 일 <b>{lines.filter((l) => l.kind === "todo").length}</b> · 메모 <b>{lines.filter((l) => l.kind === "memo").length}</b></p>
      <label className="mnl-opt"><input type="checkbox" checked={summary} disabled={!names.length} onChange={(e) => setSummary(e.target.checked)} />
        <span><b>참석한 분께 정리해서 보내기</b><em>{names.length ? `${names.slice(0, 6).join(", ")}${names.length > 6 ? ` 외 ${names.length - 6}명` : ""}에게 정한 것과 각자 맡은 일이 텔레그램으로 가요.` : "나 말고 참석자가 없어요. 위에서 참석자를 더하면 보낼 수 있어요."}</em></span></label>
      {canSend && ready.length > 0 && <label className="mnl-opt"><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} />
        <span><b>할 일 {ready.length}개를 TODO로 보내기</b><em>담당한 분의 할 일 메뉴에 들어가고, 마감일 아침에 알려 드려요.</em></span></label>}
      {!canSend && ready.length > 0 && <p className="mnl-note">할 일은 회의록에 남아요. TODO로 보내는 건 과장·부과장이 이 화면에서 할 수 있어요.</p>}
      {none > 0 && <p className="mnl-note">담당이 없는 할 일이 {none}개 있어요. 회의록에만 남아요.</p>}
      {err && <p className="err-msg">{err}</p>}
      <div className="modal-actions"><button className="btn btn-line" onClick={onClose}>더 적기</button>
        <button className="btn btn-primary" disabled={busy || (again && !summary && !(todos && canSend && ready.length))} onClick={async () => { setBusy(true); setErr(""); const e = await onRun({ todos: todos && canSend && ready.length > 0, summary }); setBusy(false); if (e) setErr(e); else onClose(); }}>{busy ? "보내는 중…" : again ? "보내기" : "마치기"}</button></div>
    </div></div>
  );
}
