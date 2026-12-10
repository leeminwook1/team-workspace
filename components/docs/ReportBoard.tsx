"use client";

import { useCallback, useEffect, useState } from "react";
import { LoadError } from "@/components/LoadError";
import { useConfirm } from "@/components/ConfirmProvider";
import { useAutoRefresh } from "@/components/useAutoRefresh";

// 업무 보고 — 일간·주간·월간. 양식은 관리자 > 양식 관리의 기본 양식.
//  · 내 보고: 이번 기간(또는 지난 기간)을 쓰고 고친다
//  · 모아 보기: 부장단·관리자는 모든 과, 과장·부과장은 우리 과 — 기간별로 낸 보고와 아직 안 낸 사람
type Kind = "daily" | "weekly" | "monthly";
type Team = { id: string; name: string; color: string };
type Section = { title: string; body: string };
type Report = { id: string; kind: Kind; period: string; role: string; user: { id: string; name: string } | null; team: Team | null; sections: Section[]; updatedAt: string };
type Missing = { id: string; name: string; role: string; team: string };

const KIND_LABEL: Record<Kind, string> = { daily: "일간", weekly: "주간", monthly: "월간" };
const ROLE: Record<string, string> = { leader: "과장", vice_leader: "부과장", member: "과원", manager: "부장", deputy: "총교관", secretary: "서무", admin: "관리자" };

/* 기간 (한국 시간) */
const kstNow = () => new Date(Date.now() + 9 * 3600_000);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
function currentPeriod(kind: Kind) {
  const k = kstNow();
  if (kind === "daily") return ymd(k);
  if (kind === "monthly") return ymd(k).slice(0, 7);
  return ymd(new Date(k.getTime() - ((k.getUTCDay() + 6) % 7) * 86400_000));
}
function shift(kind: Kind, p: string, n: number) {
  if (kind === "monthly") {
    const [y, m] = p.split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    return d.toISOString().slice(0, 7);
  }
  return ymd(new Date(Date.parse(`${p}T00:00:00Z`) + n * (kind === "weekly" ? 7 : 1) * 86400_000));
}
function periodLabel(kind: Kind, p: string) {
  if (kind === "monthly") { const [y, m] = p.split("-"); return `${y}년 ${Number(m)}월`; }
  const d = new Date(`${p}T00:00:00Z`);
  const md = (x: Date) => `${x.getUTCMonth() + 1}/${x.getUTCDate()}`;
  if (kind === "daily") return `${md(d)} (${"일월화수목금토"[d.getUTCDay()]})`;
  return `${md(d)} ~ ${md(new Date(d.getTime() + 6 * 86400_000))} 주`;
}

export default function ReportBoard({ canReview, seesAll, teams }: { canReview: boolean; seesAll: boolean; teams: Team[] }) {
  const [kind, setKind] = useState<Kind>("weekly");
  const [tab, setTab] = useState<"mine" | "review">("mine");
  return (
    <div>
      <div className="page-head">
        <div>
          <h1 className="page-title">업무 보고</h1>
          <p className="page-sub">정해진 양식으로 일간·주간·월간 보고를 써요. {seesAll ? "모든 과 보고를 모아 볼 수 있어요." : canReview ? "우리 과 보고를 모아 볼 수 있어요." : "과장·부장단이 볼 수 있어요."}</p>
        </div>
      </div>
      <div className="rp-bar">
        <div className="seg">
          {(["daily", "weekly", "monthly"] as Kind[]).map((k) => (
            <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{KIND_LABEL[k]}</button>
          ))}
        </div>
        {canReview && (
          <div className="seg">
            <button className={tab === "mine" ? "on" : ""} onClick={() => setTab("mine")}>내 보고</button>
            <button className={tab === "review" ? "on" : ""} onClick={() => setTab("review")}>모아 보기</button>
          </div>
        )}
      </div>
      {tab === "mine" || !canReview ? <MyReports kind={kind} key={`m-${kind}`} /> : <ReviewReports kind={kind} seesAll={seesAll} teams={teams} key={`r-${kind}`} />}
    </div>
  );
}

