import { connectDB } from "./mongodb";
import { Contest } from "@/models/Contest";
import { Exhibition } from "@/models/Exhibition";
import { Klass } from "@/models/Klass";
import { User } from "@/models/User";
import { getDepts } from "./dept";
import { notify } from "./notify";
import { FIELD_KEYS, FIELDS, contestFieldsOf, isBackfill, backfillSeenAt, type FieldKey } from "./fields";

// 공모전 수집 — 공모전 모음 사이트의 전체 목록 + 관심 분야(사진·영상·디자인·음악, lib/fields.ts) 분류 목록을 읽어
// 접수 중인 공모전을 모두 모은다. 제목이 분야 키워드에 맞으면 분야(fields)를 붙인다 — 화면은 분야·서울로 거르고,
// 새 공모전 알림은 과 관심 분야에 맞는 것만 보낸다.
//  · 위비티(wevity.com) — 영상/UCC/사진(10) · 디자인/캐릭터/웹툰(19) · 예체능/미술/음악(26)
//  · 콘테스트코리아(contestkorea.com) — 사진•영상•영화제 · 미술•디자인•웹툰 · 음악•콩쿠르•댄스. 대회지역 제공
// 두 사이트 모두 robots.txt에서 수집을 허용한다. 하루 한 번, 목록 몇 쪽 + 처음 보는 공모전의 상세만 읽는다.
// 사이트 구조가 바뀌면 0건이 되므로, 수집 결과(사이트별 건수·오류)를 돌려줘 크론 응답·관리자 알림에 쓴다.

const UA = "Mozilla/5.0 (compatible; Hub-contest-bot/1.0)";
const PAGES = 4; // 분류별 목록 쪽수 (쪽당 12~20건)
// 전체 목록 쪽수 — 접수 중인 공모전이 먼저 나온다 (위비티 쪽당 16건 ≈ 15쪽, 콘테스트코리아 쪽당 12건 ≈ 40쪽)
const ALL_PAGES = { wevity: 18, contestkorea: 45 };
// 한 번에 새로 상세를 읽는 수 (사이트마다) — 처음 넓힐 때 밀린 것은 다음 날 이어서
const MAX_NEW = 120;

export type ScrapedContest = {
  site: "wevity" | "contestkorea";
  url: string;
  title: string;
  host: string;
  target: string;
  region: string;
  startDate: Date | null;
  endDate: Date | null;
  prize: string;
  summary: string;
  image: string;
  homepage: string;
};

// ── 텍스트 도우미 ──
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", nbsp: " ", apos: "'" };
export function decode(s: string) {
  return s
    .replace(/&(amp|lt|gt|quot|#39|nbsp|apos);/g, (_, k) => ENT[k])
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}
export function textOf(html: string) {
  return decode(html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " "))
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}
export const oneLine = (s: string, max = 300) => s.replace(/\s+/g, " ").trim().slice(0, max);

/** 중복 판별용 제목 — 괄호·따옴표·기호·공백 차이를 무시 ("[신라불교초전지] 가족사진 공모전" = "신라불교초전지 가족사진 공모전") */
export function titleKey(title: string) {
  return title.toLowerCase().replace(/[^0-9a-z가-힣]/g, "");
}

/** "2026-11-25" / "2026.11.25" → KST 그날 0시 (start) 또는 23:59:59 (end) */
export function kstDate(s: string, endOfDay: boolean): Date | null {
  const m = s.match(/(\d{4})[.\-/]\s*(\d{1,2})[.\-/]\s*(\d{1,2})/);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const t = endOfDay ? Date.UTC(y, mo - 1, d, 23, 59, 59) : Date.UTC(y, mo - 1, d);
  return new Date(t - 9 * 3600_000);
}
function period(s: string): [Date | null, Date | null] {
  const [a, b] = s.split("~");
  return [a ? kstDate(a, false) : null, b ? kstDate(b, true) : null];
}

export async function fetchHtml(url: string): Promise<string> {
  const res = await fetch(url, {
    headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8", "Accept-Language": "ko-KR,ko;q=0.9" },
    signal: AbortSignal.timeout(15_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.text();
}

/** 동시에 n개씩 */
export async function mapLimit<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    })
  );
  return out;
}

// ── 위비티 ──
const WEV = "https://www.wevity.com/";
type ListItem = { site: ScrapedContest["site"]; url: string; title: string; host: string; closed: boolean };

