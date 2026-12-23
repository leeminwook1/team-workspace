import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { canApproveUsers, canManageTeams, canManageCategories, canOpenResourceAdmin, canManageDept, canSeeBirthdays, type SessionUser } from "@/lib/permissions";
import { canManageTemplates } from "@/lib/docs";
import AdminTabs from "@/components/admin/AdminTabs";
import AutoRefresh from "@/components/AutoRefresh";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const user = session.user as SessionUser;

  const tabs = [
    canApproveUsers(user) && { href: "/admin/pending", label: "가입 승인" },
    canManageDept(user) && { href: "/admin/dept", label: "우리 과" }, // 과에 대한 설정 (과장)
    canSeeBirthdays(user) && { href: "/admin/people", label: "과원 정보" }, // 생일·성격 등 기본정보 — 부장단·과장
    canManageTeams(user) && { href: "/admin/teams", label: "과 관리" },
    canManageCategories(user) && { href: "/admin/categories", label: "분류" }, // 과장·부과장은 자기 과 분류
    canOpenResourceAdmin(user) && { href: "/admin/resources", label: "장비 관리" }, // 과장은 우리 과 장비
    canManageTemplates(user) && { href: "/admin/templates", label: "양식 관리" }, // 회의록·업무 보고 양식 — 부장단·관리자
    canManageTeams(user) && { href: "/admin/users", label: "사용자 관리" },
    canManageTeams(user) && { href: "/admin/telegram", label: "텔레그램" },
    canManageTeams(user) && { href: "/admin/activity", label: "활동 로그" },
    user.role === "admin" && { href: "/admin/usage", label: "사용량" }, // DB·사진 저장 용량 (시스템 관리자)
  ].filter(Boolean) as { href: string; label: string }[];

  if (tabs.length === 0) redirect("/home?denied=1");

  return (
    <div>
      <div style={{ marginBottom: 18 }}>
        <h1 className="page-title" style={{ margin: "0 0 4px" }}>관리자</h1>
        <p className="page-sub">{canManageTeams(user) ? "과·사용자·장비·텔레그램 같은 사이트 설정을 관리해요." : "가입 승인과 우리 과 설정(분류·장비·메뉴)을 여기서 해요."}</p>
      </div>
      <AdminTabs tabs={tabs} />
      <AutoRefresh />
      <div>{children}</div>
    </div>
  );
}
