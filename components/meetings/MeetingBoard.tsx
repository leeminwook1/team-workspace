"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import { DateField, TimeField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import "./meetings.css";

type Person = { id: string; name: string; role: string };
type Mtg = {
  id: string; host: Person; guest: Person; status: "proposed" | "confirmed" | "done" | "cancelled";
  slots: string[]; durationMin: number; place: string; placeUrl: string; startAt: string | null; endAt: string | null;
  wantsOther: boolean; otherNote: string; note: string | null; doneAt: string | null;
  seenAt: string | null; confirmedBy: "guest" | "host" | null; confirmedAt: string | null; ackAt: string | null; // 확인
  dayOkAt?: string | null; dayChangeAt?: string | null; // 당일 아침 확인
  canManage: boolean; isGuest: boolean; createdAt: string;
};
type Guest = Person & { roleName: string; teamName?: string };
type Data = {
  canHost: boolean; isLeader: boolean; isBoard?: boolean; meId: string;
  guests: Guest[]; vices: { id: string; name: string }[]; members: { id: string; name: string }[];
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
const isPast = (m: Mtg) => m.status === "done" || (m.status === "confirmed" && !!m.startAt && new Date(m.startAt) < new Date());
const todayKey = () => { const d = k(new Date().toISOString()); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; };

/** 메모를 누가 보는지 — lib/meetings.ts canSeeNote 그대로 (면담한 사람 + 면담받은 사람의 과 과장, 면담받은 사람은 못 봄) */
function noteWho(m: Mtg, meId: string) {
  const hostIsMe = m.host.id === meId;
  const host = hostIsMe ? "나" : `${m.host.name} 님`;
  // 면담받은 사람이 과장이거나, 면담한 사람이 그 과 과장이면 → 면담한 사람만
  const onlyHost = m.guest.role === "leader" || m.host.role === "leader";
  return `${onlyHost ? `${host}만` : `${host}${hostIsMe ? "와" : "과"} ${m.guest.name} 님의 과장만`} 봐요. ${m.guest.name} 님은 볼 수 없어요.`;
}

export default function MeetingBoard() {
  const [data, setData] = useState<Data | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [busyId, setBusyId] = useState(""); // 누르는 중인 면담 — 두 번 눌러 오류가 나지 않게
  const [planFor, setPlanFor] = useState<{ guest: Person; meeting?: Mtg } | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [noteFor, setNoteFor] = useState<{ m: Mtg; done: boolean } | null>(null);
  const [otherFor, setOtherFor] = useState(""); // '다른 시간 원해요' 적는 중인 면담
  const [otherNote, setOtherNote] = useState("");
  const [histFor, setHistFor] = useState<Guest | null>(null); // 이 사람 기록만
  const histRef = useRef<HTMLElement | null>(null);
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
    if (busyId) return false;
    setErr(""); setMsg(""); setBusyId(m.id);
    try {
      const r = await fetch(`/api/meetings/${m.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json().catch(() => ({} as any));
      if (!r.ok) { setErr(d.error ?? "처리하지 못했어요."); await load(); return false; }
      await load(); // 새 목록을 받은 뒤 알린다 — 예전 목록을 보고 다시 누르지 않게
      if (okMsg) setMsg(okMsg);
      return true;
    } catch { setErr("연결이 끊겼어요. 다시 해 주세요."); return false; }
    finally { setBusyId(""); }
  }

  async function remove(m: Mtg) {
    if (!(await confirm({ title: "기록 지우기", message: `${m.host.name} → ${m.guest.name} 면담 기록과 메모를 지울까요? 두 사람 내 캘린더에서도 빠지고, 되돌릴 수 없어요.`, confirmText: "지우기", danger: true }))) return;
    setErr(""); setMsg(""); setBusyId(m.id);
    const r = await fetch(`/api/meetings/${m.id}`, { method: "DELETE" }).catch(() => null);
    if (!r?.ok) { setBusyId(""); setErr("지우지 못했어요."); return; }
    await load();
    setBusyId("");
    setMsg("기록을 지웠어요.");
  }

  const cancel = async (m: Mtg, name: string) => {
    const msgText = m.status === "proposed"
      ? `${name} 님에게 보낸 후보 시간을 거둘까요? 상대에게 취소됐다고 알려 드려요.`
      : `${name} 님과의 면담을 취소할까요? 두 사람 내 캘린더에서도 빠지고, 상대에게 알려 드려요.`;
    if (await confirm({ title: "면담 취소", message: msgText, confirmText: "취소하기", cancelText: "그대로 두기", danger: true })) act(m, { action: "cancel" }, "취소했어요.");
  };

  const mine = useMemo(() => (data?.meetings ?? []).filter((m) => m.host.id === data?.meId), [data]);
  // 부장단 — 과로 걸러 보기 (전 과 사람이 다 나오므로)
  const [teamF, setTeamF] = useState("");
  const teamNames = useMemo(() => Array.from(new Set((data?.guests ?? []).map((g) => g.teamName ?? "").filter(Boolean))), [data]);
  // 사람별 — 내 마지막 면담·진행 중인 면담
  const rows = useMemo(() => {
    if (!data) return [];
    return data.guests.filter((g) => !teamF || g.teamName === teamF).map((g) => {
      const ms = mine.filter((m) => m.guest.id === g.id);
      const last = ms.filter(isPast).sort((a, b) => (metAt(b) ?? "").localeCompare(metAt(a) ?? ""))[0];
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

  const now = new Date();
  const invites = data.meetings.filter((m) => m.isGuest && m.status === "proposed" && !m.wantsOther);
  const asked = data.meetings.filter((m) => m.isGuest && m.status === "proposed" && m.wantsOther); // 내가 다른 시간을 요청한 것
  const myUpcoming = data.meetings.filter((m) => (m.isGuest || m.host.id === data.meId) && m.status === "confirmed" && m.startAt && new Date(m.startAt) >= now)
    .sort((a, b) => a.startAt!.localeCompare(b.startAt!));
  const historyAll = data.meetings.filter(isPast)
    .filter((m) => m.note !== null) // 메모를 볼 수 있는 기록만 (면담한 사람·과장)
    .sort((a, b) => (metAt(b) ?? "").localeCompare(metAt(a) ?? ""));
  const history = histFor ? historyAll.filter((m) => m.guest.id === histFor.id) : historyAll;
  const firstUse = data.canHost && data.meetings.filter((m) => m.host.id === data.meId).length === 0;
  const showHist = (g: Guest) => { setHistFor(g); setTimeout(() => histRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); };

  return (
    <div className="mt-page">
      <div className="page-head">
        <div>
          <h1 className="page-title">면담</h1>
          <p className="page-sub">
            {data.canHost
              ? `${data.isBoard ? "모든 과의 과장·부과장·과원" : data.isLeader ? "우리 과 부과장·과원" : "우리 과 과원"}과의 면담을 잡고 기록해요.`
              : "받은 면담 요청에서 가능한 시간을 골라 주세요. 정해지면 내 캘린더에 들어가요."}
          </p>
        </div>
        {data.canHost && data.guests.length > 1 && <button className="btn btn-line" onClick={() => setBulkOpen(true)}>여러 명 한 번에</button>}
      </div>
      {err && <p className="err-msg">{err}</p>}
      {msg && <p className="ok-msg">{msg}</p>}

      {/* 처음 쓰는 사람 — 흐름 안내 */}
      {firstUse && (
        <ol className="card mtx-steps">
          <li><b>면담 잡기</b><span>두 사람 모두 비는 시간을 찾아 드려요. 후보를 보내면 상대가 텔레그램·웹에서 골라요.</span></li>
          <li><b>시간 정해짐</b><span>두 사람 내 캘린더에 들어가고, 전날·1시간 전에 알려 드려요.</span></li>
          <li><b>끝나면 메모</b><span>메모는 면담한 사람과 그 과 과장만 봐요. 면담받은 사람은 못 봐요.</span></li>
        </ol>
      )}

      {/* 받은 면담 요청 */}
      {invites.map((m) => (
        <section key={m.id} className="card mt-invite">
          <b>🗣 {m.host.name} 님이 면담 시간을 물어봐요</b>
          <p className="mt-sub">{m.durationMin}분 <PlaceLink m={m} /> · 되는 시간을 누르면 바로 정해져요</p>
          <div className="tf-chips">
            {m.slots.map((s, i) => {
              // 그사이 다른 면담이 그 시간에 잡혔으면 고르지 못하게 (두 사람이 같은 후보를 보낸 경우)
              const st = +new Date(s), en = st + m.durationMin * 60_000;
              const clash = myUpcoming.find((u) => u.id !== m.id && +new Date(u.startAt!) < en && +new Date(u.endAt ?? u.startAt!) > st);
              return (
                <button key={s} className="chip chip-btn" disabled={!!busyId || !!clash} title={clash ? `${clash.isGuest ? clash.host.name : clash.guest.name} 님 면담과 겹쳐요` : undefined}
                  onClick={() => act(m, { action: "pick", index: i }, `${when(s, m.durationMin)}로 정했어요. 내 캘린더에 넣었어요.`)}>{clash ? "⛔" : "✅"} {when(s)}{clash ? " · 겹침" : ""}</button>
              );
            })}
            {otherFor !== m.id && <button className="chip chip-btn" disabled={!!busyId} onClick={() => { setOtherFor(m.id); setOtherNote(""); }}>🙋 다 안 돼요</button>}
          </div>
          {otherFor === m.id && (
            <div className="mtx-other">
              <input value={otherNote} onChange={(e) => setOtherNote(e.target.value)} maxLength={200} autoFocus
                placeholder="되는 때를 적어 주세요 (선택) — 예: 주말 오후, 목요일 저녁" />
              <div className="mtx-other-btns">
                <button className="btn btn-ghost btn-sm" onClick={() => setOtherFor("")}>닫기</button>
                <button className="btn btn-primary btn-sm" disabled={!!busyId} onClick={async () => { if (await act(m, { action: "other", note: otherNote }, `${m.host.name} 님에게 다른 시간을 요청했어요.`)) setOtherFor(""); }}>다른 시간 요청</button>
              </div>
            </div>
          )}
        </section>
      ))}

      {/* 다른 시간을 요청하고 기다리는 중 */}
      {asked.map((m) => (
        <section key={m.id} className="card mtx-asked">
          <b>🙋 {m.host.name} 님에게 다른 시간을 요청했어요</b>
          <p className="mt-sub">{m.otherNote ? `“${m.otherNote}” · ` : ""}새 후보가 오면 여기와 텔레그램으로 알려 드려요.</p>
        </section>
      ))}

      {/* 면담을 잡지 않는 사람 — 받은 것도 없으면 빈 화면 대신 안내 */}
      {!data.canHost && invites.length === 0 && asked.length === 0 && myUpcoming.length === 0 && (
        <div className="card mt-section"><p className="muted-note" style={{ padding: 0 }}>지금 받은 면담 요청이 없어요. 과장·부과장이 면담 시간을 물어보면 여기와 텔레그램으로 알려 드려요.</p></div>
      )}

      {/* 다가오는 면담 */}
      {myUpcoming.length > 0 && (
        <section className="card mt-section">
          <h2 className="mt-h">다가오는 면담</h2>
          {myUpcoming.map((m) => (
            <div className="mt-row" key={m.id}>
              <span className="mt-when">{when(m.startAt!, m.durationMin)}</span>
              <span className="mt-who">{m.isGuest ? `${m.host.name} 님과 면담` : m.guest.name}</span>
              <span className="mt-place"><PlaceLink m={m} /></span>
              {/* 면담받는 사람 — 정해 준 시간을 확인 */}
              {m.isGuest && m.confirmedBy === "host" && !m.ackAt && (
                <button className="btn btn-primary btn-xs" disabled={!!busyId} onClick={() => act(m, { action: "ack" }, `확인했어요. ${m.host.name} 님에게 알려 드렸어요.`)}>👍 확인했어요</button>
              )}
              {m.isGuest && <span className="mtx-hint">시간을 바꾸려면 {m.host.name} 님께 말씀해 주세요</span>}
              {!m.isGuest && <AckBadge m={m} />}
              {m.canManage && (
                <span className="mt-actions">
                  <button className="btn btn-line btn-xs" onClick={() => setPlanFor({ guest: m.guest, meeting: m })}>시간 바꾸기</button>
                  <button className="btn btn-ghost btn-xs" disabled={!!busyId} onClick={() => cancel(m, m.guest.name)}>취소</button>
                </span>
              )}
            </div>
          ))}
        </section>
      )}

      {/* 내가 챙길 사람 */}
      {data.canHost && (
        <section className="card mt-section">
          <h2 className="mt-h">내가 챙길 사람 <span>{rows.length}명 · 면담 없는 사람·오래 못 만난 사람이 위에 있어요</span></h2>
          {data.isBoard && teamNames.length > 1 && (
            <div className="tf-chips" style={{ margin: "0 0 10px" }}>
              <button type="button" className={`chip chip-btn${!teamF ? " sel" : ""}`} onClick={() => setTeamF("")}>전체</button>
              {teamNames.map((n) => <button type="button" key={n} className={`chip chip-btn${teamF === n ? " sel" : ""}`} onClick={() => setTeamF(n)}>{n}</button>)}
            </div>
          )}
          {rows.length === 0 ? <p className="muted-note">면담할 사람이 없어요.</p> : rows.map(({ g, last, open, pastConfirmed }) => { const count = historyAll.filter((m) => m.guest.id === g.id).length; return (
            <div className="mt-person" key={g.id}>
              <div className="mt-person-main">
                <b>{g.name}</b> <span className="mt-role">{g.teamName ? `${g.teamName} · ` : ""}{g.roleName}</span>
                <span className={`mt-last${!last ? " none" : daysAgo(metAt(last)!) > 60 ? " old" : ""}`}>
                  {last ? `마지막 면담 ${daysAgo(metAt(last)!) === 0 ? "오늘" : `${daysAgo(metAt(last)!)}일 전`} (${when(metAt(last)!)})` : "아직 면담 기록 없음"}
                </span>
                {count > 0 && <button type="button" className="mtx-link" onClick={() => showHist(g)}>기록 {count}개 보기</button>}
              </div>
              <div className="mt-person-state">
                {open?.status === "confirmed" && <span className="mt-badge ok">📅 {when(open.startAt!, open.durationMin)}{open.place ? ` · ${open.place}` : ""}</span>}
                {open?.status === "confirmed" && <AckBadge m={open} />}
                {open?.status === "proposed" && !open.wantsOther && (
                  <span className={`mt-badge ${open.seenAt ? "seen" : "wait"}`} title={open.slots.map((s) => when(s, open.durationMin)).join("\n")}>
                    {open.seenAt ? "👀 봤어요 · 아직 안 고름" : "답 기다리는 중"} · {open.slots.map((s) => when(s).split(" ")[0]).join(", ")}
                  </span>
                )}
                {open?.status === "proposed" && open.wantsOther && <span className="mt-badge req">🙋 다른 시간 요청{open.otherNote ? ` — ${open.otherNote}` : ""}</span>}
                {pastConfirmed && <button className="btn btn-primary btn-xs" onClick={() => setNoteFor({ m: pastConfirmed, done: true })}>면담 끝 · 메모</button>}
                <button className={`btn btn-xs ${!open && !pastConfirmed && !data.isBoard ? "btn-primary" : "btn-line"}`} onClick={() => setPlanFor({ guest: g, meeting: open })}>
                  {!open ? "면담 잡기" : open.status === "confirmed" ? "시간 바꾸기" : "후보 다시 보내기"}
                </button>
                {open && <button className="btn btn-ghost btn-xs" disabled={!!busyId} onClick={() => cancel(open, g.name)}>취소</button>}
              </div>
            </div>
          ); })}
        </section>
      )}

      {/* 과장 — 부과장 → 과원 면담 */}
      {data.isLeader && data.vices.length > 0 && (
        <section className="card mt-section">
          <h2 className="mt-h">부과장 → 과원 면담 <span>부과장이 과원과 언제 만났는지</span></h2>
          <div className="mt-grid">
            {data.members.map((mem) => (
              <div className="mt-grid-row" key={mem.id}>
                <b>{mem.name}</b>
                {data.vices.map((v) => {
                  const ms = data.meetings.filter((m) => m.host.id === v.id && m.guest.id === mem.id);
                  const last = ms.filter(isPast).sort((a, b) => (metAt(b) ?? "").localeCompare(metAt(a) ?? ""))[0];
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
      {(historyAll.length > 0) && (
        <section className="card mt-section" ref={histRef}>
          <h2 className="mt-h">면담 기록 <span>{histFor ? `${histFor.name} 님 ${history.length}개` : `${historyAll.length}개`}</span></h2>
          {histFor && (
            <div className="tf-chips" style={{ margin: "0 0 8px" }}>
              <span className="chip sel">{histFor.name} 님 기록만</span>
              <button type="button" className="chip chip-btn" onClick={() => setHistFor(null)}>✕ 전체 보기</button>
            </div>
          )}
          {history.length === 0 && <p className="muted-note" style={{ padding: 0 }}>{histFor?.name} 님과의 면담 기록이 아직 없어요.</p>}
          {history.slice(0, 60).map((m) => (
            <div className="mt-hist" key={m.id}>
              <div className="mt-hist-head">
                <span className="mt-when">{when(metAt(m)!)}</span>
                <b>{m.host.id === data.meId ? `${m.guest.name} 님` : `${m.host.name} → ${m.guest.name}`}</b>
                {(m.place || m.placeUrl) && <span className="mt-place"><PlaceLink m={m} /></span>}
                {m.status !== "done" && <span className="mt-badge wait">메모 전</span>}
                {m.canManage && (
                  <span className="mtx-hist-btns">
                    <button className={`btn btn-xs ${m.status !== "done" ? "btn-primary" : "btn-ghost"}`} onClick={() => setNoteFor({ m, done: m.status !== "done" })}>
                      {m.status !== "done" ? "면담 끝 · 메모" : m.note ? "메모 고치기" : "메모 쓰기"}
                    </button>
                    <button className="btn btn-ghost btn-xs mtx-del" disabled={!!busyId} onClick={() => remove(m)} aria-label="기록 지우기" title="기록 지우기">지우기</button>
                  </span>
                )}
              </div>
              {m.note ? <p className="mt-note">{m.note}</p> : <p className="mt-note muted">{m.status !== "done" ? "면담이 끝났으면 메모를 남겨 주세요." : "메모 없음"}</p>}
            </div>
          ))}
        </section>
      )}

      {planFor && <PlanModal guest={planFor.guest} meeting={planFor.meeting} onClose={() => setPlanFor(null)} onDone={async (t) => { await load(); setPlanFor(null); setErr(""); setMsg(t); }} />}
      {bulkOpen && (
        <BulkModal guests={data.guests} mine={mine} isBoard={!!data.isBoard} onClose={() => setBulkOpen(false)}
          onDone={async (t) => { await load(); setBulkOpen(false); setErr(""); setMsg(t); }} />
      )}
      {noteFor && (
        <NoteModal m={noteFor.m} done={noteFor.done} who={noteWho(noteFor.m, data.meId)} onClose={() => setNoteFor(null)}
          onSave={async (note) => {
            const r = await fetch(`/api/meetings/${noteFor.m.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: noteFor.done ? "done" : "note", note }) }).catch(() => null);
            if (!r?.ok) { const d = await r?.json().catch(() => ({} as any)); return d?.error ?? "저장하지 못했어요. 다시 해 주세요."; }
            await load(); // 새 목록을 받은 뒤 닫는다 — 예전 목록에서 다시 눌러 메모를 덮어쓰지 않게
            setNoteFor(null); setErr(""); setMsg(noteFor.done ? `${noteFor.m.guest.name} 님 면담을 마쳤어요. 메모를 남겼어요.` : "메모를 고쳤어요.");
            return "";
          }} />
      )}
    </div>
  );
}

