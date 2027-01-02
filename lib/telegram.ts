// 텔레그램 봇 전송 유틸 — TELEGRAM_BOT_TOKEN 환경변수가 있어야 동작 (없으면 조용히 no-op).
// 알림 전송 실패가 원래 작업(승인·업무 등록 등)을 막지 않도록 절대 throw하지 않는다.

import { brokenKind, markChat } from "./tgHealth";
import type { TgState } from "./tgHealthText";

const API = "https://api.telegram.org";

/** 보낸 결과로 그 대화방의 연결 상태를 적는다 */
async function note(chatId: unknown, ok: boolean, status: number, body: string): Promise<TgState> {
  const kind = ok ? null : brokenKind(status, body);
  if (!ok && !kind) return "unknown";
  await markChat(String(chatId), kind);
  return ok ? "ok" : "broken";
}

export function telegramEnabled() {
  return !!process.env.TELEGRAM_BOT_TOKEN;
}

/** HTML parse_mode용 이스케이프 — 제목·이름 등 사용자 입력을 안전하게 포함 */
export function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// 인라인 버튼 — data(콜백) 또는 url(링크) 중 하나
export type TgButton = { text: string; data?: string; url?: string; webApp?: string }; // webApp — 미니 앱 열기 (1:1 대화방만)
// silent — 소리·진동 없이 조용히 (단체방 현황 카드처럼 이미 답한 사람도 보는 글)
export type TgSendOpts = { html?: boolean; buttons?: TgButton[][]; silent?: boolean };

function replyMarkup(buttons?: TgButton[][]) {
  if (!buttons || buttons.length === 0) return undefined;
  return {
    inline_keyboard: buttons.map((row) =>
      row.map((b) => (b.webApp ? { text: b.text, web_app: { url: b.webApp } } : b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.data ?? "" }))
    ),
  };
}

/** 공통 API 호출 — 5초 타임아웃, 실패 시 false (throw하지 않음) */
async function tgCall(method: string, payload: Record<string, unknown>): Promise<boolean> {
  return (await tgState(method, payload)) === "ok";
}
const REACH = new Set(["sendMessage", "sendChatAction"]); // 그 대화방에 닿았는지 알 수 있는 호출
async function tgState(method: string, payload: Record<string, unknown>): Promise<TgState> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return "unknown";
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`${API}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      console.error(`[telegram] ${method} 실패 (${res.status}):`, body.slice(0, 200));
      return REACH.has(method) ? note(payload.chat_id, false, res.status, body) : "unknown";
    }
    return REACH.has(method) ? note(payload.chat_id, true, 200, "") : "ok";
  } catch (e) {
    console.error(`[telegram] ${method} 오류:`, e);
    return "unknown";
  }
}

/** 지금 닿는 대화방인지 — 메시지 없이 "입력 중" 표시만 잠깐 보낸다 */
export const checkChat = (chatId: string) => tgState("sendChatAction", { chat_id: chatId, action: "typing" });

/** 전송 후 message_id 반환 (나중에 메시지를 고쳐 쓸 때 — 참석 확인 현황 등). 실패 시 null */
export async function sendTelegramWithId(chatId: string, text: string, opts?: TgSendOpts): Promise<number | null> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return null;
  const markup = replyMarkup(opts?.buttons);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5000);
    const res = await fetch(`${API}/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId, text, disable_web_page_preview: true,
        ...(opts?.html ? { parse_mode: "HTML" } : {}),
        ...(opts?.silent ? { disable_notification: true } : {}),
        ...(markup ? { reply_markup: markup } : {}),
      }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const data: any = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      console.error("[telegram] sendMessage 실패:", JSON.stringify(data ?? {}).slice(0, 200));
      await note(chatId, false, res.status, String(data?.description ?? ""));
      return null;
    }
    await note(chatId, true, 200, "");
    return data.result?.message_id ?? null;
  } catch (e) {
    console.error("[telegram] sendMessage 오류:", e);
    return null;
  }
}

/** 단건 전송 — 성공 여부 반환 */
export async function sendTelegram(chatId: string, text: string, opts?: TgSendOpts): Promise<boolean> {
  if (!chatId) return false;
  const markup = replyMarkup(opts?.buttons);
  return tgCall("sendMessage", {
    chat_id: chatId,
    text,
    disable_web_page_preview: true,
    ...(opts?.html ? { parse_mode: "HTML" } : {}),
    ...(opts?.silent ? { disable_notification: true } : {}),
    ...(markup ? { reply_markup: markup } : {}),
  });
}

