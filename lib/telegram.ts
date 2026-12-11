// 텔레그램 봇 전송 유틸 — TELEGRAM_BOT_TOKEN 환경변수가 있어야 동작 (없으면 조용히 no-op).
// 알림 전송 실패가 원래 작업(승인·업무 등록 등)을 막지 않도록 절대 throw하지 않는다.

const API = "https://api.telegram.org";

export function telegramEnabled() {
  return !!process.env.TELEGRAM_BOT_TOKEN;
}

/** HTML parse_mode용 이스케이프 — 제목·이름 등 사용자 입력을 안전하게 포함 */
export function esc(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// 인라인 버튼 — data(콜백) 또는 url(링크) 중 하나
export type TgButton = { text: string; data?: string; url?: string };
export type TgSendOpts = { html?: boolean; buttons?: TgButton[][] };

function replyMarkup(buttons?: TgButton[][]) {
  if (!buttons || buttons.length === 0) return undefined;
  return {
    inline_keyboard: buttons.map((row) =>
      row.map((b) => (b.url ? { text: b.text, url: b.url } : { text: b.text, callback_data: b.data ?? "" }))
    ),
  };
}

/** 공통 API 호출 — 5초 타임아웃, 실패 시 false (throw하지 않음) */
async function tgCall(method: string, payload: Record<string, unknown>): Promise<boolean> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return false;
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
      return false;
    }
    return true;
  } catch (e) {
    console.error(`[telegram] ${method} 오류:`, e);
    return false;
  }
}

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
        ...(markup ? { reply_markup: markup } : {}),
      }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const data: any = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      console.error("[telegram] sendMessage 실패:", JSON.stringify(data ?? {}).slice(0, 200));
      return null;
    }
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
    ...(markup ? { reply_markup: markup } : {}),
  });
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
  { command: "weekly", description: "📋 주간 촬영 보고 — 지난주·이번 주 촬영" },
  { command: "mytasks", description: "📌 내 담당 업무" },
  { command: "complete", description: "✅ 업무 완료 처리 — /내일정 번호" },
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
// 프로필 사진은 Bot API로 못 바꾼다 — @BotFather /setuserpic
export const BOT_PROFILE = {
  name: "HCH(허브) 알림",
  shortDescription: "문화부 업무일정 HCH — 일정·촬영·장비 알림과 빠른 등록",
  description: [
    "문화부 업무일정 HCH(허브) 알림 봇이에요.",
    "",
    "📅 내 일정·마감·담당 배정 알림",
    "📸 촬영 가능 여부·참석 확인을 버튼으로",
    "📦 장비 예약·반납 체크",
    "✍️ 문장으로 바로 일정 등록 (예: 내일 3시 회의)",
    "",
    "처음이면 웹 → 내 계정 → 텔레그램 연동에서 코드를 받아 /link 코드 를 보내세요.",
  ].join("\n"),
};
/** 봇 대화방 ☰ 메뉴 버튼 → 미니 앱(텔레그램 안에서 HCH 웹) — 모든 1:1 대화방 기본값 */
export async function setBotMenuButton() {
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  if (!base.startsWith("https://")) return false; // 미니 앱은 https 주소만
  return tgCall("setChatMenuButton", { menu_button: { type: "web_app", text: "HCH 열기", web_app: { url: `${base}/tg` } } });
}

export async function setBotProfile() {
  const r = await Promise.all([
    tgCall("setMyName", { name: BOT_PROFILE.name }),
    tgCall("setMyShortDescription", { short_description: BOT_PROFILE.shortDescription }),
    tgCall("setMyDescription", { description: BOT_PROFILE.description }),
  ]);
  return r.every(Boolean);
}
