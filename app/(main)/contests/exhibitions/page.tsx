import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Contest } from "@/models/Contest";
import { Exhibition } from "@/models/Exhibition";
import { contestFieldsFor } from "@/lib/dept";
import type { SessionUser } from "@/lib/permissions";
import { votersOf } from "@/lib/voters";
import ExhibitionBoard, { type ExhibitionItem } from "@/components/contests/ExhibitionBoard";
import { ContestSwitch } from "@/components/contests/ContestSwitch";

export const dynamic = "force-dynamic";

// 서울 전시 — 공모전·전시 기능을 켠 과. 과마다 관심 분야의 전시만 보인다
export default async function ExhibitionsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  const fields = await contestFieldsFor(user);
  if (fields.length === 0) redirect("/home");

  await connectDB();
  const now = new Date();
  const live = { fields: { $in: fields }, $or: [{ endDate: null }, { endDate: { $gte: now } }] };
  const [rows, contestCount]: [any[], number] = await Promise.all([
    Exhibition.find(live).sort({ endDate: 1 }).lean(),
    Contest.countDocuments(live),
  ]);

  const voters = await votersOf(rows, user);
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
    starred: (e.stars ?? []).some((s: any) => String(s) === user.id),
    fields: fields.length > 1 ? (e.fields ?? []).filter((f: string) => fields.includes(f as any)) : [],
  }));

  return (
    <ExhibitionBoard
      items={items}
      fields={fields}
      switcher={<ContestSwitch current="exhibitions" contests={contestCount} exhibitions={items.length} />}
    />
  );
}
