"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ModalClose } from "@/components/ModalClose";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";

type Pick = "y" | "n" | "m" | "";
type Poll = {
  id: string; title: string; location: string; locationUrl: string; note: string; durationMin: number;
  candidates: { start: string; allDay: boolean; label: string }[];
  status: "open" | "decided" | "cancelled"; decidedIdx: number | null; taskId: string | null;
  deadline: string | null; createdBy: { id: string; name: string }; createdAt: string;
  tally: { y: number; n: number; m: number; none: number }[];
  people: { id: string; name: string; picks: Pick[]; answered: boolean; busy: number[] }[];
  mine: Pick[] | null; canManage: boolean;
};

const KST = 9 * 3600_000;
const md = (iso: string) => { const d = new Date(new Date(iso).getTime() + KST); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}`; };

export default function PollBoard() {
  const [polls, setPolls] = useState<Poll[] | null>(null);
  const [canCreate, setCanCreate] = useState(false);
  const [loadErr, setLoadErr] = useState(false);
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const confirm = useConfirm();

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/polls");
      if (!r.ok) throw new Error();
      const d = await r.json();
      setPolls(d.polls ?? []);
      setCanCreate(!!d.canCreate);
      setLoadErr(false);
    } catch { setLoadErr(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["poll"]);

  async function act(p: Poll, body: object, okMsg?: string) {
    setErr(""); setMsg("");
    const r = await fetch(`/api/polls/${p.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({} as any));
    if (!r.ok) { setErr(d.error ?? "처리하지 못했어요."); return null; }
    if (okMsg) setMsg(okMsg);
    await load();
    return d;
  }

  if (loadErr && !polls) return <LoadError onRetry={load} />;
  if (!polls) return <p className="muted-note">불러오는 중…</p>;
  const open = polls.filter((p) => p.status === "open");
  const past = polls.filter((p) => p.status !== "open");

  return (
    <div className="dp-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">모임 날짜</h1>
          <p className="page-sub">후보 날짜를 올리면 과원 모두에게 텔레그램으로 가능·불가를 물어봐요. 그 시간에 개인 일정이 있는 사람은 &lsquo;불가&rsquo;로 미리 표시돼요. 날짜를 정하면 과 달력에 모임이 생기고 참석 확인이 이어져요.</p>
        </div>
        {canCreate && <button className="btn btn-primary" onClick={() => setCreating(true)}>+ 날짜 정하기</button>}
      </div>
      {err && <p className="err-msg">{err}</p>}
      {msg && <p className="ok-msg">{msg}</p>}

      {open.length === 0 && <p className="muted-note">진행 중인 날짜 정하기가 없어요.</p>}
      {open.map((p) => <PollCard key={p.id} p={p} act={act} confirm={confirm} />)}

      {past.length > 0 && (
        <>
          <div className="admin-section-title">지난 날짜 정하기</div>
          {past.map((p) => (
            <div className="card dp-past" key={p.id}>
              <b>{p.title}</b>
              {p.status === "decided" && p.decidedIdx !== null
                ? <span className="dp-tag ok">📅 {p.candidates[p.decidedIdx].label}로 정함</span>
                : <span className="dp-tag off">취소됨</span>}
              {p.taskId && <Link className="btn btn-line btn-xs" href={`/calendar?task=${p.taskId}`}>일정 보기</Link>}
            </div>
          ))}
        </>
      )}

      {creating && <CreateModal onClose={() => setCreating(false)} onDone={() => { setCreating(false); setMsg("과원들에게 물어봤어요."); load(); }} />}
    </div>
  );
}

