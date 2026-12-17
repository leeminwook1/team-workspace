import { connectDB } from "./mongodb";
import { Exhibition } from "@/models/Exhibition";
import { decode, fetchHtml, kstDate, oneLine, textOf, titleKey } from "./contests";
import { exhibitFieldsOf, seoulCoord, isBackfill, backfillSeenAt, type FieldKey } from "./fields";

// 서울 전시 수집 — 하루 한 번. 서울 전시를 모두 모으고, 분야(fields: 사진·영상·디자인·음악, lib/fields.ts)에 맞으면 붙인다.
// 화면은 분야로 거르고, 새 전시 알림은 과 관심 분야에 맞는 것만. 위치(lat·lng)가 있으면 지도에 표시한다.
//  · 서울시 문화행사 정보 API (data.seoul.go.kr, 인증키 SEOUL_OPENAPI_KEY) — 최근 등록 2000건 중 전시/미술 전부
//  · 사설 사진 공간 홈페이지의 '현재 전시' 목록 (robots.txt 허용 확인): 뮤지엄한미 · KP갤러리 · 그라운드시소(서울 지점, 사진전만)
// 네오룩(neolook.com)은 자동 수집 프로그램을 막고 있어(403) 쓰지 않는다.

export type ScrapedExhibition = {
  site: string;
  fields: FieldKey[];
  url: string;
  title: string;
  subtitle: string;
  venue: string;
  address: string;
  gu: string;
  startDate: Date | null;
  endDate: Date | null;
  fee: string;
  free: boolean | null;
  hours: string;
  summary: string;
  image: string;
  homepage: string;
  lat: number | null;
  lng: number | null;
};


export const exhibitionKey = (title: string, venue: string) => `${titleKey(title)}@${titleKey(venue)}`;

// ── 서울시 문화행사 API ──
export function parseSeoulRows(rows: any[], now = Date.now()): ScrapedExhibition[] {
  const out: ScrapedExhibition[] = [];
  for (const r of rows) {
    if (!String(r.CODENAME ?? "").startsWith("전시")) continue;
    const program = String(r.PROGRAM ?? "");
    const fields = exhibitFieldsOf({ title: String(r.TITLE ?? ""), venue: String(r.PLACE ?? ""), artist: String(r.PLAYER ?? "") });
    // 소개글은 잡음이 많아 사진전임이 분명한 표현만 본다
    if (!fields.includes("photo") && /사진전|사진가|사진작가|photograph/i.test(program)) fields.push("photo");
    const endDate = kstDate(String(r.END_DATE ?? ""), true);
    if (endDate && endDate.getTime() < now) continue;
    const title = oneLine(decode(String(r.TITLE ?? "")));
    if (!title) continue;
    const fee = oneLine(decode(String(r.USE_FEE ?? "")), 200);
    out.push({
      site: "seoul",
      fields,
      url: String(r.HMPG_ADDR ?? ""),
      title,
      subtitle: oneLine(decode(String(r.PLAYER ?? "")), 300),
      venue: oneLine(decode(String(r.PLACE ?? "")), 200),
      address: "",
      gu: String(r.GUNAME ?? ""),
      startDate: kstDate(String(r.STRTDATE ?? ""), false),
      endDate,
      fee: fee || (r.IS_FREE === "무료" ? "무료" : ""),
      free: r.IS_FREE === "무료" ? true : r.IS_FREE === "유료" ? false : null,
      hours: oneLine(decode(String(r.PRO_TIME ?? "")), 200),
      summary: oneLine(decode(program), 600),
      image: String(r.MAIN_IMG ?? "").replace(/^http:/, "https:"),
      homepage: String(r.ORG_LINK ?? ""),
      ...(seoulCoord(r.LAT, r.LOT) ?? { lat: null, lng: null }),
    });
  }
  return out;
}

