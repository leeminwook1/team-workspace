import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Contest } from "@/models/Contest";
import { Exhibition } from "@/models/Exhibition";
import { ContestSwitch } from "@/components/contests/ContestSwitch";
import { featuresFor } from "@/lib/dept";
import type { SessionUser } from "@/lib/permissions";
import { votersOf } from "@/lib/voters";
import ContestBoard, { type ContestItem } from "@/components/contests/ContestBoard";

export const dynamic = "force-dynamic";

// 사진 공모전 — 공모전 기능을 켠 과 (기본: 사진과)
export default async function ContestsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  if (!(await featuresFor(user)).contests) redirect("/home");

  await connectDB();
  const now = Date.now();
  // 접수 중·예정 + 마감 30일 이내 (지난 공모전 보기)
  const rows: any[] = await Contest.find({ $or: [{ endDate: null }, { endDate: { $gte: new Date(now - 30 * 86_400_000) } }] })
    .sort({ endDate: 1 })
    .lean();
  const lastSync: any = await Contest.findOne().sort({ firstSeenAt: -1 }).select("firstSeenAt").lean();
  const exCount = await Exhibition.countDocuments({ $or: [{ endDate: null }, { endDate: { $gte: new Date(now) } }] });
  const openCount = items0(rows, now);

  const voters = await votersOf(rows);
  const items: ContestItem[] = rows.map((c, i) => ({
    id: String(c._id),
    title: c.title,
    host: c.host ?? "",
    target: c.target ?? "",
    region: c.region ?? "",
    seoul: !!c.seoul,
    start: c.startDate ? new Date(c.startDate).toISOString() : null,
    end: c.endDate ? new Date(c.endDate).toISOString() : null,
    prize: c.prize ?? "",
    summary: c.summary ?? "",
    image: c.image ?? "",
    homepage: c.homepage ?? "",
    sources: (c.sources ?? []).map((s: any) => ({ site: s.site, url: s.url })),
    firstSeenAt: new Date(c.firstSeenAt).toISOString(),
    voters: voters[i],
    starred: voters[i].some((v) => v.id === user.id),
  }));

  return (
    <ContestBoard
      switcher={<ContestSwitch current="contests" contests={openCount} exhibitions={exCount} />}
      items={items}
      canSync={["admin", "leader", "vice_leader"].includes(user.role)}
      lastFound={lastSync?.firstSeenAt ? new Date(lastSync.firstSeenAt).toISOString() : null}
    />
  );
}

/** 접수 중·예정 공모전 수 (마감 전) */
function items0(rows: any[], now: number) {
  return rows.filter((c) => !c.endDate || new Date(c.endDate).getTime() >= now).length;
}
