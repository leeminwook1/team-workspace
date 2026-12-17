import { getServerSession } from "next-auth";
import { connectDB } from "@/lib/mongodb";
import { Team } from "@/models/Team";
import { Category } from "@/models/Category";
import { authOptions } from "@/lib/auth";
import { canViewAllTeams, type SessionUser } from "@/lib/permissions";
import { ownOrSharedFilter } from "@/lib/scope";
import { featuresFor, hideTest, getDepts } from "@/lib/dept";
import { normalizeSteps, isShootCategory } from "@/lib/pipeline";
import { LazyCalendarView as CalendarView } from "@/components/LazyLoad";

export const dynamic = "force-dynamic";

export default async function CalendarPage() {
  const session = await getServerSession(authOptions);
  const user = session!.user as SessionUser; // (main) 레이아웃에서 인증 보장

  await connectDB();
  const [all, cats] = await Promise.all([
    Team.find({ isActive: true }).sort({ order: 1, createdAt: 1 }).lean(),
    Category.find({ isActive: true, ...ownOrSharedFilter(user, "teamId") }).sort({ createdAt: 1 }).lean(),
  ]);
  const features = await featuresFor(user);
  const partnersById = new Map((await getDepts()).map((d) => [d.id, d.partners]));

  // 조회 권한: 부장단·관리자 → 전체 과 / 그 외 → 소속 과만
  const visible = canViewAllTeams(user)
    ? hideTest(all.map((t: any) => ({ ...t, id: String(t._id) })), user)
    : all.filter((t: any) => user.teamId && String(t._id) === user.teamId);

  return (
    <CalendarView
      teams={visible.map((t: any) => ({
        id: String(t._id),
        name: t.name,
        slug: t.slug,
        color: t.color,
        pipeline: !!t.features?.pipeline, // 촬영 진행 기능을 쓰는 과
        steps: normalizeSteps(t.pipelineSteps, t.name), // 그 과 촬영 진행 단계 (영상과: 편집)
      }))}
      categories={cats.map((c: any) => ({ id: String(c._id), name: c.name, color: c.color, teamId: c.teamId ? String(c.teamId) : null, isShoot: isShootCategory(c.name, c.isShoot) }))}
      // 협력 과(실제 과끼리 모두) — 일정 등록의 같이 하는 과(공동 일정)·담당자·장비 대여 요청에 쓴다 (lib/dept.ts getDepts)
      depts={all.map((t: any) => ({
        id: String(t._id), name: t.name, color: t.color,
        partners: partnersById.get(String(t._id)) ?? [],
      }))}
      pipelineEnabled={features.pipeline}
    />
  );
}
