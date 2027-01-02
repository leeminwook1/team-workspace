import { answerCallback, editTelegramMessage, type TgButton } from "./telegram";
import { isDeptLead, type SessionUser } from "./permissions";
import { featuresFor } from "./dept";

// /도움말 — 한 번에 다 보여 주지 않고, 기능을 버튼으로 고르면 그 기능만 보여 준다
//  · 첫 화면: 가장 쉬운 방법(그냥 쓰기) 한 줄 + 기능 버튼
//  · 기능 화면: 그 기능의 쓰는 법·예시 + [← 처음으로]
//  · 직급·과에 없는 기능은 버튼도 내용도 숨긴다 (부장단 전용·촬영 진행·TODO 보내기)
// 콜백: hp:<기능> / hp:home

type Reply = { text: string; html: true; buttons: TgButton[][] };
type Who = { org: boolean; lead: boolean; shoot: boolean };
const ORG = ["admin", "manager", "deputy", "secretary"];
const c = (s: string) => `<code>${s}</code>`; // 누르면 복사되는 예시
// 줄 잇기는 꼭 이 함수로 — 글자 배열에 바로 .join("\n")을 쓰면 빌드가 한 문장으로 합치면서 이모지를 "\uD83D…" 글자로 깨뜨린다 (2026-12-31 실제 발생)
const J = (lines: string[]) => lines.reduce((a, b, i) => (i ? `${a}\n${b}` : b), "");

const TOPICS: { key: string; label: string; show?: (w: Who) => boolean; body: (w: Who) => string }[] = [
  {
    key: "reg", label: "📅 일정 등록",
    body: (w) => J([
      "<b>📅 일정 등록</b>",
      "",
      "<b>① 그냥 쓰기</b> (가장 쉬워요)",
      `${c("내일 오후 3시~5시 촬영 연습")}`,
      "→ 개인 일정인지 과 일정인지 버튼으로 고르면 등록돼요.",
      "",
      "<b>② 바로 등록</b> — 앞에 명령을 붙이면 버튼 없이 바로",
      `${c("/일정 주간 회의 금요일 14-16")} → 과 일정`,
      `${c("/개인 병원 내일 15-16")} → 내 캘린더에만`,
      "",
      "<b>여러 개 한 번에</b> — 줄을 바꿔서 보내면 돼요 (최대 30개)",
      "",
      "<b>날짜</b> 1/8 · 오늘 · 내일 · 금요일 · 다음주 화요일 · 1/8-1/10",
      "<b>시간</b> 14-16 · 14:00-16:00 · 오후 3시~5시 (안 적으면 종일)",
      "",
      "<b>틀렸으면</b> 등록 답장의 [✏️ 날짜·시간 고치기] 또는 [↩ 취소]",
        ]),
  },
  {
    key: "opt", label: "➕ 일정에 덧붙이기",
    body: (w) => J([
      "<b>➕ 일정에 덧붙이기</b>",
      "제목·날짜 뒤에 필요한 것만 붙여요.",
      "",
      `${c("!참석")} 과원에게 참석 확인 받기`,
      `${c("#촬영")} 분류`,
      `${c("장소:6층 대성전")} 장소`,
      `${c("!긴급")} ${c("!높음")} 중요도`,
      `${c("담당:이름,이름")} 담당자 (맨 뒤에)`,
      `${c("장비:캐논 R6")} 장비 같이 예약 (맨 뒤에)`,
      "",
      "예) " + c("/일정 노방활동 금요일 14-16 #촬영 !참석 담당:이민욱"),
      "",
      "비슷한 일정이 이미 있으면 알려 줘요. 다른 일정이 맞으면 제목 앞에 ! 를 붙여요: " + c("/일정 !국화축제 1/8"),
      ...(w.org ? [
        "",
        "<b>👔 부장단</b>",
        `${c("@전체")} 모든 과 달력에 · ${c("@사진과 @음향과")} 몇 과만`,
        `${c("!과장")} 부장단·과장 모임(참석 확인) · ${c("!부과장")} 부과장까지`,
        `${c("!과장만")} 참석 확인 없이 과장만 보게`,
        "과를 안 적으면 부장단 일정으로 올라가고, 답장의 [🏢 전체 과로 바꾸기]로 넓힐 수 있어요.",
      ] : []),
        ]),
  },
  {
    key: "look", label: "🔎 일정 보기",
    body: () => J([
      "<b>🔎 일정 보기</b>",
      "",
      "/오늘 · /내일 · /이번주 — 그날 일정",
      "/달력 — 이번 달 우리 과 달력 그림",
      "/달력 전체 — 부장단이 전체 과로 올린 일정",
      "/내일정 — 내가 담당인 업무 (번호 표시)",
      `${c("/완료 3")} — /내일정의 3번 완료 처리`,
      `${c("/검색 리허설")} — 제목으로 찾기`,
        ]),
  },
  {
    key: "rsvp", label: "🙋 참석 확인",
    body: (w) => J([
      "<b>🙋 참석 확인</b>",
      "",
      "<b>답하기</b>",
      "참석 확인 알림의 [참석] [불참] [미정] 버튼을 누르면 끝이에요.",
      "불참이면 사유를 이어서 보낼 수 있어요 (안 보내도 돼요).",
      "/응답 — 아직 답 안 한 것 모아 보기",
      ...(w.lead || w.org ? [
        "",
        "<b>받기</b>",
        `일정 뒤에 ${c("!참석")} 을 붙여 등록하면 과원에게 물어요.`,
        "/참석현황 — 누가 아직 안 했는지 보고, 버튼으로 다시 알림",
      ] : []),
        ]),
  },
  {
    key: "todo", label: "📝 할 일",
    body: (w) => J([
      "<b>📝 할 일 (TODO)</b>",
      "",
      "/할일 — 받은 TODO (번호 버튼으로 완료)",
      ...(w.lead || w.org ? [
        "",
        "<b>보내기</b>",
        `${c("/지시 연말 사진 정리 @이민욱 @강준혁 12/20")}`,
        "→ 할 일 · @받을 사람 · 기한(없어도 돼요)",
        "/지시 — 내용 없이 보내면 내가 보낸 TODO 진행 상황",
        "/점검 — 다 끝나서 내 확인을 기다리는 것",
      ] : []),
      "",
      "<b>확인 요청</b>",
      "/요청 — 나에게 온 확인 요청",
      `${c("/확인 현수막 시안 봐 주세요 @이름")} — 확인 요청 보내기`,
        ]),
  },
  {
    key: "equip", label: "📦 장비 예약",
    body: () => J([
      "<b>📦 장비 예약</b>",
      "",
      `${c("/빈장비 내일 14-16")} — 그 시간에 빌릴 수 있는 장비 (세트는 버튼으로 바로 예약)`,
      `${c("/예약 캐논 R6, 배터리(7-1) 내일 14-16")} — 예약`,
      "/내예약 — 내 예약 (반납·취소 버튼)",
      "/예약현황 — 오늘 예약 현황",
      "",
      "반납 버튼을 누르면 배터리·메모리·이상 유무를 체크하고 반납돼요.",
        ]),
  },
  {
    key: "shoot", label: "📸 촬영·과제", show: (w) => w.shoot,
    body: () => J([
      "<b>📸 촬영·과제</b>",
      "",
      "<b>촬영 등록</b> — 그냥 쓴 뒤 [📸 촬영] 버튼, 또는 " + c("/일정 … #촬영"),
      "촬영이 끝나면 진행 버튼(촬영→백업→셀렉→보정→보고)이 와요.",
      "오전 촬영은 전날 저녁에 미리 알려 줘요.",
      "",
      "<b>과제 제출</b> — 봇에 사진을 보내면 어느 과제인지 물어요 (앨범도 돼요).",
      "",
      "/주간보고 — 지난주 촬영 + 이번 주 촬영 예정",
        ]),
  },
  {
    key: "etc", label: "💬 회의록·그 밖에",
    body: () => J([
      "<b>💬 회의록·그 밖에</b>",
      "",
      "<b>회의록</b> — 회의 날 오는 안내에 답장하면 그 회의록에 적혀요.",
      `${c("/일보 오늘 한 일")} — 오늘 일간 보고에 적기`,
      "/공지 — 최근 공지",
      "/프로젝트 — 진행 중 프로젝트 D-day·내 할 일",
      "/면담 — 내 면담",
      "",
      "<b>매주 같은 일정</b> — " + c("매주 화 19-21 수업") + " 처럼 보내면 고정 일정으로",
      "",
      "<b>연결</b>",
      `${c("/연동 123456")} — 계정 연결 (코드는 HCH 설정에서)`,
      "/챗아이디 — 이 대화방 ID (과 단체방 브리핑 등록용)",
        ]),
  },
];