export function parseWevityList(html: string, cidx?: number): ListItem[] {
  const out: ListItem[] = [];
  const ul = html.match(/<ul class="list">([\s\S]*?)<\/ul>/)?.[1] ?? "";
  for (const li of ul.split(/<li[\s>]/).slice(1)) {
    const a = li.match(/<div class="tit">\s*<a href="([^"]*ix=(\d+)[^"]*)">([\s\S]*?)<\/a>/);
    if (!a) continue;
    const title = oneLine(textOf(a[3].replace(/<span class=['"]stat[\s\S]*?<\/span>/g, "")));
    const host = oneLine(textOf(li.match(/<div class="organ">([\s\S]*?)<\/div>/)?.[1] ?? ""));
    const closed = /class="dday end"|마감<\/span>/.test(li) && !/마감임박/.test(li);
    out.push({ site: "wevity", url: `${WEV}?c=find&s=1&gub=1${cidx ? `&cidx=${cidx}` : ""}&gbn=view&ix=${a[2]}`, title, host, closed });
  }
  return out;
}

export function parseWevityDetail(html: string, base: ListItem): ScrapedContest {
  const info: Record<string, string> = {};
  const ul = html.match(/<ul class="cd-info-list">([\s\S]*?)<\/ul>/)?.[1] ?? "";
  for (const li of ul.split(/<li[\s>]/).slice(1)) {
    const k = li.match(/<span class="tit">([\s\S]*?)<\/span>/)?.[1]?.trim();
    if (!k) continue;
    info[k] = li.replace(/<span class="tit">[\s\S]*?<\/span>/, "").replace(/<span class="cil-dday">[\s\S]*?<\/span>/, "");
  }
  const [startDate, endDate] = period(textOf(info["접수기간"] ?? ""));
  const desc = decode(html.match(/<meta property="og:description" content="([^"]*)"/)?.[1] ?? "");
  return {
    site: "wevity",
    url: base.url,
    title: base.title,
    host: oneLine(textOf(info["주최/주관"] ?? "")) || base.host,
    target: oneLine(textOf(info["응모대상"] ?? "")),
    region: "",
    startDate,
    endDate,
    prize: oneLine([textOf(info["총 상금"] ?? ""), textOf(info["1등 상금"] ?? "") && `1등 ${textOf(info["1등 상금"] ?? "")}`].filter(Boolean).join(" · ")),
    summary: oneLine(desc.replace(base.title, ""), 600),
    image: html.match(/<meta property="og:image" content="([^"]*)"/)?.[1] ?? "",
    homepage: info["홈페이지"]?.match(/href="(https?:[^"]+)"/)?.[1] ?? "",
  };
}

// ── 콘테스트코리아 ──
const CK = "https://www.contestkorea.com/sub/";

export function parseContestKoreaList(html: string, bcode = ""): ListItem[] {
  const out: ListItem[] = [];
  const box = html.match(/<div class="list_style_2">([\s\S]*?)<div class="pagination/)?.[1] ?? "";
  for (const li of box.split(/<div class="title">/).slice(1)) {
    const a = li.match(/href="(view\.php\?[^"]*str_no=(\d+))"/);
    if (!a) continue;
    const title = oneLine(textOf(li.match(/<span class="txt">([\s\S]*?)<\/span>/)?.[1] ?? ""));
    const host = oneLine(textOf(li.match(/<li class="icon_1">([\s\S]*?)<\/li>/)?.[1] ?? "").replace(/^주최\s*\.\s*/, ""));
    const closed = /<span class="condition">\s*(마감|발표)/.test(li);
    out.push({ site: "contestkorea", url: `${CK}view.php?int_gbn=1${bcode ? `&Txt_bcode=${bcode}` : ""}&str_no=${a[2]}`, title, host, closed });
  }
  return out;
}

export function parseContestKoreaDetail(html: string, base: ListItem): ScrapedContest {
  const row = (label: string) => {
    const re = new RegExp(`<th scope="row">\\s*${label}\\s*</th>\\s*<td[^>]*>([\\s\\S]*?)</td>`);
    return html.match(re)?.[1] ?? "";
  };
  const [startDate, endDate] = period(textOf(row("접수기간")));
  const img = html.match(/<meta property="og:image" content="([^"]*)"/)?.[1] ?? "";
  return {
    site: "contestkorea",
    url: base.url,
    title: base.title,
    host: oneLine(textOf(row("주최 \\. 주관"))) || base.host,
    target: oneLine(textOf(row("참가대상")).replace(/\s*,\s*/g, ", ")),
    region: oneLine(textOf(row("대회지역")), 100),
    startDate,
    endDate,
    prize: oneLine(textOf(row("시상내역"))),
    summary: oneLine(textOf(html.match(/<p class="tip_box2">([\s\S]*?)<\/p>/)?.[1] ?? ""), 600),
    image: img.replace(/^http:/, "https:"),
    homepage: row("접수하기").match(/href="(https?:[^"]+)"/)?.[1] ?? "",
  };
}

