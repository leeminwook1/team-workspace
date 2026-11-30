import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Contest } from "@/models/Contest";
import { Exhibition } from "@/models/Exhibition";
import { featuresFor } from "@/lib/dept";
import type { SessionUser } from "@/lib/permissions";
import { votersOf } from "@/lib/voters";
import ExhibitionBoard, { type ExhibitionItem } from "@/components/contests/ExhibitionBoard";
import { ContestSwitch } from "@/components/contests/ContestSwitch";

export const dynamic = "force-dynamic";

// 서울 사진 전시 — 공모전 기능을 켠 과 (서울시 문화행사 정보에서 매일 아침 모음)
export default async function ExhibitionsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  if (!(await featuresFor(user)).contests) redirect("/home");

  await connectDB();
  const now = new Date();
  const live = { $or: [{ endDate: null }, { endDate: { $gte: now } }] };
  const [rows, contestCount]: [any[], number] = await Promise.all([
    Exhibition.find(live).sort({ endDate: 1 }).lean(),
    Contest.countDocuments(live),
  ]);

  const voters = await votersOf(rows);
  const items: ExhibitionItem[] = rows.map((e, i) => ({
    id: String(e._id),
    title: e.title,
    subtitle: e.subtitle ?? "",
    venue: e.venue ?? "",
    address: e.address ?? "",
    gu: e.gu ?? "",
    start: e.startDate ? new Date(e.startDate).toISOString() : null,
    end: e.endDate ? new Date(e.endDate).toISOString() : null,
    fee: e.fee ?? "",
    free: e.free ?? null,
    hours: e.hours ?? "",
    summary: e.summary ?? "",
    image: e.image ?? "",
    homepage: e.homepage ?? "",
    sources: (e.sources ?? []).map((s: any) => ({ site: s.site, url: s.url })),
    firstSeenAt: new Date(e.firstSeenAt).toISOString(),
    voters: voters[i],
    starred: voters[i].some((v) => v.id === user.id),
  }));

  return (
    <ExhibitionBoard
      items={items}
      switcher={<ContestSwitch current="exhibitions" contests={contestCount} exhibitions={items.length} />}
    />
  );
}
