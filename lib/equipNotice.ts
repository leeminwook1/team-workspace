import { User } from "@/models/User";
import { notify } from "./notify";
import { spanText } from "./changeNotice";

// 우리 과 장비 대여 알림 — 누가 장비를 빌리거나 반납하면 빌린 과 사람 모두에게 한 통 (내 계정 → 알림 "우리 과 장비 대여"로 끔)
//  · 한 번에 빌린·반납한 장비는 한 통으로 묶는다 — 부르는 쪽이 이름을 모아서 부른다
//  · 취소·시간 변경도 알린다 (안 그러면 그 시간에 아직 쓰는 줄 안다)
//  · 처리한 본인과 이미 다른 알림을 받은 사람(skip)은 뺀다. 지난 시간의 예약 정리는 알리지 않는다
//  · 다른 과 장비의 대여 요청은 승인돼 확정될 때 알린다
type Win = { startAt: Date | string; endAt: Date | string };
export type EquipNews = {
  what: "borrow" | "return" | "cancel" | "move";
  teamId: any; names: string[]; by: { id: string; name?: string | null };
  win?: Win; was?: Win; title?: string; skip?: string[]; late?: boolean;
};

const KST = 9 * 3600_000, DAY = 86_400_000;
/** 하루 종일 빌린 것은 "종일"로 — 자정~자정(KST)으로 저장돼 있다 */
function winText(w: Win) {
  const a = new Date(w.startAt).getTime() + KST, b = new Date(w.endAt).getTime() + KST;
  return a % DAY === 0 && b % DAY === 0 && b > a ? spanText({ startDate: new Date(a), endDate: new Date(b - DAY), allDay: true }) : spanText({ startDate: w.startAt, endDate: w.endAt });
}

export async function tellTeamEquip(n: EquipNews): Promise<void> {
  try {
    if (!n.teamId || n.names.length === 0) return;
    if (n.what !== "return" && n.win && new Date(n.win.endAt).getTime() < Date.now()) return;
    const out = new Set([n.by.id, ...(n.skip ?? [])]);
    const [people, me]: any[] = await Promise.all([
      User.find({ status: "active", teamId: n.teamId }).select("_id").lean(),
      n.by.name ? null : User.findById(n.by.id).select("name").lean(),
    ]);
    const to = people.map((u: any) => String(u._id)).filter((id: string) => !out.has(id));
    if (to.length === 0) return;
    const who = `${n.by.name || me?.name || "누군가"} 님`, count = n.names.length > 1 ? ` ${n.names.length}개` : "";
    const title = {
      borrow: `📦 ${who}이 장비${count}를 빌렸어요`,
      return: `✅ ${who}이 장비${count}를 반납했어요${n.late ? " (늦은 반납)" : ""}`,
      cancel: `↩️ 장비${count} 예약이 취소됐어요`,
      move: `🕑 장비${count} 쓰는 시간이 바뀌었어요`,
    }[n.what];
    const body = [
      n.names.slice(0, 6).join(", ") + (n.names.length > 6 ? ` 외 ${n.names.length - 6}개` : ""),
      n.what === "move" && n.was ? `🕑 ${winText(n.was)}\n→ ${n.win ? winText(n.win) : ""}` : n.what !== "return" && n.win ? `🕑 ${winText(n.win)}` : "",
      n.title ? `📌 ${n.title}` : "",
      n.what === "cancel" || n.what === "move" ? `👤 ${who}` : "",
    ].filter(Boolean).join("\n");
    const h = new Date(Date.now() + KST).getUTCHours();
    await notify(to, { type: "equip_team", title, body, link: "/resources" }, { silent: h >= 22 || h < 7 }); // 밤에는 소리 없이
  } catch (e) {
    console.error("[equip notice]", (e as Error)?.message);
  }
}
