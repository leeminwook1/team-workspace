// 공모전·전시 관심 분야 — 과마다 고른다 (Team.contestFields). 화면·서버 양쪽에서 쓰므로 서버 의존성 없음.
//  · contest: 공모전 제목에 이 단어가 있으면 그 분야
//  · exhibit: 전시 제목·장소·작가에 이 단어가 있으면 그 분야
//  · wevity / contestkorea: 그 분야 공모전이 올라오는 사이트 분류 (여러 분야가 같은 분류를 쓸 수 있다)

export const FIELD_KEYS = ["photo", "video", "design", "sound"] as const;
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
};

// 클래스(강좌·체험) 제목·분류 → 분야. 공모전보다 넓게 — 도구 이름(라이트룸·프리미어·피그마 등)도 본다
const KLASS: Record<FieldKey, RegExp> = {
  photo: /사진|포토|카메라|촬영|출사|스냅|라이트룸|lightroom|인생 ?샷|필름 ?현상|암실|photo/i,
  video: /영상|유튜브|youtube|숏폼|쇼츠|릴스|브이로그|vlog|프리미어|다빈치|캡컷|capcut|애니메이션|스톱 ?모션|1인 ?미디어|크리에이터|영화 ?(제작|만들기|교실)|video/i,
  design: /디자인|일러스트|드로잉|캘리|포스터|타이포|브랜딩|굿즈|포토샵|photoshop|피그마|figma|캔바|canva|그래픽|웹툰|프로크리에이트|design/i,
  sound: /음악|음향|사운드|작곡|미디 ?(작곡|음악)|midi|레코딩|녹음|오디오|팟캐스트|디제잉|\bdj\b|비트 ?메이킹|우쿨렐레|피아노|보컬|밴드|악기|기타 ?(교실|레슨|강좌|연주)|music|sound/i,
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

/** 과 이름으로 짐작한 기본 분야 — 영상과 → 영상, 디자인과 → 디자인, 음악·음향과 → 음악, 사진과 → 사진. 모르면 전부 */
export function fieldsForDeptName(name = ""): FieldKey[] {
  const out: FieldKey[] = [];
  if (/사진/.test(name)) out.push("photo");
  if (/영상|미디어|방송/.test(name)) out.push("video");
  if (/디자인/.test(name)) out.push("design");
  if (/음악|음향|사운드|밴드/.test(name)) out.push("sound");
  return out.length ? out : [...FIELD_KEYS];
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
export const isBackfill = (fields: string[], now = Date.now()) => fields.length === 0 && now < BACKFILL_UNTIL;
export const backfillSeenAt = () => new Date(Date.now() - 7 * 86_400_000);