async function whoOf(user: SessionUser): Promise<Who> {
  const f = await featuresFor(user).catch(() => null);
  return { org: ORG.includes(user.role), lead: isDeptLead(user.role), shoot: !!f?.pipeline };
}
const homeButtons = (w: Who): TgButton[][] => {
  const list = TOPICS.filter((t) => !t.show || t.show(w)).map((t) => ({ text: t.label, data: `hp:${t.key}` }));
  const rows: TgButton[][] = [];
  for (let i = 0; i < list.length; i += 2) rows.push(list.slice(i, i + 2));
  return rows;
};
const HOME = J([
  "<b>📖 도움말</b>",
  "",
  "가장 쉬운 방법은 <b>그냥 쓰기</b>예요.",
  `${c("내일 오후 3시~5시 촬영 연습")}`,
  "이렇게 보내고 버튼만 고르면 등록돼요.",
  "",
  "👇 더 알고 싶은 기능을 눌러 주세요.",
]);

/** /도움말 첫 화면 — head를 주면 그 글을 맨 위에 (연동 완료·모르는 명령) */
export async function helpHome(user: SessionUser, head?: string): Promise<Reply> {
  return { text: head ? `${head}\n\n${HOME}` : HOME, html: true, buttons: homeButtons(await whoOf(user)) };
}

/** hp:… — 같은 메시지를 고쳐 써서 화면을 바꾼다 */
export async function handleHelpCallback(p: { user: SessionUser; chatId: string; messageId: number; callbackId: string; data: string }) {
  const key = p.data.split(":")[1];
  const w = await whoOf(p.user);
  await answerCallback(p.callbackId);
  const t = TOPICS.find((x) => x.key === key && (!x.show || x.show(w)));
  if (!t) {
    await editTelegramMessage(p.chatId, p.messageId, HOME, { html: true, buttons: homeButtons(w) });
    return;
  }
  await editTelegramMessage(p.chatId, p.messageId, t.body(w), { html: true, buttons: [[{ text: "← 처음으로", data: "hp:home" }]] });
}
