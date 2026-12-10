import MemoBoard from "@/components/memos/MemoBoard";

export const dynamic = "force-dynamic";

// 확인·논의·결정 필요 메모 — 모든 사람이 쓰고 받는다 (사람별 묶음·나에게 온 요청)
export default function MemosPage() {
  return <MemoBoard />;
}
