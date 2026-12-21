// 처음 쓰는 사람 안내 — 화면에 처음 들어가면 "여기를 눌러 보세요" 같은 짧은 안내가 차례로 뜬다 (components/PageGuide.tsx)
//  · path: 그 주소에 처음 들어갔을 때 / trigger: 그 data-tip 요소가 화면에 나타났을 때 (예: 일정 등록 창)
//  · step.tip: 가리킬 요소의 data-tip 값. 없거나 화면에 안 보이면(모바일 등) 가운데 아래 카드로만 보여준다
//  · 본 안내는 User.guide.seen 에 저장 — 기기를 바꿔도 다시 안 뜬다. 도움말의 [안내 다시 보기]로 처음부터
//  · who: head = 과장·부과장, member = 과원, all = 모두 (부장단·관리자는 all 만)

export type GuideStep = { tip?: string; title: string; text: string; optional?: boolean }; // optional: 가리킬 요소가 화면에 없으면(모바일) 건너뛴다
export type GuideWho = "all" | "head" | "member";
export type Guide = { id: string; path?: string; trigger?: string; who?: GuideWho; steps: GuideStep[] };

export const GUIDES: Guide[] = [
  {
    id: "home",
    path: "/home",
    steps: [
      { title: "HCH에 오신 걸 환영해요 👋", text: "화면에 처음 들어가면 이렇게 짧은 안내가 떠요. [다음]으로 넘기고, 필요 없으면 [안내 끄기]를 누르세요." },
      { tip: "start-card", title: "여기부터 하나씩", text: "처음 할 일을 순서대로 모아 뒀어요. 누르면 그 화면으로 가고, 다 하면 저절로 체크돼요.", optional: true },
      { tip: "nav", title: "메뉴", text: "메뉴에 마우스를 올리면 무엇을 하는 곳인지 설명이 나와요.", optional: true },
      { tip: "help-link", title: "막히면 사용 안내", text: "역할별 빠른 시작과 기능 설명이 있어요. 여기서 이 안내를 다시 볼 수도 있어요.", optional: true },
    ],
  },
  {
    id: "calendar",
    path: "/calendar",
    steps: [
      { tip: "cal-add", title: "일정 추가", text: "눌러서 우리 과 일정을 올려요. 달력의 날짜 칸을 눌러도 돼요." },
      { tip: "cal-views", title: "보기 바꾸기", text: "월·주·일·목록으로 바꿔 볼 수 있어요.", optional: true },
      { tip: "cal-absence", title: "🏖 부재", text: "연차·출장처럼 자리에 없는 날을 적어 두면, 그날 담당자로 고를 때 경고가 떠요." },
      { tip: "cal-bulk", title: "여러 개 등록", text: "정리해 둔 일정 목록을 붙여 넣어 한 번에 올려요. (과장·부과장)", optional: true },
    ],
  },
  {
    id: "task-form",
    trigger: "task-form",
    steps: [
      { tip: "form-category", title: "분류만 고르면 돼요", text: "📸 촬영 분류를 고르면 촬영 진행이, 모임 분류를 고르면 참석 확인이 저절로 켜져요. 나머지는 그대로 둬도 괜찮아요." },
      { tip: "form-certainty", title: "확정 · 미정", text: "보통은 확정 그대로. 날짜가 바뀔 수 있으면 미정 — 점선으로 보이고 알림이 안 가요." },
      { tip: "form-assignees", title: "담당자", text: "고른 사람에게 텔레그램 알림이 가요. 촬영을 담당자 없이 올리면 과원에게 촬영 가능 여부를 물어봐요." },
      { tip: "form-more", title: "추가 옵션", text: "반복·우선순위는 필요할 때만 펼쳐요." },
    ],
  },
  {
    id: "admin-dept",
    path: "/admin/dept",
    who: "head",
    steps: [
      { tip: "dept-overview", title: "우리 과 설정은 여기", text: "분류·장비·가입 승인으로 바로 가고, 아래에서 촬영 진행 단계와 우리 과 메뉴를 바꿔요. 과 사람 모두에게 적용돼요." },
    ],
  },
  {
    id: "personal",
    path: "/personal",
    steps: [
      { title: "내 캘린더", text: "나만 보는 개인 일정과 내가 담당인 과 일정이 함께 보여요. 과 전체 일정은 [달력]에서 봐요." },
      { title: "🔁 고정 일정", text: "회사·수업·알바처럼 매주 바쁜 시간을 적어 두면 면담 시간 추천·모임 날짜·담당자 배정 때 피해 가요." },
    ],
  },
  {
    id: "resources",
    path: "/resources",
    steps: [
      { title: "장비 예약", text: "행은 장비, 가로는 시간이에요. 빈 곳을 누르거나 끌어서 바로 예약해요. 일정에서 장비를 고르면 여기에도 같이 잡혀요." },
    ],
  },
  {
    id: "directives",
    path: "/directives",
    steps: [
      { title: "TODO = 맡기는 할 일", text: "과장이 과원에게 할 일을 보내고, 받은 사람이 다 하면 동그라미를 눌러 완료해요. 그냥 물어볼 것은 [확인 필요]에 적어요." },
    ],
  },
  {
    id: "memos",
    path: "/memos",
    steps: [
      { title: "확인 필요 = 물어볼 것", text: "누구에게 확인·논의·결정할 것을 적어 두면 그 사람에게 알림이 가고 답을 받아요. 일을 맡길 때는 [TODO]를 써요." },
    ],
  },
  {
    id: "collab",
    path: "/collab",
    steps: [
      { title: "협업 요청 = 다른 과에 부탁", text: "다른 과에 도움을 요청하고 받은 요청을 처리해요. 우리 과 안의 할 일은 [TODO], 물어볼 것은 [확인 필요]예요." },
    ],
  },
  {
    id: "pipeline",
    path: "/pipeline",
    steps: [
      { title: "촬영 진행", text: "📸 촬영 분류로 올린 일정이 여기 저절로 올라와요. 담당자가 촬영 → … → 보고 단계를 차례로 체크해요." },
    ],
  },
];

// 안내 카드 말고도 "한 번 보여 줬음"을 저장하는 것 — 모바일 앱 설치 배너
export const EXTRA_SEEN_IDS = ["install-banner"];
export const GUIDE_IDS = [...GUIDES.map((g) => g.id), ...EXTRA_SEEN_IDS];
