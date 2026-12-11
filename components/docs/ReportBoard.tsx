"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { LoadError } from "@/components/LoadError";
import { useConfirm } from "@/components/ConfirmProvider";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { formSlotOf, formText, isFormTemplate } from "@/lib/reportFormText";

// 업무 보고 — 일간·주간·월간. 양식은 관리자 > 양식 관리의 기본 양식.
//  · 내 보고: 이번 기간(또는 지난 기간)을 쓰고 고친다
//  · 모아 보기: 부장단·관리자는 모든 과, 과장·부과장은 우리 과 — 기간별로 낸 보고와 아직 안 낸 사람
type Kind = "daily" | "weekly" | "monthly";
type Team = { id: string; name: string; color: string };
type Section = { title: string; body: string };
type Report = { id: string; kind: Kind; period: string; role: string; user: { id: string; name: string } | null; team: Team | null; sections: Section[]; updatedAt: string };
type Missing = { id: string; name: string; role: string; team: string; teamId?: string };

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

export default function ReportBoard({ canReview, seesAll, teams, myTeam }: { canReview: boolean; seesAll: boolean; teams: Team[]; myTeam: string }) {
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
      {tab === "mine" || !canReview ? <MyReports kind={kind} myTeam={myTeam} lead={canReview} key={`m-${kind}`} /> : <ReviewReports kind={kind} seesAll={seesAll} teams={teams} key={`r-${kind}`} />}
    </div>
  );
}

