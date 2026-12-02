import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";

export const dynamic = "force-dynamic";

// 사용 안내 — 정적 가이드 (모든 로그인 사용자)

function Sec({ id, icon, tint, title, tag, children }: {
  id: string; icon: IconName; tint: string; title: string; tag?: string; children: React.ReactNode;
}) {
  return (
    <section id={id} className="help-sec card">
      <div className="help-sec-head">
        <span className="help-sec-ico" style={{ background: `color-mix(in srgb, ${tint} 11%, transparent)`, color: tint }}>
          <Icon name={icon} size={16} />
        </span>
        <h2>{title}</h2>
        {tag && <span className="help-tag">{tag}</span>}
      </div>
      {children}
    </section>
  );
}

function Row({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <div className="help-row">
      <b className="help-row-k">{k}</b>
      <p className="help-row-v">{children}</p>
    </div>
  );
}

export default function HelpPage() {
  const toc = [
    ["start", "시작하기"],
    ["calendar", "달력·업무"],
    ["personal", "내 캘린더"],
    ["pipeline", "촬영 진행"],
    ["team", "과원 일정"],
    ["resources", "장비 예약"],
    ["assignments", "과제"],
    ["stats", "통계"],
    ["contests", "공모전·전시"],
    ["events", "행사"],
    ["todo", "TODO"],
    ["notices", "공지·피드백"],
    ["telegram", "텔레그램"],
    ["ical", "캘린더 구독"],
    ["depts", "여러 과"],
    ["roles", "권한"],
    ["tips", "팁"],
  ] as const;

  return (
    <div className="help">
      <h1 className="help-title">사용 안내</h1>
      <p className="help-sub">문화부 각 과의 일정·장비·행사를 한곳에서 관리해요.<br />처음이라면 시작하기부터, 궁금한 기능은 목차에서 골라 보세요.</p>

      <nav className="help-toc" aria-label="목차">
        {toc.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="help-toc-chip">{label}</a>
        ))}
      </nav>

      <Sec id="start" icon="home" tint="var(--primary)" title="시작하기">
        <div className="help-rows">
          <Row k="1. 가입">이름·이메일·<b>소속</b>·직급으로 신청하면 그 과 과장이 승인해요. 부장·총교관·서무는 소속에서 <b>부장단</b>을 고르면 관리자나 부장단이 승인해요. 승인 후 바로 로그인.</Row>
          <Row k="2. 홈 꾸미기">홈의 <b>위젯 편집</b>으로 미니 달력, 내 담당 업무, 오늘 예약을 원하는 순서로 배치해요.</Row>
          <Row k="3. 알림 연결"><Link href="/settings">설정</Link>에서 텔레그램(알림·명령)과 캘린더 구독(폰 연동)을 켜면 준비 끝.</Row>
        </div>
        <p className="help-note">
          <b>설정은 어디에?</b> 왼쪽 아래(모바일은 오른쪽 위)에 있는 <b>내 이름 동그라미(⚙)</b>를 누르면 내 계정 설정이 열려요.
          이름·비밀번호 변경, 텔레그램 연동, 캘린더 구독을 여기서 해요.
        </p>
      </Sec>

      <Sec id="calendar" icon="calendar" tint="var(--primary)" title="달력 · 업무">
        <div className="help-rows">
          <Row k="등록">제목·기간·담당자를 넣어 우리 과 일정을 올려요(부장단은 어느 과 일정인지 골라요). 매일·매주·매월 <b>반복</b>도 등록할 때 설정해요.</Row>
          <Row k="중복 방지">같은 기간에 비슷한 제목의 일정이 이미 있으면 등록 전에 알려드려요. 같은 촬영이면 새로 만들지 말고 기존 일정에 담당자만 추가하세요.</Row>
          <Row k="장비 연동">대여 장비를 고르면 그 시간에 자원 예약이 함께 잡혀요. <b>📦 세트</b>를 누르면 묶인 장비가 한 번에 선택돼요. 장비마다 <b>담당자</b>를 정하면 반납 책임도 그 사람에게 넘어가요.</Row>
          <Row k="진행">일정을 클릭해 상태(예정·진행중·완료·보류)를 바꾸고 댓글을 남겨요. 달력에서 <b>드래그</b>로 날짜를 옮길 수 있어요.</Row>
          <Row k="참석 확인">모임 일정은 <b>참석 확인 받기</b>를 켜면 그 과 과원 전체에게 참석·불참·미정을 묻는 알림이 가요(분류가 "모임"이면 자동으로 켜져요). 텔레그램 버튼이나 일정 상세·홈에서 답하고, 일정 상세에서 명단·불참 사유를 봐요. 응답 마감일 아침에 미응답자에게 한 번 더 알림이 가요.</Row>
          <Row k="촬영 가능 여부">촬영을 <b>담당자 없이</b> 올리면 <b>📸 촬영 가능 여부 묻기</b>가 켜져 과원 전체에게 가능·불가·미정을 물어요(텔레그램 버튼으로도 답해요). 과장은 일정 상세에서 가능한 사람 옆 <b>담당자로 지정</b>을 누르면 바로 담당자가 되고, 묻기는 마감돼요. 이미 올린 촬영도 일정 상세에서 물어볼 수 있어요.</Row>
          <Row k="필터">분류·상태·내 일정만 골라 보거나 목록 보기로 전환해요. 부장단은 과별로도 골라 봐요.</Row>
          <Row k="복구">삭제한 업무는 30일간 <b>휴지통</b>에 남아요. 달력 상단에서 되살릴 수 있어요.</Row>
        </div>
        <p className="help-note">담당자 이름에 🏖가 있으면 그 기간 연차·출장 중이라는 뜻이에요. 지정하면 경고로 알려드려요.</p>
      </Sec>

      <Sec id="personal" icon="userLine" tint="#8b5cf6" title="내 캘린더">
        <div className="help-rows">
          <Row k="개인 일정">병원·경조사처럼 나만 보면 되는 일정을 따로 관리해요. 텔레그램 <code>/개인 병원 내일 15-16</code>으로도 등록돼요.</Row>
          <Row k="반복">등록할 때 매일·매주·격주·매월 <b>반복</b>을 고르면 종료일(최대 1년)까지 한 번에 들어가요. 수정·삭제할 때 이 일정만 / 이후 모두 / 전체 중에 골라요.</Row>
          <Row k="공개 범위">본인, 과장(과원 것), 시스템 관리자까지만 볼 수 있어요. 부장단은 과장의 캘린더만 볼 수 있어요.</Row>
        </div>
      </Sec>

      <Sec id="pipeline" icon="check" tint="#7c5cff" title="촬영 진행" tag="켠 과만">
        <div className="help-rows">
          <Row k="단계">촬영 → 백업 → 셀렉 → 보정 → 보고 순서로 체크해요. 뒤 단계를 체크하면 앞 단계도 함께 체크돼요.</Row>
          <Row k="켜기">분류가 <b>촬영</b>인 일정은 자동으로 켜지고, 다른 일정은 등록할 때 "촬영 진행 관리"를 켜면 돼요. 일정 상세 창에서도 바로 체크할 수 있어요.</Row>
          <Row k="당일 알림">촬영 당일 아침 9시에 담당자에게 시간·장소·함께 가는 사람·장비(내가 챙길 장비 포함)가 정리된 알림이 가요.</Row>
          <Row k="셀렉 마감">셀렉을 바로 못 하면 카드의 <b>+ 셀렉 마감</b>(또는 일정 상세)에 날짜를 적어두세요. 마감 당일·지연 시 담당자에게 알림이 가요.</Row>
          <Row k="보고 마감">기본은 촬영 끝난 뒤 7일이에요. 마감일·지연되면 담당자에게 알림이 가고, 보고를 체크하면 일정이 완료되고 연동 장비도 반납돼요.</Row>
        </div>
      </Sec>

      <Sec id="team" icon="users" tint="#12b3a6" title="과원 일정">
        <div className="help-rows">
          <Row k="겹쳐보기">과원들의 개인 일정을 색으로 구분해 한 달력에 모아 봐요. 이름 칩으로 켜고 끌 수 있어요.</Row>
          <Row k="볼 수 있는 사람">과장·부과장은 우리 과, 부장단은 과를 골라서 봐요.</Row>
        </div>
      </Sec>

      <Sec id="resources" icon="resources" tint="#e8951b" title="자원 · 장비 예약">
        <div className="help-rows">
          <Row k="타임라인">행은 장비, 가로는 시간이에요. 왼쪽에서 분류를 고르고, <b>장비 이름을 누르면 주간 보기</b>로 들어가요.</Row>
          <Row k="바로 예약">빈 곳을 클릭하면 그 시각부터, <b>드래그하면 끌어놓은 시간대 그대로</b> 예약 창이 열려요. 겹치면 빨간 경고가 떠요.</Row>
          <Row k="끌어서 수정">내 예약 막대는 좌우로 끌어 시간을 옮기고, 끝을 잡아 늘리거나 줄여요. 모바일은 길게 누른 뒤 끌어요.</Row>
          <Row k="과 장비">장비마다 <b>관리하는 과</b>가 있어요. 장비와 예약 현황은 모든 과가 함께 봐요. 장비 추가·수정·삭제는 <b>그 과 과장</b>이 관리자 → 자원 관리에서 해요(다른 과 장비는 보기만).</Row>
          <Row k="다른 과 장비 빌리기">다른 과 장비(이름 옆에 과 이름)를 예약하면 <b>그 과 과장에게 대여 요청</b>이 가요. 요청 중에는 그 시간이 ⏳ 점선으로 잡혀 있고, 승인되면 대여가 확정, 거절되면 풀려요. 결과는 알림으로 와요. 과장은 자원 예약 화면 위 <b>📥 승인할 대여 요청</b>에서 승인·거절해요.</Row>
          <Row k="여러 개 대여">[예약하기]에서 카메라·렌즈·배터리를 한 번에 고르거나, <b>📦 세트</b>를 눌러 묶음째 골라요. 세트는 관리자 → 장비에서 만들어요.</Row>
          <Row k="반납">예약자 본인, 장비 담당자, 그 과 과장, 부장단이 처리해요. 반납할 때 <b>체크리스트</b>(배터리 충전·메모리 백업/포맷·이상 유무)를 확인하고, 문제가 있으면 적어주세요 — 장비 담당자와 과장에게 바로 알림이 가요. 미반납이면 아침에 텔레그램 [반납] 버튼이 와요.</Row>
          <Row k="편의">자주 쓰는 장비는 ★ 즐겨찾기로 고정하고, "빈 장비만"으로 비어 있는 것만 골라 봐요. 수리중 장비는 빗금으로 표시돼요.</Row>
        </div>
      </Sec>

      <Sec id="events" icon="board" tint="#f0466e" title="행사 관리">
        <div className="help-rows">
          <Row k="알아야 할 내용">집합 시간·장소, 촬영 주의(플래시 금지 등), 복장, 납품, 현장 연락처를 적어둬요. 비워둔 항목은 보이지 않아요.</Row>
          <Row k="포지션"><em>(포지션 기능을 켠 과)</em> 중앙·상수·하수·부감·3층처럼 촬영 당일 서 있을 위치에 사람을 배정해요. 배정되면 알림이 가고 <b>내 캘린더</b>에 행사일이 표시되며, 행사 당일 아침 9시에 내 포지션·집합·촬영 주의가 정리된 알림이 와요.</Row>
          <Row k="식순">진행 순서를 시간표로 적고, 꼭 찍어야 하는 순간은 <b>⭐필수 컷</b>으로 표시해요.</Row>
          <Row k="할 일 보드">할 일 → 진행중 → 보류 → 완료 보드예요. 담당자·마감일을 붙이면 마감일 아침에 알림이 가고, 내 캘린더에도 표시돼요.</Row>
          <Row k="정리">끝난 행사는 종료(보관)해요. 매년 하는 행사는 복제하면 할 일·식순·포지션 자리가 그대로 복사되고 사람만 비워져요. 삭제해도 30일 안엔 복구돼요.</Row>
        </div>
      </Sec>

      <Sec id="assignments" icon="camera" tint="#f59e0b" title="과제" tag="켠 과만">
        <div className="help-rows">
          <Row k="출제">과장·부과장이 레퍼런스 사진과 컨셉을 올리면 과원에게 알림이 가요.</Row>
          <Row k="제출·점검">과원은 사진을 올려 제출하고, 과장은 점검 모드에서 레퍼런스와 나란히 보며 피드백을 남겨요.</Row>
          <Row k="다른 레퍼런스">과제 레퍼런스 말고 다른 사진을 보고 찍었다면, 제출할 때 오른쪽 위 <b>다른 레퍼런스 참고</b>를 체크하고 그 사진을 함께 올려요. 점검 모드에서는 그 사진과 나란히 비교돼요.</Row>
          <Row k="마감 알림">마감일 일주일 전 아침 9시에 아직 제출하지 않은 과원에게 알림이 가요. 마감일을 바꾸면 새 마감일 기준으로 다시 알려요.</Row>
          <Row k="베스트 컷">잘 찍은 사진에 ★를 누르면 베스트 컷으로 선정돼요. 선정되면 본인에게 알림이 가고, 과제 목록의 <b>★ 베스트 컷</b> 탭에 모여요.</Row>
        </div>
      </Sec>

      <Sec id="stats" icon="chart" tint="#0ea5e9" title="통계" tag="과장 이상 · 켠 과만">
        <div className="help-rows">
          <Row k="촬영">월별 촬영 건수, 평균 보고 소요일과 지연 건수를 봐요.</Row>
          <Row k="부담 균형">사람별 촬영 횟수·시간·주말·야간 촬영과 마지막·다음 촬영을 한 표로 봐요. 평균의 1.5배 이상이면 <b>많음</b>, 3주 넘게 촬영이 없으면 <b>N주째 없음</b>으로 표시돼 배정할 때 참고해요.</Row>
          <Row k="장비">장비별 가동률(실제로 빌려간 시간 비율)과 대여 횟수를 봐요. 일찍 반납하면 반납 시각까지만 계산돼요.</Row>
          <Row k="기간">위쪽에서 최근 3·6·12개월을 골라요.</Row>
        </div>
      </Sec>

      <Sec id="contests" icon="trophy" tint="#f5a524" title="공모전 · 전시" tag="켠 과만">
        <div className="help-rows">
          <Row k="관심 분야">과마다 <b>사진·영상·디자인·음악</b> 중 관심 분야를 골라요(관리자 → 과 관리 → 공모전·전시). 우리 과 분야의 공모전·전시만 보이고 알림도 그것만 가요. 분야가 여럿이면 위쪽에서 분야를 골라 볼 수 있어요.</Row>
          <Row k="모아 보기">매일 아침 7시쯤 위비티·콘테스트코리아에서 제목에 분야 단어가 들어간 공모전을 모아 와요. 마감 임박순으로 D-day·주최·접수 기간·시상과 접수 페이지 링크를 보여줘요.</Row>
          <Row k="새 공모전 알림">새 공모전·전시가 생긴 날 아침에 한 번에 알림이 가요(설정 → 텔레그램 알림에서 끌 수 있어요).</Row>
          <Row k="서울">대회 지역·주최·소개에 서울이 나오면 <b>서울</b> 표시가 붙어요. <b>서울만</b>을 누르면 그것만 보여요. 자동 판단이라 틀릴 수 있어요.</Row>
          <Row k="하고 싶어요 · 가고 싶어요">공모전에는 <b>🙋 하고 싶어요</b>, 전시에는 <b>🙋 가고 싶어요</b>를 눌러 체크해요. 카드 아래에 <b>우리 과</b>에서 체크한 사람 이름이 보이고(부장단은 모두), <b>하고 싶은 / 가고 싶은</b> 탭에 체크가 많은 순으로 모여요. 다시 누르면 취소돼요.</Row>
          <Row k="서울 전시">위쪽 <b>🖼 서울 전시</b>로 바꾸면 서울문화포털에 올라온 분야 전시를 진행 중 / 곧 시작으로 나눠 봐요. 사진 분야는 뮤지엄한미·KP갤러리·그라운드시소(서울 지점 사진전) 전시도 함께 모아요. 무료만·자치구로 거를 수 있어요. 그 밖의 작은 갤러리 전시는 빠질 수 있어요.</Row>
          <Row k="지금 확인">과장·부과장은 <b>지금 확인</b>으로 바로 다시 모아 올 수 있어요. 이때 찾은 공모전 알림은 다음 날 아침에 가요.</Row>
        </div>
      </Sec>

      <Sec id="todo" icon="inbox" tint="#3182f6" title="TODO" tag="과장·부과장 → 과원">
        <div className="help-rows">
          <Row k="보내기">과장이 할 일을 쓰고 받을 과원을 골라 보내요(과원 전체 선택 가능, 사람마다 담당 내용 적기). 받은 과원에게 알림이 가요.</Row>
          <Row k="받은 TODO">과원은 TODO 메뉴에서 <b>나에게 온 것만</b> 보여요. 다 하면 <b>완료</b>를 누르면 과장에게 알림이 가요. 모두 완료하면 TODO도 자동으로 완료돼요.</Row>
          <Row k="확인">과장 화면에는 사람별 <b>읽음/안 읽음</b>과 완료 수(예: 완료 3/5)가 보여요. 필요하면 <b>일정으로 등록</b>해요 — <b>과 일정</b>(달력, 과원 모두 봄) 또는 <b>개인 일정</b>(그 과원의 내 캘린더) 중에서 골라요. 과원도 받은 TODO를 <b>내 캘린더에 추가</b>할 수 있어요. 마감일 아침에는 아직 안 한 사람에게 알림이 가요.</Row>
        </div>
      </Sec>

      <Sec id="notices" icon="megaphone" tint="#f0466e" title="공지사항 · 피드백">
        <div className="help-rows">
          <Row k="공지사항">과장은 우리 과 공지를, 부장단·관리자는 특정 과 또는 <b>📢 전체 공지</b>를 올려요. 공지사항 화면은 <b>📢 전체 공지</b>와 <b>과 공지</b> 탭으로 나뉘고, 새 공지가 있는 탭에 빨간 점이 붙어요. 새 공지가 올라오면 알림이 가고, 안 읽은 공지는 메뉴에 숫자로 표시돼요. 중요한 공지는 📌 고정으로 맨 위에 둬요.</Row>
          <Row k="피드백">쓰다가 느낀 <b>기능 제안 · 버그 · 개선사항</b>을 누구나 남길 수 있어요. 다른 사람 피드백에 👍 공감과 댓글도 달 수 있어요.</Row>
          <Row k="처리">남긴 피드백은 접수 → 진행중 → 반영 완료 순으로 처리되고, 상태가 바뀌면 작성자에게 알림이 가요.</Row>
        </div>
      </Sec>

      <Sec id="telegram" icon="bell" tint="#229ed9" title="텔레그램 봇">
        <div className="help-rows">
          <Row k="연동"><Link href="/settings">설정</Link>에서 코드를 발급받아 <b>@teamcal_noti_bot</b>에게 <code>/연동 123456</code>을 보내면 연결돼요.</Row>
          <Row k="알림">담당 배정·마감·지연·장비 알림이 와요. 설정에서 종류별로 켜고 끌 수 있어요.</Row>
          <Row k="과 브리핑">그룹방에 봇을 초대하고 <code>/챗아이디</code>로 확인한 ID를 관리자에게 전달하면, 매일 아침 과 브리핑이 와요.</Row>
        </div>
        <div className="help-tbl-wrap">
          <table className="help-tbl">
            <thead><tr><th>명령</th><th>하는 일</th></tr></thead>
            <tbody>
              <tr><td><code>/일정 제목 날짜 시간</code></td><td>과 일정 등록 — <code>담당:이름</code> <code>장비:이름</code> 옵션, 줄바꿈으로 최대 30건 한 번에. 비슷한 일정이 있으면 버튼으로 참여, 제목 앞 <code>!</code>는 강제 등록</td></tr>
              <tr><td><code>/개인 제목 날짜 시간</code></td><td>내 캘린더에 개인 일정 등록 — 줄바꿈으로 여러 건 한 번에</td></tr>
              <tr><td><code>/예약 장비명 날짜 시간</code></td><td>장비 예약 — 쉼표로 여러 개, 세트 이름을 쓰면 세트째</td></tr>
              <tr><td><code>/오늘 · /내일 · /이번주</code></td><td>일정 조회</td></tr>
              <tr><td><code>/주간보고</code></td><td>지난주 촬영 + 이번 주 촬영 예정 (날짜·시간·장소·촬영 인원) — 매주 월요일 9시 과장·부과장에게 자동 발송</td></tr>
              <tr><td><code>/빈장비 내일 14-16</code></td><td>그 시간에 빌릴 수 있는 장비·세트 — 세트는 버튼으로 바로 예약</td></tr>
              <tr><td>/ 없이 그냥 쓰기</td><td>봇과의 1:1 대화방에 &ldquo;내일 오후 3시~5시 촬영 연습&rdquo;처럼 보내면 개인 일정·과 일정·📸 촬영 중 골라 등록</td></tr>
              <tr><td>사진 보내기</td><td>봇에게 사진(앨범 가능)을 보내면 진행 중인 과제를 골라 바로 제출</td></tr>
              <tr><td>촬영 진행 버튼</td><td>촬영이 끝나고 30분 뒤 담당자에게 [촬영 완료] → [백업 완료] → … → [보고 완료] 버튼이 차례로 와요</td></tr>
              <tr><td>장비 반납</td><td>[반납] 버튼 → 배터리 충전·메모리 백업·이상 유무 체크 → 반납. 이상이 있으면 내용을 보내면 장비 담당·과장에게 알림</td></tr>
              <tr><td>전날 저녁 안내</td><td>오전 10시 전에 시작하는 촬영은 전날 저녁에 시간·장소·장비를 미리 안내</td></tr>
              <tr><td><code>/내일정</code></td><td>내 담당 업무 (번호 표시)</td></tr>
              <tr><td><code>/완료 3</code></td><td>번호나 제목으로 완료 처리</td></tr>
              <tr><td><code>/검색 키워드</code></td><td>일정 제목 검색</td></tr>
              <tr><td><code>/내예약</code></td><td>내 장비 예약 — 반납·취소 버튼</td></tr>
              <tr><td><code>/예약현황 7/20</code></td><td>날짜별 장비 예약 현황</td></tr>
            </tbody>
          </table>
        </div>
      </Sec>

      <Sec id="ical" icon="clock" tint="#22c55e" title="캘린더 구독">
        <div className="help-rows">
          <Row k="연결"><Link href="/settings">설정</Link>에서 구독 URL을 발급받아 구글 캘린더(URL로 추가)나 아이폰(구독 캘린더 추가)에 붙여넣어요.</Row>
          <Row k="내용">내 담당 업무와 개인 일정이 폰 기본 캘린더에 나타나요. 갱신은 캘린더 앱 주기를 따라요.</Row>
          <Row k="보안">URL을 아는 사람은 내 일정을 볼 수 있어요. 유출됐다면 재발급하면 이전 주소는 바로 무효가 돼요.</Row>
        </div>
      </Sec>

      <Sec id="depts" icon="users" tint="#12b3a6" title="여러 과">
        <div className="help-rows">
          <Row k="과별로">과장·부과장·과원은 <b>우리 과</b> 일정·행사·장비·공지·TODO만 봐요. 다른 과 일정은 보이지 않아요.</Row>
          <Row k="부장단">모든 과를 보고, 달력·통계·과원 일정에서 과를 골라 볼 수 있어요. 일정·행사·예약을 등록할 때는 어느 과 것인지 골라요.</Row>
          <Row k="과별 기능">촬영 진행·과제·행사 포지션·촬영 통계·공모전·전시는 과마다 켜고 끌 수 있어요(관리자 → 과 관리). 꺼진 과에는 메뉴가 보이지 않아요.</Row>
          <Row k="분류">일정 분류는 <b>과 전용</b> 또는 <b>전체 공통</b>이에요. 과장·부과장은 관리자 → 카테고리에서 <b>우리 과 분류</b>를 직접 추가·수정해요. 등록 창에는 그 과 분류와 공통 분류만 보여요.</Row>
          <Row k="텔레그램">부장단이 봇으로 일정을 등록할 때는 <code>@과명</code>을 붙여요. 예) <code>/일정 회의 내일 14-15 @사진과</code></Row>
        </div>
      </Sec>

      <Sec id="roles" icon="admin" tint="#64748b" title="권한 한눈에">
        <div className="help-tbl-wrap">
          <table className="help-tbl help-roles">
            <thead>
              <tr><th></th><th>과원</th><th>부과장</th><th>과장</th><th>부장단</th><th>시스템 관리자</th></tr>
            </thead>
            <tbody>
              <tr><td>보는 범위</td><td>우리 과</td><td>우리 과</td><td>우리 과</td><td>전체 과</td><td>전체 과</td></tr>
              <tr><td>일정 조회·등록</td><td>가능</td><td>가능</td><td>가능</td><td>가능</td><td>가능</td></tr>
              <tr><td>일정 수정</td><td>본인 등록건</td><td>전체</td><td>전체</td><td>전체</td><td>전체</td></tr>
              <tr><td>일정 삭제</td><td>본인 등록건</td><td>전체</td><td>전체</td><td>본인 등록건</td><td>전체</td></tr>
              <tr><td>촬영 진행 체크</td><td>담당 건</td><td>전체</td><td>전체</td><td>전체</td><td>전체</td></tr>
              <tr><td>개인 캘린더 열람</td><td>본인</td><td>본인·과원</td><td>본인·과원</td><td>본인·과장·부과장</td><td>전체</td></tr>
              <tr><td>TODO</td><td>받기·완료</td><td>보내기</td><td>보내기</td><td>—</td><td>전체</td></tr>
              <tr><td>공지 작성</td><td>—</td><td>우리 과</td><td>우리 과</td><td>과별·전체</td><td>과별·전체</td></tr>
              <tr><td>과제</td><td>제출</td><td>출제·점검</td><td>출제·점검</td><td>열람</td><td>전체</td></tr>
              <tr><td>통계</td><td>—</td><td>가능</td><td>가능</td><td>가능</td><td>가능</td></tr>
              <tr><td>가입 승인</td><td>—</td><td>우리 과</td><td>우리 과</td><td>가능</td><td>가능</td></tr>
              <tr><td>분류(카테고리)</td><td>—</td><td>우리 과</td><td>우리 과</td><td>전체·공통</td><td>전체·공통</td></tr>
            </tbody>
          </table>
        </div>
        <p className="help-note">부과장은 과장이 없을 때 대신할 수 있도록 과장과 같은 권한이에요. 장비 예약은 누구나 할 수 있고, 업무 상태 변경은 담당자 본인도 항상 가능해요.</p>
      </Sec>

      <Sec id="tips" icon="check" tint="#0ea5e9" title="팁">
        <div className="help-rows">
          <Row k="빠른 검색"><kbd>Ctrl</kbd> + <kbd>K</kbd>로 어디서든 검색 창을 열어요. 방향키로 고르고 Enter로 이동해요.</Row>
          <Row k="촬영 목록">메뉴 <b>촬영 → 촬영 목록</b>에서 지금까지 한 촬영을 날짜·제목·촬영자·장소로 찾아요. 기간(지난 촬영·다가오는 촬영·올해 등)과 촬영자로 거르고, 촬영자 이름을 누르면 그 사람 촬영만 봐요.</Row>
          <Row k="메뉴 정리">메뉴는 일정·촬영·업무·소식으로 묶여 있어요. 과에서 안 쓰는 메뉴는 과장·부과장이 <b>내 계정 → 우리 과 메뉴</b>에서(관리자는 과 관리에서) 꺼서 과 사람 모두에게 숨길 수 있어요.</Row>
          <Row k="창 닫기"><kbd>ESC</kbd>나 바깥을 클릭하면 어떤 창이든 닫혀요.</Row>
          <Row k="자동 반영">다른 사람이 등록·수정하면 새로고침 없이 몇 초 안에 화면에 나타나요.</Row>
          <Row k="비밀번호">잊었다면 관리자에게 임시 비밀번호 발급을 요청하세요.</Row>
        </div>
      </Sec>
    </div>
  );
}
