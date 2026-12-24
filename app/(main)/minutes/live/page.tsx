import MinutesLive from "@/components/docs/MinutesLive";

export const dynamic = "force-dynamic";

// 회의하면서 바로 적기 — ?task= 달력 일정에서 / 없으면 일정 없이. 첫 줄을 적으면 /minutes/[id]가 된다
export default function MinutesLivePage({ searchParams }: { searchParams: { task?: string } }) {
  return <MinutesLive key={searchParams.task ?? "new"} task={searchParams.task ?? ""} />;
}