/** 사진 전송 — PNG 등 버퍼를 multipart로 (/달력 그림). 15초 타임아웃, 실패 시 false */
export async function sendTelegramPhoto(chatId: string, png: Buffer, caption?: string, buttons?: TgButton[][]): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !chatId) return false;
  try {
    const fd = new FormData();
    fd.append("chat_id", chatId);
    if (caption) fd.append("caption", caption);
    const markup = replyMarkup(buttons);
    if (markup) fd.append("reply_markup", JSON.stringify(markup));
    fd.append("photo", new Blob([new Uint8Array(png)], { type: "image/png" }), "calendar.png");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    const res = await fetch(`${API}/bot${token}/sendPhoto`, { method: "POST", body: fd, signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) { const body = await res.text().catch(() => ""); console.error("[telegram] sendPhoto 실패", res.status, body.slice(0, 200)); await note(chatId, false, res.status, body); return false; }
    await note(chatId, true, 200, "");
    return true;
  } catch (e) {
    console.error("[telegram] sendPhoto 오류:", e);
    return false;
  }
}

/** 여러 명에게 전송 — 개별 실패는 무시 */
export async function sendTelegramMany(chatIds: string[], text: string, opts?: TgSendOpts) {
  if (!telegramEnabled() || chatIds.length === 0) return;
  await Promise.allSettled(chatIds.map((id) => sendTelegram(id, text, opts)));
}

/** 버튼 콜백 응답 — 누른 사람에게 토스트 표시 (10초 내 응답 필요) */
export async function answerCallback(callbackId: string, text?: string) {
  return tgCall("answerCallbackQuery", { callback_query_id: callbackId, ...(text ? { text } : {}) });
}

/** 보낸 메시지 수정 — 버튼 처리 결과를 원본 메시지에 반영 (버튼 미전달 시 제거됨) */
export async function editTelegramMessage(chatId: string, messageId: number, text: string, opts?: TgSendOpts) {
  const markup = replyMarkup(opts?.buttons);
  return tgCall("editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text,
    disable_web_page_preview: true,
    ...(opts?.html ? { parse_mode: "HTML" } : {}),
    ...(markup ? { reply_markup: markup } : {}),
  });
}

/** 사용자가 보낸 파일(사진) 내려받기 — 실패 시 null. 다운로드 URL에 봇 토큰이 들어 있으므로 절대 로그에 남기지 않는다 */
export async function downloadTelegramFile(fileId: string, maxBytes = 8 * 1024 * 1024): Promise<{ data: Buffer; path: string } | null> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token || !fileId) return null;
  try {
    const meta: any = await fetch(`${API}/bot${token}/getFile`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ file_id: fileId }),
    }).then((r) => r.json()).catch(() => null);
    const path: string | undefined = meta?.result?.file_path;
    if (!meta?.ok || !path) { console.error("[telegram] getFile 실패"); return null; }
    if (meta.result.file_size && meta.result.file_size > maxBytes) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    const res = await fetch(`${API}/file/bot${token}/${path}`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) { console.error(`[telegram] 파일 다운로드 실패 (${res.status})`); return null; }
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > maxBytes) return null;
    return { data: buf, path };
  } catch {
    console.error("[telegram] 파일 다운로드 오류");
    return null;
  }
}

/** 봇 명령 메뉴 등록 — 텔레그램 규격상 명령어는 영문 소문자·숫자·_만 허용 */
export async function setBotCommands(commands: { command: string; description: string }[]) {
  return tgCall("setMyCommands", { commands });
}

// 봇 명령 메뉴 — 텔레그램 규격상 영문 소문자만 등록 가능 (한글 명령은 그대로 동작)
export const BOT_COMMANDS = [
  { command: "today", description: "📅 오늘 일정" },
  { command: "tomorrow", description: "🌅 내일 일정" },
  { command: "week", description: "🗓 이번 주 일정" },
  { command: "month", description: "🗓 이번 달 달력 그림 — 우리 과 (/달력 · /달력 전체)" },
  { command: "weekly", description: "📋 주간 촬영 보고 — 지난주·이번 주 촬영" },
  { command: "mytasks", description: "📌 내 담당 업무" },
  { command: "complete", description: "✅ 업무 완료 처리 — /내일정 번호" },
  { command: "todo", description: "📝 받은 TODO — 버튼으로 완료 (/할일)" },
  { command: "assign", description: "📤 TODO 보내기 — 할 일 @이름 [날짜] · 내용 없이 = 보낸 TODO (/지시)" },
  { command: "rsvp", description: "🙋 답 안 한 참석 확인 (/응답)" },
  { command: "rsvpstatus", description: "📊 내가 받는 참석 확인 — 미응답자 다시 알림 (/참석현황)" },
  { command: "review", description: "🔎 내가 맡긴 일 점검 (/점검)" },
  { command: "requests", description: "💬 나에게 온 확인 요청 (/요청)" },
  { command: "ask", description: "🔍 확인 요청 보내기 — 내용 @이름 (/확인)" },
  { command: "events", description: "🎪 진행 중 프로젝트 (/프로젝트)" },
  { command: "meetings", description: "🗣 내 면담 (/면담)" },
  { command: "notices", description: "📢 최근 공지 (/공지)" },
  { command: "daily", description: "🗒 일간 보고 쓰기 — 내용 (/일보)" },
  { command: "find", description: "🔍 일정 제목 검색" },
  { command: "reservations", description: "📦 장비 예약 현황" },
  { command: "mybookings", description: "🎒 내 장비 예약 (반납·취소)" },
  { command: "free", description: "🟢 빈 장비 — 날짜 [시간], 세트 바로 예약" },
  { command: "schedule", description: "➕ 일정 등록 — 제목 날짜 [시간]" },
  { command: "private", description: "👤 개인 일정 등록 — 내 캘린더에만" },
  { command: "book", description: "📷 장비 예약 — 장비명 날짜 [시간]" },
  { command: "link", description: "🔗 계정 연동 — 코드 6자리" },
  { command: "chatid", description: "🆔 이 대화방 챗 ID 확인" },
  { command: "help", description: "❓ 사용법 안내" },
];