/** 면담 잡기 — 후보 시간 추천(두 사람 모두 비는 시간) → 고치고 보내기, 또는 바로 확정 */
function PlanModal({ guest, meeting, onClose, onDone }: { guest: Person; meeting?: Mtg; onClose: () => void; onDone: (msg: string) => Promise<void> }) {
  const [duration, setDuration] = useState(meeting?.durationMin ?? 60);
  const [place, setPlace] = useState(meeting?.place ?? "");
  const [placeUrl, setPlaceUrl] = useState(meeting?.placeUrl ?? "");
  const [showUrl, setShowUrl] = useState(!!meeting?.placeUrl);
  const [slots, setSlots] = useState<string[] | null>(null);
  const [custom, setCustom] = useState<string[]>([]); // 직접 넣은 후보 — 시간 길이를 바꿔도 남긴다
  const [removed, setRemoved] = useState<string[]>([]); // 추천에서 뺀 것
  const [day, setDay] = useState("");
  const [time, setTime] = useState("19:00");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true; // 시간 길이를 빨리 바꾸면 늦게 온 예전 답이 덮어쓰지 않게
    setSlots(null);
    fetch(`/api/meetings/suggest?guest=${guest.id}&duration=${duration}`).then((r) => r.json())
      .then((d) => { if (alive) setSlots(d.slots ?? []); }).catch(() => { if (alive) setSlots([]); });
    return () => { alive = false; };
  }, [guest.id, duration]);

  const list = slots === null ? null : Array.from(new Set([...slots.filter((s) => !removed.includes(s)), ...custom])).sort();

  const addCustom = () => {
    setErr("");
    if (!day) return;
    const d = new Date(`${day}T${time}:00+09:00`);
    if (d.getTime() <= Date.now()) { setErr("지난 시간은 후보로 넣을 수 없어요."); return; }
    if ((list?.length ?? 0) >= 5) { setErr("후보는 5개까지 보낼 수 있어요."); return; }
    const iso = d.toISOString();
    setCustom((p) => Array.from(new Set([...p, iso])));
    setRemoved((p) => p.filter((x) => x !== iso));
    setDay("");
  };
  const drop = (s: string) => { setCustom((p) => p.filter((x) => x !== s)); setRemoved((p) => [...p, s]); };

  async function send(confirmOne?: string) {
    setErr("");
    if (!confirmOne && (!list || list.length === 0)) { setErr("후보 시간을 하나 이상 넣어 주세요."); return; }
    const body = { place, placeUrl, durationMin: duration };
    setBusy(true);
    let r: Response | null;
    const post = (url: string, method: string, b: object) => fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }).catch(() => null);
    if (confirmOne) {
      r = meeting
        ? await post(`/api/meetings/${meeting.id}`, "PATCH", { action: "set", startAt: confirmOne, ...body })
        : await post("/api/meetings", "POST", { guestId: guest.id, slots: [confirmOne], confirm: true, ...body });
    } else if (meeting) {
      r = await post(`/api/meetings/${meeting.id}`, "PATCH", { action: "propose", slots: list, ...body });
    } else {
      r = await post("/api/meetings", "POST", { guestId: guest.id, slots: list, ...body });
    }
    const d = await r?.json().catch(() => ({} as any));
    if (!r?.ok) { setBusy(false); setErr(d?.error ?? "보내지 못했어요. 다시 해 주세요."); return; }
    await onDone(confirmOne ? `${guest.name} 님과 면담을 ${when(confirmOne, duration)}로 정했어요. 두 사람 내 캘린더에 넣었어요.` : `${guest.name} 님에게 후보 ${list!.length}개를 보냈어요. 고르면 알려 드려요.`);
  }

  const title = !meeting ? "면담 잡기" : meeting.status === "confirmed" ? "시간 바꾸기" : "후보 다시 보내기";
  return (
    <div className="modal-overlay">
      <div className="modal modal-sm mtx-plan" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{guest.name} 님 {title}</h2>
        {meeting?.status === "confirmed" && meeting.startAt && (
          <p className="mtx-now">지금 정해진 시간 · <b>{when(meeting.startAt, meeting.durationMin)}</b><br />새 후보를 보내면 이 시간은 풀리고, {guest.name} 님이 다시 고를 때까지 두 사람 캘린더에서 빠져요.</p>
        )}
        {meeting?.wantsOther && <p className="mtx-now req">🙋 {guest.name} 님이 다른 시간을 원해요{meeting.otherNote ? ` — “${meeting.otherNote}”` : ""}</p>}
        <div className="form-grid-2">
          <div className="field"><label>얼마나</label>
            <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {[30, 60, 90, 120].map((n) => <option key={n} value={n}>{n}분</option>)}
            </select>
          </div>
          <div className="field"><label>장소 (선택)</label><input value={place} onChange={(e) => setPlace(e.target.value)} maxLength={120} placeholder="예: 2층 카페, 온라인" /></div>
        </div>
        {showUrl ? (
          <div className="field"><label>장소 링크 (선택) <em className="tf-label-sub">지도·카페 페이지·온라인 회의 주소</em></label>
            <input type="url" inputMode="url" value={placeUrl} onChange={(e) => setPlaceUrl(e.target.value)} maxLength={500} placeholder="https://naver.me/…" />
          </div>
        ) : <button type="button" className="mtx-link" style={{ margin: "-4px 0 12px" }} onClick={() => setShowUrl(true)}>+ 장소 링크 넣기 (지도·온라인 회의)</button>}
        <div className="field">
          <label>후보 시간 <em className="tf-label-sub">두 사람 일정·부재·담당 일이 모두 비는 시간을 찾았어요</em></label>
          {list === null ? <div className="tf-loading">비는 시간 찾는 중…</div> : (
            <div className="mt-slots">
              {list.length === 0 && <p className="muted-note" style={{ padding: 0 }}>2주 안에 둘 다 비는 저녁·주말 시간이 없어요. 아래에서 직접 넣어 주세요.</p>}
              {list.map((s) => (
                <div className="mt-slot" key={s}>
                  <span>{when(s, duration)}{custom.includes(s) && <em className="mtx-mine">직접 넣음</em>}</span>
                  <button type="button" className="btn btn-ghost btn-xs" disabled={busy} title="묻지 않고 이 시간으로 바로 정해요" onClick={() => send(s)}>바로 확정</button>
                  <button type="button" className="btn btn-ghost btn-xs" aria-label="후보에서 빼기" title="후보에서 빼기" onClick={() => drop(s)}>✕</button>
                </div>
              ))}
            </div>
          )}
          <div className="mtx-add">
            <DateField value={day} onChange={setDay} min={todayKey()} placeholder="날짜" />
            <TimeField value={time} onChange={setTime} />
            <button type="button" className="btn btn-line btn-sm" onClick={addCustom} disabled={!day}>+ 후보 추가</button>
          </div>
        </div>
        <p className="mtx-help">후보를 보내면 {guest.name} 님이 텔레그램·웹에서 하나를 골라요. 이미 말로 정했다면 그 시간의 <b>바로 확정</b>을 누르세요.</p>
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>닫기</button>
          <button className="btn btn-primary" disabled={busy || !list?.length} onClick={() => send()}>
            {busy ? "보내는 중…" : `후보 ${list?.length ?? 0}개 보내기`}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 여러 명에게 한 번에 — 고른 사람마다 두 사람 모두 비는 시간 2~3개를 골라 보낸다 */
function BulkModal({ guests, mine, isBoard, onClose, onDone }: { guests: Guest[]; mine: Mtg[]; isBoard: boolean; onClose: () => void; onDone: (msg: string) => Promise<void> }) {
  const openOf = (id: string) => mine.find((m) => m.guest.id === id && (m.status === "proposed" || (m.status === "confirmed" && m.startAt && new Date(m.startAt) >= new Date())));
  const free = guests.filter((g) => !openOf(g.id));
  // 부장단은 대상이 전 과라 처음엔 아무도 안 고른 채로, 과장·부과장은 면담이 안 잡힌 사람 모두
  const [picked, setPicked] = useState<string[]>(isBoard ? [] : free.map((g) => g.id));
  const [duration, setDuration] = useState(60);
  const [place, setPlace] = useState("");
  const [placeUrl, setPlaceUrl] = useState("");
  const [showUrl, setShowUrl] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  // 부장단 — 사람이 많아 과로 걸러 고른다
  const teams = Array.from(new Set(guests.map((g) => g.teamName ?? "").filter(Boolean)));
  const [team, setTeam] = useState("");
  const shown = guests.filter((g) => !team || g.teamName === team);
  const shownFree = shown.filter((g) => !openOf(g.id));
  async function run() {
    if (!picked.length) { setErr("보낼 사람을 골라 주세요."); return; }
    setBusy(true); setErr("");
    const r = await fetch("/api/meetings/bulk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ durationMin: duration, place, placeUrl, guestIds: picked }) }).catch(() => null);
    const d = await r?.json().catch(() => ({} as any));
    if (!r?.ok) { setBusy(false); setErr(d?.error ?? "보내지 못했어요."); return; }
    const parts = [
      d.sent?.length ? `${d.sent.join(", ")} 님에게 후보 시간을 보냈어요.` : "새로 보낸 사람이 없어요.",
      d.skipped?.length ? `(이미 잡힌 ${d.skipped.length}명은 건너뛰었어요)` : "",
      d.noSlot?.length ? `${d.noSlot.join(", ")} 님은 비는 시간이 없어 직접 잡아 주세요.` : "",
    ];
    await onDone(parts.filter(Boolean).join(" "));
  }
  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>여러 명 한 번에 잡기</h2>
        <p className="page-sub" style={{ margin: "-8px 0 14px" }}>고른 사람마다 두 사람 모두 비는 시간 2~3개를 찾아 텔레그램으로 물어봐요. 각자 고르면 바로 정해져요.</p>
        <div className="field">
          <label>누구에게 <em className="tf-label-sub">{picked.length}명 골랐어요</em></label>
          {isBoard && teams.length > 1 && (
            <div className="tf-chips mtx-pick-teams">
              <button type="button" className={`chip chip-btn${!team ? " sel" : ""}`} onClick={() => setTeam("")}>전체</button>
              {teams.map((n) => <button type="button" key={n} className={`chip chip-btn${team === n ? " sel" : ""}`} onClick={() => setTeam(n)}>{n}</button>)}
            </div>
          )}
          <div className="mtx-pick">
            {shown.map((g) => {
              const o = openOf(g.id);
              return (
                <label key={g.id} className={`mtx-pick-row${o ? " off" : ""}`}>
                  <input type="checkbox" disabled={!!o} checked={!o && picked.includes(g.id)} onChange={() => toggle(g.id)} />
                  <b>{g.name}</b><span>{g.teamName ? `${g.teamName} · ` : ""}{g.roleName}</span>
                  {o && <em>{o.status === "confirmed" ? "이미 잡힘" : "답 기다리는 중"}</em>}
                </label>
              );
            })}
          </div>
          {shownFree.length > 1 && (
            <div className="mtx-pick-all">
              <button type="button" className="mtx-link" onClick={() => setPicked((p) => Array.from(new Set([...p, ...shownFree.map((g) => g.id)])))}>{team ? `${team} 모두 고르기` : "모두 고르기"}</button>
              <button type="button" className="mtx-link" onClick={() => setPicked([])}>모두 빼기</button>
            </div>
          )}
        </div>
        <div className="form-grid-2">
          <div className="field"><label>얼마나</label>
            <select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>
              {[30, 60, 90, 120].map((n) => <option key={n} value={n}>{n}분</option>)}
            </select>
          </div>
          <div className="field"><label>장소 (선택)</label><input value={place} onChange={(e) => setPlace(e.target.value)} maxLength={120} placeholder="예: 2층 카페" /></div>
        </div>
        {showUrl ? (
          <div className="field"><label>장소 링크 (선택) <em className="tf-label-sub">지도·카페 페이지·온라인 회의 주소</em></label>
            <input type="url" inputMode="url" value={placeUrl} onChange={(e) => setPlaceUrl(e.target.value)} maxLength={500} placeholder="https://naver.me/…" />
          </div>
        ) : <button type="button" className="mtx-link" style={{ margin: "-4px 0 12px" }} onClick={() => setShowUrl(true)}>+ 장소 링크 넣기 (지도·온라인 회의)</button>}
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>닫기</button>
          <button className="btn btn-primary" disabled={busy || !picked.length} onClick={run}>{busy ? "보내는 중…" : `${picked.length}명에게 보내기`}</button>
        </div>
      </div>
    </div>
  );
}

function NoteModal({ m, done, who, onClose, onSave }: { m: Mtg; done: boolean; who: string; onClose: () => void; onSave: (note: string) => Promise<string> }) {
  const [note, setNote] = useState(m.note ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <div className="modal-overlay">
      <div className="modal modal-sm" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{done ? "면담 끝 · 메모" : "면담 메모"}</h2>
        <p className="page-sub" style={{ margin: "-8px 0 12px" }}>{m.host.name} → {m.guest.name}{metAt(m) ? ` · ${when(metAt(m)!)}` : ""}</p>
        <p className="mtx-who">🔒 메모는 {who}</p>
        <div className="field"><textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={6} autoFocus placeholder="나눈 이야기, 도와줄 일, 다음에 확인할 것" /></div>
        {err && <p className="err-msg">{err}</p>}
        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onClose}>닫기</button>
          <button className="btn btn-primary" disabled={busy} onClick={async () => { setBusy(true); setErr(""); const e = await onSave(note); setBusy(false); if (e) setErr(e); }}>
            {busy ? "저장 중…" : done ? (note.trim() ? "면담 끝으로 저장" : "메모 없이 끝내기") : "저장"}
          </button>
        </div>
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
