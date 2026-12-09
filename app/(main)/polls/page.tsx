import PollBoard from "@/components/polls/PollBoard";

export const dynamic = "force-dynamic";

// 모임 날짜 정하기 — 후보 날짜 중 다 되는 날 고르기 (과에 속한 사람)
export default function PollsPage() {
  return <PollBoard />;
}
