"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";

type Person = { id: string; name: string; role: string };
type Mtg = {
  id: string; host: Person; guest: Person; status: "proposed" | "confirmed" | "done" | "cancelled";
  slots: string[]; durationMin: number; place: string; placeUrl: string; startAt: string | null; endAt: string | null;
  wantsOther: boolean; otherNote: string; note: string | null; doneAt: string | null;
  seenAt: string | null; confirmedBy: "guest" | "host" | null; confirmedAt: string | null; ackAt: string | null; // 확인
  dayOkAt?: string | null; dayChangeAt?: string | null; // 당일 아침 확인
  canManage: boolean; isGuest: boolean; createdAt: string;
};
type Data = {
  canHost: boolean; isLeader: boolean; isBoard?: boolean; meId: string;
  guests: (Person & { roleName: string; teamName?: string })[]; vices: { id: string; name: string }[]; members: { id: string; name: string }[];
  meetings: Mtg[];
};

const KST = 9 * 3600_000;
const k = (iso: string) => new Date(new Date(iso).getTime() + KST);
const pad = (n: number) => String(n).padStart(2, "0");
function when(iso: string, dur?: number) {
  const d = k(iso);
  const base = `${d.getUTCMonth() + 1}/${d.getUTCDate()}(${"일월화수목금토"[d.getUTCDay()]}) ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  if (!dur) return base;
  const e = new Date(d.getTime() + dur * 60_000);
  return `${base}–${pad(e.getUTCHours())}:${pad(e.getUTCMinutes())}`;
}
const daysAgo = (iso: string) => Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000);
const metAt = (m: Mtg) => m.startAt ?? m.doneAt; // 면담한 날

export default function MeetingBoard() {
  const [data, setData] = useState<Data | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [planFor, setPlanFor] = useState<{ guest: Person; meeting?: Mtg } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [noteFor, setNoteFor] = useState<{ m: Mtg; done: boolean } | null>(null);
  const confirm = useConfirm();

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/meetings");
      if (!r.ok) throw new Error();
      setData(await r.json());
      setLoadErr(false);
    } catch { setLoadErr(true); }
  }, []);
  useEffect(() => { load(); }, [load]);

  async function act(m: Mtg, body: object, okMsg?: string) {
    setErr(""); setMsg("");
    const r = await fetch(`/api/meetings/${m.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({} as any));
    if (!r.ok) { setErr(d.error ?? "처리하지 못했어요."); return false; }
    if (okMsg) setMsg(okMsg);
    await load();
    return true;
  }

  const mine = useMemo(() => (data?.meetings ?? []).filter((m) => m.host.id === data?.meId), [data]);
  // 부장단 — 과로 걸러 보기 (전 과 사람이 다 나오므로)
  const [teamF, setTeamF] = useState("");
  const teamNames = useMemo(() => Array.from(new Set((data?.guests ?? []).map((g) => g.teamName ?? "").filter(Boolean))), [data]);
  // 사람별 — 내 마지막 면담·진행 중인 면담
  const rows = useMemo(() => {
    if (!data) return [];
    return data.guests.filter((g) => !teamF || g.teamName === teamF).map((g) => {
      const ms = mine.filter((m) => m.guest.id === g.id);
      const last = ms.filter((m) => m.status === "done" || (m.status === "confirmed" && m.startAt && new Date(m.startAt) < new Date()))
        .sort((a, b) => (metAt(b) ?? "").localeCompare(metAt(a) ?? ""))[0];
      const open = ms.find((m) => m.status === "proposed" || (m.status === "confirmed" && m.startAt && new Date(m.startAt) >= new Date()));
      const pastConfirmed = ms.find((m) => m.status === "confirmed" && m.startAt && new Date(m.startAt) < new Date()); // 만났는데 아직 '끝' 안 누름
      return { g, last, open, pastConfirmed };
    }).sort((a, b) => {
      // 일정 없는 사람 먼저, 그다음 오래 못 만난 순
      if (!!a.open !== !!b.open) return a.open ? 1 : -1;
      const la = a.last ? metAt(a.last)! : "", lb = b.last ? metAt(b.last)! : "";
      return la.localeCompare(lb);
    });
  }, [data, mine, teamF]); // teamF — 과 필터를 바꾸면 다시 거른다

  if (loadErr && !data) return <LoadError onRetry={load} />;
  if (!data) return <p className="muted-note">불러오는 중…</p>;

  const invites = data.meetings.filter((m) => m.isGuest && m.status === "proposed" && !m.wantsOther);
  const myUpcoming = data.meetings.filter((m) => (m.isGuest || m.host.id === data.meId) && m.status === "confirmed" && m.startAt && new Date(m.startAt) >= new Date())
    .sort((a, b) => a.startAt!.localeCompare(b.startAt!));
  const history = data.meetings.filter((m) => m.status === "done" || (m.status === "confirmed" && m.startAt && new Date(m.startAt) < new Date()))
    .filter((m) => m.note !== null) // 메모를 볼 수 있는 기록만 (면담한 사람·과장)
    .sort((a, b) => (metAt(b) ?? "").localeCompare(metAt(a) ?? ""));

  return (
    <div className="mt-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">면담</h1>
          <p className="page-sub">
            {data.canHost
              ? `${data.isBoard ? "모든 과의 과장·부과장·과원" : data.isLeader ? "부과장·과원" : "과원"}과의 면담을 잡고 기록해요. 두 사람이 모두 비는 시간을 골라 텔레그램으로 물어보고, 정해지면 두 사람 내 캘린더에 들어가요. 메모는 면담한 사람과 과장만 봐요.`
              : "받은 면담 요청에서 가능한 시간을 골라 주세요. 정해지면 내 캘린더에 들어가요."}
          </p>
        </div>
        {data.canHost && !data.isBoard && <button className="btn btn-primary" onClick={() => setBulkOpen(true)}>한 번에 잡기</button>}
      </div>
      {err && <p className="err-msg">{err}</p>}
      {msg && <p className="ok-msg">{msg}</p>}

      {/* 받은 면담 요청 */}
      {invites.map((m) => (
        <section key={m.id} className="card mt-invite">
          <b>🗣 {m.host.name} 님이 면담 시간을 물어봐요</b>
          <p className="mt-sub">{m.durationMin}분 <PlaceLink m={m} /></p>
          <div className="tf-chips">
            {m.slots.map((s, i) => <button key={s} className="chip chip-btn" onClick={() => act(m, { action: "pick", index: i }, "면담 시간을 정했어요. 내 캘린더에 넣었어요.")}>✅ {when(s)}</button>)}
            <button className="chip chip-btn" onClick={() => { const note = window.prompt("가능한 시간을 적어 주세요 (선택)", ""); if (note !== null) act(m, { action: "other", note }, "다른 시간을 요청했어요."); }}>🙋 다른 시간 원해요</button>
          </div>
        </section>
      ))}

      {/* 면담을 잡지 않는 사람 — 받은 것도 없으면 빈 화면 대신 안내 */}
      {!data.canHost && invites.length === 0 && myUpcoming.length === 0 && history.length === 0 && (
        <div className="card mt-section"><p className="muted-note" style={{ padding: 0 }}>아직 받은 면담 요청이 없어요. 과장·부과장이 면담 시간을 물어보면 여기와 텔레그램으로 알려 드려요.</p></div>
      )}

      {/* 다가오는 면담 */}
      {myUpcoming.length > 0 && (
        <section className="card mt-section">
          <h2 className="mt-h">다가오는 면담</h2>
          {myUpcoming.map((m) => (
            <div className="mt-row" key={m.id}>
              <span className="mt-when">{when(m.startAt!, m.durationMin)}</span>
              <span className="mt-who">{m.isGuest ? `${m.host.name} (면담)` : m.guest.name}</span>
              <span className="mt-place"><PlaceLink m={m} /></span>
              {/* 면담받는 사람 — 정해 준 시간을 확인 */}
              {m.isGuest && m.confirmedBy === "host" && !m.ackAt && (
                <button className="btn btn-primary btn-xs" onClick={() => act(m, { action: "ack" }, "확인했어요. 알려 드렸어요.")}>👍 확인했어요</button>
              )}
              {!m.isGuest && <AckBadge m={m} />}
              {m.canManage && (
                <span className="mt-actions">
                  <button className="btn btn-line btn-xs" onClick={() => setPlanFor({ guest: m.guest, meeting: m })}>시간 바꾸기</button>
                  <button className="btn btn-ghost btn-xs" onClick={async () => { if (await confirm({ title: "면담 취소", message: "이 면담을 취소할까요? 두 사람 내 캘린더에서도 빠져요.", confirmText: "취소하기", danger: true })) act(m, { action: "cancel" }, "취소했어요."); }}>취소</button>
                </span>
              )}
            </div>
          ))}
        </section>
      )}

      {/* 내가 챙길 사람 */}
      {data.canHost && (
        <section className="card mt-section">
          <h2 className="mt-h">내가 챙길 사람 <span>{rows.length}명</span></h2>
          {data.isBoard && teamNames.length > 1 && (
            <div className="tf-chips" style={{ margin: "0 0 10px" }}>
              <button type="button" className={`chip chip-btn${!teamF ? " sel" : ""}`} onClick={() => setTeamF("")}>전체</button>
              {teamNames.map((n) => <button type="button" key={n} className={`chip chip-btn${teamF === n ? " sel" : ""}`} onClick={() => setTeamF(n)}>{n}</button>)}
            </div>
          )}
          {rows.length === 0 ? <p className="muted-note">면담할 사람이 없어요.</p> : rows.map(({ g, last, open, pastConfirmed }) => (
            <div className="mt-person" key={g.id}>
              <div className="mt-person-main">
                <b>{g.name}</b> <span className="mt-role">{g.teamName ? `${g.teamName} · ` : ""}{g.roleName}</span>
                <span className={`mt-last${!last ? " none" : daysAgo(metAt(last)!) > 60 ? " old" : ""}`}>
                  {last ? `마지막 면담 ${daysAgo(metAt(last)!)}일 전 (${when(metAt(last)!)})` : "아직 면담 기록 없음"}
                </span>
              </div>
              <div className="mt-person-state">
                {open?.status === "confirmed" && <span className="mt-badge ok">📅 {when(open.startAt!, open.durationMin)}{open.place ? ` · ${open.place}` : ""}</span>}
                {open?.status === "confirmed" && <AckBadge m={open} />}
                {open?.status === "proposed" && !open.wantsOther && (
                  <span className={`mt-badge ${open.seenAt ? "seen" : "wait"}`}>{open.seenAt ? "👀 확인함 · 아직 안 고름" : "답 기다리는 중"} · 후보 {open.slots.length}개</span>
                )}
                {open?.status === "proposed" && open.wantsOther && <span className="mt-badge req">🙋 다른 시간 요청{open.otherNote ? ` — ${open.otherNote}` : ""}</span>}
                {pastConfirmed && <button className="btn btn-primary btn-xs" onClick={() => setNoteFor({ m: pastConfirmed, done: true })}>면담 끝 · 메모</button>}
                <button className="btn btn-line btn-xs" onClick={() => setPlanFor({ guest: g, meeting: open })}>{open ? "다시 잡기" : "면담 잡기"}</button>
                {open && (
                  <button className="btn btn-ghost btn-xs" onClick={async () => { if (await confirm({ title: "면담 취소", message: `${g.name} 님과의 면담을 취소할까요?`, confirmText: "취소하기", danger: true })) act(open, { action: "cancel" }, "취소했어요."); }}>취소</button>
                )}
              </div>
            </div>
          ))}
        </section>
      )}

      {/* 과장 — 부과장 → 과원 면담 */}
      {data.isLeader && data.vices.length > 0 && (
        <section className="card mt-section">
          <h2 className="mt-h">부과장 → 과원 면담</h2>
          <div className="mt-grid">
            {data.members.map((mem) => (
              <div className="mt-grid-row" key={mem.id}>
                <b>{mem.name}</b>
                {data.vices.map((v) => {
                  const ms = data.meetings.filter((m) => m.host.id === v.id && m.guest.id === mem.id);
                  const last = ms.filter((m) => m.status === "done" || (m.status === "confirmed" && m.startAt && new Date(m.startAt) < new Date()))
                    .sort((a, b) => (metAt(b) ?? "").localeCompare(metAt(a) ?? ""))[0];
                  const next = ms.find((m) => m.status === "confirmed" && m.startAt && new Date(m.startAt) >= new Date());
                  return (
                    <span key={v.id} className="mt-grid-cell">
                      <em>{v.name}</em> {last ? `${daysAgo(metAt(last)!)}일 전` : "기록 없음"}{next ? ` · 다음 ${when(next.startAt!)}` : ""}
                    </span>
                  );
                })}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 기록 */}
      {history.length > 0 && (
        <section className="card mt-section">
          <h2 className="mt-h">면담 기록</h2>
          {history.slice(0, 60).map((m) => (
            <div className="mt-hist" key={m.id}>
              <div className="mt-hist-head">
                <span className="mt-when">{when(metAt(m)!)}</span>
                <b>{m.host.name} → {m.guest.name}</b>
                {(m.place || m.placeUrl) && <span className="mt-place"><PlaceLink m={m} /></span>}
                {m.canManage && <button className="btn btn-ghost btn-xs" onClick={() => setNoteFor({ m, done: m.status !== "done" })}>{m.note ? "메모 수정" : "메모 쓰기"}</button>}
              </div>
              {m.note ? <p className="mt-note">{m.note}</p> : m.status !== "done" ? <p className="mt-note muted">면담이 끝났으면 메모를 남겨 주세요.</p> : null}
            </div>
          ))}
        </section>
      )}

      {planFor && <PlanModal guest={planFor.guest} meeting={planFor.meeting} onClose={() => setPlanFor(null)} onDone={(t) => { setPlanFor(null); setMsg(t); load(); }} />}
      {bulkOpen && <BulkModal onClose={() => setBulkOpen(false)} onDone={(t) => { setBulkOpen(false); setMsg(t); load(); }} />}
      {noteFor && (
        <NoteModal m={noteFor.m} done={noteFor.done} onClose={() => setNoteFor(null)}
          onSave={async (note) => { if (await act(noteFor.m, { action: noteFor.done ? "done" : "note", note }, "기록했어요.")) setNoteFor(null); }} />
      )}
    </div>
  );
}

/** 면담 잡기 — 후보 시간 추천(두 사람 모두 비는 시간) → 고치고 보내기, 또는 바로 확정 */
function PlanModal({ guest, meeting, onClose, onDone }: { guest: Person; meeting?: Mtg; onClose: () => void; onDone: (msg: string) => void }) {
  const [duration, setDuration] = useState(meeting?.durationMin ?? 60);
  const [place, setPlace] = useState(meeting?.place ?? "");
  const [placeUrl, setPlaceUrl] = useState(meeting?.placeUrl ?? "");
  const [slots, setSlots] = useState<string[] | null>(null);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("19:00");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    setSlots(null);
    fetch(`/api/meetings/suggest?guest=${guest.id}&duration=${duration}`).then((r) => r.json()).then((d) => setSlots(d.slots ?? [])).catch(() => setSlots([]));
  }, [guest.id, duration]);

  const addCustom = () => {
    if (!day) return;
    const iso = new Date(`${day}T${time}:00+09:00`).toISOString();
    setSlots((p) => Array.from(new Set([...(p ?? []), iso])).sort());
  };

  async function send(confirmOne?: string) {
    setErr("");
    if (!confirmOne && (!slots || slots.length === 0)) { setErr("후보 시간을 하나 이상 넣어 주세요."); return; }
    setBusy(true);
    let r: Response;
    if (confirmOne) {
      r = meeting
        ? await fetch(`/api/meetings/${meeting.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "set", startAt: confirmOne, place, placeUrl }) })
        : await fetch("/api/meetings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guestId: guest.id, slots: [confirmOne], durationMin: duration, place, placeUrl, confirm: true }) });
    } else if (meeting) {
      r = await fetch(`/api/meetings/${meeting.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "propose", slots, place, placeUrl }) });
    } else {
      r = await fetch("/api/meetings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ guestId: guest.id, slots, durationMin: duration, place, placeUrl }) });
    }
    const d = await r.json().catch(() => ({} as any));
    setBusy(false);
    if (!r.ok) { setErr(d.error ?? "보내지 못했어요."); return; }
    onDone(confirmOne ? `${guest.name} 님과 면담을 ${when(confirmOne, duration)}로 정했어요.` : `${guest.name} 님에게 후보 시간을 보냈어요.`);
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{guest.name} 님 면담 {meeting ? "다시 잡기" : "잡기"}</h2>
        <div className="form-grid-2">
          <div className="field"><label>시간</label>
            <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {[30, 60, 90, 120].map((n) => <option key={n} value={n}>{n}분</option>)}
            </select>
          </div>
          <div className="field"><label>장소 (선택)</label><input value={place} onChange={(e) => setPlace(e.target.value)} maxLength={120} placeholder="예: 2층 카페, 온라인" /></div>
        </div>
        <div className="field"><label>장소 링크 (선택) <em className="tf-label-sub">네이버·카카오 지도, 카페 페이지, 온라인 회의 주소</em></label>
          <input type="url" inputMode="url" value={placeUrl} onChange={(e) => setPlaceUrl(e.target.value)} maxLength={500} placeholder="https://naver.me/…" />
        </div>
        <div className="field">
          <label>후보 시간 <em className="tf-label-sub">두 사람 개인 일정·부재·담당 일정이 모두 비는 시간이에요</em></label>
          {slots === null ? <div className="tf-loading">비는 시간 찾는 중…</div> : (
            <div className="mt-slots">
              {slots.length === 0 && <p className="muted-note" style={{ padding: 0 }}>2주 안에 둘 다 비는 저녁·주말 시간이 없어요. 아래에서 직접 넣어 주세요.</p>}
              {slots.map((s) => (
                <div className="mt-slot" key={s}>
                  <span>{when(s, duration)}</span>
                  <button type="button" className="btn btn-line btn-xs" disabled={busy} onClick={() => send(s)}>이 시간으로 확정</button>
                  <button type="button" className="btn btn-ghost btn-xs" aria-label="후보에서 빼기" onClick={() => setSlots((p) => (p ?? []).filter((x) => x !== s))}>✕</button>
                </div>
              ))}
            </div>
          )}
          <div className="mt-add">
            <DateField value={day} onChange={setDay} />
            <TimeField value={time} onChange={setTime} />
            <button type="button" className="btn btn-line btn-sm" onClick={addCustom} disabled={!day}>+ 후보 추가</button>
          </div>
        </div>
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions">
          <button className="btn btn-primary" disabled={busy || !slots?.length} onClick={() => send()}>
            {busy ? "보내는 중…" : `후보 ${slots?.length ?? 0}개 보내기 (텔레그램)`}
          </button>
        </div>
      </div>
    </div>
  );
}

