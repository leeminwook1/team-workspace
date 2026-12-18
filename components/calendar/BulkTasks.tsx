"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { timeInText, toHHMM } from "@/lib/timeText";

// 여러 일정 한 번에 등록 — AI·문서에서 정리한 목록을 붙여 넣으면 미리 보기 표로 바꾸고,
// 줄마다 ⚠️(시간 없음·분류 없음·같은 일정 있음·날짜 이상)를 보여 준 뒤 사람이 고쳐서 등록한다.
// 형식: 날짜 | 시간 | 제목 | 과 | 분류 | 장소 | 메모  (탭으로 나눈 표 붙여넣기도 된다)

type Dept = { id: string; name: string; color: string };
type Cat = { id: string; name: string; teamId: string | null; isShoot: boolean };
type Issue = { code: string; message: string };
type Row = {
  key: number;
  include: boolean;
  date: string; // YYYY-MM-DD
  endDate: string; // 여러 날 종일 (없으면 date)
  start: string; // HH:MM ("" = 종일)
  end: string;
  title: string;
  dept: string; // 과 id | "all" | "multi:id,id"
  cat: string;
  location: string;
  note: string;
  hints: string[]; // 읽으면서 고친 것 (제목의 시각으로 시간 채움 등)
  timeUnknown: boolean;
  server: Issue[] | null; // 서버 점검 결과 (null = 아직)
  result: { ok: boolean; msg?: string } | null;
};

const pad = (n: number) => String(n).padStart(2, "0");
const kstToday = () => new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
const norm = (s: string) => s.replace(/\s+/g, "").toLowerCase();

/** 날짜 하나 — 2026-12-26 · 2026.12.26 · 2026년 12월 26일 · 12/26 · 12월 26일 (연도 없으면 가까운 앞날로) */
function parseOneDate(raw: string, base?: { y: number; m: number }): string | null {
  const s = raw.replace(/\([^)]*\)/g, " ").replace(/[월화수목금토일]요일/g, " ").trim();
  let y: number | null = null, m: number | null = null, d: number | null = null;
  let r = s.match(/(\d{4})\s*[-./년]\s*(\d{1,2})\s*[-./월]\s*(\d{1,2})/);
  if (r) { y = +r[1]; m = +r[2]; d = +r[3]; }
  else if ((r = s.match(/(\d{1,2})\s*[-./월]\s*(\d{1,2})/))) { m = +r[1]; d = +r[2]; }
  else if (base && (r = s.match(/^(\d{1,2})\s*일?$/))) { y = base.y; m = base.m; d = +r[1]; }
  if (!m || !d || m > 12 || d > 31) return null;
  if (!y) {
    const today = kstToday();
    y = base?.y ?? +today.slice(0, 4);
    // 연도 없이 쓴 날짜가 한 달 넘게 지났으면 내년으로
    if (!base && `${y}-${pad(m)}-${pad(d)}` < new Date(Date.now() - 30 * 86400_000 + 9 * 3600_000).toISOString().slice(0, 10)) y += 1;
  }
  const iso = `${y}-${pad(m)}-${pad(d)}`;
  return isNaN(new Date(`${iso}T00:00:00Z`).getTime()) ? null : iso;
}
function parseDates(raw: string): { date: string; endDate: string } | null {
  const [a, b] = raw.split(/\s*[~∼]\s*/);
  const d1 = parseOneDate(a ?? "");
  if (!d1) return null;
  const d2 = b ? parseOneDate(b, { y: +d1.slice(0, 4), m: +d1.slice(5, 7) }) : null;
  return { date: d1, endDate: d2 && d2 > d1 ? d2 : d1 };
}
/** 시간 — "19:00-21:00" · "19시~21시" · "오후 3시" · "종일"/"미정"/빈칸 */
function parseTimes(raw: string): { start: string; end: string; unknown: boolean } {
  const s = raw.trim();
  if (!s || /종일|하루/.test(s)) return { start: "", end: "", unknown: false };
  if (/미정|모름|\?|tbd/i.test(s)) return { start: "", end: "", unknown: true };
  const parts = s.split(/\s*[~∼\-–]\s*/);
  const pm = /오후|저녁|밤/.test(parts[0] ?? "");
  const st = toHHMM(parts[0] ?? "", pm);
  if (!st) return { start: "", end: "", unknown: true };
  const en = parts[1] ? toHHMM(parts[1], pm || /오후|저녁|밤/.test(parts[1])) : null;
  return { start: st, end: en ?? "", unknown: false };
}
const addMin = (hhmm: string, min: number) => {
  const [h, m] = hhmm.split(":").map(Number);
  const t = Math.min(h * 60 + m + min, 23 * 60 + 59);
  return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
};

