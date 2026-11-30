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

/** 과 설정값 정리 — 모르는 값은 버리고, 비었으면 사진 (공모전 기능을 처음 만든 사진과 기준) */
export function normalizeFields(v: unknown): FieldKey[] {
  const arr = Array.isArray(v) ? v.filter(isFieldKey) : [];
  return arr.length ? Array.from(new Set(arr)) : ["photo"];
}

export const fieldLabel = (keys: FieldKey[]) => keys.map((k) => FIELDS[k].label).join("·");
