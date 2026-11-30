import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Contest } from "@/models/Contest";
import { Exhibition } from "@/models/Exhibition";
import { ContestSwitch } from "@/components/contests/ContestSwitch";
import { contestFieldsFor } from "@/lib/dept";
import type { SessionUser } from "@/lib/permissions";
import { votersOf } from "@/lib/voters";
import ContestBoard, { type ContestItem } from "@/components/contests/ContestBoard";

export const dynamic = "force-dynamic";

// 공모전 — 공모전·전시 기능을 켠 과. 과마다 관심 분야(사진·영상·디자인·음악)만 보인다
export default async function ContestsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  const fields = await contestFieldsFor(user);
  if (fields.length === 0) redirect("/home"); // 기능을 쓰지 않는 과

  await connectDB();
  const now = Date.now();
  const mine = { fields: { $in: fields } };
  // 접수 중·예정 + 마감 30일 이내 (지난 공모전 보기)
  const [rows, lastSync, exCount]: [any[], any, number] = await Promise.all([
    Contest.find({ ...mine, $or: [{ endDate: null }, { endDate: { $gte: new Date(now - 30 * 86_400_000) } }] }).sort({ endDate: 1 }).lean(),
    Contest.findOne(mine).sort({ firstSeenAt: -1 }).select("firstSeenAt").lean(),
    Exhibition.countDocuments({ ...mine, $or: [{ endDate: null }, { endDate: { $gte: new Date(now) } }] }),
  ]);
  const openCount = rows.filter((c) => !c.endDate || new Date(c.endDate).getTime() >= now).length;

  const voters = await votersOf(rows, user);
  const items: ContestItem[] = rows.map((c, i) => ({
    id: String(c._id),
    title: c.title,
    host: c.host ?? "",
    target: c.target ?? "",
    region: c.region ?? "",
    seoul: !!c.seoul,
    // 분야 표시·필터 — 관심 분야가 하나뿐이면 필요 없음
    fields: fields.length > 1 ? (c.fields ?? []).filter((f: string) => fields.includes(f as any)) : [],
    start: c.startDate ? new Date(c.startDate).toISOString() : null,
    end: c.endDate ? new Date(c.endDate).toISOString() : null,
    prize: c.prize ?? "",
    summary: c.summary ?? "",
    image: c.image ?? "",
    homepage: c.homepage ?? "",
    sources: (c.sources ?? []).map((s: any) => ({ site: s.site, url: s.url })),
    firstSeenAt: new Date(c.firstSeenAt).toISOString(),
    voters: voters[i],
    starred: (c.stars ?? []).some((s: any) => String(s) === user.id),
  }));

  return (
    <ContestBoard
      switcher={<ContestSwitch current="contests" contests={openCount} exhibitions={exCount} />}
      items={items}
      fields={fields}
      canSync={["admin", "leader", "vice_leader"].includes(user.role)}
      lastFound={lastSync?.firstSeenAt ? new Date(lastSync.firstSeenAt).toISOString() : null}
    />
  );
}
