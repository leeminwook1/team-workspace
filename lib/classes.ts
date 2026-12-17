import { connectDB } from "./mongodb";
import { Klass } from "@/models/Klass";
import { decode, kstDate, oneLine, titleKey } from "./contests";
import { classFieldsOf, seoulCoord, isBackfill, backfillSeenAt, type FieldKey } from "./fields";

// 클래스 수집 — 하루 한 번 (공모전·전시 수집과 같은 크론). 서울 강좌·체험을 모두 모으고, 분야(사진·영상·디자인·음악)에 맞으면 붙인다.
// 화면은 분야로 거르고, 새 클래스 알림은 과 관심 분야에 맞는 것만. 위치(lat·lng)가 있으면 지도에 표시한다.
//  · 서울시 공공서비스예약 — 교육강좌(ListPublicReservationEducation)·문화체험(ListPublicReservationCulture): 신청 기간·상태·신청 링크가 있다
//  · 서울시 문화행사 — 분류 '교육/체험' (culturalEventInfo)
// 인증키는 전시 수집과 같은 SEOUL_OPENAPI_KEY.
// 캐논 아카데미는 예전 신청 채널(이벤터스)이 2025년 10월 이후 비어 있어 아직 넣지 않았다.

export type ScrapedClass = {
  key: string;
  site: "yeyak-edu" | "yeyak-culture" | "seoul-event";
  fields: FieldKey[];
  title: string;
  category: string;
  place: string;
  gu: string;
  target: string;
  fee: string;
  free: boolean | null;
  startDate: Date | null;
  endDate: Date | null;
  applyStart: Date | null;
  applyEnd: Date | null;
  status: string;
  image: string;
  url: string;
  lat: number | null;
  lng: number | null;
};

/** "2026-11-25 10:00:00.0" (KST) → Date */
export function kstDateTime(s: string): Date | null {
  const m = String(s ?? "").match(/(\d{4})-(\d{1,2})-(\d{1,2})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], m[4] ? +m[4] : 0, m[5] ? +m[5] : 0) - 9 * 3600_000);
}
const https = (u: string) => String(u ?? "").trim().replace(/^http:/, "https:");

// ── 서울시 공공서비스예약 ──
export function parseYeyakRows(rows: any[], site: "yeyak-edu" | "yeyak-culture", now = Date.now()): ScrapedClass[] {
  const out: ScrapedClass[] = [];
  for (const r of rows) {
    const title = oneLine(decode(String(r.SVCNM ?? "")));
    const id = String(r.SVCID ?? "");
    if (!title || !id) continue;
    const category = String(r.MINCLASSNM ?? "");
    const fields = classFieldsOf(title, category);
    // 진행 종료일은 그날 하루 끝까지 (원본은 0시로 온다)
    const endRaw = kstDateTime(String(r.SVCOPNENDDT ?? ""));
    const endDate = endRaw ? new Date(endRaw.getTime() + 86_400_000 - 1000) : null;
    if (endDate && endDate.getTime() < now) continue;
    const pay = String(r.PAYATNM ?? "");
    out.push({
      key: `${site}:${id}`,
      site,
      fields,
      title,
      category,
      place: oneLine(decode(String(r.PLACENM ?? "")), 200),
      gu: String(r.AREANM ?? ""),
      target: oneLine(decode(String(r.USETGTINFO ?? "")), 200),
      fee: pay,
      free: pay === "무료" ? true : pay === "유료" ? false : null,
      startDate: kstDateTime(String(r.SVCOPNBGNDT ?? "")),
      endDate,
      applyStart: kstDateTime(String(r.RCPTBGNDT ?? "")),
      applyEnd: kstDateTime(String(r.RCPTENDDT ?? "")),
      status: String(r.SVCSTATNM ?? ""),
      image: https(r.IMGURL),
      url: https(r.SVCURL),
      ...(seoulCoord(r.Y, r.X) ?? { lat: null, lng: null }), // 공공서비스예약은 X=경도, Y=위도
    });
  }
  return out;
}

// ── 서울시 문화행사 '교육/체험' ──
export function parseSeoulEduRows(rows: any[], now = Date.now()): ScrapedClass[] {
  const out: ScrapedClass[] = [];
  for (const r of rows) {
    if (String(r.CODENAME ?? "") !== "교육/체험") continue;
    const title = oneLine(decode(String(r.TITLE ?? "")));
    if (!title) continue;
    const fields = classFieldsOf(title);
    const endDate = kstDate(String(r.END_DATE ?? ""), true);
    if (endDate && endDate.getTime() < now) continue;
    const place = oneLine(decode(String(r.PLACE ?? "")), 200);
    out.push({
      key: `seoul-event:${titleKey(title)}@${titleKey(place)}`,
      site: "seoul-event",
      fields,
      title,
      category: "교육/체험",
      place,
      gu: String(r.GUNAME ?? ""),
      target: oneLine(decode(String(r.USE_TRGT ?? "")), 200),
      fee: oneLine(decode(String(r.USE_FEE ?? "")), 200) || String(r.IS_FREE ?? ""),
      free: r.IS_FREE === "무료" ? true : r.IS_FREE === "유료" ? false : null,
      startDate: kstDate(String(r.STRTDATE ?? ""), false),
      endDate,
      applyStart: null,
      applyEnd: null,
      status: "",
      image: https(r.MAIN_IMG),
      url: https(r.HMPG_ADDR || r.ORG_LINK),
      ...(seoulCoord(r.LAT, r.LOT) ?? { lat: null, lng: null }),
    });
  }
  return out;
}