/** 양식 칸 이름으로 달력 일정을 어디에 넣을지 — 이번 기간(한 일) / 다음 기간(할 일) / 넣지 않음 */
function slotOf(title: string): "done" | "next" | null {
  if (/다음|내일|계획|할 일|예정/.test(title)) return "next";
  if (/한 일|주요 업무|성과|실적|업무 내용|오늘|이번/.test(title)) return "done";
  return null;
}

function MyReports({ kind }: { kind: Kind }) {
  const confirm = useConfirm();
  const [period, setPeriod] = useState(currentPeriod(kind));
  const [mine, setMine] = useState<Report[]>([]);
  const [tpl, setTpl] = useState<{ title: string; hint: string }[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadErr, setLoadErr] = useState(false);
  const [fillNote, setFillNote] = useState(""); // 달력에서 채웠다는 안내

  const load = useCallback(async () => {
    try {
      const [r, t] = await Promise.all([
        fetch(`/api/reports?kind=${kind}&mine=1`).then((x) => x.json()),
        fetch(`/api/templates?kind=${kind}`).then((x) => x.json()),
      ]);
      setMine(r.reports ?? []);
      const def = (t.templates ?? []).find((x: any) => x.isDefault) ?? t.templates?.[0];
      setTpl(def?.sections ?? []);
      setLoadErr(false);
    } catch { setLoadErr(true); }
  }, [kind]);
  useEffect(() => { load(); }, [load]);

  // 달력 일정으로 채우기 — 칸 이름에 맞춰 이번 기간(한 일)·다음 기간(할 일)
  const fillFrom = useCallback(async (base: Section[], overwrite: boolean) => {
    const d = await fetch(`/api/reports/autofill?kind=${kind}&period=${period}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (!d) return base;
    let used = false;
    const out = base.map((s) => {
      const slot = slotOf(s.title);
      const text = slot ? (d[slot] as string) : "";
      if (!text || (!overwrite && s.body.trim())) return s;
      used = true;
      return { ...s, body: text };
    });
    setFillNote(used ? `📅 달력 일정(이번 ${d.counts.done}건 · 다음 ${d.counts.next}건)으로 채웠어요. 고쳐서 제출하세요.` : "달력에 이 기간 일정이 없어요.");
    return out;
  }, [kind, period]);

  // 기간을 바꾸면 그 기간에 쓴 보고(있으면), 없으면 달력 일정으로 채운 양식
  const existing = mine.find((r) => r.period === period);
  useEffect(() => {
    let off = false;
    setFillNote("");
    if (existing) {
      // 양식 항목 순서에 맞추고, 양식에 없어진 항목도 지우지 않는다
      const extra = existing.sections.filter((s) => !tpl.some((t) => t.title === s.title));
      setSections([...tpl.map((t) => ({ title: t.title, body: existing.sections.find((s) => s.title === t.title)?.body ?? "" })), ...extra]);
    } else {
      const blank = tpl.map((t) => ({ title: t.title, body: "" }));
      setSections(blank);
      if (blank.length) fillFrom(blank, false).then((filled) => { if (!off) setSections(filled); });
    }
    setMsg("");
    return () => { off = true; };
  }, [existing?.id, existing?.updatedAt, period, tpl]); // eslint-disable-line react-hooks/exhaustive-deps

  async function refill() {
    const touched = sections.some((s) => slotOf(s.title) && s.body.trim());
    if (touched && !(await confirm({ title: "달력에서 다시 불러오기", message: "한 일·할 일 칸을 달력 일정으로 바꿔 쓸까요? 지금 적은 내용은 지워져요. (다른 칸은 그대로)", confirmText: "다시 불러오기" }))) return;
    setSections(await fillFrom(sections, true));
  }

  async function save() {
    setBusy(true); setMsg("");
    const res = await fetch("/api/reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, period, sections }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setMsg(d.error ?? "저장하지 못했어요."); return; }
    setMsg("저장했어요."); load();
  }
  async function del() {
    if (!existing || !(await confirm({ title: "보고 삭제", message: `${periodLabel(kind, period)} 보고를 지울까요?`, confirmText: "삭제", danger: true }))) return;
    await fetch(`/api/reports/${existing.id}`, { method: "DELETE" });
    load();
  }

  if (loadErr) return <LoadError onRetry={load} />;
  const cur = currentPeriod(kind);
  return (
    <div className="rp-grid">
      <div className="card rp-editor">
        <div className="rp-period">
          <button className="btn btn-ghost btn-xs" onClick={() => setPeriod(shift(kind, period, -1))}>‹ 이전</button>
          <b>{periodLabel(kind, period)}</b>
          <button className="btn btn-ghost btn-xs" disabled={period >= cur} onClick={() => setPeriod(shift(kind, period, 1))}>다음 ›</button>
          {existing ? <span className="rp-state done">제출함</span> : <span className="rp-state">아직 안 씀</span>}
          <button type="button" className="btn btn-line btn-xs rp-fill" onClick={refill}>📅 달력에서 다시 불러오기</button>
        </div>
        {fillNote && <p className="rp-fill-note">{fillNote}</p>}
        {sections.map((s, i) => (
          <div className="field" key={s.title}>
            <label>{s.title}</label>
            <textarea rows={Math.min(12, Math.max(3, s.body.split("\n").length + 1))} value={s.body} maxLength={8000} placeholder={tpl.find((t) => t.title === s.title)?.hint ?? ""}
              onChange={(e) => setSections(sections.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
          </div>
        ))}
        {msg && <p className={msg === "저장했어요." ? "ok-msg" : "err-msg"}>{msg}</p>}
        <div className="modal-actions">
          {existing && <button className="btn btn-ghost" onClick={del}>삭제</button>}
          <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "저장 중…" : existing ? "고쳐서 저장" : "제출"}</button>
        </div>
      </div>
      <div className="card rp-history">
        <b className="rp-h">지난 {KIND_LABEL[kind]} 보고</b>
        {mine.length === 0 ? <p className="muted-note">아직 없어요.</p> : (
          <ul>
            {mine.map((r) => (
              <li key={r.id}><button className={r.period === period ? "on" : ""} onClick={() => setPeriod(r.period)}>{periodLabel(kind, r.period)}</button></li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function ReviewReports({ kind, seesAll, teams }: { kind: Kind; seesAll: boolean; teams: Team[] }) {
  const [period, setPeriod] = useState(currentPeriod(kind));
  const [team, setTeam] = useState("");
  const [data, setData] = useState<{ reports: Report[]; missing: Missing[] } | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/reports?kind=${kind}&period=${period}${team ? `&team=${team}` : ""}`);
      if (!res.ok) throw new Error();
      setData(await res.json()); setLoadErr(false);
    } catch { setLoadErr(true); }
  }, [kind, period, team]);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["report"]);
  const cur = currentPeriod(kind);

  return (
    <div>
      <div className="rp-period">
        <button className="btn btn-ghost btn-xs" onClick={() => setPeriod(shift(kind, period, -1))}>‹ 이전</button>
        <b>{periodLabel(kind, period)}</b>
        <button className="btn btn-ghost btn-xs" disabled={period >= cur} onClick={() => setPeriod(shift(kind, period, 1))}>다음 ›</button>
        {seesAll && (
          <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="과">
            <option value="">모든 과</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        )}
      </div>
      {loadErr ? <LoadError onRetry={load} /> : !data ? <p className="muted-note">불러오는 중…</p> : (
        <>
          {data.missing.length > 0 && (
            <p className="rp-missing">
              <b>아직 안 낸 사람 {data.missing.length}</b>{" "}
              {data.missing.map((m) => `${m.team ? `${m.team} ` : ""}${m.name}(${ROLE[m.role] ?? m.role})`).join(", ")}
            </p>
          )}
          {data.reports.length === 0 ? <p className="muted-note">이 기간에 낸 보고가 없어요.</p> : (
            <div className="rp-cards">
              {data.reports.map((r) => (
                <div key={r.id} className="card rp-card">
                  <div className="rp-card-head">
                    {r.team && <span className="dept-badge"><span className="dot" style={{ background: r.team.color }} />{r.team.name}</span>}
                    <b>{r.user?.name}</b><span className="rp-role">{ROLE[r.role] ?? r.role}</span>
                    <span className="rp-time">{new Date(r.updatedAt).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                  </div>
                  {r.sections.filter((s) => s.body.trim()).map((s) => (
                    <div key={s.title} className="rp-sec"><h4>{s.title}</h4><p>{s.body}</p></div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
