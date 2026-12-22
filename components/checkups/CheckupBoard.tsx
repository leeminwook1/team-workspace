"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import "./checkups.css";

// 점검 — 부장단 1:1 점검 (부장 → 총교관·서무·과장, 총교관 → 과장). lib/checkups.ts
type Person = { id: string; name: string; role: string; roleName: string; teamName: string; deptId: string; deptName: string };
type Item = { text: string; state: "" | "ok" | "issue" | "na"; memo: string; carried: boolean };
type Ck = {
  id: string; host: Person; guest: Person; status: "scheduled" | "done" | "cancelled";
  startAt: string; endAt: string; durationMin: number; place: string; seriesId: string | null;
  items: Item[]; note: string | null; doneAt: string | null; canManage: boolean; isGuest: boolean;
  feedback: string; todos: CkTodo[];
};
type CkTodo = { id: string; title: string; dueDate: string | null; status: "todo" | "in_progress" | "review" | "done" | "hold" };
const TODO_LABEL: Record<CkTodo["status"], string> = { todo: "대기", in_progress: "진행중", review: "점검 대기", done: "완료", hold: "보류" };
type Tpl = { items: string[]; byTeam: Record<string, string[]> };
type Dept = { id: string; name: string; color: string };
type Data = { meId: string; canHost: boolean; guests: Person[]; template: Tpl; depts: Dept[]; checkups: Ck[] };
type BriefTask = { when: string; title: string; done: boolean; hold: boolean; people: number };
type Brief = {
  deptName: string; reportPeriod: string;
  report: { period: string; label: string; which: "this" | "last"; sections: { title: string; body: string }[]; updatedAt: string } | null;
  past: { from: string; to: string; total: number; done: number; list: BriefTask[] };
  next: { total: number; unassigned: number; list: BriefTask[] };
  todo: { open: number; late: number; review: number };
  absences: { name: string; type: string; when: string }[];
};