function PollCard({ p, act, confirm }: { p: Poll; act: (p: Poll, body: object, ok?: string) => Promise<any>; confirm: ReturnType<typeof useConfirm> }) {
  const best = Math.max(...p.tally.map((t) => t.y));
  const waiting = p.people.filter((x) => !x.answered);
  return (
    <section className="card dp-card">
      <div className="dp-head">
        <div>
          <h2 className="dp-title">{p.title}</h2>
          <p className="dp-meta">
            {p.createdBy.name}{(p.location || p.locationUrl) && <> · {p.locationUrl ? <a className="mt-place-link" href={p.locationUrl} target="_blank" rel="noopener noreferrer">📍 {p.location || "장소 보기"} ↗</a> : `📍 ${p.location}`}</>}{p.deadline && ` · ⏰ ${md(p.deadline)}까지`}
            {` · 응답 ${p.people.length - waiting.length}/${p.people.length}명`}
          </p>
          {p.note && <p className="dp-note">{p.note}</p>}
        </div>
        {p.canManage && (
          <div className="dp-head-actions">
            {waiting.length > 0 && <button className="btn btn-line btn-xs" onClick={() => act(p, { action: "remind" }, "아직 안 알려 준 사람에게 다시 물어봤어요.")}>다시 묻기</button>}
            <button className="btn btn-ghost btn-xs" onClick={async () => { if (await confirm({ title: "날짜 정하기 취소", message: `"${p.title}" 날짜 정하기를 취소할까요?`, confirmText: "취소하기", danger: true })) act(p, { action: "cancel" }, "취소했어요."); }}>취소</button>
          </div>
        )}
      </div>

      <div className="dp-list">
        {p.candidates.map((c, i) => {
          const t = p.tally[i];
          const yes = p.people.filter((x) => x.picks[i] === "y");
          const no = p.people.filter((x) => x.picks[i] === "n");
          const maybe = p.people.filter((x) => x.picks[i] === "m");
          const mine = p.mine?.[i] ?? "";
          const top = t.y > 0 && t.y === best;
          return (
            <div className={`dp-cand${top ? " top" : ""}`} key={i}>
              <div className="dp-cand-head">
                <b>{c.label}</b>
                <span className="dp-count">가능 <b>{t.y}</b>{t.n > 0 && ` · 불가 ${t.n}`}{t.m > 0 && ` · 미정 ${t.m}`}</span>
                {top && <span className="dp-tag ok">가장 많이 돼요</span>}
              </div>
              <div className="dp-names">
                {yes.map((x) => <span key={x.id} className="dp-name y">{x.name}</span>)}
                {maybe.map((x) => <span key={x.id} className="dp-name m">{x.name}?</span>)}
                {no.map((x) => <span key={x.id} className="dp-name n" title={x.busy.includes(i) && !x.answered ? "일정 있음(자동)" : undefined}>{x.name}{x.busy.includes(i) ? " 🗓" : ""}</span>)}
              </div>
              <div className="dp-cand-actions">
                {p.mine && (
                  <div className="seg dp-seg" role="radiogroup" aria-label={`${c.label} 내 응답`}>
                    {(["y", "n", "m"] as const).map((v) => (
                      <button key={v} type="button" role="radio" aria-checked={mine === v} className={mine === v ? "on" : ""}
                        onClick={() => act(p, { action: "pick", idx: i, v })}>
                        {v === "y" ? "✅ 가능" : v === "n" ? "❌ 불가" : "🤔 미정"}
                      </button>
                    ))}
                  </div>
                )}
                {p.canManage && (
                  <button className="btn btn-primary btn-xs" onClick={async () => {
                    if (await confirm({ title: "이 날로 정하기", message: `${c.label}로 정할까요?\n과 달력에 "${p.title}" 모임이 생기고, 가능이라고 한 사람은 참석으로 채워져요. 아직 답 안 한 사람에게는 참석 확인이 가요.`, confirmText: "정하기" })) {
                      await act(p, { action: "decide", idx: i }, `${c.label}로 정했어요. 과 달력에 모임이 생겼어요.`);
                    }
                  }}>이 날로 정하기</button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {waiting.length > 0 && <p className="dp-waiting">아직 안 알려 줌: {waiting.map((x) => x.name).join(", ")}</p>}
    </section>
  );
}

function CreateModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [location, setLocation] = useState("");
  const [locationUrl, setLocationUrl] = useState("");
  const [note, setNote] = useState("");
  const [allDay, setAllDay] = useState(false);
  const [time, setTime] = useState("19:00");
  const [duration, setDuration] = useState(120);
  const [day, setDay] = useState("");
  const [cands, setCands] = useState<{ start: string; allDay: boolean; label: string }[]>([]);
  const [deadline, setDeadline] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const label = (d: string, t: string | null) => {
    const x = new Date(`${d}T00:00`);
    return `${x.getMonth() + 1}/${x.getDate()}(${"일월화수목금토"[x.getDay()]})${t ? ` ${t}` : " 종일"}`;
  };
  const add = () => {
    if (!day) return;
    const start = allDay ? new Date(`${day}T00:00:00+09:00`).toISOString() : new Date(`${day}T${time}:00+09:00`).toISOString();
    if (cands.some((c) => c.start === start)) return;
    setCands((p) => [...p, { start, allDay, label: label(day, allDay ? null : time) }].sort((a, b) => a.start.localeCompare(b.start)));
  };

  async function submit() {
    setErr("");
    if (!title.trim()) { setErr("모임 이름을 적어 주세요."); return; }
    if (cands.length < 2) { setErr("후보 날짜를 2개 이상 넣어 주세요."); return; }
    setBusy(true);
    const r = await fetch("/api/polls", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, location, locationUrl, note, durationMin: duration, candidates: cands.map((c) => ({ start: c.start, allDay: c.allDay })), deadline: deadline ? new Date(`${deadline}T23:59:00+09:00`).toISOString() : null }),
    });
    const d = await r.json().catch(() => ({} as any));
    setBusy(false);
    if (!r.ok) { setErr(d.error ?? "만들지 못했어요."); return; }
    onDone();
  }

  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>모임 날짜 정하기</h2>
        <div className="field"><label>모임 이름</label><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="예: 12월 과 회식, 송년 모임" /></div>
        <div className="form-grid-2">
          <div className="field"><label>장소 (선택)</label><input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} placeholder="예: 홍대 ○○" /></div>
          <div className="field"><label>응답 마감 (선택)</label><DateField value={deadline} onChange={setDeadline} clearable /></div>
        </div>
        <div className="field"><label>장소 링크 (선택) <em className="tf-label-sub">네이버·카카오 지도, 가게 페이지</em></label>
          <input type="url" inputMode="url" value={locationUrl} onChange={(e) => setLocationUrl(e.target.value)} maxLength={500} placeholder="https://naver.me/…" />
        </div>
        <div className="field">
          <label>후보 날짜 <em className="tf-label-sub">2개 이상 · 최대 10개</em></label>
          <div className="dp-add">
            <DateField value={day} onChange={setDay} />
            {!allDay && <TimeField value={time} onChange={setTime} />}
            <label className="dp-allday"><input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> 종일</label>
            <button type="button" className="btn btn-line btn-sm" disabled={!day || cands.length >= 10} onClick={add}>+ 추가</button>
          </div>
          {cands.length > 0 && (
            <div className="tf-chips" style={{ marginTop: 8 }}>
              {cands.map((c) => (
                <button key={c.start} type="button" className="chip chip-btn sel" onClick={() => setCands((p) => p.filter((x) => x.start !== c.start))} title="빼기">
                  {c.label} ✕
                </button>
              ))}
            </div>
          )}
        </div>
        {!allDay && (
          <div className="field"><label>모임 길이</label>
            <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {[60, 90, 120, 180, 240].map((n) => <option key={n} value={n}>{n / 60}시간{n % 60 ? " 반" : ""}</option>)}
            </select>
          </div>
        )}
        <div className="field"><label>하고 싶은 말 (선택)</label><textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} placeholder="예: 회비 2만원, 장소는 날짜 정해지면 예약할게요" /></div>
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions"><button className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "보내는 중…" : "과원들에게 물어보기"}</button></div>
      </div>
    </div>
  );
}
