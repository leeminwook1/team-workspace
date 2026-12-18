// 통계 차트 — 단일 색(--primary) 막대만 쓴다 (계열 1개라 범례 없음, 제목이 계열을 말해줌).
// 막대 끝 4px 라운드·기준선 고정, 값은 hover/포커스 툴팁 + 최댓값만 직접 표기.

export function MonthlyBars({ data, unit }: { data: { label: string; value: number }[]; unit: string }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  const peak = data.reduce((a, b) => (b.value > a.value ? b : a), data[0]);
  return (
    <>
      <div className="vb" role="img" aria-label={data.map((d) => `${d.label} ${d.value}${unit}`).join(", ")}>
        {data.map((d) => (
          <div className="vb-col" key={d.label} tabIndex={0}>
            <div className="vb-plot">
              {d === peak && d.value > 0 && <span className="vb-peak">{d.value}</span>}
              <span className="vb-bar" style={{ height: `${(d.value / max) * 100}%` }} />
              <span className="vb-tip">{d.label} · <b>{d.value}{unit}</b></span>
            </div>
            <span className="vb-label">{d.label}</span>
          </div>
        ))}
      </div>
      <details className="st-table">
        <summary>표로 보기</summary>
        <table className="table">
          <tbody>{data.map((d) => <tr key={d.label}><td>{d.label}</td><td style={{ textAlign: "right" }}>{d.value}{unit}</td></tr>)}</tbody>
        </table>
      </details>
    </>
  );
}

export function HBars({ rows, unit, empty, max: fixedMax }: {
  rows: { label: string; value: number; sub?: string; note?: string }[]; unit: string; empty: string; max?: number;
}) {
  if (rows.length === 0) return <p className="muted-note" style={{ padding: "8px 2px" }}>{empty}</p>;
  const max = fixedMax ?? Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="st-bars">
      {rows.map((r, i) => (
        <div className="st-bar-row" key={i} title={`${r.label} — ${r.value}${unit}${r.note ? ` · ${r.note}` : ""}`}>
          <div className="st-bar-head">
            <span className="st-bar-label">
              {r.label}
              {r.sub && <span className="st-bar-sub">{r.sub}</span>}
            </span>
            <span className="st-bar-val">{r.value}<small>{unit}</small>{r.note && <em className="st-bar-note">{r.note}</em>}</span>
          </div>
          <div className="st-bar-track"><span style={{ width: `${Math.min(100, (r.value / max) * 100)}%`, background: "var(--primary)" }} /></div>
        </div>
      ))}
    </div>
  );
}

/* ── 사람별 부담 균형 표 — 횟수(막대)·시간·주말·야간·마지막/다음 (noun = 일정·촬영) ── */
type LoadRow = { id: string; name: string; count: number; hours: number; weekend: number; night: number; lastAt: Date | string | null; nextAt: Date | string | null };
const KST_MS = 9 * 3600_000;
const kstDayNum = (d: Date | string) => Math.floor((new Date(d).getTime() + KST_MS) / 86_400_000);
const mdOf = (d: Date | string) => { const k = new Date(new Date(d).getTime() + KST_MS); return `${k.getUTCMonth() + 1}/${k.getUTCDate()}`; };

export function LoadTable({ rows, avg, idleDays = 21, noun = "촬영" }: { rows: LoadRow[]; avg: number; idleDays?: number; noun?: string }) {
  if (rows.length === 0) return <p className="muted-note" style={{ padding: "8px 2px" }}>과원이 없어요.</p>;
  const max = Math.max(...rows.map((r) => r.count), 1);
  const today = kstDayNum(new Date());
  return (
    <div className="st-load-wrap">
      <table className="st-load">
        <thead>
          <tr>
            <th>이름</th><th className="st-load-bar-h">{noun}</th><th>시간</th><th>주말</th><th>야간</th><th>마지막 {noun}</th><th>다음 {noun}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const ago = r.lastAt ? today - kstDayNum(r.lastAt) : null;
            const idle = ago === null || ago >= idleDays;
            const heavy = avg > 0 && r.count >= avg * 1.5 && r.count >= 3;
            return (
              <tr key={r.id}>
                <td className="st-load-name">
                  {r.name}
                  {heavy && <span className="st-load-tag hot">많음</span>}
                </td>
                <td>
                  <div className="st-load-bar-c">
                    <div className="st-load-bar"><span style={{ width: `${(r.count / max) * 100}%` }} /></div>
                    <b>{r.count}</b><small>회</small>
                  </div>
                </td>
                <td>{r.hours}<small>h</small></td>
                <td className={r.weekend ? "" : "st-load-zero"}>{r.weekend}</td>
                <td className={r.night ? "" : "st-load-zero"}>{r.night}</td>
                <td>
                  {ago === null ? <span className="st-load-tag idle">180일 넘게 없음</span>
                    : ago === 0 ? "오늘"
                    : <>{ago}일 전{idle && <span className="st-load-tag idle">{Math.floor(ago / 7)}주째 없음</span>}</>}
                </td>
                <td>{r.nextAt ? `${mdOf(r.nextAt)} (D-${kstDayNum(r.nextAt) - today})` : <span className="st-load-zero">없음</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/* ── 사람별 TODO·참석 확인 표 — 밀린 TODO·안 한 답이 많은 사람이 위로 ── */
type WorkRow = { id: string; name: string; todo: number; todoDone: number; todoLate: number; rsvp: number; rsvpAnswered: number; rsvpYes: number };
const pctText = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

export function WorkTable({ rows }: { rows: WorkRow[] }) {
  if (rows.length === 0) return <p className="muted-note" style={{ padding: "8px 2px" }}>과원이 없어요.</p>;
  return (
    <div className="st-load-wrap">
      <table className="st-load">
        <thead>
          <tr>
            <th>이름</th><th>받은 TODO</th><th>완료</th><th>마감 지남</th><th>참석 확인</th><th>답함</th><th>참석</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const missed = r.rsvp - r.rsvpAnswered;
            return (
              <tr key={r.id}>
                <td className="st-load-name">
                  {r.name}
                  {r.todoLate >= 2 && <span className="st-load-tag hot">TODO 밀림</span>}
                  {r.rsvp >= 3 && missed / r.rsvp >= 0.5 && <span className="st-load-tag idle">답 자주 안 함</span>}
                </td>
                <td className={r.todo ? "" : "st-load-zero"}>{r.todo}</td>
                <td className={r.todo ? "" : "st-load-zero"}>{r.todo ? <>{r.todoDone} <small>({pctText(r.todoDone, r.todo)})</small></> : "—"}</td>
                <td className={r.todoLate ? "" : "st-load-zero"}>{r.todoLate}</td>
                <td className={r.rsvp ? "" : "st-load-zero"}>{r.rsvp}</td>
                <td className={r.rsvp ? "" : "st-load-zero"}>{r.rsvp ? <>{r.rsvpAnswered} <small>({pctText(r.rsvpAnswered, r.rsvp)})</small></> : "—"}</td>
                <td className={r.rsvpYes ? "" : "st-load-zero"}>{r.rsvpYes}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