function BulkModal({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [duration, setDuration] = useState(60);
  const [place, setPlace] = useState("");
  const [placeUrl, setPlaceUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function run() {
    setBusy(true); setErr("");
    const r = await fetch("/api/meetings/bulk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ durationMin: duration, place, placeUrl }) });
    const d = await r.json().catch(() => ({} as any));
    setBusy(false);
    if (!r.ok) { setErr(d.error ?? "보내지 못했어요."); return; }
    const parts = [
      d.sent?.length ? `${d.sent.join(", ")} 님에게 후보 시간을 보냈어요` : "새로 보낸 사람이 없어요",
      d.skipped?.length ? `(이미 잡힌 ${d.skipped.length}명은 건너뜀)` : "",
      d.noSlot?.length ? `· ${d.noSlot.join(", ")} 님은 비는 시간이 없어 직접 잡아 주세요` : "",
    ];
    onDone(parts.filter(Boolean).join(" "));
  }
  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>면담 한 번에 잡기</h2>
        <p className="page-sub" style={{ margin: "-8px 0 14px" }}>아직 면담이 잡히지 않은 사람마다 두 사람 모두 비는 시간 2~3개를 골라 텔레그램으로 물어봐요. 각자 고르면 바로 정해져요.</p>
        <div className="form-grid-2">
          <div className="field"><label>시간</label>
            <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {[30, 60, 90, 120].map((n) => <option key={n} value={n}>{n}분</option>)}
            </select>
          </div>
          <div className="field"><label>장소 (선택)</label><input value={place} onChange={(e) => setPlace(e.target.value)} maxLength={120} placeholder="예: 2층 카페" /></div>
        </div>
        <div className="field"><label>장소 링크 (선택)</label><input type="url" inputMode="url" value={placeUrl} onChange={(e) => setPlaceUrl(e.target.value)} maxLength={500} placeholder="https://naver.me/…" /></div>
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions"><button className="btn btn-primary" disabled={busy} onClick={run}>{busy ? "보내는 중…" : "보내기"}</button></div>
      </div>
    </div>
  );
}

function NoteModal({ m, done, onClose, onSave }: { m: Mtg; done: boolean; onClose: () => void; onSave: (note: string) => void }) {
  const [note, setNote] = useState(m.note ?? "");
  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{done ? "면담 끝 · 메모" : "면담 메모"}</h2>
        <p className="page-sub" style={{ margin: "-8px 0 12px" }}>{m.host.name} → {m.guest.name}{m.startAt ? ` · ${when(m.startAt)}` : ""}<br />메모는 면담한 사람과 과장만 볼 수 있어요.</p>
        <div className="field"><textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={6} placeholder="나눈 이야기, 도와줄 일, 다음에 확인할 것" /></div>
        <div className="modal-actions"><button className="btn btn-primary" onClick={() => onSave(note)}>{done ? "면담 끝으로 저장" : "저장"}</button></div>
      </div>
    </div>
  );
}

/** 장소 — 링크가 있으면 눌러서 지도·카페 페이지 열기 */
function PlaceLink({ m }: { m: { place: string; placeUrl: string } }) {
  if (!m.place && !m.placeUrl) return null;
  if (!m.placeUrl) return <>📍 {m.place}</>;
  return <a className="mt-place-link" href={m.placeUrl} target="_blank" rel="noopener noreferrer">📍 {m.place || "장소 보기"} ↗</a>;
}

/** 면담 잡은 사람에게 보이는 확인 상태 — 상대가 시간을 골랐는지 / 정해 준 시간을 확인했는지 */
function AckBadge({ m }: { m: { status: string; confirmedBy: "guest" | "host" | null; confirmedAt: string | null; ackAt: string | null; seenAt: string | null; dayOkAt?: string | null; dayChangeAt?: string | null } }) {
  if (m.status !== "confirmed") return null;
  // 당일 아침 확인이 먼저 — 오늘 면담이 그대로인지
  if (m.dayChangeAt) return <span className="mt-badge req">🔁 오늘 바꿔야 한대요</span>;
  if (m.dayOkAt) return <span className="mt-badge ok">✅ 오늘 변동 없음</span>;
  if (m.confirmedBy === "guest") return <span className="mt-badge ok">✅ 직접 고름</span>;
  if (m.ackAt) return <span className="mt-badge ok">👍 확인함</span>;
  // 정해 준 지 하루가 지나도 확인이 없으면 눈에 띄게
  const late = m.confirmedAt && Date.now() - new Date(m.confirmedAt).getTime() > 86_400_000;
  return <span className={`mt-badge ${late ? "req" : m.seenAt ? "seen" : "wait"}`}>{late ? "아직 확인 안 함" : m.seenAt ? "👀 봤음 · 확인 기다리는 중" : "확인 기다리는 중"}</span>;
}