const KST = 9 * 3600_000;
const pad = (n: number) => String(n).padStart(2, "0");
const k = (iso: string) => new Date(new Date(iso).getTime() + KST);
function when(iso: string, dur?: number) {
  const d = k(iso);
  const base = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${"일월화수목금토"[d.getUTCDay()]}) ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  if (!dur) return base;
  const e = new Date(d.getTime() + dur * 60_000);
  return `${base}–${pad(e.getUTCHours())}:${pad(e.getUTCMinutes())}`;
}
const ymd = (iso: string) => { const d = k(iso); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };
const hm = (iso: string) => { const d = k(iso); return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`; };
const todayStr = () => ymd(new Date().toISOString());
const who = (p: Person) => `${p.name} ${p.roleName}${p.teamName ? ` · ${p.teamName}` : ""}`;
// 다음 점검 — 한 주 뒤 같은 요일·시간 (이미 지났으면 앞으로 올 같은 요일·시간). lib/checkups.ts nextWeekStart 와 같게
function nextStart(iso: string) { let t = new Date(iso).getTime() + 7 * 86_400_000; while (t < Date.now()) t += 7 * 86_400_000; return new Date(t).toISOString(); }
const STATE_LABEL: Record<Item["state"], string> = { "": "미확인", ok: "✅ 괜찮음", issue: "⚠ 문제", na: "해당 없음" };

export default function CheckupBoard() {
  const [data, setData] = useState<Data | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState("");
  const [plan, setPlan] = useState<{ edit?: Ck; guestId?: string } | null>(null);
  const [view, setView] = useState<"dept" | "date">("dept");
  const [openGuest, setOpenGuest] = useState("");
  const [tplOpen, setTplOpen] = useState(false);
  const confirm = useConfirm();

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/checkups");
      if (!r.ok) throw new Error();
      setData(await r.json());
      setLoadErr(false);
    } catch { setLoadErr(true); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function patch(c: Ck, body: object, okMsg?: string, sub?: string) {
    if (busy) return null;
    setBusy(true); setErr(""); setMsg("");
    try {
      const r = await fetch(`/api/checkups/${c.id}${sub ? `/${sub}` : ""}`, { method: sub ? "POST" : "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({} as any));
      if (!r.ok) { setErr(d.error ?? "저장하지 못했어요."); return null; }
      await load();
      if (okMsg) setMsg(okMsg);
      return d;
    } catch { setErr("연결이 끊겼어요. 다시 해 주세요."); return null; }
    finally { setBusy(false); }
  }

  // 다가오는 점검 — 매주 반복은 가장 가까운 회차 하나만 보이고 남은 회차는 그 카드 안에
  const { upcoming, past, restOf } = useMemo(() => {
    const list = data?.checkups ?? [];
    const now = Date.now();
    const up = list.filter((c) => c.status === "scheduled" && new Date(c.endAt).getTime() >= now);
    const pa = list.filter((c) => !up.includes(c)).sort((a, b) => +new Date(b.startAt) - +new Date(a.startAt));
    const rest = new Map<string, Ck[]>();
    const shown: Ck[] = [];
    for (const c of up) {
      if (c.seriesId) {
        const first = shown.find((x) => x.seriesId === c.seriesId);
        if (first) { rest.set(first.id, [...(rest.get(first.id) ?? []), c]); continue; }
      }
      shown.push(c);
    }
    return { upcoming: shown, past: pa, restOf: rest };
  }, [data]);

  if (loadErr) return <LoadError onRetry={load} />;
  if (!data) return <div className="card" style={{ padding: 26 }}>불러오는 중…</div>;

  return (
    <div className="ck-page">
      <div className="ck-head">
        <h1 className="page-title">점검</h1>
        {data.canHost && (
          <div className="ck-head-btns">
            <button type="button" className="btn btn-line btn-sm" onClick={() => setTplOpen(true)}>📝 항목 양식</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setPlan({})}>+ 점검 잡기</button>
          </div>
        )}
      </div>
      <p className="page-sub ck-intro">
        {data.canHost ? "점검을 눌러 열고 피드백을 적거나 TODO를 내려요. 받은 사람도 같이 봐요." : "받은 점검을 누르면 피드백과 TODO가 보여요."}
      </p>
      {err && <p className="form-error" role="alert">{err}</p>}
      {msg && <p className="ck-msg" role="status">{msg}</p>}

      {data.canHost && (
        <div className="seg ck-view" role="tablist" aria-label="보기">
          <button type="button" role="tab" aria-selected={view === "dept"} className={view === "dept" ? "on" : ""} onClick={() => setView("dept")}>과별</button>
          <button type="button" role="tab" aria-selected={view === "date"} className={view === "date" ? "on" : ""} onClick={() => setView("date")}>날짜순</button>
        </div>
      )}

      {data.canHost && view === "dept" ? (<>
        {/* 내가 받는 점검 (총교관 등 — 점검도 하고 받기도 하는 사람) — 과별 목록에는 내가 점검하는 사람만 나오니 따로 */}
        {(() => {
          const mine = [...upcoming.filter((c) => c.guest.id === data.meId), ...past.filter((c) => c.guest.id === data.meId)];
          if (mine.length === 0) return null;
          return (<>
            <h2 className="ck-sec">내가 받는 점검 <span>{mine.length}건</span></h2>
            <div className="ck-list" style={{ marginBottom: 14 }}>{mine.map((c) => <Card key={c.id} c={c} rest={restOf.get(c.id) ?? []} meId={data.meId} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? "" : c.id)} busy={busy} patch={patch} confirm={confirm} onEdit={() => setPlan({ edit: c })} list={data.checkups} />)}</div>
            <h2 className="ck-sec">내가 하는 점검</h2>
          </>);
        })()}
        <DeptView data={data} openGuest={openGuest} setOpenGuest={setOpenGuest} renderCard={(c, rest) => (
          <Card key={c.id} c={c} rest={rest} meId={data.meId} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? "" : c.id)} busy={busy} patch={patch} confirm={confirm} onEdit={() => setPlan({ edit: c })} list={data.checkups} />
        )} restOf={restOf} onPlan={(guestId) => setPlan({ guestId })} />
      </>) : (<>
      {!data.canHost && <History list={data.checkups.filter((c) => c.guest.id === data.meId)} mine />}
      <h2 className="ck-sec">다가오는 점검 <span>{upcoming.length}명</span></h2>
      {upcoming.length === 0 ? <p className="muted-note">잡힌 점검이 없어요.</p> : (
        <div className="ck-list">{upcoming.map((c) => <Card key={c.id} c={c} rest={restOf.get(c.id) ?? []} meId={data.meId} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? "" : c.id)} busy={busy} patch={patch} confirm={confirm} onEdit={() => setPlan({ edit: c })} list={data.checkups} />)}</div>
      )}

      <h2 className="ck-sec">지난 점검 <span>최근 120일 · {past.length}건</span></h2>
      {past.length === 0 ? <p className="muted-note">아직 없어요.</p> : (
        <div className="ck-list">{past.map((c) => <Card key={c.id} c={c} meId={data.meId} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? "" : c.id)} busy={busy} patch={patch} confirm={confirm} onEdit={() => setPlan({ edit: c })} list={data.checkups} />)}</div>
      )}
      </>)}

      {plan && <PlanModal data={data} edit={plan.edit} initialGuest={plan.guestId} onClose={() => setPlan(null)} onDone={async (m) => { setPlan(null); await load(); setMsg(m); }} patch={patch} />}
      {tplOpen && <TemplateModal tpl={data.template} depts={data.depts} onClose={() => setTplOpen(false)} onSaved={async () => { setTplOpen(false); await load(); setMsg("점검 항목을 저장했어요. 다음에 잡는 점검부터 들어가요."); }} />}
    </div>
  );
}

const md = (iso: string) => { const d = k(iso); return { day: d.getUTCDate(), mon: d.getUTCMonth() + 1, dow: "일월화수목금토"[d.getUTCDay()], time: hm(iso) }; };
const tally = (items: Item[]) => ({
  ok: items.filter((i) => i.state === "ok").length,
  issue: items.filter((i) => i.state === "issue").length,
  todo: items.filter((i) => !i.state).length,
});

function Card({ c, rest = [], meId, open, onToggle, busy, patch, confirm, onEdit, list }: {
  c: Ck; rest?: Ck[]; meId: string; open: boolean; onToggle: () => void; busy: boolean;
  patch: (c: Ck, body: object, okMsg?: string, sub?: string) => Promise<any>; confirm: ReturnType<typeof useConfirm>; onEdit: () => void; list: Ck[];
}) {
  const [items, setItems] = useState<Item[]>(c.items);
  const [note, setNote] = useState(c.note ?? "");
  const [add, setAdd] = useState("");
  const [feedback, setFeedback] = useState(c.feedback);
  const [todoTitle, setTodoTitle] = useState("");
  const [todoDue, setTodoDue] = useState("");
  // 서버 값이 실제로 바뀌었을 때만 맞춘다 — 다른 동작(시간 바꾸기 등)으로 목록을 다시 불러와도 적던 체크·메모가 안 지워지게
  const serverKey = JSON.stringify([c.items, c.note, c.feedback]);
  useEffect(() => { setItems(c.items); setNote(c.note ?? ""); setFeedback(c.feedback); }, [serverKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const mineHost = c.host.id === meId, mineGuest = c.guest.id === meId;
  const other = mineHost ? c.guest : c.host;
  const t = tally(c.items), live = tally(items);
  const pastDue = c.status === "scheduled" && new Date(c.endAt).getTime() < Date.now();
  const hasNext = list.some((x) => x.status === "scheduled" && x.host.id === c.host.id && x.guest.id === c.guest.id && new Date(x.startAt) > new Date(c.startAt));
  const dirty = JSON.stringify(items) !== JSON.stringify(c.items) || (c.note !== null && note !== (c.note ?? "")) || feedback !== c.feedback;
  const edit = c.canManage;
  const setItem = (i: number, v: Partial<Item>) => setItems(items.map((x, j) => (j === i ? { ...x, ...v } : x)));
  const save = (extra?: object, m?: string) => patch(c, { items, feedback, ...(c.note !== null ? { note } : {}), ...extra }, m);
  const sendTodo = async () => {
    const title = todoTitle.trim();
    if (!title) return;
    if (await patch(c, { title, dueDate: todoDue || null }, `${other.name} 님에게 TODO를 보냈어요.`, "todos")) { setTodoTitle(""); setTodoDue(""); }
  };
  const d = md(c.startAt);
  const endT = hm(c.endAt);
  const started = c.status === "done" || t.ok + t.issue > 0;

  return (
    <div className={`card ck-card${c.status === "done" ? " done" : ""}${open ? " open" : ""}`}>
      <button type="button" className="ck-row" onClick={onToggle} aria-expanded={open}>
        <span className="ck-date" aria-hidden><small>{d.mon}월</small><b>{d.day}</b><small>{d.dow}</small></span>
        <span className="ck-main">
          <span className="ck-who">
            {!mineHost && !mineGuest && <>{c.host.name} → </>}
            {mineGuest && <span className="ck-by">점검받음 · </span>}
            <b>{(mineHost || mineGuest) ? other.name : c.guest.name}</b>
            <span className="ck-role">{((mineHost || mineGuest) ? other : c.guest).roleName}{((mineHost || mineGuest) ? other : c.guest).teamName ? ` · ${((mineHost || mineGuest) ? other : c.guest).teamName}` : ""}</span>
          </span>
          <span className="ck-meta">
            🕒 {d.time}–{endT}{c.place && <> · 📍 {c.place}</>}
          </span>
        </span>
        <span className="ck-tags">
          {c.seriesId && <span className="ck-tag">🔁 매주{rest.length ? ` · ${rest.length + 1}회 남음` : ""}</span>}
          {c.status === "done" ? <span className="ck-tag done">완료</span> : pastDue ? <span className="ck-tag warn">결과 미입력</span> : null}
          {started ? (
            <>
              {t.ok > 0 && <span className="ck-tag ok">✅ {t.ok}</span>}
              {t.issue > 0 && <span className="ck-tag warn">⚠ {t.issue}</span>}
              {t.todo > 0 && c.status !== "done" && <span className="ck-tag">남음 {t.todo}</span>}
            </>
          ) : c.items.length > 0 && <span className="ck-tag">항목 {c.items.length}</span>}
          <span className={`ck-chev${open ? " up" : ""}`} aria-hidden>⌄</span>
        </span>
      </button>

      {open && (
        <div className="ck-body">
          {rest.length > 0 && (
            <p className="ck-rest">🔁 이후 회차 · {rest.map((x) => { const q = md(x.startAt); return `${q.mon}/${q.day}(${q.dow})`; }).join(" · ")}</p>
          )}
          <details className="ck-block" open={c.status !== "done"}>
            <summary className="ck-block-h"><span>📊 점검 자료</span><small>주간 보고 · {c.guest.deptName || "과"} 현황</small></summary>
            <BriefPanel id={c.id} isGuest={c.isGuest} />
          </details>

          <section className="ck-block">
            <h3 className="ck-block-h"><span>💬 피드백</span><small>{edit ? `${other.name} 님도 봐요` : `${c.host.name} 님이 남긴 말`}</small></h3>
            {edit ? (
              <textarea className="ck-fb-input" rows={4} value={feedback} maxLength={3000} onChange={(e) => setFeedback(e.target.value)} placeholder="짚은 점, 잘한 점, 다음 주까지 챙길 것을 적어요" />
            ) : <p className={feedback ? "ck-fb-text" : "ck-empty"}>{feedback || "아직 피드백이 없어요."}</p>}
          </section>

          <section className="ck-block">
            <h3 className="ck-block-h"><span>📌 TODO{c.todos.length > 0 && <em>{c.todos.length}</em>}</span><small>{edit ? `보내면 ${other.name} 님 TODO로 들어가요` : "내 TODO 메뉴에 들어와 있어요"}</small></h3>
            {c.todos.length > 0 ? (
              <ul className="ck-todo-list">
                {c.todos.map((t) => (
                  <li key={t.id} className={`ck-todo s-${t.status}`}>
                    <span className="ck-todo-t">{t.title}</span>
                    {t.dueDate && <span className="ck-todo-due">~{ymd(t.dueDate).slice(5).replace("-", "/")}</span>}
                    <span className={`ck-todo-st s-${t.status}`}>{TODO_LABEL[t.status] ?? t.status}</span>
                  </li>
                ))}
              </ul>
            ) : !edit && <p className="ck-empty">받은 TODO가 없어요.</p>}
            {!edit && c.todos.length > 0 && <a className="ck-go" href="/directives">TODO 메뉴에서 완료하기 →</a>}
            {edit && (
              <form className="ck-todo-add" onSubmit={(e) => { e.preventDefault(); sendTodo(); }}>
                <input value={todoTitle} onChange={(e) => setTodoTitle(e.target.value)} maxLength={200} placeholder="내릴 할 일을 적어요" aria-label="내릴 할 일" />
                <div className="ck-todo-add-row">
                  <span className="ck-todo-due-f"><small>마감</small><DateField value={todoDue} onChange={setTodoDue} min={todayStr()} clearable short aria-label="마감" /></span>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busy || !todoTitle.trim()}>TODO 보내기</button>
                </div>
              </form>
            )}
          </section>

          {(items.length > 0 || edit) && (
          <details className="ck-block" open={items.length > 0}>
            <summary className="ck-block-h"><span>☑ 체크 항목{items.length > 0 && <em>{items.length}</em>}</span><small>{items.length > 0 ? `✅ ${live.ok} · ⚠ ${live.issue}${live.todo ? ` · 남음 ${live.todo}` : ""}` : "선택 — 필요할 때만"}</small></summary>
          {items.length > 0 && (
            <div className="ck-progress" aria-label={`괜찮음 ${live.ok}, 문제 ${live.issue}, 남음 ${live.todo}`}>
              <div className="ck-bar">
                <span className="b-ok" style={{ flex: live.ok }} />
                <span className="b-issue" style={{ flex: live.issue }} />
                <span className="b-na" style={{ flex: items.length - live.ok - live.issue - live.todo }} />
                <span className="b-todo" style={{ flex: live.todo }} />
              </div>
              <span className="ck-progress-t">✅ {live.ok} · ⚠ {live.issue}{live.todo ? ` · 남음 ${live.todo}` : ""} / {items.length}</span>
            </div>
          )}
          {items.length === 0 && edit && <p className="ck-empty">매번 볼 것은 📝 항목 양식에 적어 두면 자동으로 채워져요.</p>}
          <ul className="ck-items">
            {items.map((it, i) => (
              <li key={i} className={`ck-item s-${it.state || "none"}`}>
                <div className="ck-item-head">
                  <span className="ck-item-text">{it.text}{it.carried && <span className="ck-tag warn">지난번 ⚠</span>}</span>
                  {edit ? (
                    <button type="button" className="ck-x" aria-label={`${it.text} 항목 빼기`} title="이번 점검에서 빼기" onClick={() => setItems(items.filter((_, j) => j !== i))}>✕</button>
                  ) : <span className={`ck-state s-${it.state || "none"}`}>{STATE_LABEL[it.state]}</span>}
                </div>
                {edit && (
                  <div className="ck-states" role="group" aria-label="상태">
                    {(["ok", "issue", "na"] as const).map((st) => (
                      <button type="button" key={st} className={`ck-st ${st}${it.state === st ? " on" : ""}`} aria-pressed={it.state === st} onClick={() => setItem(i, { state: it.state === st ? "" : st })}>{STATE_LABEL[st]}</button>
                    ))}
                  </div>
                )}
                {edit ? (
                  <input className="ck-memo" value={it.memo} maxLength={300} placeholder="한 줄 메모 (받은 사람도 봐요)" onChange={(e) => setItem(i, { memo: e.target.value })} />
                ) : it.memo ? <p className="ck-memo-text">{it.memo}</p> : null}
              </li>
            ))}
          </ul>
          {edit && (
            <form className="ck-add" onSubmit={(e) => { e.preventDefault(); const v = add.trim(); if (v) { setItems([...items, { text: v.slice(0, 100), state: "", memo: "", carried: false }]); setAdd(""); } }}>
              <input value={add} onChange={(e) => setAdd(e.target.value)} maxLength={100} placeholder="+ 이번에만 확인할 항목" />
              <button type="submit" className="btn btn-line btn-sm" disabled={!add.trim()}>더하기</button>
            </form>
          )}
          </details>
          )}
          {c.note !== null && (
            <section className="ck-block ck-note">
              <h3 className="ck-block-h"><span>🔒 비공개 메모</span><small>{mineHost ? "나만 봐요" : "점검한 사람만 봐요"}</small></h3>
              {edit ? <textarea rows={3} value={note} maxLength={3000} onChange={(e) => setNote(e.target.value)} placeholder="상대에게 안 보이는 메모" /> : <p>{c.note || "—"}</p>}
            </section>
          )}
          {c.isGuest && <p className="ck-foot">{c.host.name} 님이 적은 내용이에요. ⚠ 항목은 다음 점검 전까지 챙겨 주세요.</p>}

          {edit && (
            <div className="ck-actions">
              {c.status !== "done" ? (
                <>
                  <div className="ck-actions-main">
                    <button type="button" className="btn btn-line" disabled={busy || !dirty} onClick={() => save(undefined, "저장했어요.")}>{dirty ? "저장" : "저장됨"}</button>
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={async () => {
                      const r = await save({ done: true });
                      if (r) {
                        const iss = items.filter((x) => x.state === "issue").length;
                        // 다음 점검이 없으면 다음 주 같은 시간으로 잡을지 묻는다
                        if (r.carried === false && await confirm({ title: "다음 점검", message: `${other.name} 님과 다음 주 같은 시간(${when(nextStart(c.startAt), c.durationMin)})에 또 점검할까요?${iss ? ` ⚠ 항목 ${iss}개가 넘어가요.` : ""}`, confirmText: "잡기", cancelText: "나중에" })) {
                          await patch(c, { nextWeek: true }, "다음 주 점검을 잡았어요.");
                        }
                      }
                    }}>완료로 저장</button>
                  </div>
                  <div className="ck-actions-sub">
                    <button type="button" className="ck-link" disabled={busy} onClick={onEdit}>시간·장소 바꾸기</button>
                    <button type="button" className="ck-link danger" disabled={busy} onClick={async () => {
                      if (await confirm({ title: "점검 취소", message: `${when(c.startAt)} 점검을 취소할까요? ${other.name} 님에게 알려 드려요.`, confirmText: "취소하기", cancelText: "그대로 두기", danger: true })) patch(c, { cancel: true }, "취소했어요.");
                    }}>이번 회 취소</button>
                    {c.seriesId && (
                      <button type="button" className="ck-link danger" disabled={busy} onClick={async () => {
                        if (await confirm({ title: "반복 그만하기", message: `${when(c.startAt)}부터 남은 매주 점검을 모두 취소할까요?`, confirmText: "모두 취소", cancelText: "그대로 두기", danger: true })) patch(c, { cancel: true, series: true }, "남은 반복 점검을 취소했어요.");
                      }}>반복 그만하기</button>
                    )}
                  </div>
                </>
              ) : (
                <>
                  <div className="ck-actions-main">
                    {dirty && <button type="button" className="btn btn-line" disabled={busy} onClick={() => save(undefined, "저장했어요.")}>저장</button>}
                    {!hasNext && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => patch(c, { nextWeek: true }, `다음 점검을 잡았어요 — ${when(nextStart(c.startAt), c.durationMin)}`)}>{new Date(c.startAt).getTime() + 7 * 86_400_000 < Date.now() ? "같은 요일·시간에 또" : "다음 주 같은 시간에 또"}</button>}
                  </div>
                  <div className="ck-actions-sub">
                    <button type="button" className="ck-link" disabled={busy} onClick={() => patch(c, { reopen: true }, "완료를 취소했어요.")}>완료 취소</button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function PlanModal({ data, edit, initialGuest, onClose, onDone, patch }: {
  data: Data; edit?: Ck; initialGuest?: string; onClose: () => void; onDone: (msg: string) => void;
  patch: (c: Ck, body: object, okMsg?: string) => Promise<any>;
}) {
  const [guestId, setGuestId] = useState(edit?.guest.id ?? initialGuest ?? "");
  const [date, setDate] = useState(edit ? ymd(edit.startAt) : todayStr());
  const [time, setTime] = useState(edit ? hm(edit.startAt) : "19:00");
  const [dur, setDur] = useState(edit?.durationMin ?? 30);
  const [place, setPlace] = useState(edit?.place ?? "");
  const [weeks, setWeeks] = useState(1);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (edit) {
      const d = await patch(edit, { date, time, durationMin: dur, place });
      if (d) onDone("시간·장소를 바꿨어요. 상대에게 알려 드렸어요.");
      return;
    }
    if (!guestId) { setErr("점검할 사람을 골라 주세요."); return; }
    setBusy(true);
    const r = await fetch("/api/checkups", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guestId, date, time, durationMin: dur, place, weeks }) }).catch(() => null);
    const d = await r?.json().catch(() => ({})) ?? {};
    setBusy(false);
    if (!r?.ok) { setErr(d.error ?? "잡지 못했어요."); return; }
    onDone(weeks > 1 ? `매주 ${weeks}회 점검을 잡았어요. 두 사람 내 캘린더에 들어가요.` : "점검을 잡았어요. 두 사람 내 캘린더에 들어가요.");
  }

  return (
    <div className="modal-overlay">
      <form className="modal modal-sm" onSubmit={submit} onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2 className="modal-title">{edit ? "시간·장소 바꾸기" : "점검 잡기"}</h2>
        {!edit && (
          <div className="field">
            <label>점검할 사람</label>
            <select value={guestId} onChange={(e) => setGuestId(e.target.value)}>
              <option value="">골라 주세요</option>
              {data.guests.map((g) => <option key={g.id} value={g.id}>{who(g)}</option>)}
            </select>
          </div>
        )}
        <div className="ck-plan-row">
          <div className="field"><label>날짜</label><DateField value={date} onChange={setDate} min={todayStr()} /></div>
          <div className="field"><label>시간</label><TimeField value={time} onChange={setTime} /></div>
        </div>
        <div className="ck-plan-row">
          <div className="field">
            <label>길이</label>
            <select value={dur} onChange={(e) => setDur(Number(e.target.value))}>
              {[15, 20, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m}분</option>)}
            </select>
          </div>
          {!edit && (
            <div className="field">
              <label>반복</label>
              <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
                <option value={1}>한 번만</option>
                {[4, 8, 12, 26].map((n) => <option key={n} value={n}>매주 {n}회 (약 {Math.round(n / 4.3)}개월)</option>)}
              </select>
            </div>
          )}
        </div>
        <div className="field"><label>장소 (선택)</label><input value={place} maxLength={120} onChange={(e) => setPlace(e.target.value)} placeholder="예: 3층 회의실 · 온라인" /></div>
        {!edit && weeks > 1 && <p className="pe-hint">같은 요일·시간으로 {weeks}회를 미리 잡아 둬요. 그만두려면 점검에서 <b>반복 그만하기</b>.</p>}
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-line" onClick={onClose}>닫기</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "잡는 중…" : edit ? "바꾸기" : "잡기"}</button>
        </div>
      </form>
    </div>
  );
}

function TemplateModal({ tpl, depts, onClose, onSaved }: { tpl: Tpl; depts: Dept[]; onClose: () => void; onSaved: () => void }) {
  // 탭: "" = 공통, 과 id = 그 과에만 더하는 항목
  const [tab, setTab] = useState("");
  const [texts, setTexts] = useState<Record<string, string>>(() => {
    const t: Record<string, string> = { "": tpl.items.join("\n") };
    for (const d of depts) t[d.id] = (tpl.byTeam[d.id] ?? []).join("\n");
    return t;
  });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const lines = (v: string) => v.split("\n").map((x) => x.trim()).filter(Boolean);
  async function save() {
    setBusy(true); setErr("");
    const byTeam: Record<string, string[]> = {};
    for (const d of depts) { const l = lines(texts[d.id] ?? ""); if (l.length) byTeam[d.id] = l; }
    const r = await fetch("/api/checkups/template", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: lines(texts[""] ?? ""), byTeam }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setErr("저장하지 못했어요."); return; }
    onSaved();
  }
  const dept = depts.find((d) => d.id === tab);
  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2 className="modal-title">점검 항목 양식</h2>
        <div className="ck-tpl-tabs" role="tablist" aria-label="양식">
          <button type="button" role="tab" aria-selected={tab === ""} className={tab === "" ? "on" : ""} onClick={() => setTab("")}>공통 <span>{lines(texts[""] ?? "").length}</span></button>
          {depts.map((d) => {
            const n = lines(texts[d.id] ?? "").length;
            return <button type="button" role="tab" key={d.id} aria-selected={tab === d.id} className={tab === d.id ? "on" : ""} onClick={() => setTab(d.id)}>{d.name}{n > 0 && <span>+{n}</span>}</button>;
          })}
        </div>
        <p className="pe-hint" style={{ marginTop: 0 }}>
          {dept
            ? <><b>{dept.name}</b> 사람을 점검할 때만 공통 항목 아래에 더해져요. 한 줄에 하나씩.</>
            : <>모든 점검에 들어가는 항목이에요. 한 줄에 하나씩 (최대 30개). 과마다 더 볼 것은 위에서 과를 골라 적어요.</>}
          {" "}지난번 ⚠ 항목은 맨 위에 붙어요. 이미 잡힌 점검은 그대로예요.
        </p>
        <textarea rows={10} value={texts[tab] ?? ""} onChange={(e) => setTexts({ ...texts, [tab]: e.target.value })}
          placeholder={dept ? "예: 장비 반납·파손\n촬영 결과물 정리" : "주간 보고 확인\n지난주 일정 진행\n과원 출석\n다음 주 준비\n건의·어려운 점"} style={{ width: "100%" }} />
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-line" onClick={onClose}>닫기</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "저장 중…" : "저장"}</button>
        </div>
      </div>
    </div>
  );
}

/** 과별 — 내가 점검하는 사람마다 한 줄 (과 순서). 지난 점검·다음 점검·남은 ⚠ */
function DeptView({ data, openGuest, setOpenGuest, renderCard, restOf, onPlan }: {
  data: Data; openGuest: string; setOpenGuest: (id: string) => void;
  renderCard: (c: Ck, rest: Ck[]) => React.ReactNode; restOf: Map<string, Ck[]>; onPlan: (guestId: string) => void;
}) {
  const now = Date.now();
  const order = new Map(data.depts.map((d, i) => [d.id, i]));
  // 과장은 과 순서대로, 부장단(부장·총교관·서무)은 맨 뒤에
  const board = (g: Person) => g.role !== "leader";
  const guests = [...data.guests].sort((a, b) => Number(board(a)) - Number(board(b)) || (order.get(a.deptId) ?? 99) - (order.get(b.deptId) ?? 99));
  if (guests.length === 0) return <p className="muted-note">점검할 사람이 없어요.</p>;
  return (
    <div className="ck-depts">
      {guests.map((g) => {
        const mine = data.checkups.filter((c) => c.guest.id === g.id);
        const up = mine.filter((c) => c.status === "scheduled" && new Date(c.endAt).getTime() >= now);
        const pa = mine.filter((c) => !up.includes(c)).sort((a, b) => +new Date(b.startAt) - +new Date(a.startAt));
        const last = pa.find((c) => c.status === "done");
        const lastIssues = last ? last.items.filter((i) => i.state === "issue").length : 0;
        const due = pa.filter((c) => c.status === "scheduled").length; // 지났는데 결과 안 적은 것
        const nextC = up[0];
        const open = openGuest === g.id;
        // 매주 반복은 가장 가까운 회차만
        const shownUp = up.filter((c) => !c.seriesId || up.find((x) => x.seriesId === c.seriesId) === c);
        const dept = data.depts.find((d) => d.id === g.deptId);
        return (
          <div key={g.id} className={`card ck-dept${open ? " open" : ""}`}>
            <button type="button" className="ck-dept-row" aria-expanded={open} onClick={() => setOpenGuest(open ? "" : g.id)}>
              <span className="ck-dept-name" style={dept?.color ? { borderColor: dept.color } : undefined}>
                <b>{board(g) ? `${g.name} ${g.roleName}` : g.deptName || "—"}</b>
                <small>{board(g) ? g.deptName : `${g.name} ${g.roleName}`}</small>
              </span>
              <span className="ck-dept-info">
                <span>{nextC ? <>다음 <b>{when(nextC.startAt)}</b></> : <span className="ck-none">다음 점검 없음</span>}</span>
                <span className="ck-dept-sub">
                  {last ? <>지난 {when(last.startAt).split(" ")[0]}{lastIssues > 0 && <span className="ck-tag warn">⚠ {lastIssues}</span>}</> : "아직 점검 안 함"}
                  {due > 0 && <span className="ck-tag warn">결과 미입력 {due}</span>}
                </span>
              </span>
              <span className={`ck-chev${open ? " up" : ""}`} aria-hidden>⌄</span>
            </button>
            {open && (
              <div className="ck-dept-body">
                {!nextC && <button type="button" className="btn btn-primary btn-sm" onClick={() => onPlan(g.id)}>+ {g.name} 님 점검 잡기</button>}
                <History list={mine} />
                {shownUp.length + pa.length === 0 ? <p className="ck-empty">최근 120일 점검이 없어요.</p> : (
                  <div className="ck-list">
                    {shownUp.map((c) => renderCard(c, restOf.get(c.id) ?? []))}
                    {pa.map((c) => renderCard(c, []))}
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** 점검 자료 — 받는 사람의 주간 업무 보고 + 그 과 사이트 자료 (점검을 열 때 불러온다) */
function BriefPanel({ id, isGuest }: { id: string; isGuest: boolean }) {
  const [b, setB] = useState<Brief | null>(null);
  const [failed, setFailed] = useState(false);
  const [more, setMore] = useState<"" | "past" | "next">("");
  useEffect(() => {
    let alive = true;
    fetch(`/api/checkups/${id}/brief`).then((r) => (r.ok ? r.json() : Promise.reject())).then((d) => { if (alive) setB(d); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [id]);
  if (failed) return <p className="ck-empty">점검 자료를 불러오지 못했어요.</p>;
  if (!b) return <p className="ck-empty">점검 자료 불러오는 중…</p>;
  const tasks = (list: BriefTask[], past: boolean) => (
    <ul className="ck-brief-list">
      {list.map((t, i) => (
        <li key={i}><span className="w">{t.when}</span> {t.title}{past && t.done && " ✔"}{t.hold && " (보류)"}{!past && t.people === 0 && <span className="ck-tag warn">담당 미정</span>}</li>
      ))}
    </ul>
  );
  return (
    <div className="ck-brief">
      <div className="ck-report">
        <div className="ck-brief-h">📄 주간 업무 보고 {b.report && <span>{b.report.label} · {b.report.which === "this" ? "이번 주" : "지난주"}</span>}</div>
        {b.report ? (
          <details className="ck-report-body">
            <summary>{b.report.sections.filter((s) => s.body.trim()).map((s) => s.title).join(" · ")} — 펼쳐 보기</summary>
            {b.report.sections.filter((s) => s.body.trim()).map((s, i) => (
              <div key={i} className="ck-report-sec"><b>{s.title}</b><p>{s.body}</p></div>
            ))}
          </details>
        ) : (
          <p className="ck-empty">
            아직 이번 주·지난주 주간 보고가 없어요.
            {isGuest && <> <a href="/reports">업무 보고에서 쓰기 →</a></>}
          </p>
        )}
      </div>
      <div className="ck-brief-h">📊 {b.deptName || "과"} 자료 <span>사이트 기록 기준</span></div>
      <div className="ck-stats">
        <button type="button" className={`ck-stat${more === "past" ? " on" : ""}`} disabled={!b.past.total} onClick={() => setMore(more === "past" ? "" : "past")}>
          <small>지난 7일 일정</small><b>{b.past.total}건</b>{b.past.done > 0 && <small>완료 {b.past.done}</small>}
        </button>
        <button type="button" className={`ck-stat${more === "next" ? " on" : ""}`} disabled={!b.next.total} onClick={() => setMore(more === "next" ? "" : "next")}>
          <small>다음 7일 일정</small><b>{b.next.total}건</b>{b.next.unassigned > 0 && <small className="warn">담당 미정 {b.next.unassigned}</small>}
        </button>
        <div className="ck-stat">
          <small>진행 중 TODO</small><b>{b.todo.open}건</b>
          {(b.todo.late > 0 || b.todo.review > 0) && <small className={b.todo.late ? "warn" : ""}>{[b.todo.late ? `마감 지남 ${b.todo.late}` : "", b.todo.review ? `확인 대기 ${b.todo.review}` : ""].filter(Boolean).join(" · ")}</small>}
        </div>
      </div>
      {more === "past" && tasks(b.past.list, true)}
      {more === "next" && tasks(b.next.list, false)}
    </div>
  );
}

/** 점검 이력 — 한 사람과의 지난 점검에서 남긴 피드백과 내린 TODO를 한곳에 (최근 120일) */
function History({ list, mine = false }: { list: Ck[]; mine?: boolean }) {
  const [all, setAll] = useState(false);
  const done = list.filter((c) => c.status === "done").sort((a, b) => +new Date(b.startAt) - +new Date(a.startAt));
  const todos = list.flatMap((c) => c.todos.map((t) => ({ ...t, from: c.startAt }))).sort((a, b) => +new Date(b.from) - +new Date(a.from));
  const open = todos.filter((t) => t.status !== "done");
  const fb = done.filter((c) => c.feedback.trim() || c.items.some((i) => i.state === "issue"));
  if (todos.length === 0 && fb.length === 0) return null;
  const shown = all ? fb : fb.slice(0, 3);
  const day = (iso: string) => { const q = md(iso); return `${q.mon}/${q.day}`; };
  return (
    <details className="card ck-hist" open={open.length > 0}>
      <summary className="ck-hist-h">
        <span>📚 지난 피드백 · TODO</span>
        <small>점검 {done.length}회 · TODO {todos.length - open.length}/{todos.length} 완료{open.length > 0 ? ` · 남은 것 ${open.length}` : ""}</small>
      </summary>
      {open.length > 0 && (
        <div className="ck-hist-sec">
          <b>📌 아직 안 끝난 TODO</b>
          <ul className="ck-todo-list">
            {open.map((t) => (
              <li key={t.id} className={`ck-todo s-${t.status}`}>
                <span className="ck-todo-t">{t.title}</span>
                <span className="ck-todo-due">{day(t.from)} 점검{t.dueDate ? ` · ~${ymd(t.dueDate).slice(5).replace("-", "/")}` : ""}</span>
                <span className={`ck-todo-st s-${t.status}`}>{TODO_LABEL[t.status] ?? t.status}</span>
              </li>
            ))}
          </ul>
          {mine && <a className="ck-go" href="/directives">TODO 메뉴에서 완료하기 →</a>}
        </div>
      )}
      {fb.length > 0 && (
        <div className="ck-hist-sec">
          <b>💬 지난 피드백</b>
          <ul className="ck-hist-list">
            {shown.map((c) => {
              const iss = c.items.filter((i) => i.state === "issue");
              const td = c.todos.length, tdDone = c.todos.filter((t) => t.status === "done").length;
              return (
                <li key={c.id}>
                  <span className="ck-hist-date">{day(c.startAt)}</span>
                  <div className="ck-hist-body">
                    {c.feedback.trim() ? <p>{c.feedback}</p> : <p className="ck-empty">피드백 없음</p>}
                    {(iss.length > 0 || td > 0) && (
                      <span className="ck-hist-tags">
                        {iss.map((i, k) => <span key={k} className="ck-tag warn">⚠ {i.text}</span>)}
                        {td > 0 && <span className={`ck-tag${tdDone === td ? " ok" : ""}`}>TODO {tdDone}/{td}</span>}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          {fb.length > 3 && <button type="button" className="ck-link" onClick={() => setAll(!all)}>{all ? "접기" : `이전 ${fb.length - 3}회 더 보기`}</button>}
        </div>
      )}
    </details>
  );
}
