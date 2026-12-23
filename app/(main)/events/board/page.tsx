import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import type { SessionUser } from "@/lib/permissions";
import EventBoard from "@/components/events/EventBoard";

export const dynamic = "force-dynamic";

// 행사 한눈에 보기 — 모든 행사를 큰 판에 펼쳐 놓고 끌어서 옮기고 확대·축소해서 본다 (보기 전용). ?focus=행사id 면 그 행사로 확대
export default async function EventBoardPage({ searchParams }: { searchParams: { focus?: string } }) {
  const session = await getServerSession(authOptions);
  const user = session!.user as SessionUser; // (main) 레이아웃에서 인증 보장
  return <EventBoard meId={user.id} myTeam={user.teamId ? String(user.teamId) : ""} focus={searchParams.focus ?? ""} />;
}