async function fetchSeoul(): Promise<ScrapedExhibition[]> {
  const key = process.env.SEOUL_OPENAPI_KEY;
  if (!key) throw new Error("SEOUL_OPENAPI_KEY가 설정되지 않았어요");
  // 최근 등록순 2000건(한 번에 최대 1000건) — 몇 달 전에 등록한 장기 전시까지 들어온다
  const rows: any[] = [];
  for (const [a, b] of [[1, 1000], [1001, 2000]]) {
    const res = await fetch(`http://openapi.seoul.go.kr:8088/${encodeURIComponent(key)}/json/culturalEventInfo/${a}/${b}/`, {
      signal: AbortSignal.timeout(30_000),
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`서울시 API ${res.status}`);
    const data = await res.json();
    const body = data.culturalEventInfo;
    if (!body?.row) throw new Error(`서울시 API: ${data.RESULT?.MESSAGE ?? body?.RESULT?.MESSAGE ?? "응답 형식이 달라요"}`);
    rows.push(...body.row);
  }
  return parseSeoulRows(rows);
}

// ── 사설 사진 공간 ──
/** "2026.11.20. 금 ~ 2027.02.14. 일" / "2026. 11. 18 - 2026. 12. 10" / "26.09.11(금) ~ 27.03.01(월)" */
export function parsePeriod(s: string): [Date | null, Date | null] {
  const ds = Array.from(s.matchAll(/(\d{2,4})\s*\.\s*(\d{1,2})\s*\.\s*(\d{1,2})/g)).map((m) => {
    const y = m[1].length === 2 ? `20${m[1]}` : m[1];
    return `${y}-${m[2]}-${m[3]}`;
  });
  return [ds[0] ? kstDate(ds[0], false) : null, ds[1] ? kstDate(ds[1], true) : null];
}
const absUrl = (u: string, base: string) => (u.startsWith("//") ? `https:${u}` : u.startsWith("/") ? base + u : u);
const blank = { subtitle: "", address: "", fee: "", free: null, hours: "", summary: "", homepage: "", fields: ["photo"] as FieldKey[], lat: null, lng: null }; // 사진 전시 공간 (위치는 장소 이름으로 지도 검색)

// 뮤지엄한미 — 사진 전문 미술관. 전시 목록 기본 화면 = 진행 중·예정. 김포관은 서울이 아니라 뺀다
const HANMI = "https://museumhanmi.or.kr";
const HANMI_GU: Record<string, string> = { 삼청: "종로구", 삼청별관: "종로구", 방이: "송파구" };
export function parseHanmi(html: string): ScrapedExhibition[] {
  const out: ScrapedExhibition[] = [];
  const re = /<a href="([^"]+\/post_exhibition\/[^"]+)" class="item[^"]*">([\s\S]*?)<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    const h6 = Array.from(m[2].matchAll(/<h6[^>]*>([\s\S]*?)<\/h6>/g)).map((x) => oneLine(textOf(x[1])));
    const branch = h6[0] ?? "";
    if (!HANMI_GU[branch]) continue;
    const [startDate, endDate] = parsePeriod(h6[h6.length - 1] ?? "");
    out.push({
      ...blank,
      site: "museumhanmi",
      url: m[1],
      title: oneLine(textOf(m[2].match(/<h4[^>]*>([\s\S]*?)<\/h4>/)?.[1] ?? "")),
      venue: `뮤지엄한미 ${branch}`,
      gu: HANMI_GU[branch],
      startDate,
      endDate,
      image: m[2].match(/<img[^>]+src="([^"]+)"/)?.[1] ?? "",
      homepage: HANMI,
    });
  }
  return out.filter((e) => e.title);
}

// KP갤러리 — 한국사진가 갤러리. 전시 화면 첫 탭 = current
const KP = "https://kpgallery.co.kr";
export function parseKp(html: string): ScrapedExhibition[] {
  const out: ScrapedExhibition[] = [];
  const tab = html.split('<div class="tab-content">')[1] ?? "";
  for (const b of tab.split('<div class="post-items').slice(1)) {
    const a = b.match(/<h3[^>]*>\s*<a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    const times = Array.from((b.match(/<div class="times">([\s\S]*?)<\/div>/)?.[1] ?? "").matchAll(/<span>([\s\S]*?)<\/span>/g)).map((x) => x[1]).join(" ");
    const [startDate, endDate] = parsePeriod(times);
    out.push({
      ...blank,
      site: "kpgallery",
      url: a[1].replace(/\?back=ago$/, ""),
      title: oneLine(textOf(a[2])),
      venue: "KP갤러리",
      gu: "",
      startDate,
      endDate,
      image: b.match(/<img[^>]+src="([^"]+)"/)?.[1] ?? "",
      homepage: KP,
    });
  }
  return out.filter((e) => e.title);
}

// 그라운드시소 — 사진전·원화전 플랫폼. 첫 화면 슬라이드 = 진행 중·예정 전시. 서울 지점의 사진전만
const GSS = "https://groundseesaw.co.kr";
const GSS_BRANCH: Record<string, [string, string]> = {
  yongsan: ["그라운드시소 용산", "용산구"], hannam: ["그라운드시소 한남", "용산구"], central: ["그라운드시소 센트럴(명동)", "중구"],
  east: ["그라운드시소 이스트(성수)", "성동구"], seochon: ["그라운드시소 서촌", "종로구"], seongsu: ["그라운드시소 성수", "성동구"],
};
export function parseGroundSeesaw(html: string): ScrapedExhibition[] {
  const out: ScrapedExhibition[] = [];
  const seen = new Set<string>();
  for (const b of html.split('<li id="anchorBoxId_').slice(1)) {
    const id = b.slice(0, b.indexOf('"'));
    if (seen.has(id)) continue; // 슬라이드 복제본
    seen.add(id);
    const spans = Array.from(b.matchAll(/<span class="" style="[^"]*">([^<]*)<\/span>/g)).map((x) => oneLine(decode(x[1])));
    const where = (spans[0] ?? "").toLowerCase(); // "Now on Central", "Upcoming Yongsan", "Now in Busan"
    const key = Object.keys(GSS_BRANCH).find((k) => where.includes(k));
    if (!key) continue; // 서울 밖(부산 등)·알 수 없는 지점
    const title = spans[spans.length - 1] ?? "";
    if (!/사진|포토|photo/i.test(title)) continue;
    const [startDate, endDate] = parsePeriod(spans.find((x) => /\d{2}\.\d{2}\.\d{2}/.test(x)) ?? "");
    const href = b.match(/<a href="([^"]+)"/)?.[1] ?? "";
    out.push({
      ...blank,
      site: "groundseesaw",
      url: href ? absUrl(href, GSS) : GSS,
      title,
      venue: GSS_BRANCH[key][0],
      gu: GSS_BRANCH[key][1],
      startDate,
      endDate,
      fee: "유료",
      free: false,
      image: absUrl(b.match(/<img[^>]+src="([^"]+)"/)?.[1] ?? "", GSS),
      homepage: GSS,
    });
  }
  return out;
}

