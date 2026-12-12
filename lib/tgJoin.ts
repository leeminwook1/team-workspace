import { timingSafeEqual } from "crypto";
import { connectDB } from "./mongodb";
import { AppSetting } from "@/models/AppSetting";
import { TgGuest } from "@/models/TgGuest";
import { rateLimit } from "./rateLimit";
import { enableGuestMenu, miniAppUrl, sendTelegram } from "./telegram";

// 텔레그램 봇 입장 암호 — 관리자가 정한 암호를 봇에 보내면 그 사람에게만 ☰ HCH 열기(미니 앱)가 열리고 바로 가입 신청할 수 있다.
// 암호를 모르는 사람(검색해서 들어온 외부인)은 지금처럼 아무 메뉴도 못 본다.
const KEY = "tgJoinCode";

// 입장 암호를 맞힌 사람에게 보내는 소개 (봇 프로필 소개 글은 비워 두고 여기서만 보여 준다)
export const BOT_INTRO = [
  "✅ 확인됐어요! 문화부 업무일정 HCH(허브) 알림 봇이에요.",
  "",
  "📅 내 일정·마감·담당 배정 알림",
  "📸 촬영 가능 여부·참석 확인을 버튼으로",
  "📦 장비 예약·반납 체크",
  "✍️ 문장으로 바로 일정 등록 (예: 내일 3시 회의)",
  "",
  "아래 [HCH 열기]를 누르면 바로 가입 신청할 수 있어요. 이미 계정이 있으면 거기서 로그인하면 텔레그램이 연결돼요.",
  "(대화방 왼쪽 아래 ☰ 버튼으로도 열 수 있어요)",
].join("\n");
let cache: { at: number; v: string } | null = null;

export async function getJoinCode(): Promise<string> {
  if (cache && Date.now() - cache.at < 60_000) return cache.v;
  await connectDB();
  const s: any = await AppSetting.findOne({ key: KEY }).lean();
  cache = { at: Date.now(), v: s?.value ?? "" };
  return cache.v;
}

export async function setJoinCode(v: string, userId: string) {
  await connectDB();
  await AppSetting.updateOne({ key: KEY }, { $set: { value: v, updatedBy: userId } }, { upsert: true });
  cache = { at: Date.now(), v };
}

const norm = (s: string) => s.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
function same(a: string, b: string) {
  const x = Buffer.from(norm(a)), y = Buffer.from(norm(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

/** 연동 안 된 사람이 보낸 글 — 입장 암호면 입장시키고 true (답장까지 보냄). 아니면 false */
export async function tryJoin(chatId: string, text: string): Promise<boolean> {
  const code = await getJoinCode();
  if (!code || !text.trim() || text.length > 100) return false;
  // 무차별 대입 방어 — 한 대화방에서 10분에 10번까지만 확인
  const rl = await rateLimit(`tgjoin:${chatId}`, 10, 10 * 60_000);
  if (!rl.ok || !same(text, code)) return false;
  await TgGuest.updateOne({ chatId }, { $set: { at: new Date() } }, { upsert: true });
  await enableGuestMenu(chatId);
  const url = miniAppUrl();
  await sendTelegram(chatId, BOT_INTRO, url ? { buttons: [[{ text: "HCH 열기", webApp: url }]] } : undefined);
  return true;
}

export async function isAdmitted(chatId: string): Promise<boolean> {
  await connectDB();
  return !!(await TgGuest.exists({ chatId }));
}
