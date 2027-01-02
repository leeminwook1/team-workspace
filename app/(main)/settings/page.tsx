import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import Link from "next/link";
import { ROLE_LABEL, canManageDept, type Role, type SessionUser } from "@/lib/permissions";
import AccountSettings from "@/components/AccountSettings";
import { featuresFor } from "@/lib/dept";
import { availableNav, canHideOwnMenu, hiddenNavOf } from "@/lib/navAccess";
import { NAV_GROUP_LABEL } from "@/lib/nav";
import { failOf } from "@/lib/tgHealth";
import MenuSettings from "@/components/MenuSettings";
import { MyBirthday } from "@/components/birthdays/BirthFields";
import { MemberProfile } from "@/models/MemberProfile";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  await connectDB();
  const me: any = await User.findById(session.user.id).populate("teamId", "name").lean();
  if (!me) redirect("/login");
  const bp: any = me.role === "admin" ? null : await MemberProfile.findOne({ userId: me._id }).select("month day year lunar quiet").lean(); // 본인에게는 생일만
  const features = await featuresFor(session.user as SessionUser);
  // 우리 과 설정(촬영 진행 단계·메뉴)은 관리자 → 우리 과로 옮겼다 — 과장에게는 바로 가는 카드만
  const su = session.user as SessionUser;
  const deptHead = canManageDept(su);
  // 내 메뉴 — 부장단·과장·부과장이 각자 숨기기 (과에서 숨긴 것은 잠긴 채로)
  const ownMenu = canHideOwnMenu(su);
  const [navDefs, deptHidden] = ownMenu ? await Promise.all([availableNav(su), hiddenNavOf(su)]) : [[], []];
  const menuItems = navDefs.map((d) => ({ href: d.href, label: d.label, icon: d.icon, desc: d.desc, group: NAV_GROUP_LABEL[d.group], fixed: !!d.fixed }));
  return (
    <AccountSettings
      initialName={me.name}
      email={me.email}
      roleLabel={ROLE_LABEL[(me.role ?? "member") as Role] ?? "과원"}
      teamName={me.teamId?.name ?? null}
      initialTelegramChatId={me.telegramChatId ?? ""}
      tgFail={failOf(me)?.kind}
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
        birthday: me.notifyPrefs?.birthday !== false,
        equipTeam: me.notifyPrefs?.equipTeam !== false,
      }}
      isLeader={me.role === "leader" || me.role === "vice_leader"}
      hasContests={features.contests}
      hasPipeline={features.pipeline}
      seesBirthdays={me.role === "leader" || ["manager", "secretary", "deputy"].includes(me.role)}
      menuSection={(<>
        {me.role !== "admin" && <MyBirthday initial={bp?.month && bp?.day ? { month: bp.month, day: bp.day, year: bp.year ?? null, lunar: !!bp.lunar } : null} initialQuiet={!!bp?.quiet} />}
        {ownMenu && <MenuSettings mine items={menuItems} initialHidden={me.myHiddenNav ?? []} locked={deptHidden} />}
        {deptHead && (
          <Link href="/admin/dept" className="card settings-card settings-moved">
            <b>⚙️ 우리 과 설정은 관리자 → 우리 과에 있어요</b>
            <span>과 사람 모두의 메뉴(우리 과 메뉴)·촬영 진행 단계·분류·장비를 한 곳에서 바꿔요 →</span>
          </Link>
        )}
      </>)}
    />
  );
}