const notEnded = (items: ScrapedExhibition[]) => items.filter((e) => !e.endDate || e.endDate.getTime() >= Date.now());
/** 전시장 목록 — 목록 틀(marker)이 없으면 구조가 바뀐 것(오류).
 *  틀은 있는데 진행 중 전시가 0건이면 전시 사이(다음 전시 준비 중)라 정상 — 예: KP갤러리 12/10 종료 후 */
async function fetchVenue(url: string, parse: (h: string) => ScrapedExhibition[], marker: string): Promise<ScrapedExhibition[]> {
  const html = await fetchHtml(url);
  if (!html.includes(marker)) throw new Error("전시 목록을 찾지 못했어요 (사이트 구조가 바뀌었을 수 있음)");
  return notEnded(parse(html));
}

// ── 수집 ──
export type ExSyncResult = { sites: { site: string; photo: number; error?: string }[]; added: string[] };

export async function syncExhibitions(): Promise<ExSyncResult> {
  await connectDB();
  const result: ExSyncResult = { sites: [], added: [] };
  const jobs: { site: string; run: () => Promise<ScrapedExhibition[]> }[] = [
    { site: "seoul", run: fetchSeoul },
    { site: "museumhanmi", run: () => fetchVenue(`${HANMI}/exhibition/`, parseHanmi, "post_exhibition") },
    { site: "kpgallery", run: () => fetchVenue(`${KP}/exhibitions/`, parseKp, '<div class="tab-content">') },
    // 그라운드시소는 사진전이 없는 시기도 있어 0건이 정상일 수 있다 → 목록 자체가 비었을 때만 오류
    { site: "groundseesaw", run: async () => {
      const html = await fetchHtml(GSS);
      if (!html.includes('anchorBoxId_')) throw new Error("첫 화면에서 전시 목록을 찾지 못했어요 (사이트 구조가 바뀌었을 수 있음)");
      return notEnded(parseGroundSeesaw(html));
    } },
  ];
  for (const job of jobs) {
    const stat: ExSyncResult["sites"][number] = { site: job.site, photo: 0 };
    result.sites.push(stat);
    try {
      const found = await job.run();
      stat.photo = found.length;
      for (const d of found) {
        const key = exhibitionKey(d.title, d.venue);
        const ex: any = await Exhibition.findOne({ key }).select("sources fields lat").lean();
        if (ex) {
          const needSource = !(ex.sources ?? []).some((s: any) => s.site === d.site);
          const needCoord = ex.lat == null && d.lat != null; // 위치를 모으기 전에 들어온 전시
          if (needSource || needCoord || d.fields.some((f) => !(ex.fields ?? []).includes(f))) {
            await Exhibition.updateOne({ _id: ex._id }, {
              ...(needSource ? { $push: { sources: { site: d.site, url: d.url } } } : {}),
              ...(needCoord ? { $set: { lat: d.lat, lng: d.lng } } : {}),
              $addToSet: { fields: { $each: d.fields } },
            });
          }
          continue;
        }
        try {
          const doc = await Exhibition.create({
            key, title: d.title, subtitle: d.subtitle, venue: d.venue, address: d.address, gu: d.gu, fields: d.fields,
            startDate: d.startDate, endDate: d.endDate, fee: d.fee, free: d.free, hours: d.hours,
            summary: d.summary, image: d.image, homepage: d.homepage, lat: d.lat, lng: d.lng,
            sources: d.url ? [{ site: d.site, url: d.url }] : [],
            // 넓힌 첫 며칠 — 분야 없는 기존 전시는 NEW·알림 없이
            ...(isBackfill(d.fields) ? { firstSeenAt: backfillSeenAt(), reported: true } : { firstSeenAt: new Date() }),
          });
          result.added.push(String(doc._id));
        } catch (e: any) {
          if (e?.code !== 11000) throw e;
        }
      }
    } catch (e: any) {
      stat.error = String(e?.message ?? e).slice(0, 200);
      console.error("[exhibitions] 수집 실패", job.site, e);
    }
  }
  await Exhibition.deleteMany({ endDate: { $lt: new Date(Date.now() - 30 * 86_400_000) } });
  return result;
}

export const EX_SITE_LABEL: Record<string, string> = { seoul: "서울문화포털", museumhanmi: "뮤지엄한미", kpgallery: "KP갤러리", groundseesaw: "그라운드시소" };
