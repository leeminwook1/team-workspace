import { redirect } from "next/navigation";

// 협력 과 설정은 없어졌어요 — 실제 과끼리는 모두 협력 과 (lib/dept.ts getDepts).
// 일정 등록에서 [🤝 다른 과와 같이 하기]로 고른다. 예전 링크·알림으로 들어오면 관리자 첫 화면으로
export default function AdminPartnersPage() {
  redirect("/admin");
}
