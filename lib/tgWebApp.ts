import crypto from "crypto";

// 텔레그램 미니 앱(☰ 메뉴 버튼) — 텔레그램이 넘겨주는 initData 서명 확인
// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
//   secret = HMAC_SHA256(key="WebAppData", bot_token)
//   hash   = hex(HMAC_SHA256(key=secret, data_check_string))  — data_check_string: hash 뺀 항목을 key 순으로 "k=v" 줄바꿈 연결
// 봇 토큰을 아는 텔레그램만 만들 수 있는 서명이라, 맞으면 그 텔레그램 사용자가 보낸 것이 확실하다.

export type TgWebAppUser = { id: number; first_name?: string; username?: string };

export function verifyInitData(initData: string, botToken: string, maxAgeSec = 24 * 3600): TgWebAppUser | null {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete("hash");
  const dataCheck = Array.from(params.entries()).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => `${k}=${v}`).join("\n");
  const secret = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const expect = crypto.createHmac("sha256", secret).update(dataCheck).digest("hex");
  if (!crypto.timingSafeEqual(Buffer.from(expect, "hex"), Buffer.from(hash, "hex"))) return null;
  // 오래된 initData 재사용 막기
  const authDate = Number(params.get("auth_date"));
  if (!authDate || Date.now() / 1000 - authDate > maxAgeSec) return null;
  try {
    const u = JSON.parse(params.get("user") ?? "null");
    return u && typeof u.id === "number" ? u : null;
  } catch {
    return null;
  }
}