async function seoulApi(service: string, from: number, to: number): Promise<any[]> {
  const key = process.env.SEOUL_OPENAPI_KEY;
  if (!key) throw new Error("SEOUL_OPENAPI_KEY가 설정되지 않았어요");
  const res = await fetch(`http://openapi.seoul.go.kr:8088/${encodeURIComponent(key)}/json/${service}/${from}/${to}/`, {
    signal: AbortSignal.timeout(30_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`서울시 API ${res.status}`);
  const data = await res.json();
  const body = data[service];
  if (!body?.row) {
    // 해당 데이터 없음(INFO-200)은 오류가 아니다
    const code = data.RESULT?.CODE ?? body?.RESULT?.CODE;
    if (code === "INFO-200") return [];
    throw new Error(`서울시 API(${service}): ${data.RESULT?.MESSAGE ?? body?.RESULT?.MESSAGE ?? "응답 형식이 달라요"}`);
  }
  return body.row;
}
/** 전체 목록 — 1000건씩, 최대 3000건 */
async function seoulAll(service: string): Promise<any[]> {
  const rows: any[] = [];
  for (let a = 1; a <= 2001; a += 1000) {
    const part = await seoulApi(service, a, a + 999);
    rows.push(...part);
    if (part.length < 1000) break;
  }
  return rows;
}

// ── 수집 ──
export type ClassSyncResult = { sites: { site: string; found: number; error?: string }[]; added: string[] };

export async function syncClasses(): Promise<ClassSyncResult> {
  await connectDB();
  const result: ClassSyncResult = { sites: [], added: [] };
  // 처음 모을 때는 이미 열려 있던 클래스를 '새 클래스'로 한꺼번에 알리지 않는다
  const firstRun = (await Klass.estimatedDocumentCount()) === 0;
  const jobs: { site: string; run: () => Promise<ScrapedClass[]> }[] = [
    { site: "yeyak-edu", run: async () => parseYeyakRows(await seoulAll("ListPublicReservationEducation"), "yeyak-edu") },
    { site: "yeyak-culture", run: async () => parseYeyakRows(await seoulAll("ListPublicReservationCulture"), "yeyak-culture") },
    { site: "seoul-event", run: async () => parseSeoulEduRows(await seoulApi("culturalEventInfo", 1, 1000)) },
  ];
  for (const job of jobs) {
    const stat: ClassSyncResult["sites"][number] = { site: job.site, found: 0 };
    result.sites.push(stat);
    try {
      const found = await job.run();
      stat.found = found.length;
      for (const d of found) {
        const { key, ...data } = d;
        // 신청 상태·기간은 바뀌므로 매번 갱신, 처음 본 것만 새로 넣는다 (새 클래스 알림 대상)
        const quiet = firstRun || isBackfill(d.fields); // 첫 수집분·넓힌 첫 며칠의 분야 없는 것은 NEW·알림 없이
        const r = await Klass.updateOne(
          { key },
          { $set: { ...data }, $setOnInsert: { key, firstSeenAt: quiet ? backfillSeenAt() : new Date(), reported: quiet } },
          { upsert: true },
        );
        if (r.upsertedId) result.added.push(String(r.upsertedId));
      }
    } catch (e: any) {
      stat.error = String(e?.message ?? e).slice(0, 200);
      console.error("[classes] 수집 실패", job.site, e);
    }
  }
  // 끝난 지 2주 지난 클래스 정리
  await Klass.deleteMany({ endDate: { $lt: new Date(Date.now() - 14 * 86_400_000) } });
  return result;
}

export const CLASS_SITE_LABEL: Record<string, string> = {
  "yeyak-edu": "서울시 공공서비스예약(교육강좌)",
  "yeyak-culture": "서울시 공공서비스예약(문화체험)",
  "seoul-event": "서울문화포털(교육/체험)",
};

/** 신청 가능 여부 — open 신청 중 / soon 신청 전 / closed 마감 (문화행사는 신청 정보가 없어 진행 중이면 open) */
export function classPhase(c: { status?: string; applyStart?: Date | string | null; applyEnd?: Date | string | null }, now = Date.now()): "open" | "soon" | "closed" {
  const t = (d: Date | string | null | undefined) => (d ? new Date(d).getTime() : null);
  const as = t(c.applyStart), ae = t(c.applyEnd);
  if (as === null && ae === null && !c.status) return "open";
  if (/마감|종료|중지|취소/.test(c.status ?? "")) return "closed";
  if (ae !== null && ae < now) return "closed";
  if (as !== null && as > now) return "soon";
  if (/안내중|예정/.test(c.status ?? "")) return "soon";
  return "open";
}
