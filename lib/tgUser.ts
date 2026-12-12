import { User } from "@/models/User";
import type { SessionUser, Role } from "./permissions";

// 텔레그램 개인 ID → 연동된 활성 계정 (같은 챗이 여러 계정에 남아 있으면 최근 것)
export async function findLinkedUser(telegramId: string): Promise<{ user: SessionUser; doc: any } | null> {
  if (!telegramId) return null;
  const doc: any = await User.findOne({ telegramChatId: telegramId, status: "active" }).sort({ updatedAt: -1 }).lean();
  if (!doc) return null;
  return {
    doc,
    user: { id: String(doc._id), name: doc.name, role: (doc.role ?? "member") as Role, teamId: doc.teamId ? String(doc.teamId) : null, status: doc.status },
  };
}

// 연동하지 않은 사람(검색해서 들어온 외부인 포함)에게는 무엇을 보내도 이 안내만 — 무슨 봇인지·기능·명령은 드러내지 않는다
export const NOT_LINKED = "🔒 입장 암호를 보내 주세요.";
export const NOT_LINKED_SHORT = "이용 권한이 없어요.";
