"use client";
import "./refs.css";

import { useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { LoadError } from "@/components/LoadError";
import { photoUrl } from "@/lib/imageResize";
import { SKILLS, type Growth, type SkillId, type Trend } from "@/lib/growth";
import { useMeasured } from "./useMeasured";

// 성장 기록 — 최근 과제와 그 앞 과제를 견주어 무엇이 좋아졌는지 말로 보여준다. 점수·순위는 없다.
type Item = { id: string; assignmentId: string; title: string; at: string; feedback: string; together: boolean; photos: { pathname: string; best: boolean }[]; counts: { id: SkillId; ok: number; n: number }[] };
type Data = { growth: Growth; items: Item[]; photos: number; left: number };
export type GrowthTeam = { id: string; name: string; people: { id: string; name: string }[] };
const WORD: Record<Trend, string> = { up: "좋아졌어요", steady: "꾸준히 좋아요", same: "비슷해요", down: "이번엔 줄었어요", few: "더 모이면 알려드려요" };
const skill = (id: SkillId) => SKILLS.find((s) => s.id === id)!;
const month = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long" });
const day = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric" });

export default function GrowthBoard({ meId, teams }: { meId: string; teams: GrowthTeam[] /* 과원 기록을 볼 수 있는 과 (과장·관리자) */ }) {
  const [team, setTeam] = useState(teams[0]?.id ?? "");
  const [who, setWho] = useState(teams.length ? "team" : meId);
  const cur = teams.find((t) => t.id === team);
  const { data, err, busy, load } = useMeasured<Data>(`/api/assignments/growth?who=${who}${team ? `&team=${team}` : ""}`);
  const name = who === "team" ? `${cur?.name ?? "우리 과"} 전체` : who === meId ? "" : `${cur?.people.find((p) => p.id === who)?.name ?? ""} 님`;
  const g = data?.growth;
  const months = Array.from(new Set((data?.items ?? []).map((x) => month(x.at))));

  return (
    <div className="asg gr">
      <Link href="/assignments" className="ev-back"><Icon name="chevronL" size={14} /> 과제</Link>
      <div className="page-head">
        <div>
          <h1 className="page-title">성장 기록</h1>
          <p className="page-sub">{teams.length ? "과원이 낸 과제 사진이 지난 과제보다 어떻게 달라졌는지 보여줘요. 본인·과장·관리자만 볼 수 있어요." : "내가 낸 과제 사진이 지난 과제보다 어떻게 달라졌는지 보여줘요. 나와 과장·관리자만 볼 수 있어요."}</p>
        </div>
      </div>
      {teams.length > 0 && (
        <div className="rf-find">
          {teams.length > 1 && <select value={team} aria-label="과" onChange={(e) => { setTeam(e.target.value); setWho("team"); }}>{teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
          <select value={who} aria-label="누구의 기록" onChange={(e) => setWho(e.target.value)}>
            <option value="team">과 전체 (이름 없이)</option>
            {cur?.people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === meId ? " (나)" : ""}</option>)}
          </select>
        </div>
      )}

      {err ? <LoadError onRetry={load} /> : !data || !g ? <p className="muted-note">불러오는 중…</p> : (
        <>
          {busy && data.left > 0 && <p className="rf-wait" role="status">사진을 살펴보는 중이에요. {data.left}장 남았어요.</p>}
          {!data.photos ? (
            !(busy && data.left > 0) && <p className="muted-note">{who === meId ? "아직 기록이 없어요. 과제에 사진을 내면 여기에 쌓여요." : "최근 1년 동안 낸 과제 사진이 없어요."}</p>
          ) : (
            <>
              <section className="card gr-sum">
                <h2>{name ? `${name} ` : ""}최근 과제 {g.nowGroups}번</h2>
                <p className="rf-hint">{g.beforeGroups ? `그 앞의 과제 ${g.beforeGroups}번과 견줬어요.` : "과제를 한 번 더 내면 얼마나 달라졌는지 견줘 드려요."}</p>
                <ul>
                  {g.skills.filter((s) => s.now.n > 0).map((s) => (
                    <li key={s.id}>
                      <div className="gr-line"><b>{skill(s.id).name}</b>{g.beforeGroups > 0 && <em className={`gr-${s.trend}`}>{WORD[s.trend]}</em>}</div>
                      <p>{skill(s.id).good}</p>
                      <Row label="최근" c={s.now} on />
                      {s.before.n > 0 && <Row label="그 앞" c={s.before} />}
                    </li>
                  ))}
                </ul>
              </section>
              {g.next && (
                <section className="card gr-next">
                  <h2>{who === "team" ? "과에서 가장 많이 나온 점" : "다음 과제에서 해볼 것"}</h2>
                  <p><b>{skill(g.next.id).name}</b> {g.next.text}</p>
                  <small>최근 사진 중 {g.next.n}장에서 보였어요. 일부러 한 표현이라면 그대로 두세요.</small>
                </section>
              )}
            </>
          )}
          {months.map((m) => (
            <section key={m} className="gr-month">
              <h2>{m}</h2>
              {data.items.filter((x) => month(x.at) === m).map((x) => (
                <Link key={x.id} href={`/assignments/${x.assignmentId}`} className="card gr-item">
                  <div className="gr-line"><b>{x.title}</b><span>{day(x.at)}{x.together ? " · 같이 낸 과제" : ""}</span></div>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <div className="gr-pics">{x.photos.slice(0, 6).map((p, i) => <span key={p.pathname}><img src={photoUrl(p.pathname, "thumb")} alt="" loading="lazy" />{p.best && <i aria-label="베스트 컷">★</i>}{i === 5 && x.photos.length > 6 && <em>+{x.photos.length - 6}</em>}</span>)}</div>
                  {x.counts.some((c) => c.n > 0) && <p className="gr-counts">{x.counts.filter((c) => c.n > 0).map((c) => <span key={c.id}>{skill(c.id).name} <b>{c.ok}</b>/{c.n}장</span>)}</p>}
                  {x.feedback && <p className="gr-fb"><b>과장 피드백</b>{x.feedback}</p>}
                </Link>
              ))}
            </section>
          ))}
          {data.photos > 0 && <p className="gr-foot">지금 과제에 있는 사진을 재서 만든 참고 자료예요. 보정해서 낸 사진은 보정한 모습으로 재요. 레퍼런스가 있는 과제는 그 레퍼런스와 얼마나 가까운지로 봐요. 같이 낸 과제는 함께한 모두의 기록에 들어가요.</p>}
        </>
      )}
    </div>
  );
}

function Row({ label, c, on }: { label: string; c: { ok: number; n: number }; on?: boolean }) {
  return (
    <div className={`gr-row${on ? " on" : ""}`}>
      <span>{label}</span>
      <div className="pg-track" aria-hidden><div style={{ width: `${(c.ok / c.n) * 100}%` }} /></div>
      <span>{c.n}장 중 {c.ok}장</span>
    </div>
  );
}
