// 공모전·전시 관심 분야 — 과마다 고른다 (Team.contestFields). 화면·서버 양쪽에서 쓰므로 서버 의존성 없음.
//  · contest: 공모전 제목에 이 단어가 있으면 그 분야
//  · exhibit: 전시 제목·장소·작가에 이 단어가 있으면 그 분야
//  · wevity / contestkorea: 그 분야 공모전이 올라오는 사이트 분류 (여러 분야가 같은 분류를 쓸 수 있다)

export const FIELD_KEYS = ["photo", "video", "design", "sound", "art", "stage", "writing", "planning", "activity"] as const;
// 처음부터 있던 4개 분야 — 과 이름으로 짐작이 안 될 때의 기본값, 넓힌 첫 며칠의 NEW·알림 기준
const LEGACY: readonly string[] = ["photo", "video", "design", "sound"];
export type FieldKey = (typeof FIELD_KEYS)[number];

export const FIELDS: Record<FieldKey, { label: string; emoji: string; contest: RegExp; exclude?: RegExp; exhibit: RegExp; wevity: number[]; contestkorea: string[] }> = {
  photo: {
    label: "사진",
    emoji: "📷",
    contest: /사진|포토|photo|촬영|출사|스냅/i,
    exhibit: /사진|포토|photo|필름 ?카메라/i,
    wevity: [10],
    contestkorea: ["031210001"],
  },
  video: {
    label: "영상",
    emoji: "🎬",
    contest: /영상|ucc|숏폼|쇼츠|숏츠|릴스|영화|단편|다큐|뮤직비디오|브이로그|vlog|video|film|movie|애니메이션/i,
    exhibit: /영상|미디어 ?아트|무빙 ?이미지|필름|영화|video|film|애니메이션/i,
    wevity: [10],
    contestkorea: ["031210001"],
  },
  design: {
    label: "디자인",
    emoji: "🎨",
    contest: /디자인|포스터|캐릭터|로고|일러스트|브랜딩|타이포|굿즈|패키지|엠블럼|웹툰|design|poster/i,
    exhibit: /디자인|포스터|타이포|그래픽|일러스트|브랜딩|design|graphic/i,
    wevity: [19],
    contestkorea: ["030610001"],
  },
  sound: {
    label: "음악·음향",
    emoji: "🎧",
    contest: /음악|음향|사운드|작곡|작사|음원|cm ?송|로고송|bgm|징글|오디오|music|sound/i,
    // 가창·연주 대회(가요제·노래자랑·콩쿠르·합창)는 음향 업무와 거리가 멀어 뺀다 — 작곡·음향·사운드가 같이 있으면 남긴다
    exclude: /^(?!.*(작곡|음향|사운드|sound)).*(가요제|노래자랑|콩쿠르|콩쿨|합창)/i,
    exhibit: /사운드|음악|소리|오디오|음향|sound|music|audio/i,
    wevity: [26],
    contestkorea: ["030910001"],
  },
  // ── 2026-12 추가 — 모든 과가 쓰게 되면서. 공모전은 두 사이트 전체 목록에서 모으므로 분류 목록은 따로 읽지 않는다 ──
  art: {
    label: "미술·공예",
    emoji: "🖼",
    contest: /미술|회화|그림|드로잉|공예|조각|서예|캘리|도예|도자|판화|수채화|유화|페인팅|아트|작가 ?모집|\bart\b|painting|craft/i,
    exhibit: /미술|회화|조각|공예|서예|도예|도자|판화|드로잉|페인팅|수채|유화|민화|painting|sculpture|craft/i,
    wevity: [],
    contestkorea: [],
  },
  stage: {
    label: "공연·무대",
    emoji: "🎭",
    contest: /연극|뮤지컬|무용|댄스|공연|연기|희곡|무대|퍼포먼스|버스킹|마술|가요제|노래자랑|콩쿠르|콩쿨|합창|오디션|국악|동요/i,
    exhibit: /공연|무대|연극|무용|퍼포먼스|performance/i,
    wevity: [],
    contestkorea: [],
  },
  writing: {
    label: "글·문학",
    emoji: "✍️",
    contest: /수기|에세이|시나리오|소설|문학|백일장|글짓기|독후감|동화|산문|수필|논술|논문|작문|문예|원고|스토리 ?공모|시 ?(공모|부문|창작)|글 ?공모|사연/i,
    exhibit: /문학|시인|소설가|도서|출판|활자|타이포 ?북/i,
    wevity: [],
    contestkorea: [],
  },
  planning: {
    label: "기획·아이디어",
    emoji: "💡",
    contest: /아이디어|기획|마케팅|광고|네이밍|슬로건|정책 ?제안|제안 ?공모|창업|카피|비즈니스|사업 ?계획|캠페인|해커톤/i,
    exhibit: /(?!)/,
    wevity: [],
    contestkorea: [],
  },
  activity: {
    label: "대외활동·봉사",
    emoji: "🙌",
    contest: /서포터즈|기자단|홍보단|알림단|대외활동|봉사|앰배서더|ambassador|모니터링?단|체험단|원정대|멘토링|멘토 ?모집|참가자 ?모집|청년 ?모집|대학생 ?모집|\d+기 ?모집/i,
    exhibit: /(?!)/,
    wevity: [],
    contestkorea: [],
  },
};

