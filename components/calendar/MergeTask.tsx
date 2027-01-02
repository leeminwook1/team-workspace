"use client";
import { useEffect, useState } from "react";
import { ModalClose } from "@/components/ModalClose";

// 같은 일정이 두 번 올라왔을 때 하나로 합치기 (app/api/tasks/[id]/merge)
type Mode = "merge" | "link" | null;
type Me = { id: string; title: string; startDate: string; endDate: string; allDay: boolean; location: string; teams: { id: string; name: string; color: string }[] };
type Row = Me & { similar: boolean; allDepts: boolean; keepThis: Mode; keepOther: Mode };

function when(t: Me) {
  const s = new Date(t.startDate), e = new Date(t.endDate), d = (x: Date) => x.toLocaleDateString("ko-KR", { month: "numeric", day: "numeric", weekday: "short" }), h = (x: Date) => x.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });
  const same = s.toDateString() === e.toDateString();
  return t.allDay ? (same ? `${d(s)} 종일` : `${d(s)} ~ ${d(e)}`) : same ? `${d(s)} ${h(s)}~${h(e)}` : `${d(s)} ${h(s)} ~ ${d(e)} ${h(e)}`;
}
const teamsOf = (t: Me) => t.teams.map((x) => x.name).join("·");

export default function MergeTask({ task, onClose, onDone }: { task: Me; onClose: () => void; onDone: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null), [pick, setPick] = useState<Row | null>(null), [keep, setKeep] = useState<"this" | "other">("this"), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => {
    let on = true;
    fetch(`/api/tasks/${task.id}/merge`).then(async (r) => { const d = await r.json().catch(() => ({})); if (!on) return; if (!r.ok) setErr(d.error ?? "불러오지 못했어요."); setRows(d.rows ?? []); }).catch(() => { if (on) { setErr("네트워크 오류로 불러오지 못했어요."); setRows([]); } });
    return () => { on = false; };
  }, [task.id]);
  const choose = (r: Row) => { setPick(r); setKeep(r.keepThis ? "this" : "other"); setErr(""); };
  async function run() {
    if (!pick || busy) return;
    setBusy(true); setErr("");
    const [a, b] = keep === "this" ? [task.id, pick.id] : [pick.id, task.id];
    const r = await fetch(`/api/tasks/${a}/merge`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ withId: b }) }).catch(() => null);
    const d = await r?.json().catch(() => ({})) ?? {};
    setBusy(false);
    if (!r?.ok) { setErr(d.error ?? "합치지 못했어요."); return; }
    onDone();
  }
  const mode = pick && (keep === "this" ? pick.keepThis : pick.keepOther), stay = keep === "this" ? task : pick, gone = keep === "this" ? pick : task;
  const teams = pick ? Array.from(new Set([...task.teams, ...pick.teams].map((t) => t.name))) : [];
  return (
    <div className="modal-overlay">
      <div className="modal" role="dialog" aria-modal="true" aria-label="다른 일정과 합치기">
        <ModalClose onClose={onClose} />
        <h2>다른 일정과 합치기</h2>
        {!pick ? <>
          <p className="rsv-form-hint" style={{ marginTop: -8 }}>「{task.title}」과 같은 일정을 골라 주세요. 앞뒤 하루 안의 일정이 보여요.</p>
          {rows === null ? <p className="muted-note">불러오는 중…</p> : rows.length === 0 ? !err && <p className="muted-note" style={{ padding: "16px 0" }}>합칠 수 있는 일정이 없어요. 반복 일정과 이미 연결된 일정은 나오지 않아요.</p> : (
            <div className="mg-list">{rows.map((r) => (
              <button type="button" key={r.id} className="mg-row" onClick={() => choose(r)}>
                <span className="dot" style={{ background: r.teams[0]?.color }} />
                <span className="mg-body"><b>{r.title}{r.similar && <em>제목이 비슷해요</em>}</b><small>{when(r)} · {r.allDepts && r.teams.length > 2 ? "전체 과" : teamsOf(r)}</small></span>
              </button>))}</div>)}
        </> : <>
          <p className="mg-q">어느 일정을 남길까요?</p>
          <div className="mg-list" role="radiogroup" aria-label="남길 일정">
            {([["this", task, pick.keepThis], ["other", pick, pick.keepOther]] as const).map(([k, t, ok]) => (
              <button type="button" key={k} role="radio" aria-checked={keep === k} disabled={!ok} className={`mg-row${keep === k ? " on" : ""}`} onClick={() => setKeep(k)}>
                <span className="mg-radio" aria-hidden /><span className="mg-body"><b>{t.title}</b><small>{when(t)}{t.location ? ` · ${t.location}` : ""} · {t.teams.length > 3 ? `${t.teams.length}개 과` : teamsOf(t)}</small></span>
              </button>))}
          </div>
          {mode === "link" ? <p className="mg-note">🔗 부장단 달력에는 <b>하나로</b> 보이고, {teamsOf(gone!)}는 담당자·장비를 지금처럼 자기 과 일정에서 정해요. 지워지는 일정은 없어요.</p>
            : <p className="mg-note">「{stay!.title}」의 제목과 시간이 남아요. 담당자·내용·댓글·회의록·장비 예약·참석 응답은 모두 옮겨요.<br />합친 뒤에는 <b>{teams.length > 3 ? `${teams.length}개 과` : teams.join("·")}</b> 달력에 보이고, 「{gone!.title}」은 휴지통으로 가요.{when(stay!) !== when(gone!) && <><br />⚠ 두 일정의 시간이 달라요. 장비 예약은 원래 잡은 시간 그대로 옮겨져요.</>}</p>}
        </>}
        {err && <p className="err-msg">{err}</p>}
        {pick && <div className="modal-actions"><button type="button" className="btn btn-line" disabled={busy} onClick={() => { setPick(null); setErr(""); }}>다시 고르기</button><button type="button" className="btn btn-primary" disabled={busy || !mode} onClick={run}>{busy ? "합치는 중…" : mode === "link" ? "하나로 연결하기" : "하나로 합치기"}</button></div>}
      </div>
    </div>
  );
}
