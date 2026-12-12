import BoardPartnerSettings from "@/components/BoardPartnerSettings";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { ROLE_LABEL, isDeptHead, BOARD_ROLES, type Role, type SessionUser } from "@/lib/permissions";
import AccountSettings from "@/components/AccountSettings";
import { featuresFor, getDepts, BOARD_TEAM_NAME } from "@/lib/dept";
import MenuSettings from "@/components/MenuSettings";
import DeptWorkSettings from "@/components/DeptWorkSettings";
import { deptNavChoices, hiddenNavOf } from "@/lib/navAccess";
import { NAV_GROUP_LABEL } from "@/lib/nav";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  await connectDB();
  const me: any = await User.findById(session.user.id).populate("teamId", "name").lean();
  if (!me) redirect("/login");
  const features = await featuresFor(session.user as SessionUser);
  // 우리 과 메뉴 — 과장·부과장만 (과 사람 모두에게 적용)
  const su = session.user as SessionUser;
  const teamId = isDeptHead(su.role) && me.teamId?._id ? String(me.teamId._id) : null;
  const [navDefs, hiddenNav] = teamId ? await Promise.all([deptNavChoices(teamId), hiddenNavOf(su)]) : [[], []];
  // 우리 과 협업 — 협력 과·촬영 진행 단계 (과장·부과장)
  const allDepts = teamId ? await getDepts() : [];
  const myDept = allDepts.find((d) => d.id === teamId) ?? null;
  // 과 협력 관계 — 부장단 (어느 과끼리든 묶기). 부장단·테스트과는 빼고 실제 과만
  const boardDepts = BOARD_ROLES.includes(su.role)
    ? (await getDepts()).filter((d) => d.name !== BOARD_TEAM_NAME && !d.isTest)
        .map((d) => ({ id: d.id, name: d.name, color: d.color, partners: d.partners }))
    : null;
  const menuItems = navDefs.map((d) => ({ href: d.href, label: d.label, icon: d.icon, desc: d.desc, group: NAV_GROUP_LABEL[d.group], fixed: !!d.fixed }));

  return (
    <AccountSettings
      initialName={me.name}
      email={me.email}
      roleLabel={ROLE_LABEL[(me.role ?? "member") as Role] ?? "과원"}
      teamName={me.teamId?.name ?? null}
      initialTelegramChatId={me.telegramChatId ?? ""}
      initialIcalToken={me.icalToken ?? ""}
      initialNotifyPrefs={{
        assign: me.notifyPrefs?.assign !== false,
        due: me.notifyPrefs?.due !== false,
        late: me.notifyPrefs?.late !== false,
        directive: me.notifyPrefs?.directive !== false,
        equip: me.notifyPrefs?.equip !== false,
        weekly: me.notifyPrefs?.weekly !== false,
        contest: me.notifyPrefs?.contest !== false,
        plan: me.notifyPrefs?.plan !== false,
      }}
      isLeader={me.role === "leader" || me.role === "vice_leader"}
      hasContests={features.contests}
      hasPipeline={features.pipeline}
      menuSection={teamId ? (
        <>
          {myDept && (
            <DeptWorkSettings
              teamId={teamId} teamName={myDept.name}
              others={allDepts.filter((d) => d.id !== teamId).map((d) => ({ id: d.id, name: d.name, color: d.color }))}
              initialPartners={myDept.partners} hasPipeline={myDept.features.pipeline} initialSteps={myDept.pipelineSteps}
            />
          )}
          <MenuSettings teamId={teamId} teamName={me.teamId?.name ?? "우리 과"} items={menuItems} initialHidden={hiddenNav} />
        </>
      ) : boardDepts ? <BoardPartnerSettings depts={boardDepts} /> : null}
    />
  );
}
