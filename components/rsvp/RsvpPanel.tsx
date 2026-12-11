"use client";

import { useCallback, useEffect, useState } from "react";
import { DateField } from "@/components/DateTimePicker";
import { useConfirm } from "@/components/ConfirmProvider";

// 일정 상세의 "참석 확인" — 내 응답 버튼, 현황 막대, 명단(응답별), 마감·재알림 (관리자)
// kind = shoot 이면 "촬영 가능 여부" — 가능·불가·미정, 과장은 가능한 사람을 바로 담당자로 지정
// 공동 촬영(과별 묻기)이면 과마다 칸을 나눈다 — 아직 안 물은 과는 그 과 과장이 [우리 과에 묻기]
type Status = "yes" | "no" | "maybe";
type Kind = "meeting" | "shoot";
type Summary = { on: boolean; kind?: Kind; allYes: boolean; deadline: string | null; total: number; yes: number; no: number; maybe: number; none: number; isTarget: boolean; mine: Status | null };
type Person = { id: string; name: string; status: Status | null; reason: string; assigned?: boolean };
type TeamPart = { id: string; name: string; asked: boolean; canManage: boolean; summary: Summary | null; people: Person[] };

const LABELS: Record<Kind, Record<Status, string>> = {
  meeting: { yes: "참석", no: "불참", maybe: "미정" },
  shoot: { yes: "가능", no: "불가", maybe: "미정" },
};
const EMOJI: Record<Status, string> = { yes: "✅", no: "❌", maybe: "🤔" };
const KST = 9 * 3600_000;
const kstDay = (v: string | null) => (v ? new Date(new Date(v).getTime() + KST).toISOString().slice(0, 10) : "");

