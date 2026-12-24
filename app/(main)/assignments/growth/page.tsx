import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { canSeeTeamGrowth, type SessionUser } from "@/lib/permissions";
import { featuresFor, isOrgUser, visibleDepts } from "@/lib/dept";
import GrowthBoard from "@/components/assignments/GrowthBoard";

export const dynamic = "force-dynamic";

// 성장 기록 — 과원은 자기 것, 과장은 자기 과, 관리자는 전체. 과제를 내지 않는 부장단에게는 없는 화면
export default async function GrowthPage() {
  const user = (await getServerSession(authOptions))!.user as SessionUser;
  if (!(await featuresFor(user)).assignments || (isOrgUser(user) && user.role !== "admin")) redirect("/home?denied=1");
  const depts = (await visibleDepts(user)).filter((d) => d.features.assignments && canSeeTeamGrowth(user, d.id));
  await connectDB();
  const people: any[] = depts.length
    ? await User.find({ status: "active", teamId: { $in: depts.map((d) => d.id) }, role: { $in: ["leader", "vice_leader", "member"] } }).select("name teamId").sort({ name: 1 }).lean()
    : [];
  return <GrowthBoard meId={user.id} teams={depts.map((d) => ({ id: d.id, name: d.name, people: people.filter((p) => String(p.teamId) === d.id).map((p) => ({ id: String(p._id), name: p.name })) }))} />;
}
