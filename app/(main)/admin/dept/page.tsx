import Link from "next/link";
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { User } from "@/models/User";
import { canManageDept, type SessionUser } from "@/lib/permissions";
import { getDeptById, FEATURE_KEYS, FEATURE_LABEL } from "@/lib/dept";
import { FIELDS } from "@/lib/fields";
import { deptNavChoices, hiddenNavOf } from "@/lib/navAccess";
import { NAV_GROUP_LABEL } from "@/lib/nav";
import MenuSettings from "@/components/MenuSettings";
import DeptWorkSettings from "@/components/DeptWorkSettings";

export const dynamic = "force-dynamic";

// 관리자 → 우리 과 (과장) — 과에 대한 설정을 한 곳에.
//  바꿀 수 있는 것: 촬영 진행 단계, 우리 과 메뉴 / 분류·장비는 옆 탭
//  보기만: 켜진 기능·공모전 분야·텔레그램 단체방 (바꾸려면 시스템 관리자에게)
export default async function AdminDeptPage() {
  const session = await getServerSession(authOptions);
  const user = session?.user as SessionUser | undefined;
  if (!user || !canManageDept(user)) redirect("/admin");
  const dept = await getDeptById(user.teamId);
  if (!dept) redirect("/admin");

  const [navDefs, hiddenNav] = await Promise.all([
    deptNavChoices(dept.id), hiddenNavOf(user),
    // 홈 시작하기의 '우리 과 설정 둘러보기' 체크용
    User.updateOne({ _id: user.id }, { $addToSet: { "guide.seen": "dept-visited" } }).catch(() => null),
  ]);
  const menuItems = navDefs.map((d) => ({ href: d.href, label: d.label, icon: d.icon, desc: d.desc, group: NAV_GROUP_LABEL[d.group], fixed: !!d.fixed }));
  const onFeatures = FEATURE_KEYS.filter((k) => dept.features[k]);

  return (
    <div className="dept-admin">
      <section className="card settings-card menu-settings" data-tip="dept-overview">
        <h2 className="settings-h">우리 과 한눈에 <span className="menu-team">{dept.name}</span></h2>
        <p className="settings-desc">과에 대한 설정은 모두 여기 관리자에서 해요. 아래 항목은 과 사람 모두에게 똑같이 적용돼요.</p>
        <div className="dept-links">
          <Link href="/admin/categories" className="dept-link">
            <b>🏷 일정 분류</b><span>우리 과 일정 분류 만들기 · 📸 촬영 분류 · 🧩 작업 단계</span>
          </Link>
          <Link href="/admin/resources" className="dept-link">
            <b>📦 장비</b><span>우리 과 장비·세트 등록, 대여 요청 승인</span>
          </Link>
          <Link href="/admin/pending" className="dept-link">
            <b>🙋 가입 승인</b><span>우리 과로 가입 신청한 사람 승인</span>
          </Link>
        </div>
        <dl className="dept-facts">
          <dt>켜진 기능</dt>
          <dd>{onFeatures.length ? onFeatures.map((k) => FEATURE_LABEL[k].label).join(" · ") : "기본 기능만 (일정·장비·프로젝트·TODO·공지)"}</dd>
          {dept.features.contests && (<>
            <dt>공모전 분야</dt>
            <dd>{dept.contestFields.map((f) => `${FIELDS[f].emoji} ${FIELDS[f].label}`).join("  ")} <em>— 공모전·전시 화면에서 처음 골라져 있고, 새 소식 알림도 이 분야만 가요</em></dd>
          </>)}
          <dt>텔레그램 단체방</dt>
          <dd>{dept.telegramChatId ? "✅ 연결됨 — 아침 브리핑·참석 확인 현황이 단체방에 올라가요" : "연결 안 됨"}</dd>
        </dl>
        <p className="muted-note" style={{ padding: 0, marginTop: 8 }}>기능·공모전 분야·단체방 연결을 바꾸려면 시스템 관리자에게 말해 주세요.</p>
      </section>

      {dept.features.pipeline && <DeptWorkSettings teamId={dept.id} teamName={dept.name} initialSteps={dept.pipelineSteps} />}
      <MenuSettings teamId={dept.id} teamName={dept.name} items={menuItems} initialHidden={hiddenNav} />
    </div>
  );
}