export default function BulkTasks({ org, myTeamId, depts, categories }: { org: boolean; myTeamId: string | null; depts: Dept[]; categories: Cat[] }) {
  const [text, setText] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [certainty, setCertainty] = useState<"confirmed" | "tentative">("confirmed");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [copied, setCopied] = useState(false);
  const [checking, setChecking] = useState(false);
  const keyRef = useRef(1);
  const deptName = (id: string) => depts.find((d) => d.id === id)?.name ?? "";
  const defaultDept = org ? "" : myTeamId ?? "";

  function matchDept(raw: string): string {
    const s = raw.trim();
    if (!org) return myTeamId ?? "";
    if (!s) return "";
    if (/^(전체|전체\s*과|모든\s*과|문화부\s*전체|all)$/i.test(s)) return "all";
    const one = (x: string) => {
      const n = norm(x).replace(/과$/, "");
      if (!n) return null;
      return depts.find((d) => norm(d.name) === norm(x)) ?? depts.find((d) => norm(d.name).replace(/과$/, "") === n)
        ?? depts.find((d) => norm(d.name).includes(n) || n.includes(norm(d.name).replace(/과$/, ""))) ?? null;
    };
    const parts = s.split(/\s*[,·+/、]\s*|\s+및\s+/).filter(Boolean);
    if (parts.length > 1) {
      const ids = Array.from(new Set(parts.map(one).filter(Boolean).map((d) => d!.id)));
      if (ids.length >= 2) return `multi:${ids.join(",")}`;
      return ids[0] ?? "";
    }
    return one(s)?.id ?? "";
  }
  // 분류 — 한 과 일정은 공통 + 그 과 분류, 전체·여러 과 일정은 볼 수 있는 분류 전부 (등록 화면과 같게)
  const catsFor = (dept: string) => {
    if (dept === "all" || dept.startsWith("multi:")) return categories;
    return categories.filter((c) => !c.teamId || c.teamId === dept);
  };
  function matchCat(raw: string, dept: string): string {
    const n = norm(raw);
    if (!n) return "";
    const list = catsFor(dept).length ? catsFor(dept) : categories;
    return (list.find((c) => norm(c.name) === n) ?? list.find((c) => norm(c.name).includes(n) || n.includes(norm(c.name))))?.id ?? "";
  }

  function parse() {
    const out: Row[] = [];
    for (const line0 of text.split(/\r?\n/)) {
      const line = line0.trim();
      if (!line || /^\|?\s*:?-{3,}/.test(line)) continue; // 빈 줄·마크다운 표 구분선
      let cells = (line.includes("\t") ? line.split("\t") : line.split("|")).map((c) => c.trim());
      if (line.startsWith("|")) cells = cells.slice(1);
      if (line.endsWith("|")) cells = cells.slice(0, -1);
      if (/^날짜$/.test(cells[0] ?? "")) continue; // 머리글
      const [dRaw = "", tRaw = "", title0 = "", deptRaw = "", catRaw = "", loc = "", ...rest] = cells;
      const hints: string[] = [];
      const dates = parseDates(dRaw);
      let { start, end, unknown } = parseTimes(tRaw);
      const title = (cells.length < 3 ? line : title0).slice(0, 120);
      // 시간 칸이 비었는데 제목에 시각이 있으면 그걸로
      if (!start) {
        const t = timeInText(title);
        const hh = t ? toHHMM(t, /오후|저녁|밤/.test(title)) : null;
        if (hh) { start = hh; hints.push(`제목의 시각(${t})으로 시작 시간을 채웠어요 — 끝 시간을 확인하세요.`); unknown = false; }
      }
      if (start && !end) { end = addMin(start, 120); if (!hints.length) hints.push("끝 시간이 없어 2시간으로 잡았어요 — 확인하세요."); }
      if (start && end <= start) { end = "23:59"; hints.push("끝 시간이 시작보다 빨라(자정 넘김) 23:59로 잡았어요."); }
      const dept = matchDept(deptRaw) || defaultDept;
      out.push({
        key: keyRef.current++, include: true,
        date: dates?.date ?? "", endDate: dates?.endDate ?? "",
        start, end: start ? end : "", title, dept,
        cat: matchCat(catRaw, dept), location: loc.slice(0, 120), note: rest.join(" | ").slice(0, 2000),
        hints: [...(cells.length < 3 ? ["칸이 부족해요 — '날짜 | 시간 | 제목 | 과 | 분류' 순서로 써 주세요."] : []), ...(dRaw && !dates ? [`날짜(${dRaw})를 읽지 못했어요.`] : []), ...hints],
        timeUnknown: unknown, server: null, result: null,
      });
    }
    setRows(out);
  }

  // 등록 요청 본문
  const bodyOf = (r: Row) => {
    const allDay = !r.start;
    const when = allDay
      ? { startDate: r.date, endDate: r.endDate && r.endDate > r.date ? r.endDate : r.date, allDay: true }
      : { startDate: new Date(`${r.date}T${r.start}:00+09:00`).toISOString(), endDate: new Date(`${r.endDate && r.endDate > r.date ? r.endDate : r.date}T${r.end || r.start}:00+09:00`).toISOString(), allDay: false };
    const multi = r.dept.startsWith("multi:") ? r.dept.slice(6).split(",") : null;
    const teamIds = r.dept === "all" ? [myTeamId ?? depts[0]?.id].filter(Boolean) : multi ? [multi[0]] : [r.dept];
    return {
      title: r.title.trim(), teamIds, categoryId: r.cat || null, location: r.location, description: r.note, certainty, ...when,
      ...(r.dept === "all" ? { allDepts: true } : multi ? { allDepts: true, pickedDepts: multi } : {}),
    };
  };

  // 줄마다 화면에서 보이는 문제 (서버 점검 결과 + 빈 칸·목록 안 중복)
  const localIssues = (r: Row, all: Row[]): Issue[] => {
    const out: Issue[] = [];
    if (!r.date) out.push({ code: "nodate", message: "날짜가 없어요." });
    if (!r.title.trim()) out.push({ code: "notitle", message: "제목이 없어요." });
    if (!r.dept) out.push({ code: "nodept", message: "어느 과 일정인지 골라 주세요." });
    if (!r.cat) out.push({ code: "nocat", message: "분류가 없어요 — 촬영이면 촬영 분류를 골라야 촬영자 배치·촬영 진행이 돼요." });
    if (r.timeUnknown && !r.start) out.push({ code: "notime", message: "시간 미정 — 이대로면 종일로 등록돼요. 알면 시간을 넣어 주세요." });
    if (all.some((o) => o.key !== r.key && o.include && o.date === r.date && o.title.trim() && norm(o.title) === norm(r.title))) out.push({ code: "batchdup", message: "이 목록에 같은 날 같은 제목이 또 있어요." });
    return out;
  };
  const blocking = (r: Row, all: Row[]) => localIssues(r, all).some((x) => ["nodate", "notitle", "nodept"].includes(x.code));

  // 서버 점검 — 날짜·시간·제목이 바뀌면 다시 (0.7초 뒤)
  const checkSig = useMemo(() => JSON.stringify(rows.filter((r) => !r.result?.ok).map((r) => [r.key, r.date, r.endDate, r.start, r.end, r.title])), [rows]);
  useEffect(() => {
    const targets = rows.filter((r) => !r.result?.ok && r.date && r.title.trim());
    if (targets.length === 0) return;
    let alive = true;
    const t = setTimeout(async () => {
      setChecking(true);
      try {
        const items = targets.slice(0, 80).map((r) => { const b = bodyOf(r); return { title: b.title, startDate: b.startDate, endDate: b.endDate, allDay: b.allDay }; });
        const res = await fetch("/api/tasks/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items }) });
        const d = await res.json().catch(() => ({}));
        if (!alive || !res.ok) return;
        const byKey = new Map(targets.slice(0, 80).map((r, i) => [r.key, (d.results?.[i] ?? []) as Issue[]]));
        setRows((prev) => prev.map((r) => {
          if (!byKey.has(r.key)) return r;
          const server = byKey.get(r.key)!;
          // 처음 점검에서 같은 일정이 있으면 기본으로 빼 둔다 (확인하고 다시 체크하면 등록)
          const firstDup = r.server === null && server.some((x) => x.code === "dup");
          return { ...r, server, include: firstDup ? false : r.include };
        }));
      } catch {} finally { if (alive) setChecking(false); }
    }, 700);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkSig]);

  const upd = (key: number, patch: Partial<Row>) => setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const ready = rows.filter((r) => r.include && !r.result?.ok && !blocking(r, rows));
  async function register() {
    if (ready.length === 0) return;
    setBusy(true);
    const gap = ready.length > 25 ? 2100 : 1100; // 서버의 연달아 등록 제한(5초에 5건·1분에 30건) 안쪽으로
    let ok = 0, fail = 0;
    const made: string[] = []; // 등록된 일정 — 끝나고 과 전체 '새 일정' 알림을 한 번에
    for (let i = 0; i < ready.length; i++) {
      const r = ready[i];
      setProgress(`${i + 1} / ${ready.length} 등록 중…`);
      const confirm = Array.from(new Set((r.server ?? []).map((x) => x.code).filter((c) => ["time", "past", "far", "dup"].includes(c))));
      try {
        const res = await fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...bodyOf(r), confirm, batch: true }) });
        const d = await res.json().catch(() => ({}));
        if (res.ok) { ok++; if (d.id) made.push(String(d.id)); } else fail++;
        setRows((prev) => prev.map((x) => (x.key === r.key ? { ...x, result: res.ok ? { ok: true } : { ok: false, msg: d.error ?? "등록하지 못했어요." }, ...(res.status === 409 && d.issues ? { server: d.issues, include: false } : {}) } : x)));
      } catch {
        fail++;
        setRows((prev) => prev.map((x) => (x.key === r.key ? { ...x, result: { ok: false, msg: "네트워크 오류" } } : x)));
      }
      if (i < ready.length - 1) await new Promise((z) => setTimeout(z, gap));
    }
    if (made.length) await fetch("/api/tasks/announce", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: made }) }).catch(() => null);
    setProgress(`등록 ${ok}건${fail ? ` · 실패 ${fail}건 (빨간 줄 확인)` : ""}`);
    setBusy(false);
  }

  // AI에게 줄 안내문 — 지금 과·분류 목록을 넣어서
  const guide = useMemo(() => {
    const common = categories.filter((c) => !c.teamId).map((c) => c.name);
    const byDept = depts.map((d) => {
      const own = categories.filter((c) => c.teamId === d.id).map((c) => c.name);
      return own.length ? `  - ${d.name}: ${own.join(", ")}` : null;
    }).filter(Boolean);
    return [
      "[HCH 일정 목록 만들기 안내]",
      "아래 형식으로 한 줄에 일정 하나씩, 설명 없이 목록만 써 주세요.",
      "이 목록은 사람이 HCH 달력의 [여러 개 등록] 화면에 붙여 넣고, 미리 보기에서 확인한 뒤 등록합니다.",
      "사이트에 직접 등록하거나 API를 호출하지 마세요.",
      "",
      "형식: 날짜 | 시간 | 제목 | 과 | 분류 | 장소 | 메모",
      `예) ${kstToday().slice(0, 4)}-12-26 | 17:00-21:00 | 연말행사 본행사 | 전체 | 행사 당일 | 대성전 | 16:00 집합`,
      `예) ${kstToday().slice(0, 4)}-12-24 | 19:30-24:00 | 연말행사 드레스리허설 | 사진과, 영상제작과 | 점검/리허설 | | 회장님 점검`,
      "",
      "규칙",
      `1. 날짜는 연도까지 YYYY-MM-DD로. 오늘은 ${kstToday()}입니다. 내년 1~2월 일정은 연도를 꼭 확인하세요.`,
      "2. 시간은 '시작-끝' (예: 19:00-21:00). 원문에 시간이 있으면 반드시 시간 칸에 넣고, 제목에는 시각을 쓰지 마세요.",
      "   시간을 모르면 '미정', 정말 하루 종일이면 '종일'.",
      "3. 여러 과가 함께하는 행사는 과 칸에 '전체' 또는 '사진과, 영상제작과'처럼 써서 한 줄로만. 같은 행사를 과마다 따로 줄 만들지 마세요.",
      "   (촬영은 사진과·영상과가 그 일정을 '우리 과 촬영으로 가져오기'로 가져갑니다)",
      "4. 리허설·본행사처럼 날짜나 시간이 다르면 각각 한 줄. 같은 일정을 두 번 쓰지 마세요.",
      "5. 분류는 아래 목록에 있는 이름 그대로 하나. 맞는 게 없으면 비워 두세요.",
      "6. 한 과 안의 일(그 과 교육·회의·제작 작업)은 되도록 그 과 과장이 직접 올리게 두세요.",
      "7. 확실하지 않은 정보는 지어내지 말고 메모 칸에 '확인 필요'라고 쓰세요.",
      "",
      `과 목록: ${depts.map((d) => d.name).join(", ")}${org ? ", 전체" : ""}`,
      `공통 분류: ${common.join(", ") || "(없음)"}`,
      ...(byDept.length ? ["과별 분류:", ...(byDept as string[])] : []),
    ].join("\n");
  }, [categories, depts, org]);

  const deptOptions = (r: Row) => {
    const multi = r.dept.startsWith("multi:") ? r.dept : null;
    return (
      <>
        <option value="">과 고르기</option>
        {org && <option value="all">🏢 전체 과</option>}
        {multi && <option value={multi}>여러 과: {multi.slice(6).split(",").map(deptName).join("·")}</option>}
        {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </>
    );
  };

  const counts = { all: rows.length, ready: ready.length, done: rows.filter((r) => r.result?.ok).length };

  return (
    <div className="bulk-page">
      <div className="bulk-head">
        <div>
          <h1 className="page-title">여러 일정 한 번에 등록</h1>
          <p className="bulk-muted">AI나 문서로 정리한 일정 목록을 붙여 넣고, 미리 보기에서 확인·수정한 뒤 등록하세요.</p>
        </div>
        <Link href="/calendar" className="btn btn-line btn-sm">달력으로</Link>
      </div>

      <section className="card bulk-card">
        <div className="bulk-guide-row">
          <b>① 목록 붙여 넣기</b>
          <span className="bulk-muted">형식: <code>날짜 | 시간 | 제목 | 과 | 분류 | 장소 | 메모</code> — 한 줄에 하나</span>
          <button type="button" className="btn btn-line btn-sm" onClick={async () => { try { await navigator.clipboard.writeText(guide); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {} }}>
            {copied ? "복사했어요 ✓" : "🤖 AI 안내문 복사"}
          </button>
        </div>
        <details className="bulk-guide">
          <summary>AI에게 줄 안내문 보기 — 복사해서 AI에게 먼저 주면 이 형식으로 정리해 줘요</summary>
          <pre>{guide}</pre>
        </details>
        <textarea className="bulk-text" value={text} onChange={(e) => setText(e.target.value)} rows={8}
          placeholder={`${kstToday().slice(0, 4)}-12-26 | 17:00-21:00 | 연말행사 본행사 | 전체 | 행사 당일 | 대성전 | 16:00 집합\n${kstToday().slice(0, 4)}-12-20 | 미정 | 송구영신 1차 리허설 | 음향과 | 점검/리허설`} />
        <div className="bulk-actions">
          <button type="button" className="btn btn-primary" disabled={!text.trim() || busy} onClick={parse}>미리 보기 만들기</button>
          {rows.length > 0 && <span className="bulk-muted">{counts.all}줄 읽음{checking ? " · 점검 중…" : ""}</span>}
        </div>
      </section>

      {rows.length > 0 && (
        <section className="card bulk-card">
          <div className="bulk-guide-row">
            <b>② 확인하고 고치기</b>
            <span className="bulk-muted">⚠️ 줄을 확인하세요. 같은 일정이 이미 있는 줄은 빼 두었어요 — 정말 따로 등록할 때만 체크하세요.</span>
          </div>
          <div className="bulk-rows">
            {rows.map((r) => {
              const issues = [...localIssues(r, rows), ...(r.server ?? [])];
              const block = blocking(r, rows);
              const cats = catsFor(r.dept);
              return (
                <div key={r.key} className={`bulk-row${r.result?.ok ? " done" : r.result ? " fail" : ""}${!r.include ? " off" : ""}`}>
                  <label className="bulk-inc">
                    <input type="checkbox" checked={r.include && !r.result?.ok} disabled={!!r.result?.ok || busy} onChange={(e) => upd(r.key, { include: e.target.checked })} />
                    {r.result?.ok ? "등록됨" : "등록"}
                  </label>
                  <div className="bulk-fields">
                    <input className="bulk-title" value={r.title} disabled={!!r.result?.ok} onChange={(e) => upd(r.key, { title: e.target.value })} placeholder="제목" aria-label="제목" />
                    <div className="bulk-line">
                      <input type="date" value={r.date} disabled={!!r.result?.ok} onChange={(e) => upd(r.key, { date: e.target.value, endDate: r.endDate && r.endDate > e.target.value ? r.endDate : e.target.value })} aria-label="날짜" />
                      <input type="time" value={r.start} disabled={!!r.result?.ok} onChange={(e) => upd(r.key, { start: e.target.value, end: e.target.value && (!r.end || r.end <= e.target.value) ? addMin(e.target.value, 120) : r.end, timeUnknown: false })} aria-label="시작" />
                      <span>~</span>
                      <input type="time" value={r.end} disabled={!r.start || !!r.result?.ok} onChange={(e) => upd(r.key, { end: e.target.value })} aria-label="끝" />
                      {r.start
                        ? <button type="button" className="rsv-linkbtn" disabled={!!r.result?.ok} onClick={() => upd(r.key, { start: "", end: "" })}>종일로</button>
                        : <span className="bulk-allday">종일</span>}
                    </div>
                    <div className="bulk-line">
                      <select value={r.dept} disabled={!org || !!r.result?.ok} onChange={(e) => upd(r.key, { dept: e.target.value, cat: catsFor(e.target.value).some((c) => c.id === r.cat) ? r.cat : "" })} aria-label="과">{deptOptions(r)}</select>
                      <select value={r.cat} disabled={!!r.result?.ok} onChange={(e) => upd(r.key, { cat: e.target.value })} aria-label="분류">
                        <option value="">분류 없음</option>
                        {cats.map((c) => <option key={c.id} value={c.id}>{c.isShoot ? "📸 " : ""}{c.name}</option>)}
                      </select>
                      <input value={r.location} disabled={!!r.result?.ok} onChange={(e) => upd(r.key, { location: e.target.value })} placeholder="장소" aria-label="장소" />
                    </div>
                    {r.note && <p className="bulk-note">메모: {r.note}</p>}
                    {(r.hints.length > 0 || issues.length > 0 || r.result) && (
                      <ul className="bulk-issues">
                        {r.result && !r.result.ok && <li className="err">✗ {r.result.msg}</li>}
                        {issues.map((x, i) => <li key={`i${i}`} className={block && ["nodate", "notitle", "nodept"].includes(x.code) ? "err" : "warn"}>⚠️ {x.message}</li>)}
                        {r.hints.map((h, i) => <li key={`h${i}`} className="hint">✏️ {h}</li>)}
                      </ul>
                    )}
                  </div>
                  {!r.result?.ok && (
                    <button type="button" className="bulk-del" aria-label="이 줄 지우기" disabled={busy} onClick={() => setRows((p) => p.filter((x) => x.key !== r.key))}>×</button>
                  )}
                </div>
              );
            })}
          </div>
          <div className="bulk-actions bulk-submit">
            <div className="cert-pick" role="radiogroup" aria-label="확정도">
              {([["confirmed", "📌 확정"], ["tentative", "❔ 미정"]] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={certainty === k} className={`chip chip-btn${certainty === k ? " sel" : ""}`} onClick={() => setCertainty(k)}>{l}</button>
              ))}
            </div>
            <span className="bulk-muted">{progress || (certainty === "tentative" ? "미정으로 올리면 알림이 가지 않아요." : `${counts.ready}건 등록 준비`)}</span>
            <button type="button" className="btn btn-primary" disabled={busy || checking || counts.ready === 0} onClick={register}>
              {busy ? "등록 중…" : `${counts.ready}건 등록`}
            </button>
          </div>
          {counts.done > 0 && !busy && <p className="bulk-muted" style={{ marginTop: 8 }}><Link href="/calendar">달력에서 확인하기 ›</Link></p>}
        </section>
      )}
    </div>
  );
}
