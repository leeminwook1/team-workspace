import { Memo } from "@/models/Memo";
import { User } from "@/models/User";
import { notify } from "./notify";
import { isBoardRole, isDeptLead, type SessionUser } from "./permissions";

// 확인·논의·결정 필요 메모 — 볼 수 있는 범위, 직렬화, 받는 사람 알림

export const MEMO_KIND: Record<string, { label: string; emoji: string }> = {
  check: { label: "확인", emoji: "🔍" },
  discuss: { label: "논의", emoji: "💬" },
  decide: { label: "결정", emoji: "⚖️" },
};

/** 볼 수 있는 메모 — 내가 쓴 것, 나에게 온 것, 공개 범위(과장 이상 / 모두)로 열린 것 */
export function memoScope(u: SessionUser): Record<string, any> {
  if (u.role === "admin") return {};
  const or: any[] = [{ createdBy: u.id }, { askUserId: u.id }, { visibility: "all" }];
  if (isBoardRole(u.role) || isDeptLead(u.role)) or.push({ visibility: "leads" });
  return { $or: or };
}

export function serializeMemo(m: any, u: SessionUser) {
  const mine = String(m.createdBy?._id ?? m.createdBy) === u.id;
  const askedMe = !!m.askUserId && String(m.askUserId?._id ?? m.askUserId) === u.id;
  return {
    id: String(m._id),
    kind: m.kind ?? "check",
    text: m.text,
    ask: m.askUserId?.name ? { id: String(m.askUserId._id), name: m.askUserId.name } : null,
    author: m.createdBy?.name ? { id: String(m.createdBy._id), name: m.createdBy.name } : null,
    event: m.eventId?.title ? { id: String(m.eventId._id), title: m.eventId.title } : null,
    dueDate: m.dueDate ?? null,
    visibility: m.visibility ?? "me",
    status: m.status ?? "open",
    resolution: m.resolution ?? "",
    resolvedAt: m.resolvedAt ?? null,
    convertedTo: m.convertedTo ?? "",
    createdAt: m.createdAt,
    mine, askedMe,
    canEdit: mine || u.role === "admin",
    canResolve: mine || askedMe || u.role === "admin",
  };
}

/** 받는 사람에게 — "○○님이 확인을 요청했어요" (텔레그램 포함) */
export async function sendMemoAsk(m: any, fromName: string) {
  const k = MEMO_KIND[m.kind] ?? MEMO_KIND.check;
  await notify([String(m.askUserId)], {
    type: "memo",
    title: `${k.emoji} ${fromName}님이 ${k.label}을 요청했어요`,
    body: String(m.text).slice(0, 300),
    link: "/memos",
  });
  await Memo.updateOne({ _id: m._id }, { $set: { notifiedAt: new Date() } });
}

/** 답·확인 알림 — 받은 사람이 답을 남기면 쓴 사람에게 */
export async function sendMemoAnswer(m: any, byName: string) {
  const k = MEMO_KIND[m.kind] ?? MEMO_KIND.check;
  const owner = String(m.createdBy);
  await notify([owner], {
    type: "memo",
    title: `✅ ${byName}님이 ${k.label} 요청에 답했어요`,
    body: `${String(m.text).slice(0, 80)}${m.resolution ? `\n→ ${String(m.resolution).slice(0, 200)}` : ""}`,
    link: "/memos",
  });
}

export async function userName(id: string) {
  return ((await User.findById(id).select("name").lean()) as any)?.name ?? "";
}