export default function RsvpPanel({ taskId, initialOn, canEdit, onChanged, askKind = "meeting" }: {
  taskId: string; initialOn: boolean; canEdit: boolean; onChanged?: () => void;
  askKind?: Kind; // 아직 묻지 않았을 때 보여줄 버튼 종류 — 담당자 없는 촬영이면 shoot
}) {
  const confirm = useConfirm();
  const [sum, setSum] = useState<Summary | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [teams, setTeams] = useState<TeamPart[] | null>(null); // 과별 묻기
  const [openTeams, setOpenTeams] = useState<Set<string> | null>(null); // 전체 과 일정 — 펼친 과 칸 (처음엔 내 과만)
  const [total, setTotal] = useState<{ yes: number; no: number; maybe: number; none: number; total: number } | null>(null); // 과별 응답 합계
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  const [reason, setReason] = useState("");
  const [meId, setMeId] = useState<string | null>(null);

  const apply = (d: any) => {
    setSum(d.summary ?? null);
    setPeople(d.people ?? []);
    setTeams(d.split ? d.teams ?? [] : null);
    setTotal(d.split ? d.total ?? null : null);
  };
  const load = useCallback(async () => {
    const res = await fetch(`/api/tasks/${taskId}/rsvp`).catch(() => null);
    if (res?.ok) apply(await res.json());
    setLoaded(true);
  }, [taskId]);
  // 꺼져 있어도 과별 묻기(다른 과가 먼저 물은 공동 촬영)일 수 있으니 한 번 불러 본다
  useEffect(() => { load(); }, [initialOn, load]);
  useEffect(() => {
    fetch("/api/auth/session").then((r) => r.json()).then((s) => setMeId(s?.user?.id ?? null)).catch(() => {});
  }, []);
  // 내 기존 사유를 입력칸에 채움
  useEffect(() => {
    const all = teams ? teams.flatMap((t) => t.people) : people;
    const me = all.find((p) => p.id === meId);
    if (me) setReason(me.reason ?? "");
  }, [people, teams, meId]);

  async function call(method: "POST" | "PATCH", body: any) {
    setBusy(true); setErr(""); setMsg("");
    try {
      const res = await fetch(`/api/tasks/${taskId}/rsvp`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(d.error ?? "처리하지 못했어요."); return null; }
      apply(d);
      onChanged?.();
      return d;
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) return null;

  // ── 과별 묻기 (공동 촬영) ──
  if (teams) {
    // 여러 과(3개 이상)에 물은 일정은 과별 명단을 접어 둔다 — 처음엔 맨 앞(내 과) 칸만, 표의 과 이름을 누르면 펼침
    const shownTeams = teams.filter((t) => !(t.asked && t.summary && t.summary.total === 0)); // 물을 사람이 없는 과(부장단 등)는 숨김
    const many = shownTeams.filter((t) => t.asked).length > 2;
    const opened = openTeams ?? new Set(shownTeams.slice(0, 1).map((t) => t.id));
    const toggleOpen = (id: string) => setOpenTeams(() => { const n = new Set(opened); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    return (
      <div className="rsvp-split">
        {/* 여러 과에 물은 일정(전체 과 일정) — 맨 위에 전체 합계와 과별 한 줄 */}
        {total && teams.filter((t) => t.asked).length > 2 && (
          <div className="rsvp-all">
            <div className="rsvp-all-head">
              <b>{teams[0]?.summary?.kind === "shoot" ? "촬영 가능 여부" : "참석 확인"} 전체</b>
              <span>✅ {total.yes} · ❌ {total.no} · 🤔 {total.maybe} · ⏳ 미응답 {total.none} <em>(총 {total.total}명)</em></span>
            </div>
            <table className="rsvp-all-tbl"><tbody>
              {teams.filter((t) => t.asked && t.summary && t.summary.total > 0).map((t) => (
                <tr key={t.id} className={`rsvp-all-row${opened.has(t.id) ? " on" : ""}`} onClick={() => toggleOpen(t.id)} title="누르면 이 과 명단을 펼치거나 접어요"><th>{opened.has(t.id) ? "▾" : "▸"} {t.name}</th><td>✅ {t.summary!.yes}</td><td>❌ {t.summary!.no}</td><td>🤔 {t.summary!.maybe}</td><td className={t.summary!.none ? "wait" : ""}>⏳ {t.summary!.none}</td></tr>
              ))}
            </tbody></table>
            <p className="rsvp-all-hint">과 이름을 누르면 그 과 명단·응답이 펼쳐져요.</p>
          </div>
        )}
        {shownTeams.filter((t) => !many || opened.has(t.id)).map((t) => (
          <div key={t.id} className="rsvp-team">
            {t.asked && t.summary ? (
              <Body sum={t.summary} people={t.people} teamName={t.name} canEdit={canEdit && t.canManage} busy={busy}
                reason={reason} setReason={setReason}
                call={(m, b) => call(m, m === "PATCH" ? { ...b, team: t.id } : b)} setMsg={setMsg} confirm={confirm} />
            ) : (
              <div className="rsvp-team-wait">
                <div className="detail-status-label" style={{ margin: 0 }}>{t.name} 촬영 가능 여부</div>
                {canEdit && t.canManage ? (
                  <button type="button" className="task-prog-add" disabled={busy}
                    onClick={async () => {
                      const ok = await confirm({ title: `${t.name}에 묻기`, message: `${t.name} 과원에게만 이 촬영이 가능한지 묻는 알림(텔레그램 포함)을 보낼까요? 가능한 사람 중에서 담당자를 고를 수 있어요.`, confirmText: "보내기" });
                      if (ok) { const d = await call("PATCH", { on: true, kind: "shoot", team: t.id }); if (d) setMsg(d.held ? "미정 일정이라 지금은 알리지 않아요. 확정하면 답 안 한 사람에게 알림이 가요." : `${t.name} ${d.sent}명에게 알림을 보냈어요.`); }
                    }}>
                    <span aria-hidden>📸</span> 우리 과에 묻기 <em>({t.name} 과원에게만 가능·불가 묻고 담당자 고르기)</em>
                  </button>
                ) : <p className="rsvp-hint">아직 묻지 않았어요. {t.name} 과장이 물어볼 수 있어요.</p>}
              </div>
            )}
          </div>
        ))}
        {msg && <p className="rsvp-msg">{msg}</p>}
        {err && <p className="err-msg" style={{ marginTop: 6 }}>{err}</p>}
      </div>
    );
  }

  if (!sum) {
    const shootAsk = askKind === "shoot";
    return canEdit ? (
      <>
        <button type="button" className="task-prog-add" disabled={busy}
          onClick={async () => {
            const ok = await confirm(shootAsk
              ? { title: "촬영 가능 여부 묻기", message: "과원에게 이 촬영이 가능한지 묻는 알림(텔레그램 포함)을 보낼까요? 공동 촬영이면 우리 과에만 먼저 물어요. 가능한 사람 중에서 담당자를 고를 수 있어요.", confirmText: "보내기" }
              : { title: "참석 확인 받기", message: "과원 전체에게 참석 여부를 묻는 알림(텔레그램 포함)을 보낼까요?", confirmText: "보내기" });
            if (ok) { const d = await call("PATCH", { on: true, kind: askKind }); if (d) setMsg(d.held ? "미정 일정이라 지금은 알리지 않아요. 확정하면 답 안 한 사람에게 알림이 가요." : `${d.sent}명에게 알림을 보냈어요.`); }
          }}>
          {shootAsk
            ? <><span aria-hidden>📸</span> 촬영 가능 여부 묻기 <em>(과원에게 가능·불가 묻고 담당자 고르기)</em></>
            : <><span aria-hidden>🙋</span> 참석 확인 받기 <em>(과원 전체에게 참석·불참 묻기)</em></>}
        </button>
        {err && <p className="err-msg" style={{ marginTop: 6 }}>{err}</p>}
      </>
    ) : null;
  }

  return (
    <>
      <Body sum={sum} people={people} canEdit={canEdit} busy={busy} reason={reason} setReason={setReason} call={call} setMsg={setMsg} confirm={confirm} />
      {msg && <p className="rsvp-msg">{msg}</p>}
      {err && <p className="err-msg" style={{ marginTop: 6 }}>{err}</p>}
    </>
  );
}

/* ── 한 묶음(전체 또는 한 과)의 현황·내 응답·명단·마감 ── */
function Body({ sum, people, teamName, canEdit, busy, reason, setReason, call, setMsg, confirm }: {
  sum: Summary; people: Person[]; teamName?: string; canEdit: boolean; busy: boolean;
  reason: string; setReason: (v: string) => void;
  call: (method: "POST" | "PATCH", body: any) => Promise<any>;
  setMsg: (v: string) => void;
  confirm: ReturnType<typeof useConfirm>;
}) {
  const kind: Kind = sum.kind === "shoot" ? "shoot" : "meeting";
  const LABEL = LABELS[kind];
  const title = `${teamName ? `${teamName} ` : ""}${kind === "shoot" ? "촬영 가능 여부" : "참석 확인"}`;
  const pct = (n: number) => (sum.total ? `${(n / sum.total) * 100}%` : "0%");
  const groups: [Status | null, string][] = [["yes", LABEL.yes], ["no", LABEL.no], ["maybe", LABEL.maybe], [null, "미응답"]];
  const needReason = sum.mine === "no" || sum.mine === "maybe";

  return (
    <div className="rsvp-panel">
      <div className="ps-head">
        <div className="detail-status-label" style={{ margin: 0 }}>{title}{!sum.on && <span className="rsvp-closed">마감됨</span>}</div>
        {canEdit && (sum.on ? (
          <button type="button" className="rsv-linkbtn" disabled={busy}
            onClick={async () => {
              const ok = await confirm({ title: `${title} 마감`, message: `${title}을(를) 마감할까요? 더 이상 응답을 받지 않아요. 받은 응답은 그대로 보이고, 다시 켜면 이어져요.`, confirmText: "마감" });
              if (ok) call("PATCH", { on: false });
            }}>마감하기</button>
        ) : (
          <button type="button" className="rsv-linkbtn" disabled={busy}
            onClick={async () => { const d = await call("PATCH", { on: true }); if (d) setMsg(d.held ? "미정 일정이라 지금은 알리지 않아요. 확정하면 답 안 한 사람에게 알림이 가요." : d.sent ? `미응답 ${d.sent}명에게 다시 물어봤어요.` : "다시 켰어요."); }}>다시 켜기</button>
        ))}
      </div>

      {sum.allYes && <p className="rsvp-allyes">🎉 전원 참석 ({sum.total}명)</p>}

      {sum.on && sum.isTarget && (
        <div className="rsvp-mine">
          <div className="seg rsvp-seg" role="radiogroup" aria-label="내 응답">
            {(["yes", "no", "maybe"] as Status[]).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={sum.mine === s} disabled={busy}
                className={`${sum.mine === s ? "on" : ""} rsvp-opt-${s}`} onClick={() => call("POST", { status: s, reason })}>
                {EMOJI[s]} {LABEL[s]}
              </button>
            ))}
          </div>
          {!sum.mine && <p className="rsvp-hint">아직 응답하지 않았어요.</p>}
          {needReason && (
            <div className="rsvp-reason">
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200}
                placeholder={sum.mine === "no" ? `${LABEL.no} 사유 (선택)` : kind === "shoot" ? "메모 (선택) — 예: 오후만 가능" : "메모 (선택) — 예: 늦게 도착"} />
              <button type="button" className="btn btn-line btn-sm" disabled={busy}
                onClick={() => call("POST", { status: sum.mine, reason })}>저장</button>
            </div>
          )}
        </div>
      )}

      <div className="rsvp-bar" role="img" aria-label={`${LABEL.yes} ${sum.yes}, ${LABEL.no} ${sum.no}, ${LABEL.maybe} ${sum.maybe}, 미응답 ${sum.none}`}>
        {sum.yes > 0 && <span className="rsvp-yes" style={{ width: pct(sum.yes) }} />}
        {sum.no > 0 && <span className="rsvp-no" style={{ width: pct(sum.no) }} />}
        {sum.maybe > 0 && <span className="rsvp-maybe" style={{ width: pct(sum.maybe) }} />}
      </div>
      <div className="rsvp-counts">
        <span><i className="rsvp-dot rsvp-yes" />{LABEL.yes} <b>{sum.yes}</b></span>
        <span><i className="rsvp-dot rsvp-no" />{LABEL.no} <b>{sum.no}</b></span>
        <span><i className="rsvp-dot rsvp-maybe" />{LABEL.maybe} <b>{sum.maybe}</b></span>
        <span><i className="rsvp-dot rsvp-none" />미응답 <b>{sum.none}</b></span>
        <span className="rsvp-total">/ {sum.total}명</span>
      </div>

      <div className="rsvp-groups">
        {groups.map(([s, label]) => {
          const list = people.filter((p) => p.status === s);
          if (list.length === 0) return null;
          return (
            <div className="rsvp-group" key={label}>
              <div className="rsvp-group-label">{label} {list.length}</div>
              <div className="rsvp-names">
                {list.map((p) => (
                  <span key={p.id} className={`rsvp-name${s ? ` rsvp-name-${s}` : ""}${p.assigned ? " assigned" : ""}`} title={p.reason || undefined}>
                    {p.name}{p.reason && <em> · {p.reason}</em>}
                    {/* 촬영 가능 여부 — 가능·미정인 사람을 바로 담당자로 */}
                    {kind === "shoot" && canEdit && s !== "no" && s !== null && (
                      p.assigned ? <b className="rsvp-assigned">담당</b> : (
                        <button type="button" className="rsvp-assign" disabled={busy}
                          onClick={async () => { const d = await call("PATCH", { assign: p.id }); if (d) setMsg(`${p.name}님을 담당자로 지정했어요.${sum.on ? ` ${teamName ? `${teamName} ` : ""}촬영 가능 여부는 마감했어요.` : ""}`); }}>
                          담당자로 지정
                        </button>
                      )
                    )}
                  </span>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {sum.on && <div className="ps-due">
        응답 마감
        {canEdit ? (
          <DateField variant="inline" short clearable placeholder="없음" aria-label="응답 마감" value={kstDay(sum.deadline)} disabled={busy}
            onChange={(v) => call("PATCH", { deadline: v ? new Date(`${v}T23:59:00+09:00`).toISOString() : null })} />
        ) : <b>{sum.deadline ? kstDay(sum.deadline).slice(5).replace("-", "/") : "없음"}</b>}
        {canEdit && sum.none > 0 && (
          <button type="button" className="btn btn-line btn-sm rsvp-remind" disabled={busy}
            onClick={async () => { const d = await call("PATCH", { remind: true }); if (d) setMsg(d.held ? "미정 일정이라 지금은 알리지 않아요. 확정하면 답 안 한 사람에게 알림이 가요." : `${d.sent}명에게 다시 알렸어요.`); }}>
            미응답 {sum.none}명에게 다시 알림
          </button>
        )}
      </div>}
    </div>
  );
}