/** 월요일 키 기준 a~b일 → "11/29~12/5" */
function formWeek(p: string, a: number, b: number) {
  const d = (n: number) => { const x = new Date(Date.parse(`${p}T00:00:00Z`) + n * 86400_000); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}`; };
  return `${d(a)}~${d(b)}`;
}

/** 클립보드 복사 — 텔레그램·카톡에 그대로 붙여 넣기 */
async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy"); ta.remove(); return ok;
  }
}

/** 양식 칸 이름으로 달력 일정을 어디에 넣을지 — 이번 기간(한 일) / 다음 기간(할 일) / 넣지 않음 */
function slotOf(title: string): "done" | "next" | null {
  if (/다음|내일|계획|할 일|예정/.test(title)) return "next";
  if (/한 일|주요 업무|성과|실적|업무 내용|오늘|이번/.test(title)) return "done";
  return null;
}

const isFbTitle = (t: string) => /FB|피드백/i.test(t); // 과장님 FB 칸 — 과장·부과장·부장단만 쓴다

function MyReports({ kind, myTeam, lead }: { kind: Kind; myTeam: string; lead: boolean }) {
  const confirm = useConfirm();
  const [period, setPeriod] = useState(currentPeriod(kind));
  const [mine, setMine] = useState<Report[]>([]);
  const [tpls, setTpls] = useState<{ id: string; name: string; isDefault: boolean; sections: { title: string; hint: string }[] }[]>([]);
  const [tplId, setTplId] = useState(""); // 고른 양식 (여러 개일 때) — 브라우저에 기억
  const chosen = tpls.find((t) => t.id === tplId) ?? tpls.find((t) => t.isDefault) ?? tpls[0];
  const tpl = useMemo(() => chosen?.sections ?? [], [chosen]);
  const isForm = isFormTemplate(tpl.map((t) => t.title));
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
      setTpls(t.templates ?? []);
      try { setTplId(localStorage.getItem(`rp-tpl-${kind}`) ?? ""); } catch { /* 저장소 없음 */ }
      setLoadErr(false);
    } catch { setLoadErr(true); }
  }, [kind]);
  useEffect(() => { load(); }, [load]);

  // 달력 일정으로 채우기 — 칸 이름에 맞춰 이번 기간(한 일)·다음 기간(할 일)
  const fillFrom = useCallback(async (base: Section[], overwrite: boolean) => {
    const form = isFormTemplate(base.map((s) => s.title));
    const d = await fetch(`/api/reports/autofill?kind=${kind}&period=${period}${form ? "&form=1" : ""}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (!d) return base;
    if (form) {
      let used = false;
      const out = base.map((s) => {
        const slot = formSlotOf(s.title);
        const text = slot ? (d[slot] as string) ?? "" : "";
        if (!slot) return s;
        if (overwrite) { used = used || !!text; return { ...s, body: text }; } // 덮어쓰기 — 내용이 없으면 칸을 비운다
        if (!text || s.body.trim()) return s;
        used = true;
        return { ...s, body: text };
      });
      setFillNote(used ? `📅 달력·행사 할 일·TODO로 채웠어요 (지난주 ${d.counts.last}건 · 금주 ${d.counts.this}건). 고쳐서 제출하세요.` : "채울 일정이 없어요.");
      return out;
    }
    let used = false;
    const out = base.map((s) => {
      const slot = slotOf(s.title);
      const text = slot ? (d[slot] as string) ?? "" : "";
      if (!slot) return s;
      if (overwrite) { used = used || !!text; return { ...s, body: text }; }
      if (!text || s.body.trim()) return s;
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
    const touched = sections.some((s) => (isForm ? formSlotOf(s.title) : slotOf(s.title)) && s.body.trim());
    if (touched && !(await confirm({ title: "달력에서 다시 불러오기", message: isForm ? "지난주·금주·업무분장·인원 특이사항 칸을 다시 채울까요? 지금 적은 내용은 지워져요. (과장님 FB 등 다른 칸은 그대로)" : "한 일·할 일 칸을 달력 일정으로 바꿔 쓸까요? 지금 적은 내용은 지워져요. (다른 칸은 그대로)", confirmText: "다시 불러오기" }))) return;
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
          {/* 양식지는 일~토 기준이라 제목도 금주 범위로 (위아래 주 범위가 달라 보이던 것) */}
          <b>{isForm ? `금주 ${formWeek(period, -1, 5)}` : periodLabel(kind, period)}</b>
          <button className="btn btn-ghost btn-xs" disabled={period >= cur} onClick={() => setPeriod(shift(kind, period, 1))}>다음 ›</button>
          {existing ? <span className="rp-state done">제출함</span> : <span className="rp-state">아직 안 씀</span>}
          <button type="button" className="btn btn-line btn-xs rp-fill" onClick={refill}>📅 달력에서 다시 불러오기</button>
        </div>
        {tpls.length > 1 && (
          <div className="rp-tpl">
            <label>양식</label>
            <select value={chosen?.id ?? ""} onChange={(e) => { setTplId(e.target.value); try { localStorage.setItem(`rp-tpl-${kind}`, e.target.value); } catch { /* 저장소 없음 */ } }}>
              {tpls.map((t) => <option key={t.id} value={t.id}>{t.name}{t.isDefault ? " (기본)" : ""}</option>)}
            </select>
          </div>
        )}
        {isForm && <p className="rp-fill-note">🗓 양식지는 일~토로 끊어요 — 지난주 {formWeek(period, -8, -2)} · 금주 {formWeek(period, -1, 5)}</p>}
        {fillNote && <p className="rp-fill-note">{fillNote}</p>}
        {sections.map((s, i) => (lead || !isFbTitle(s.title)) && (
          <div className="field" key={s.title}>
            <label>{s.title}</label>
            <textarea rows={Math.min(12, Math.max(3, s.body.split("\n").length + 1))} value={s.body} maxLength={8000} placeholder={tpl.find((t) => t.title === s.title)?.hint ?? ""}
              onChange={(e) => setSections(sections.map((x, j) => (j === i ? { ...x, body: e.target.value } : x)))} />
          </div>
        ))}
        <div className="modal-actions rp-actions">
          {msg && <span className={`rp-save-msg ${msg.endsWith("못했어요.") || !msg.includes("했어요") ? "err" : "ok"}`} role="status">{msg.endsWith("못했어요.") || !msg.includes("했어요") ? "⚠️" : "✅"} {msg}</span>}
          {existing && <button className="btn btn-ghost" onClick={del}>삭제</button>}
          {isForm && <button className="btn btn-line" onClick={async () => setMsg((await copyText(formText(myTeam, period, lead ? sections : sections.filter((x) => !isFbTitle(x.title))))) ? "양식지 모양으로 복사했어요. 텔레그램·카톡에 붙여 넣으세요." : "복사하지 못했어요.")}>📋 양식지로 복사</button>}
          <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "저장 중…" : existing ? "고쳐서 저장" : "제출"}</button>
        </div>
      </div>
      <div className="card rp-history">
        <b className="rp-h">지난 {KIND_LABEL[kind]} 보고</b>
        {mine.length === 0 ? <p className="muted-note">아직 없어요.</p> : (
          <ul>
            {mine.map((r) => (
              <li key={r.id}><button className={r.period === period ? "on" : ""} onClick={() => setPeriod(r.period)}>{isForm ? `금주 ${formWeek(r.period, -1, 5)}` : periodLabel(kind, r.period)}</button></li>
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
  const [q, setQ] = useState(""); // 이름 검색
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
      {loadErr ? <LoadError onRetry={load} /> : !data ? <p className="muted-note">불러오는 중…</p> : (() => {
        const word = q.trim();
        const hit = (name?: string, teamName?: string) => !word || (name ?? "").includes(word) || (teamName ?? "").includes(word);
        const missLeads = data.missing.filter((m) => m.role !== "member" && hit(m.name, m.team));
        const missMembers = data.missing.filter((m) => m.role === "member" && hit(m.name, m.team));
        // 모든 과 보기 — 과원은 과별 숫자로 (누르면 그 과로 거르기)
        const memberByTeam = Array.from(missMembers.reduce((acc, m) => acc.set(m.teamId ?? m.team, { name: m.team, id: m.teamId ?? "", n: (acc.get(m.teamId ?? m.team)?.n ?? 0) + 1 }), new Map<string, { name: string; id: string; n: number }>()).values());
        const reports = data.reports.filter((r) => hit(r.user?.name, r.team?.name));
        // 과별로 묶기 — 과 목록 순서, 과 없는 보고는 맨 뒤
        const order = new Map(teams.map((t, i) => [t.id, i]));
        const groups = Array.from(reports.reduce((acc, r) => {
          const k = r.team?.id ?? "_";
          if (!acc.has(k)) acc.set(k, { team: r.team, list: [] as Report[] });
          acc.get(k)!.list.push(r);
          return acc;
        }, new Map<string, { team: Team | null; list: Report[] }>()).values())
          .sort((x, y) => (x.team ? order.get(x.team.id) ?? 50 : 99) - (y.team ? order.get(y.team.id) ?? 50 : 99));
        const roleRank: Record<string, number> = { leader: 0, vice_leader: 1, member: 2 };
        return (
        <>
          <input className="rp-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름·과 검색" aria-label="이름 검색" />
          {(missLeads.length > 0 || missMembers.length > 0) && (
            <div className="rp-missing">
              <b>아직 안 낸 사람 {missLeads.length + missMembers.length}</b>
              {missLeads.length > 0 && (
                <p><span className="rp-miss-k">과장·부과장</span>{missLeads.map((m) => `${m.team ? `${m.team} ` : ""}${m.name}(${ROLE[m.role] ?? m.role})`).join(", ")}</p>
              )}
              {missMembers.length > 0 && (seesAll && !team ? (
                <p><span className="rp-miss-k">과원</span>
                  {memberByTeam.map((g, i) => (
                    <span key={g.id || g.name}>{i > 0 && " · "}<button type="button" className="rp-miss-team" onClick={() => g.id && setTeam(g.id)}>{g.name || "소속 없음"} {g.n}</button></span>
                  ))}
                </p>
              ) : (
                <p><span className="rp-miss-k">과원</span>{missMembers.map((m) => m.name).join(", ")}</p>
              ))}
            </div>
          )}
          {reports.length === 0 ? <p className="muted-note">{word ? `‘${word}’과(와) 맞는 보고가 없어요.` : "이 기간에 낸 보고가 없어요."}</p> : groups.map((g) => (
            <section key={g.team?.id ?? "_"} className="rp-group">
              <h3 className="rp-group-h">{g.team ? <><span className="dot" style={{ background: g.team.color }} />{g.team.name}</> : "소속 없음"} <span>{g.list.length}</span></h3>
              <div className="rp-cards">
                {[...g.list].sort((x, y) => (roleRank[x.role] ?? 3) - (roleRank[y.role] ?? 3) || (x.user?.name ?? "").localeCompare(y.user?.name ?? "", "ko")).map((r) => (
                  <div key={r.id} className="card rp-card">
                    <div className="rp-card-head">
                      <b>{r.user?.name}</b><span className="rp-role">{ROLE[r.role] ?? r.role}</span>
                      <span className="rp-time">{new Date(r.updatedAt).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                      {kind === "weekly" && isFormTemplate(r.sections.map((s) => s.title)) && (
                        <button className="btn btn-ghost btn-xs" onClick={(e) => { const b = e.currentTarget; copyText(formText(r.team?.name ?? "", r.period, r.sections)).then((ok) => { b.textContent = ok ? "복사됨 ✓" : "복사 실패"; }); }}>📋 복사</button>
                      )}
                    </div>
                    {r.sections.filter((s) => s.body.trim()).map((s) => (
                      <div key={s.title} className="rp-sec"><h4>{s.title}</h4><p>{s.body}</p></div>
                    ))}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </>
        );
      })()}
    </div>
  );
}
