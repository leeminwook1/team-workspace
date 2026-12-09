"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import { DateField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import { Icon } from "@/components/icons";
import { useAutoRefresh } from "@/components/useAutoRefresh";

// 회의록 — 양식(관리자 > 양식 관리)을 골라 항목별로 채운다.
// 부장단·관리자는 모든 과 회의록 + 과 밖 회의(부장단 회의), 그 외는 우리 과·내가 참석·내가 쓴 회의록
type Team = { id: string; name: string; color: string };
type Person = { id: string; name: string };
type Section = { title: string; body: string };
type Template = { id: string; name: string; isDefault: boolean; sections: { title: string; hint: string }[] };
type Item = {
  id: string; title: string; date: string; location: string; team: Team | null; templateName: string;
  attendees: Person[]; guests: string; author: Person | null; sections?: Section[]; preview?: string; canEdit: boolean;
};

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
        <p className="muted-note">{q ? "찾는 회의록이 없어요." : "아직 회의록이 없어요. 오른쪽 위 ‘회의록 쓰기’로 시작하세요."}</p>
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

      {open && <MinutesView m={open} onClose={() => setOpen(null)} onEdit={() => { setEdit(open); setOpen(null); }} onDeleted={() => { setOpen(null); load(); }} />}
      {edit && <MinutesEditor initial={edit === "new" ? null : edit} teams={teams} seesAll={seesAll} onClose={() => setEdit(null)} onSaved={(id) => { setEdit(null); load(); openItem(id); }} />}
    </div>
  );
}

function MinutesView({ m, onClose, onEdit, onDeleted }: { m: Item; onClose: () => void; onEdit: () => void; onDeleted: () => void }) {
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
        {(m.sections ?? []).map((s, i) => (
          <section key={i} className="mn-sec">
            <h3>{s.title}</h3>
            {s.body.trim() ? <p>{s.body}</p> : <p className="mn-empty">—</p>}
          </section>
        ))}
        <div className="modal-actions">
          <button className="btn btn-line" onClick={() => window.print()}>인쇄</button>
          {m.canEdit && <button className="btn btn-danger" onClick={del}>삭제</button>}
          {m.canEdit && <button className="btn btn-primary" onClick={onEdit}>수정</button>}
        </div>
      </div>
    </div>
  );
}

function MinutesEditor({ initial, teams, seesAll, onClose, onSaved }: {
  initial: Item | null; teams: Team[]; seesAll: boolean; onClose: () => void; onSaved: (id: string) => void;
}) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [tplId, setTplId] = useState("");
  const [title, setTitle] = useState(initial?.title ?? "");
  const [date, setDate] = useState(initial ? new Date(new Date(initial.date).getTime() + 9 * 3600_000).toISOString().slice(0, 10) : todayKst());
  const [location, setLocation] = useState(initial?.location ?? "");
  const [teamId, setTeamId] = useState(initial?.team?.id ?? "");
  const [attendees, setAttendees] = useState<Person[]>(initial?.attendees ?? []);
  const [guests, setGuests] = useState(initial?.guests ?? "");
  const [sections, setSections] = useState<(Section & { hint?: string })[]>(initial?.sections ?? []);
  const [people, setPeople] = useState<Person[]>([]);
  const [pq, setPq] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/templates?kind=minutes").then((r) => r.json()).then((d) => {
      const t: Template[] = d.templates ?? [];
      setTemplates(t);
      if (!initial) {
        const def = t.find((x) => x.isDefault) ?? t[0];
        if (def) { setTplId(def.id); setSections(def.sections.map((s) => ({ title: s.title, body: "", hint: s.hint }))); }
      }
    }).catch(() => {});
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
    };
    const res = await fetch(initial ? `/api/minutes/${initial.id}` : "/api/minutes", { method: initial ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(d.error ?? "저장하지 못했어요."); return; }
    onSaved(initial?.id ?? d.id);
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{initial ? "회의록 수정" : "회의록 쓰기"}</h2>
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
          {sections.map((s, i) => (
            <div className="field" key={`${s.title}-${i}`}>
              <label>{s.title}</label>
              <textarea rows={3} value={s.body} placeholder={s.hint ?? ""} maxLength={8000}
                onChange={(e) => setSections(sections.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
            </div>
          ))}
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
