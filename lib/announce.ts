import mongoose from "mongoose";
import { User } from "@/models/User";
import { sendTelegram, telegramEnabled, type TgButton } from "./telegram";
import { PHOTO_EDITOR } from "./photoEditor";
import { VIDEO_EDITOR } from "./videoEditor";

// 새 기능 안내 — 텔레그램을 연결한 모두에게 딱 한 번 (30분마다 도는 /api/cron/frequent 가 보낸다).
// 사람마다 meta 컬렉션에 보낸 표시를 먼저 남기고 보내므로, 작업이 겹치거나 여러 번 불려도 두 번 가지 않는다.
// until이 지나면 더 보내지 않는다 — 나중에 가입한 사람에게 옛 안내가 가지 않게.
type Announcement = { id: string; until: string; text: string; buttons: TgButton[][] };

const HUB = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");

export const ANNOUNCEMENTS: Announcement[] = [
  {
    id: "menu-decks-2026-12",
    until: "2026-12-25T21:00:00+09:00",
    text: [
      "<b>📢 허브 메뉴가 정리되고, 발표 자료 기능이 생겼어요</b>",
      "<b>📂 메뉴가 줄었어요</b>\n비슷한 화면을 한 메뉴에 모았어요. 들어가서 위쪽 탭으로 옮겨 다니면 돼요.\n<blockquote>• <b>할 일·요청</b>: TODO, 확인 필요, 협업 요청\n• <b>촬영</b>: 촬영 진행, 촬영 목록\n• <b>편집</b>: 사진 편집, 영상 편집\n• <b>달력</b>: 과원 일정도 여기에 (과장·부과장·부장단)\n• 피드백은 “사용 안내” 옆으로 옮겼어요</blockquote>\n없어진 기능은 없고, 전에 받은 링크도 그대로 열려요.",
      "<b>📽️ 과모임 때 발표 자료를 같이 봐요</b>\n<blockquote>• PDF나 HTML 파일을 올리면 과원끼리 같이 볼 수 있어요\n• 발표자가 넘기면 모두의 화면이 같이 넘어가요\n• PDF는 화면을 꾹 누르면 가리키는 곳이 빨간 점으로 보여요\n• 모임 일정에 붙여 두면 일정에서 바로 열려요\n• 과제 사진으로 발표 자료를 바로 만들 수도 있어요</blockquote>\n자료는 우리 과만 볼 수 있고, 7일 뒤(일정에 붙이면 모임이 끝나고 7일 뒤) 저절로 지워져요.",
      "써보고 불편한 점은 <b>피드백</b>에 남겨 주세요!",
    ].join("\n\n"),
    buttons: [[{ text: "허브 열기", url: `${HUB}/home` }], [{ text: "사용 안내 보기", url: `${HUB}/help#decks` }]],
  },
  {
    id: "editors-2026-12",
    until: "2026-12-24T21:00:00+09:00",
    text: [
      "<b>🎨 사진·영상 편집기가 생겼어요</b>",
      "이제 프로그램을 설치하지 않아도 허브에서 바로 편집할 수 있어요. 휴대폰과 PC 모두 돼요.",
      "<b>📷 사진 편집기</b>\n<blockquote>• 자동 보정, 밝기·색 조절, 자르기\n• 여러 장 중 잘 나온 사진 고르기</blockquote>",
      "<b>🎬 영상 편집기</b>\n<blockquote>• 영상 자르고 이어 붙이기\n• 자막과 음악 넣기\n• 완성한 영상은 MP4로 저장</blockquote>",
      "긴 영상이나 사진이 많을 때는 PC가 편해요.\n써보고 불편한 점이나 필요한 기능은 허브의 <b>피드백</b> 메뉴에 남겨 주세요!",
    ].join("\n\n"),
    buttons: [[{ text: "📷 사진 편집기 열기", url: PHOTO_EDITOR }], [{ text: "🎬 영상 편집기 열기", url: VIDEO_EDITOR }]],
  },
];

/** 아직 안 보낸 안내 보내기 — 보낸 사람 수·실패 수 */
export async function sendAnnouncements(now = new Date()) {
  const out = { sent: 0, failed: 0 };
  if (!telegramEnabled()) return out;
  const live = ANNOUNCEMENTS.filter((a) => now < new Date(a.until));
  if (!live.length) return out;
  const meta = mongoose.connection.db!.collection("meta");
  const people: any[] = await User.find({ status: "active", telegramChatId: { $nin: ["", null] } }).select("telegramChatId").lean();
  for (const a of live) {
    const _id = `announce:${a.id}` as any;
    await meta.updateOne({ _id }, { $setOnInsert: { sent: [], failed: [] } }, { upsert: true });
    for (const u of people) {
      const uid = String(u._id);
      const claim = await meta.updateOne({ _id, sent: { $ne: uid } } as any, { $push: { sent: uid } } as any);
      if (!claim.modifiedCount) continue;
      if (await sendTelegram(u.telegramChatId, a.text, { html: true, buttons: a.buttons })) out.sent++;
      else { out.failed++; await meta.updateOne({ _id }, { $push: { failed: uid } } as any); } // 닿았는지 모르므로 다시 보내지 않고 기록만
    }
  }
  return out;
}
