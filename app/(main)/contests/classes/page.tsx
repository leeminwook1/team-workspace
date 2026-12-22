import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Contest } from "@/models/Contest";
import { Exhibition } from "@/models/Exhibition";
import { Klass } from "@/models/Klass";
import { contestFieldsFor, isOrgUser } from "@/lib/dept";
import { FIELD_KEYS, classFieldsOf } from "@/lib/fields";
import type { SessionUser } from "@/lib/permissions";
import { votersOf } from "@/lib/voters";
import { classPhase } from "@/lib/classes";
import ClassBoard, { type ClassItem } from "@/components/contests/ClassBoard";
import { ContestSwitch } from "@/components/contests/ContestSwitch";

export const dynamic = "force-dynamic";

// 클래스 — 무료·유료 강좌와 체험 (공모전·전시 기능을 켠 과). 모은 클래스를 모두 보여 주고 분야로 거른다
export default async function ClassesPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;
  const fields = await contestFieldsFor(user);
  if (fields.length === 0) redirect("/home?denied=1");

  await connectDB();
  const now = new Date();
  const live = { $or: [{ endDate: null }, { endDate: { $gte: now } }] };
  const [rows, contestCount, exCount]: [any[], number, number] = await Promise.all([
    Klass.find(live).sort({ applyEnd: 1, startDate: 1 }).limit(2000).lean(),
    Contest.countDocuments(live),
    Exhibition.countDocuments(live),
  ]);

  const voters = await votersOf(rows, user);
  const items: ClassItem[] = rows.map((k, i) => ({
    id: String(k._id),
    site: k.site,
    title: k.title,
    category: k.category ?? "",
    fields: Array.from(new Set([...(k.fields ?? []), ...classFieldsOf(k.title, k.category ?? "")])), // 저장된 분야 + 새로 생긴 분야
    lat: k.lat ?? null,
    lng: k.lng ?? null,
    place: k.place ?? "",
    gu: k.gu ?? "",
    target: (k.target ?? "").trim(),
    fee: k.fee ?? "",
    free: k.free ?? null,
    start: k.startDate ? new Date(k.startDate).toISOString() : null,
    end: k.endDate ? new Date(k.endDate).toISOString() : null,
    applyStart: k.applyStart ? new Date(k.applyStart).toISOString() : null,
    applyEnd: k.applyEnd ? new Date(k.applyEnd).toISOString() : null,
    status: k.status ?? "",
    phase: classPhase(k),
    image: k.image ?? "",
    url: k.url ?? "",
    firstSeenAt: new Date(k.firstSeenAt).toISOString(),
    voters: voters[i],
    starred: (k.stars ?? []).some((s: any) => String(s) === user.id),
  }));
  const openCount = items.filter((k) => k.phase !== "closed").length;

  return (
    <ClassBoard
      items={items}
      fields={[...FIELD_KEYS]}
      myFields={isOrgUser(user) || fields.length >= FIELD_KEYS.length ? [] : fields}
      switcher={<ContestSwitch current="classes" contests={contestCount} exhibitions={exCount} classes={openCount} />}
    />
  );
}
