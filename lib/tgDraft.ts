import { User } from "@/models/User";
import type { WeeklyBusy } from "./weeklyBusy";

// 텔레그램 대화 중 임시 상태 — 사용자 문서의 tgDraft 하나만 쓴다 (새로 만들면 이전 것은 덮어씀)
//  text  : "그냥 쓰기" 문장 — [개인 일정]/[촬영]/[일정] 버튼을 기다리는 중
//  photo : 과제 제출할 사진 묶음 — [과제 선택] 버튼을 기다리는 중 (앨범은 여러 업데이트로 나눠 옴)
//  issue : 반납 체크리스트에서 "이상 있음" — 어떤 문제인지 다음 메시지로 받는 중
//  rsvpReason : 참석 확인·촬영 가능 여부에서 [불참]/[불가]를 누른 뒤 — 사유를 다음 메시지로 받는 중
//  fix : 등록 답장의 [✏️ 날짜·시간 고치기]를 누른 뒤 — 새 날짜·시간을 다음 메시지로 받는 중
//  minutes : [여기에 적기]를 누른 뒤 — [끝내기]를 누를 때까지 보내는 글이 회의록에 적힘
export const DRAFT_TTL = 30 * 60_000;
export const TEXT_DRAFT_TTL = 24 * 3600_000; // "그냥 쓰기"는 하루 — 버튼을 늦게 눌러도 등록되게 (한 번 다시 알려 준다: lib/tgQuick remindQuickDrafts)

export type Draft =
  | { kind: "text"; text: string; at: Date; reminded?: boolean }
  | { kind: "fix"; target: "t" | "p"; id: string; at: Date } // 등록 답장의 [✏️ 날짜·시간 고치기] — 다음 메시지가 새 날짜·시간 (lib/tgFix)
  | { kind: "photo"; group: string; files: { id: string; uid: string }[]; caption: string; at: Date }
  | { kind: "issue"; target: string; bits: string; at: Date }
  | { kind: "rsvpReason"; taskId: string; at: Date }
  | { kind: "minutes"; taskId?: string; minutesId?: string; at: Date }
  | { kind: "weekly"; pattern: WeeklyBusy; at: Date }
  | { kind: "memoAnswer"; memoId: string; at: Date }; // /요청 [✍️ 답하기] — 다음 메시지가 답

export async function getDraft(userId: string): Promise<Draft | null> {
  const u: any = await User.findById(userId).select("tgDraft").lean();
  const d = u?.tgDraft;
  if (!d?.kind || !d.at || Date.now() - new Date(d.at).getTime() > (d.kind === "text" ? TEXT_DRAFT_TTL : DRAFT_TTL)) return null;
  return d as Draft;
}

export async function setDraft(userId: string, d: Draft) {
  await User.updateOne({ _id: userId }, { $set: { tgDraft: d } });
}

export async function clearDraft(userId: string) {
  await User.updateOne({ _id: userId }, { $set: { tgDraft: null } });
}
