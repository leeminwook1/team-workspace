import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { ROLE_LABEL, type Role, type SessionUser } from "@/lib/permissions";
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
      }}
      isLeader={me.role === "leader" || me.role === "vice_leader"}
      hasContests={features.contests}
    />
  );
}