// 봇 프로필 — 이름·소개 글(빈 대화방에 보이는 "무엇을 할 수 있나요?")·한 줄 소개(프로필·공유 링크)
// 소개 글은 비워 둔다 — 봇을 처음 열면 아무 소개 없이 [시작] 버튼만. 소개는 입장 암호를 맞힌 사람에게 메시지로 (lib/tgJoin.ts BOT_INTRO)
// 프로필 사진은 Bot API로 못 바꾼다 — @BotFather /setuserpic
export const BOT_PROFILE = {
  name: "HCH(허브) 알림",
  shortDescription: "", // 빈 값 = 소개 지움
  description: "",
};

// 명령 메뉴·☰ 미니 앱 버튼은 연동한 사람의 대화방(과 등록된 팀 그룹방)에만 — 봇 기본값은 비워 둔다
export function miniAppUrl() {
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  return base.startsWith("https://") ? `${base}/tg` : null; // 미니 앱은 https 주소만
}
function miniAppButton() {
  const url = miniAppUrl();
  return url ? { type: "web_app", text: "HCH 열기", web_app: { url } } : null;
}
/** 입장 암호를 맞힌 사람(아직 계정 없음) — ☰ HCH 열기 버튼만 (명령 메뉴는 연동 뒤에) */
export async function enableGuestMenu(chatId: string) {
  const btn = miniAppButton();
  if (!chatId || !btn || !telegramEnabled()) return false;
  return tgCall("setChatMenuButton", { chat_id: Number(chatId), menu_button: btn });
}
/** 봇 기본값 — 명령 메뉴 없음, ☰ 버튼 없음 (외부인이 봇을 열면 아무 메뉴도 안 보인다) */
export async function setBotDefaults() {
  const r = await Promise.all([
    tgCall("deleteMyCommands", { scope: { type: "default" } }),
    tgCall("setChatMenuButton", { menu_button: { type: "commands" } }),
  ]);
  return r.every(Boolean);
}
/** 연동한 사람·팀 그룹방에 메뉴를 켠다 (그룹방은 명령 메뉴만 — ☰ 미니 앱 버튼은 1:1 대화방에만 있음) */
export async function enableChatMenu(chatId: string, opts?: { group?: boolean }) {
  if (!chatId || !telegramEnabled()) return false;
  const btn = miniAppButton();
  const r = await Promise.all([
    tgCall("setMyCommands", { commands: BOT_COMMANDS, scope: { type: "chat", chat_id: chatId } }),
    opts?.group || !btn ? Promise.resolve(true) : tgCall("setChatMenuButton", { chat_id: Number(chatId), menu_button: btn }),
  ]);
  return r.every(Boolean);
}
/** 연동 해제·비활성 — 그 대화방의 메뉴를 끈다 */
export async function disableChatMenu(chatId: string) {
  if (!chatId || !telegramEnabled()) return false;
  const r = await Promise.all([
    tgCall("deleteMyCommands", { scope: { type: "chat", chat_id: chatId } }),
    tgCall("setChatMenuButton", { chat_id: Number(chatId), menu_button: { type: "default" } }),
  ]);
  return r.every(Boolean);
}

export async function setBotProfile() {
  const r = await Promise.all([
    tgCall("setMyName", { name: BOT_PROFILE.name }),
    tgCall("setMyShortDescription", { short_description: BOT_PROFILE.shortDescription }),
    tgCall("setMyDescription", { description: BOT_PROFILE.description }),
  ]);
  return r.every(Boolean);
}