// 클래스(강좌·체험) 제목·분류 → 분야. 공모전보다 넓게 — 도구 이름(라이트룸·프리미어·피그마 등)도 본다
const KLASS: Record<FieldKey, RegExp> = {
  photo: /사진|포토|카메라|촬영|출사|스냅|라이트룸|lightroom|인생 ?샷|필름 ?현상|암실|photo/i,
  video: /영상|유튜브|youtube|숏폼|쇼츠|릴스|브이로그|vlog|프리미어|다빈치|캡컷|capcut|애니메이션|스톱 ?모션|1인 ?미디어|크리에이터|영화 ?(제작|만들기|교실)|video/i,
  design: /디자인|일러스트|드로잉|캘리|포스터|타이포|브랜딩|굿즈|포토샵|photoshop|피그마|figma|캔바|canva|그래픽|웹툰|프로크리에이트|design/i,
  sound: /음악|음향|사운드|작곡|미디 ?(작곡|음악)|midi|레코딩|녹음|오디오|팟캐스트|디제잉|\bdj\b|비트 ?메이킹|우쿨렐레|피아노|보컬|밴드|악기|기타 ?(교실|레슨|강좌|연주)|music|sound/i,
  art: /미술|회화|그림|드로잉|공예|조각|서예|캘리|도예|도자|판화|수채화|유화|민화|페인팅|목공|가죽|뜨개|자수|라탄|painting|craft/i,
  stage: /연극|뮤지컬|무용|댄스|발레|연기|공연|무대|마술|합창|퍼포먼스/i,
  writing: /글쓰기|문학|에세이|소설|시 ?쓰기|작문|독서|책 ?(만들기|쓰기)|출판|필사|논술|인문학|북 ?토크/i,
  planning: /기획|마케팅|창업|브랜딩|아이디어|퍼스널 ?브랜딩|콘텐츠 ?기획|비즈니스|스타트업/i,
  activity: /봉사|자원봉사|서포터즈|기자단|활동가|리더 ?(양성|과정)/i,
};
/** 클래스 → 맞는 분야들 (제목 + 원본 분류) */
export function classFieldsOf(title: string, category = ""): FieldKey[] {
  const s = `${title} ${category}`;
  return FIELD_KEYS.filter((k) => KLASS[k].test(s));
}

export function isFieldKey(k: unknown): k is FieldKey {
  return typeof k === "string" && (FIELD_KEYS as readonly string[]).includes(k);
}

/** 공모전 제목 → 맞는 분야들 */
export function contestFieldsOf(title: string): FieldKey[] {
  return FIELD_KEYS.filter((k) => FIELDS[k].contest.test(title) && !FIELDS[k].exclude?.test(title));
}

/**
 * 전시 → 맞는 분야들. 장소 이름은 사진에만 쓴다 ("사진미술관"은 사진 전시가 맞지만
 * "동대문디자인플라자"·"서울우리소리박물관"에서 하는 전시가 모두 디자인·음악 전시는 아니므로)
 */
export function exhibitFieldsOf(e: { title: string; venue?: string; artist?: string }): FieldKey[] {
  const core = `${e.title} ${e.artist ?? ""}`;
  return FIELD_KEYS.filter((k) => FIELDS[k].exhibit.test(k === "photo" ? `${core} ${e.venue ?? ""}` : core));
}

/** 과 이름으로 짐작한 기본 분야 — 영상과 → 영상, 디자인과 → 디자인, 음악·음향과 → 음악, 사진과 → 사진 … 모르면 처음 4개 분야(사진·영상·디자인·음악) */
export function fieldsForDeptName(name = ""): FieldKey[] {
  const out: FieldKey[] = [];
  if (/사진/.test(name)) out.push("photo");
  if (/영상|미디어|방송/.test(name)) out.push("video");
  if (/디자인/.test(name)) out.push("design");
  if (/음악|음향|사운드|밴드/.test(name)) out.push("sound");
  if (/미술|공예|그림/.test(name)) out.push("art");
  if (/공연|연극|무용|댄스|뮤지컬|무대/.test(name)) out.push("stage");
  if (/문학|글|출판|문예/.test(name)) out.push("writing");
  if (/기획|홍보|마케팅/.test(name)) out.push("planning");
  if (/봉사|대외/.test(name)) out.push("activity");
  return out.length ? out : (LEGACY as FieldKey[]);
}

/** 과 설정값 정리 — 모르는 값은 버리고, 비었으면 과 이름으로 짐작 (사진과 고정 아님) */
export function normalizeFields(v: unknown, deptName = ""): FieldKey[] {
  const arr = Array.isArray(v) ? v.filter(isFieldKey) : [];
  return arr.length ? Array.from(new Set(arr)) : fieldsForDeptName(deptName);
}

export const fieldLabel = (keys: FieldKey[]) => keys.map((k) => FIELDS[k].label).join("·");

/** 원본 좌표 → [위도, 경도] (서울 근처만, 위도·경도가 뒤바뀐 원본도 바로잡는다). 없거나 엉뚱하면 null */
export function seoulCoord(a: unknown, b: unknown): { lat: number; lng: number } | null {
  let lat = Number(a), lng = Number(b);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) return null;
  if (lat > 100 && lng < 100) [lat, lng] = [lng, lat];
  if (lat < 37.0 || lat > 38.0 || lng < 126.4 || lng > 127.6) return null; // 서울·수도권 밖
  return { lat, lng };
}

// 분야와 상관없이 모두 모으기로 넓힌 첫 며칠(밀린 것을 나눠 모으는 동안) — 분야 없는 것은 NEW·알림 없이 넣는다
const BACKFILL_UNTIL = Date.UTC(2026, 11, 23); // 2026-12-23
export const isBackfill = (fields: string[], now = Date.now()) => !fields.some((f) => LEGACY.includes(f)) && now < BACKFILL_UNTIL;
export const backfillSeenAt = () => new Date(Date.now() - 7 * 86_400_000);
