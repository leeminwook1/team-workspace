import MeetingBoard from "@/components/meetings/MeetingBoard";

export const dynamic = "force-dynamic";

// 면담 — 과장은 부과장·과원, 부과장은 과원. 면담받는 사람은 여기서 시간을 고른다 (알림 링크)
export default function MeetingsPage() {
  return <MeetingBoard />;
}