// ── 서울 판별 ──
/** 서울 주최·개최 — 대회지역·주최·제목에 서울이 있거나, 소개에 서울에서 전시·시상·개최한다고 나온 경우 */
// 서울에만 있는 자치구 이름 (중구·강서구 등 다른 시에도 있는 이름은 뺀다) — 주최가 "노원수학문화관", "마포구청" 같은 경우
const SEOUL_GU = /(^|[\s,(])(종로|용산|성동|광진|동대문|중랑|성북|강북|도봉|노원|은평|서대문|마포|양천|구로|금천|영등포|동작|관악|서초|강남|송파|강동)/;
export function isSeoul(c: Pick<ScrapedContest, "region" | "host" | "title" | "summary">) {
  if (/서울/.test(c.region) || /서울|seoul/i.test(c.host) || /서울|seoul/i.test(c.title)) return true;
  if (SEOUL_GU.test(c.host)) return true;
  return /서울[^.\n]{0,25}(전시|시상|개최|열리|진행)|(장소|전시|개최지)\s*[:：]?\s*서울/.test(c.summary);
}

// ── 수집 ──
export type SyncResult = {
  sites: { site: string; listed: number; matched: number; error?: string }[];
  added: string[]; // 새로 저장한 공모전 id
  updated: number;
};

const uniq = <T,>(a: T[]) => Array.from(new Set(a));

/**
 * 두 사이트에서 관심 분야 공모전을 모아 저장한다. 이미 있는 공모전은 출처·분야만 보탠다(상세는 다시 읽지 않음).
 * 마감이 60일 넘게 지난 공모전은 지운다.
 */
export async function syncContests(): Promise<SyncResult> {
  await connectDB();
  const result: SyncResult = { sites: [], added: [], updated: 0 };
  const wevCats = uniq(FIELD_KEYS.flatMap((k) => FIELDS[k].wevity));
  const ckCats = uniq(FIELD_KEYS.flatMap((k) => FIELDS[k].contestkorea));

  const sources: { site: ScrapedContest["site"]; pages: { url: string; parse: (h: string) => ListItem[] }[]; detail: (h: string, b: ListItem) => ScrapedContest }[] = [
    {
      site: "wevity",
      pages: [
        ...wevCats.flatMap((c) => Array.from({ length: PAGES }, (_, i) => ({ url: `${WEV}?c=find&s=1&gub=1&cidx=${c}&gp=${i + 1}`, parse: (h: string) => parseWevityList(h, c) }))),
        ...Array.from({ length: ALL_PAGES.wevity }, (_, i) => ({ url: `${WEV}?c=find&s=1&gub=1&gp=${i + 1}`, parse: (h: string) => parseWevityList(h) })),
      ],
      detail: parseWevityDetail,
    },
    {
      site: "contestkorea",
      pages: [
        ...ckCats.flatMap((c) => Array.from({ length: PAGES }, (_, i) => ({ url: `${CK}list.php?int_gbn=1&Txt_bcode=${c}&page=${i + 1}`, parse: (h: string) => parseContestKoreaList(h, c) }))),
        ...Array.from({ length: ALL_PAGES.contestkorea }, (_, i) => ({ url: `${CK}list.php?int_gbn=1&page=${i + 1}`, parse: (h: string) => parseContestKoreaList(h) })),
      ],
      detail: parseContestKoreaDetail,
    },
  ];

  const now = Date.now();
  for (const src of sources) {
    const stat: SyncResult["sites"][number] = { site: src.site, listed: 0, matched: 0 };
    result.sites.push(stat);
    try {
      // 전체 목록 뒤쪽은 비어 있거나 막힐 수 있다 — 한 쪽 실패로 사이트 전체를 버리지 않는다
      const lists = await mapLimit(src.pages, 3, async (pg) => { try { return pg.parse(await fetchHtml(pg.url)); } catch { return []; } });
      // 같은 공모전이 여러 분류에 올라온다 — 제목으로 한 번만
      const seen = new Set<string>();
      const items = lists.flat().filter((it) => (seen.has(titleKey(it.title)) ? false : (seen.add(titleKey(it.title)), true)));
      stat.listed = items.length;
      if (items.length === 0) stat.error = "목록에서 공모전을 하나도 찾지 못했어요 (사이트 구조가 바뀌었을 수 있음)";
      // 접수 중인 것 모두 (분야가 없어도 — 화면에서 분야·서울로 거른다)
      const matched = items
        .filter((it) => !it.closed)
        .map((it) => ({ ...it, fields: contestFieldsOf(it.title) }));
      stat.matched = matched.length;

      // 이미 아는 공모전 — 이 사이트 출처·분야를 보탠다
      const keys = matched.map((p) => titleKey(p.title));
      const known: any[] = await Contest.find({ titleKey: { $in: keys } }).select("titleKey sources fields").lean();
      const knownMap = new Map(known.map((k) => [k.titleKey, k]));
      const fresh: (ListItem & { fields: FieldKey[] })[] = [];
      for (const p of matched) {
        const k = knownMap.get(titleKey(p.title));
        if (!k) { fresh.push(p); continue; }
        const needSource = !(k.sources ?? []).some((s: any) => s.site === src.site);
        const needFields = p.fields.some((f) => !(k.fields ?? []).includes(f));
        if (needSource || needFields) {
          await Contest.updateOne({ _id: k._id }, {
            ...(needSource ? { $push: { sources: { site: src.site, url: p.url } } } : {}),
            $addToSet: { fields: { $each: p.fields } },
          });
          result.updated++;
        }
      }

      // 처음 보는 공모전 — 상세를 읽어 저장 (분야에 맞는 것 먼저, 한 번에 MAX_NEW건 — 나머지는 다음 수집에서)
      fresh.sort((a, b) => b.fields.length - a.fields.length);
      const details = await mapLimit(fresh.slice(0, MAX_NEW), 4, async (p) => {
        try {
          return { d: src.detail(await fetchHtml(p.url), p), fields: p.fields };
        } catch (e) {
          console.error("[contests] 상세 실패", p.url, e);
          return null;
        }
      });
      for (const x of details) {
        if (!x) continue;
        const { d, fields } = x;
        if (d.endDate && d.endDate.getTime() < now) continue; // 이미 마감
        const key = titleKey(d.title);
        try {
          const doc = await Contest.create({
            titleKey: key, title: d.title, host: d.host, target: d.target, region: d.region,
            seoul: isSeoul(d), startDate: d.startDate, endDate: d.endDate, prize: d.prize,
            summary: d.summary, image: d.image, homepage: d.homepage, fields,
            sources: [{ site: d.site, url: d.url }],
            // 넓힌 첫 며칠 — 분야 없는 기존 공모전은 NEW·알림 없이
            ...(isBackfill(fields) ? { firstSeenAt: backfillSeenAt(), reported: true } : { firstSeenAt: new Date() }),
          });
          result.added.push(String(doc._id));
        } catch (e: any) {
          if (e?.code !== 11000) throw e; // 같은 날 다른 사이트에서 먼저 저장 — 출처·분야만 보탠다
          await Contest.updateOne({ titleKey: key, "sources.site": { $ne: d.site } }, { $push: { sources: { site: d.site, url: d.url } } });
          await Contest.updateOne({ titleKey: key }, { $addToSet: { fields: { $each: fields } } });
        }
      }
    } catch (e: any) {
      stat.error = String(e?.message ?? e).slice(0, 200);
      console.error("[contests] 수집 실패", src.site, e);
    }
  }

  await Contest.deleteMany({ endDate: { $lt: new Date(now - 60 * 86_400_000) } });
  return result;
}

export const SITE_LABEL: Record<string, string> = { wevity: "위비티", contestkorea: "콘테스트코리아" };

// ── 아침 보고 ──
/** 마감까지 남은 날 (KST 날짜 기준, 오늘 마감 = 0) */
export function daysLeft(end: Date | null | undefined, now = Date.now()): number | null {
  if (!end) return null;
  const day = (t: number) => Math.floor((t + 9 * 3600_000) / 86_400_000);
  return day(new Date(end).getTime()) - day(now);
}
export const ddayLabel = (n: number | null) => (n === null ? "상시" : n === 0 ? "오늘 마감" : n > 0 ? `D-${n}` : "마감");

/**
 * 아직 보고하지 않은 새 공모전·전시를 과마다 관심 분야에 맞는 것만 골라 그 과 구성원에게 한 번에 알린다
 * (공모전은 서울 먼저·마감 가까운 순). 보낸 항목은 reported=true — 받을 과가 없어도 표시해서 나중에 몰려가지 않게 한다.
 */
export async function reportNewContests(): Promise<{ contests: number; exhibitions: number; classes: number; recipients: number }> {
  await connectDB();
  const live = () => ({ $or: [{ endDate: null }, { endDate: { $gte: new Date() } }] });
  const [fresh, freshEx, freshCl]: [any[], any[], any[]] = await Promise.all([
    Contest.find({ reported: false, ...live() }).sort({ seoul: -1, endDate: 1 }).lean(),
    Exhibition.find({ reported: false, ...live() }).sort({ endDate: 1 }).lean(),
    // 클래스는 신청 마감이 이미 지난 것은 알리지 않는다
    Klass.find({ reported: false, ...live(), $and: [{ $or: [{ applyEnd: null }, { applyEnd: { $gte: new Date() } }] }] }).sort({ applyEnd: 1, startDate: 1 }).lean(),
  ]);
  if (fresh.length === 0 && freshEx.length === 0 && freshCl.length === 0) return { contests: 0, exhibitions: 0, classes: 0, recipients: 0 };

  const depts = (await getDepts()).filter((d) => d.features.contests);
  let recipients = 0;
  for (const dept of depts) {
    const hit = (x: any) => (x.fields ?? []).some((f: string) => dept.contestFields.includes(f as FieldKey));
    const cs = fresh.filter(hit);
    const es = freshEx.filter(hit);
    const ks = freshCl.filter(hit);
    if (cs.length === 0 && es.length === 0 && ks.length === 0) continue;
    const users: any[] = await User.find({ teamId: dept.id, status: "active" }).select("_id").lean();
    if (users.length === 0) continue;

    const MAX = 6;
    const lines: string[] = [];
    if (cs.length) {
      lines.push(`🏆 공모전 ${cs.length}건`);
      lines.push(...cs.slice(0, MAX).map((c) => `• ${c.seoul ? "[서울] " : ""}${c.title} (${ddayLabel(daysLeft(c.endDate))})`));
      if (cs.length > MAX) lines.push(`외 ${cs.length - MAX}건`);
    }
    if (es.length) {
      if (lines.length) lines.push("");
      lines.push(`🖼 서울 전시 ${es.length}건`);
      lines.push(...es.slice(0, MAX).map((e) => `• ${e.title}${e.venue ? ` — ${e.venue}` : ""}`));
      if (es.length > MAX) lines.push(`외 ${es.length - MAX}건`);
    }
    if (ks.length) {
      if (lines.length) lines.push("");
      lines.push(`🎓 클래스 ${ks.length}건`);
      lines.push(...ks.slice(0, MAX).map((k) => `• ${k.free === true ? "[무료] " : ""}${k.title}${k.gu ? ` — ${k.gu}` : ""}`));
      if (ks.length > MAX) lines.push(`외 ${ks.length - MAX}건`);
    }
    const title = [cs.length && `공모전 ${cs.length}건`, es.length && `전시 ${es.length}건`, ks.length && `클래스 ${ks.length}건`].filter(Boolean).join(" · ");
    await notify(users.map((u) => String(u._id)), {
      type: "contest", title: `새 ${title}`, body: lines.join("\n"), link: cs.length ? "/contests" : es.length ? "/contests/exhibitions" : "/contests/classes",
    });
    recipients += users.length;
  }
  await Promise.all([
    Contest.updateMany({ _id: { $in: fresh.map((c) => c._id) } }, { $set: { reported: true } }),
    Exhibition.updateMany({ _id: { $in: freshEx.map((c) => c._id) } }, { $set: { reported: true } }),
    Klass.updateMany({ _id: { $in: freshCl.map((c) => c._id) } }, { $set: { reported: true } }),
  ]);
  return { contests: fresh.length, exhibitions: freshEx.length, classes: freshCl.length, recipients };
}
