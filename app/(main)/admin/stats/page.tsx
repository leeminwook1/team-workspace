import { redirect } from "next/navigation";

// 통계는 /stats 로 옮겼다 (과별 촬영 통계)
export default function OldAdminStats() {
  redirect("/stats");
}
