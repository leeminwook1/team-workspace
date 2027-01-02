import { connectDB } from "./mongodb";
import { Notification } from "@/models/Notification";
import { User } from "@/models/User";
import { sendTelegram, telegramEnabled, esc, type TgButton } from "./telegram";
import { card, splitLeadingEmoji, TYPE_ICON } from "./tgCard";

// 알림 타입 → 텔레그램 수신 설정 키 (설정에서 끈 항목은 텔레그램 발송 생략)
const PREF_KEY: Record<string, "assign" | "due" | "late" | "directive" | "equip" | "contest" | "birthday" | "equipTeam"> = {
  task_assigned: "assign",
  event_assigned: "assign",
  team_task: "assign", // 담당자 없이 올린 과 일정 — 같은 스위치(담당·일정 알림)
  change: "assign", // 담당 업무 일정 변경·삭제 알림 — 담당 지정 알림과 같은 스위치로 끔

  due: "due",
  late: "late", // 지연 업무 리마인더 — 오늘 마감(due)과 분리해 따로 끌 수 있게
  directive: "directive",
  reservation: "equip",
  equip_team: "equipTeam", // 우리 과 누가 장비를 빌림·반납 (lib/equipNotice.ts) — 내 예약 알림과 따로 끈다
  contest: "contest", // 새 사진 공모전 아침 알림
  birthday: "birthday", // 생일 알림 (부장단·과장) — 달마다·일주일 전·당일
};

// 알림 생성 헬퍼 — 앱 내 알림 + (연동된 사용자에겐) 텔레그램 전송.
// 실패해도 호출한 작업(승인·업무 등록 등)을 막지 않는다.
export async function notify(
  userIds: (string | { toString(): string })[],
  n: { type?: string; title: string; body?: string; link?: string },
  opts?: { tgButtons?: TgButton[][]; skipTelegram?: boolean; silent?: boolean } // 텔레그램 인라인 버튼 / 텔레그램은 호출한 쪽이 직접 보낼 때(참석 확인)
) {
  const ids = Array.from(new Set(userIds.map(String))).filter(Boolean);
  if (ids.length === 0) return;
  try {
    await connectDB();
    await Notification.insertMany(
      ids.map((userId) => ({ userId, type: n.type ?? "info", title: n.title, body: n.body ?? "", link: n.link ?? "" }))
    );

    // 텔레그램 — 챗 ID를 등록했고 이 알림 타입을 끄지 않은 사용자에게만
    if (telegramEnabled() && !opts?.skipTelegram) {
      const linked: any[] = await User.find({
        _id: { $in: ids },
        status: "active", // 비활성화한 계정에는 보내지 않는다
        telegramChatId: { $nin: ["", null] },
      }).select("telegramChatId notifyPrefs").lean();
      const prefKey = PREF_KEY[n.type ?? ""];
      const targets = prefKey ? linked.filter((u) => u.notifyPrefs?.[prefKey] !== false) : linked;
      if (targets.length > 0) {
        const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
        // 카드 모양 — 머리 이모지 + 굵은 제목, 내용은 인용 블록 (lib/tgCard.ts)
        const { emoji, rest } = splitLeadingEmoji(n.title);
        const icon = emoji ?? TYPE_ICON[n.type ?? ""] ?? "🔔";
        const text = card({ title: `${icon} ${esc(rest)}`, info: n.body ? esc(n.body).split("\n") : [] });
        const buttons: TgButton[][] = [...(opts?.tgButtons ?? [])];
        if (n.link && base) buttons.push([{ text: "🔗 웹에서 보기", url: `${base}${n.link}` }]);
        await Promise.allSettled(
          targets.map((u) =>
            sendTelegram(u.telegramChatId, text, { html: true, silent: opts?.silent, buttons: buttons.length ? buttons : undefined })
          )
        );
      }
    }
  } catch (e) {
    console.error("[notify] 알림 생성 실패:", e);
  }
}
