import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canSeeBirthdays, type SessionUser } from "@/lib/permissions";
import PeopleManager from "@/components/birthdays/PeopleManager";

export const dynamic = "force-dynamic";

export default async function AdminPeoplePage() {
  const session = await getServerSession(authOptions);
  if (!session || !canSeeBirthdays(session.user as SessionUser)) redirect("/home?denied=1");
  return <PeopleManager />;
}
