// 텔레그램이 안 가는 이유 — 화면에 보일 말 (클라이언트에서도 쓴다)
export type TgKind = "blocked" | "nostart" | "gone" | "notfound" | "kicked" | "moved" | "norights";
export type TgState = "ok" | "broken" | "unknown"; // unknown — 통신 오류 등으로 이번엔 알 수 없음
export const BOT_URL = "https://t.me/youth_hc_hub_bot";

/** why — 이유, fix — 푸는 방법 (관리자가 보는 말) */
export const TG_KIND: Record<TgKind, { why: string; fix: string }> = {
  blocked: { why: "봇을 차단했어요", fix: "본인이 봇 대화방에서 차단을 풀면 돼요" },
  nostart: { why: "봇 대화방을 시작하지 않았어요", fix: "본인이 봇 대화방에서 시작을 누르면 돼요" },
  gone: { why: "텔레그램 계정이 없어졌어요", fix: "새 텔레그램으로 다시 연결해야 해요" },
  notfound: { why: "대화방을 찾을 수 없어요", fix: "설정에서 다시 연결해야 해요" },
  kicked: { why: "봇이 그룹방에 없어요", fix: "그룹방에 봇을 다시 초대해 주세요" },
  moved: { why: "그룹방 챗 ID가 바뀌었어요", fix: "그룹방에서 /챗아이디로 확인해 과 관리에 다시 넣어 주세요" },
  norights: { why: "그룹방에서 봇이 글을 쓸 수 없어요", fix: "그룹방 설정에서 봇에게 글쓰기를 허용해 주세요" },
};
/** 대화방만 다시 열면 풀리는 이유 — 나머지는 새로 연결해야 한다 */
export const reopenFixes = (k: TgKind) => k === "blocked" || k === "nostart";
