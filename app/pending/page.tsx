import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import LogoutButton from "@/components/LogoutButton";
import { Icon } from "@/components/icons";

export const dynamic = "force-dynamic";

// 설계 5.3 — pending 사용자는 이 화면만 접근 가능
export default async function PendingPage() {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  if (session.user.status === "active") redirect("/calendar");
  // 삭제된 계정·비밀번호가 바뀐 예전 로그인
  if (session.user.status === "disabled") {
    return (
      <div className="auth-wrap">
        <div className="card auth-card" style={{ textAlign: "center" }}>
          <h1>다시 로그인해 주세요</h1>
          <p className="sub">
            비밀번호가 바뀌었거나 이용이 중지된 계정이라 로그인이 끝났어요.<br />다시 로그인해 보고, 안 되면 관리자에게 문의해 주세요.
          </p>
          <LogoutButton />
        </div>
      </div>
    );
  }

  return (
    <div className="auth-wrap">
      <div className="card auth-card" style={{ textAlign: "center" }}>
        <div className="icon-badge wait"><Icon name="clock" size={30} strokeWidth={1.9} /></div>
        <h1>승인 대기 중</h1>
        <p className="sub">
          {session.user.name}님, 가입 신청이 접수되었습니다.
          <br />
          소속 과의 과장 또는 관리자가 확인해 승인하면 이용할 수 있어요.
          <br />
          <span style={{ fontSize: 13, color: "var(--ink-faint)" }}>
            (승인 후 이 페이지를 새로고침하면 자동으로 이동합니다)
          </span>
        </p>
        <LogoutButton />
      </div>
    </div>
  );
}
