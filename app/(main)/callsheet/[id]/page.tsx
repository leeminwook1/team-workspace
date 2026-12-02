import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect, notFound } from "next/navigation";
import { Types } from "mongoose";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import { Event } from "@/models/Event";
import { Reservation } from "@/models/Reservation";
import "@/models/Resource";
import "@/models/User";
import { canSeeTeams, type SessionUser } from "@/lib/permissions";
import PrintButton from "./PrintButton";

export const dynamic = "force-dynamic";

const KST = 9 * 3600_000;
const k = (d: Date) => new Date(new Date(d).getTime() + KST);
const hm = (d: Date) => { const x = k(d); return `${String(x.getUTCHours()).padStart(2, "0")}:${String(x.getUTCMinutes()).padStart(2, "0")}`; };
const dayLabel = (d: Date) => { const x = k(d); return `${x.getUTCMonth() + 1}월 ${x.getUTCDate()}일 (${"일월화수목금토"[x.getUTCDay()]})`; };
const dayKey = (d: Date) => k(d).toISOString().slice(0, 10);

/** 같은 날·같은 과의 행사 중 이 촬영과 맞는 것 — 제목·장소가 겹치면 그것, 하나뿐이면 그것 */
async function matchEvent(t: any) {
  const s = k(t.startDate);
  const from = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()) - KST);
  const evs: any[] = await Event.find({
    teamIds: { $in: t.teamIds }, eventDate: { $gte: from, $lt: new Date(from.getTime() + 86_400_000) }, deletedAt: null,
  }).populate("positions.userIds", "name").lean();
  if (evs.length === 0) return null;
  const words = (s: string) => s.replace(/[^0-9A-Za-z가-힣\s]/g, " ").split(/\s+/).filter((w) => w.length >= 2);
  const tw = new Set(words(t.title));
  const scored = evs.map((e) => ({ e, score: words(e.title).filter((w) => tw.has(w)).length + (t.location && e.location === t.location ? 2 : 0) }))
    .sort((a, b) => b.score - a.score);
  return scored[0].score > 0 || evs.length === 1 ? scored[0].e : null;
}

// 촬영 콜시트 — 현장에서 휴대폰으로 보는 한 장 (시간·집합·담당·포지션·필수 컷·장비·주의)
export default async function CallSheetPage({ params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  if (!Types.ObjectId.isValid(params.id)) notFound();

  await connectDB();
  const t: any = await Task.findById(params.id).populate("assignees", "name").populate("createdBy", "name").populate("teamIds", "name").lean();
  if (!t || !canSeeTeams(user, (t.teamIds ?? []).map((x: any) => String(x._id ?? x)))) notFound();
  t.teamIds = (t.teamIds ?? []).map((x: any) => x._id ?? x);

  const [ev, resv] = await Promise.all([
    matchEvent(t),
    Reservation.find({ relatedTaskId: t._id, status: { $ne: "cancelled" } }).populate("resourceId", "name").populate("reservedBy", "name").lean() as Promise<any[]>,
  ]);

  const program: any[] = (t.program?.length ? t.program : ev?.program) ?? [];
  const must = program.filter((p) => p.must);
  const brief = ev?.brief ?? {};
  const positions: any[] = (ev?.positions ?? []).filter((p: any) => p.userIds?.length || p.note);
  const byHolder = new Map<string, string[]>();
  for (const r of resv) {
    const who = r.reservedBy?.name ?? "";
    byHolder.set(who, [...(byHolder.get(who) ?? []), r.resourceId?.name ?? "장비"]);
  }
  const sameDay = dayKey(t.startDate) === dayKey(t.endDate);

  return (
    <div className="cs-page">
      <div className="cs-top no-print">
        <Link href={`/calendar?task=${String(t._id)}`} className="btn btn-ghost btn-sm">← 일정</Link>
        <PrintButton />
      </div>

      <header className="cs-head">
        <div className="cs-kicker">📋 촬영 콜시트</div>
        <h1>{t.title}</h1>
        <div className="cs-when">
          {dayLabel(t.startDate)}
          {!t.allDay && <b> {hm(t.startDate)}{sameDay ? `–${hm(t.endDate)}` : ""}</b>}
          {!sameDay && <> ~ {dayLabel(t.endDate)}</>}
        </div>
      </header>

      <section className="cs-grid">
        {(ev?.meetTime || ev?.meetPlace) && (
          <div className="cs-cell hot"><span>집합</span><b>{[ev.meetTime, ev.meetPlace].filter(Boolean).join(" · ")}</b></div>
        )}
        {(t.location || ev?.location) && (
          <div className="cs-cell"><span>장소</span><b>{t.location || ev.location}</b>
            <a className="cs-map" href={`https://map.naver.com/p/search/${encodeURIComponent(t.location || ev.location)}`} target="_blank" rel="noopener noreferrer">지도 ↗</a>
          </div>
        )}
        <div className="cs-cell"><span>담당</span><b>{(t.assignees ?? []).map((a: any) => a.name).join(", ") || "미정"}</b></div>
        {brief.dress && <div className="cs-cell"><span>복장</span><b>{brief.dress}</b></div>}
        {brief.contact && <div className="cs-cell"><span>현장 연락</span><b>{brief.contact}</b></div>}
      </section>

      {brief.caution && <section className="cs-box warn"><h2>⚠ 촬영 주의</h2><p>{brief.caution}</p></section>}

      {positions.length > 0 && (
        <section className="cs-box">
          <h2>📍 포지션</h2>
          <ul className="cs-pos">
            {positions.map((p: any, i: number) => (
              <li key={i}><b>{p.name}</b><span>{(p.userIds ?? []).map((u: any) => u.name).join(", ") || "—"}</span>{p.note && <em>{p.note}</em>}</li>
            ))}
          </ul>
        </section>
      )}

      {must.length > 0 && (
        <section className="cs-box must">
          <h2>⭐ 꼭 찍어야 할 컷 {must.length}</h2>
          <ol className="cs-must">{must.map((p: any, i: number) => <li key={i}><span>{p.time || "—"}</span><b>{p.title}</b>{p.note && <em>{p.note}</em>}</li>)}</ol>
        </section>
      )}

      {program.length > 0 && (
        <section className="cs-box">
          <h2>🕒 식순</h2>
          <ol className="cs-prog">
            {program.map((p: any, i: number) => (
              <li key={i} className={p.must ? "must" : ""}><span>{p.time || "—"}</span><b>{p.title}{p.must && " ⭐"}</b>{p.note && <em>{p.note}</em>}</li>
            ))}
          </ol>
        </section>
      )}

      {byHolder.size > 0 && (
        <section className="cs-box">
          <h2>🎒 장비</h2>
          <ul className="cs-gear">
            {Array.from(byHolder.entries()).map(([who, items]) => <li key={who}><b>{who || "담당 미정"}</b><span>{items.join(", ")}</span></li>)}
          </ul>
        </section>
      )}

      {(brief.delivery || t.description) && (
        <section className="cs-box">
          <h2>📝 메모</h2>
          {brief.delivery && <p><b>납품</b> {brief.delivery}</p>}
          {t.description && <p className="cs-desc">{t.description}</p>}
        </section>
      )}

      <p className="cs-foot">
        {ev ? <>집합·포지션·주의 사항은 행사 관리의 &lsquo;{ev.title}&rsquo;에서 가져왔어요. </> : null}
        등록 {t.createdBy?.name ?? "—"}
      </p>
    </div>
  );
}
