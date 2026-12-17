import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import Link from "next/link";
import { ROLE_LABEL, canManageDept, type Role, type SessionUser } from "@/lib/permissions";
import AccountSettings from "@/components/AccountSettings";
import { featuresFor } from "@/lib/dept";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  await connectDB();
  const me: any = await User.findById(session.user.id).populate("teamId", "name").lean();
  if (!me) redirect("/login");
  const features = await featuresFor(session.user as SessionUser);
  // 우리 과 설정(촬영 진행 단계·메뉴)은 관리자 → 우리 과로 옮겼다 — 과장에게는 바로 가는 카드만
  const su = session.user as SessionUser;
  const deptHead = canManageDept(su);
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
      menuSection={deptHead ? (
        <Link href="/admin/dept" className="card settings-card settings-moved">
          <b>⚙️ 우리 과 설정은 관리자 → 우리 과로 옮겼어요</b>
          <span>촬영 진행 단계·우리 과 메뉴·분류·장비를 한 곳에서 바꿔요 →</span>
        </Link>
      ) : null}
    />
  );
}
