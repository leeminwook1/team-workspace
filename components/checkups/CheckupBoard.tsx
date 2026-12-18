"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import "./checkups.css";

// 점검 — 부장단 1:1 점검 (부장 → 총교관·서무·과장, 총교관 → 과장). lib/checkups.ts
type Person = { id: string; name: string; role: string; roleName: string; teamName: string };
type Item = { text: string; state: "" | "ok" | "issue" | "na"; memo: string; carried: boolean };
type Ck = {
  id: string; host: Person; guest: Person; status: "scheduled" | "done" | "cancelled";
  startAt: string; endAt: string; durationMin: number; place: string; seriesId: string | null;
  items: Item[]; note: string | null; doneAt: string | null; canManage: boolean; isGuest: boolean;
};
type Data = { meId: string; canHost: boolean; guests: Person[]; template: string[]; checkups: Ck[] };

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
const STATE_LABEL: Record<Item["state"], string> = { "": "미확인", ok: "✅ 괜찮음", issue: "⚠ 문제", na: "해당 없음" };

export default function CheckupBoard() {
  const [data, setData] = useState<Data | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [openId, setOpenId] = useState("");
  const [plan, setPlan] = useState<{ edit?: Ck } | null>(null);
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

  async function patch(c: Ck, body: object, okMsg?: string) {
    if (busy) return null;
    setBusy(true); setErr(""); setMsg("");
    try {
      const r = await fetch(`/api/checkups/${c.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({} as any));
      if (!r.ok) { setErr(d.error ?? "저장하지 못했어요."); return null; }
      await load();
      if (okMsg) setMsg(okMsg);
      return d;
    } catch { setErr("연결이 끊겼어요. 다시 해 주세요."); return null; }
    finally { setBusy(false); }
  }

  const { upcoming, past } = useMemo(() => {
    const list = data?.checkups ?? [];
    const now = Date.now();
    const up = list.filter((c) => c.status === "scheduled" && new Date(c.endAt).getTime() >= now);
    const pa = list.filter((c) => !up.includes(c)).sort((a, b) => +new Date(b.startAt) - +new Date(a.startAt));
    return { upcoming: up, past: pa };
  }, [data]);

  if (loadErr) return <LoadError onRetry={load} />;
  if (!data) return <div className="card" style={{ padding: 26 }}>불러오는 중…</div>;

  return (
    <div className="ck-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">점검</h1>
          <p className="page-sub">
            부장단이 1:1로 만나 점검해요. 부장 → 총교관·서무·과장, 총교관 → 과장.
            점검 항목과 결과는 두 사람이 같이 보고, 비공개 메모는 점검한 사람만 봐요. ⚠ 항목은 다음 점검으로 넘어가요.
          </p>
        </div>
        {data.canHost && (
          <div className="ck-head-btns">
            <button type="button" className="btn btn-line btn-sm" onClick={() => setTplOpen(true)}>내 점검 항목 ({data.template.length})</button>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => setPlan({})}>+ 점검 잡기</button>
          </div>
        )}
      </div>
      {err && <p className="form-error" role="alert">{err}</p>}
      {msg && <p className="ck-msg" role="status">{msg}</p>}

      {data.canHost && data.template.length === 0 && (
        <div className="card ck-hint">
          먼저 <b>내 점검 항목</b>에 매번 확인할 것을 적어 두세요 (예: 지난주 일정 진행 · 인원 출석 · 장비 · 다음 주 준비). 점검을 잡으면 그 항목이 채워져요.
        </div>
      )}

      <h2 className="ck-sec">다가오는 점검 <span>{upcoming.length}</span></h2>
      {upcoming.length === 0 ? <p className="muted-note">잡힌 점검이 없어요.</p> : (
        <div className="ck-list">{upcoming.map((c) => <Card key={c.id} c={c} meId={data.meId} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? "" : c.id)} busy={busy} patch={patch} confirm={confirm} onEdit={() => setPlan({ edit: c })} list={data.checkups} />)}</div>
      )}

      <h2 className="ck-sec">지난 점검 <span>최근 120일</span></h2>
      {past.length === 0 ? <p className="muted-note">아직 없어요.</p> : (
        <div className="ck-list">{past.map((c) => <Card key={c.id} c={c} meId={data.meId} open={openId === c.id} onToggle={() => setOpenId(openId === c.id ? "" : c.id)} busy={busy} patch={patch} confirm={confirm} onEdit={() => setPlan({ edit: c })} list={data.checkups} />)}</div>
      )}

      {plan && <PlanModal data={data} edit={plan.edit} onClose={() => setPlan(null)} onDone={async (m) => { setPlan(null); await load(); setMsg(m); }} patch={patch} />}
      {tplOpen && <TemplateModal items={data.template} onClose={() => setTplOpen(false)} onSaved={async () => { setTplOpen(false); await load(); setMsg("점검 항목을 저장했어요. 다음에 잡는 점검부터 들어가요."); }} />}
    </div>
  );
}

function Card({ c, meId, open, onToggle, busy, patch, confirm, onEdit, list }: {
  c: Ck; meId: string; open: boolean; onToggle: () => void; busy: boolean;
  patch: (c: Ck, body: object, okMsg?: string) => Promise<any>; confirm: ReturnType<typeof useConfirm>; onEdit: () => void; list: Ck[];
}) {
  const [items, setItems] = useState<Item[]>(c.items);
  const [note, setNote] = useState(c.note ?? "");
  const [add, setAdd] = useState("");
  useEffect(() => { setItems(c.items); setNote(c.note ?? ""); }, [c]);
  const other = c.host.id === meId ? c.guest : c.host;
  const ok = c.items.filter((i) => i.state === "ok").length, issue = c.items.filter((i) => i.state === "issue").length;
  const pastDue = c.status === "scheduled" && new Date(c.endAt).getTime() < Date.now();
  const hasNext = list.some((x) => x.status === "scheduled" && x.host.id === c.host.id && x.guest.id === c.guest.id && new Date(x.startAt) > new Date(c.startAt));
  const dirty = JSON.stringify(items) !== JSON.stringify(c.items) || (c.note !== null && note !== (c.note ?? ""));
  const edit = c.canManage;
  const setItem = (i: number, v: Partial<Item>) => setItems(items.map((x, j) => (j === i ? { ...x, ...v } : x)));
  const save = (extra?: object, m?: string) => patch(c, { items, ...(c.note !== null ? { note } : {}), ...extra }, m);

  return (
    <div className={`card ck-card${c.status === "done" ? " done" : ""}${open ? " open" : ""}`}>
      <button type="button" className="ck-row" onClick={onToggle} aria-expanded={open}>
        <span className="ck-when">{when(c.startAt, c.durationMin)}</span>
        <span className="ck-who">
          {c.host.id === meId ? <>→ <b>{who(other)}</b></> : c.guest.id === meId ? <><b>{who(other)}</b> 님이 점검</> : <><b>{c.host.name}</b> → <b>{who(c.guest)}</b></>}
          {c.place && <span className="ck-place"> · 📍 {c.place}</span>}
        </span>
        <span className="ck-tags">
          {c.seriesId && <span className="ck-tag">🔁 매주</span>}
          {c.status === "done" ? <span className="ck-tag done">완료</span> : pastDue ? <span className="ck-tag warn">결과 미입력</span> : null}
          {c.items.length > 0 && <span className="ck-tag">{c.status === "done" || ok || issue ? `✅${ok} ⚠${issue} / ${c.items.length}` : `항목 ${c.items.length}`}</span>}
        </span>
      </button>

      {open && (
        <div className="ck-body">
          {items.length === 0 && <p className="muted-note">점검 항목이 없어요.{edit ? " 아래에서 더해요." : ""}</p>}
          <ul className="ck-items">
            {items.map((it, i) => (
              <li key={i} className={`ck-item s-${it.state || "none"}`}>
                <div className="ck-item-head">
                  <span className="ck-item-text">{it.text}{it.carried && <span className="ck-tag warn">지난번 ⚠</span>}</span>
                  {edit ? (
                    <span className="seg ck-states">
                      {(["ok", "issue", "na"] as const).map((s) => (
                        <button type="button" key={s} className={it.state === s ? "on" : ""} onClick={() => setItem(i, { state: it.state === s ? "" : s })}>{STATE_LABEL[s]}</button>
                      ))}
                      <button type="button" className="ck-x" aria-label="항목 빼기" onClick={() => setItems(items.filter((_, j) => j !== i))}>✕</button>
                    </span>
                  ) : <span className="ck-state">{STATE_LABEL[it.state]}</span>}
                </div>
                {edit ? (
                  <input className="ck-memo" value={it.memo} maxLength={300} placeholder="한 줄 메모 (받은 사람도 봐요)" onChange={(e) => setItem(i, { memo: e.target.value })} />
                ) : it.memo ? <p className="ck-memo-text">{it.memo}</p> : null}
              </li>
            ))}
          </ul>
          {edit && (
            <form className="ck-add" onSubmit={(e) => { e.preventDefault(); const t = add.trim(); if (t) { setItems([...items, { text: t.slice(0, 100), state: "", memo: "", carried: false }]); setAdd(""); } }}>
              <input value={add} onChange={(e) => setAdd(e.target.value)} maxLength={100} placeholder="이번에만 확인할 항목 더하기" />
              <button type="submit" className="btn btn-line btn-sm" disabled={!add.trim()}>더하기</button>
            </form>
          )}
          {c.note !== null && (
            <div className="ck-note">
              <label>🔒 비공개 메모 <span>{c.host.id === meId ? "나만" : "점검한 사람만"} 봐요</span></label>
              {edit ? <textarea rows={3} value={note} maxLength={3000} onChange={(e) => setNote(e.target.value)} /> : <p>{c.note || "—"}</p>}
            </div>
          )}
          {c.isGuest && <p className="muted-note">점검 항목과 결과는 {c.host.name} 님이 적어요. ⚠ 항목은 다음 점검 전까지 챙겨 주세요.</p>}

          {edit && (
            <div className="ck-actions">
              {c.status !== "done" ? (
                <>
                  <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={async () => {
                    const d = await save({ done: true });
                    if (d) {
                      const iss = items.filter((x) => x.state === "issue").length;
                      // 다음 점검이 없으면 다음 주 같은 시간으로 잡을지 묻는다
                      if (d.carried === false && await confirm({ title: "다음 점검", message: `${other.name} 님과 다음 주 같은 시간(${when(new Date(new Date(c.startAt).getTime() + 7 * 86_400_000).toISOString(), c.durationMin)})에 또 점검할까요?${iss ? ` ⚠ 항목 ${iss}개가 넘어가요.` : ""}`, confirmText: "잡기", cancelText: "나중에" })) {
                        await patch(c, { nextWeek: true }, "다음 주 점검을 잡았어요.");
                      }
                    }
                  }}>완료로 저장</button>
                  <button type="button" className="btn btn-line btn-sm" disabled={busy || !dirty} onClick={() => save(undefined, "저장했어요.")}>저장</button>
                  <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={onEdit}>시간·장소 바꾸기</button>
                  <button type="button" className="btn btn-line btn-sm ck-danger" disabled={busy} onClick={async () => {
                    if (await confirm({ title: "점검 취소", message: `${when(c.startAt)} 점검을 취소할까요? ${other.name} 님에게 알려 드려요.`, confirmText: "취소하기", cancelText: "그대로 두기", danger: true })) patch(c, { cancel: true }, "취소했어요.");
                  }}>이번 회 취소</button>
                  {c.seriesId && (
                    <button type="button" className="btn btn-line btn-sm ck-danger" disabled={busy} onClick={async () => {
                      if (await confirm({ title: "반복 그만하기", message: `${when(c.startAt)}부터 남은 매주 점검을 모두 취소할까요?`, confirmText: "모두 취소", cancelText: "그대로 두기", danger: true })) patch(c, { cancel: true, series: true }, "남은 반복 점검을 취소했어요.");
                    }}>이후 반복 모두 취소</button>
                  )}
                </>
              ) : (
                <>
                  <button type="button" className="btn btn-line btn-sm" disabled={busy || !dirty} onClick={() => save(undefined, "저장했어요.")}>저장</button>
                  {!hasNext && <button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={() => patch(c, { nextWeek: true }, "다음 주 점검을 잡았어요.")}>다음 주 같은 시간에 또</button>}
                  <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={() => patch(c, { reopen: true }, "완료를 취소했어요.")}>완료 취소</button>
                </>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function PlanModal({ data, edit, onClose, onDone, patch }: {
  data: Data; edit?: Ck; onClose: () => void; onDone: (msg: string) => void;
  patch: (c: Ck, body: object, okMsg?: string) => Promise<any>;
}) {
  const [guestId, setGuestId] = useState(edit?.guest.id ?? "");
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
          <div className="field">
            <label>길이</label>
            <select value={dur} onChange={(e) => setDur(Number(e.target.value))}>
              {[15, 20, 30, 45, 60, 90].map((m) => <option key={m} value={m}>{m}분</option>)}
            </select>
          </div>
        </div>
        <div className="field"><label>장소 (선택)</label><input value={place} maxLength={120} onChange={(e) => setPlace(e.target.value)} placeholder="예: 3층 회의실 · 온라인" /></div>
        {!edit && (
          <div className="field">
            <label>매주 반복</label>
            <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
              <option value={1}>한 번만</option>
              {[4, 8, 12, 26].map((n) => <option key={n} value={n}>매주 {n}회 (약 {Math.round(n / 4.3)}개월)</option>)}
            </select>
            <p className="pe-hint">같은 요일·시간으로 미리 잡아 둬요. 그만두려면 점검에서 <b>이후 반복 모두 취소</b>.</p>
          </div>
        )}
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-line" onClick={onClose}>닫기</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "잡는 중…" : edit ? "바꾸기" : "잡기"}</button>
        </div>
      </form>
    </div>
  );
}

function TemplateModal({ items, onClose, onSaved }: { items: string[]; onClose: () => void; onSaved: () => void }) {
  const [text, setText] = useState(items.join("\n"));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true); setErr("");
    const list = text.split("\n").map((s) => s.trim()).filter(Boolean);
    const r = await fetch("/api/checkups/template", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: list }) }).catch(() => null);
    setBusy(false);
    if (!r?.ok) { setErr("저장하지 못했어요."); return; }
    onSaved();
  }
  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2 className="modal-title">내 점검 항목</h2>
        <p className="pe-hint" style={{ marginTop: 0 }}>한 줄에 하나씩 (최대 30개). 점검을 잡을 때마다 이 항목이 채워지고, 지난번 ⚠ 항목은 위에 붙어요. 이미 잡힌 점검은 그대로예요.</p>
        <textarea rows={10} value={text} onChange={(e) => setText(e.target.value)} placeholder={"지난주 일정 진행\n과원 출석·결석 사유\n장비 상태\n다음 주 준비\n건의·어려운 점"} style={{ width: "100%" }} />
        {err && <p className="form-error" role="alert">{err}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-line" onClick={onClose}>닫기</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "저장 중…" : "저장"}</button>
        </div>
      </div>
    </div>
  );
}
