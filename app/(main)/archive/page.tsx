import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { Task } from "@/models/Task";
import "@/models/User";
import { type SessionUser } from "@/lib/permissions";
import { teamFilter } from "@/lib/scope";
import ArchiveGallery, { type ArchiveShoot } from "@/components/calendar/ArchiveGallery";

export const dynamic = "force-dynamic";

// 촬영 아카이브 — 일정마다 올린 대표컷을 촬영별로 모아 보기 (최근 순)
export default async function ArchivePage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;

  const scope = teamFilter(user);
  if (!scope) redirect("/home"); // 소속 과 없음
  await connectDB();
  const rows: any[] = await Task.find({ ...scope, "highlights.0": { $exists: true } })
    .select("title startDate location assignees highlights teamIds")
    .populate("assignees", "name")
    .sort({ startDate: -1 })
    .limit(300)
    .lean();

  const shoots: ArchiveShoot[] = rows.map((t) => ({
    id: String(t._id),
    title: t.title,
    date: new Date(t.startDate).toISOString(),
    location: t.location ?? "",
    people: (t.assignees ?? []).map((a: any) => a.name).filter(Boolean),
    photos: (t.highlights ?? []).map((h: any) => ({ pathname: h.pathname, caption: h.caption ?? "" })),
  }));

  return <ArchiveGallery shoots={shoots} />;
}
