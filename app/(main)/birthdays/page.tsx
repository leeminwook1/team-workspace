import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canSeeBirthdays, type SessionUser } from "@/lib/permissions";
import BirthdayBoard from "@/components/birthdays/BirthdayBoard";

export const dynamic = "force-dynamic";

// 생일관리 — 부장단(모든 과)·과장(우리 과)·관리자만. ?who= 이면 그 사람을 열어 둔 채로
export default async function BirthdaysPage({ searchParams }: { searchParams: { who?: string } }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  if (!canSeeBirthdays(session.user as SessionUser)) redirect("/home?denied=1");
  return <BirthdayBoard key={searchParams.who ?? ""} initialWho={searchParams.who ?? ""} />;
}
