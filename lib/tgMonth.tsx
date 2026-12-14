import React from "react"; // satori에 넘길 JSX
import satori from "satori";
import sharp from "sharp";
import { Task } from "@/models/Task";
import "@/models/Category";
import { visibleTeamIds, type SessionUser } from "./permissions";
import { certaintyScope } from "./certainty";
import { getDepts } from "./dept";
import { sendTelegramPhoto, answerCallback, type TgButton } from "./telegram";
import type { TgReply } from "./telegramCommands";

// /달력 — 이번 달 월별 달력을 그림(PNG)으로 보내기 (텔레그램 사진)
//  · 두 가지 — /달력: 우리 과 일정만 (부장단은 부장단 일정) / /달력 전체: 부장단이 전체 과로 올린 일정만
//  · 칸마다 4건까지, 나머지는 "+N" — 넘친 날은 그림 아래 [📅 13일 +2] 버튼 → 그날 일정 전부 (cd:YYYY-MM-DD) · 완료는 흐리게 · 색은 과 색(공동 일정은 첫 과)
//  · 한글 글꼴은 Google Fonts에서 그림에 쓰는 글자만 받아 쓴다 (실패하면 글로 대신)
//  · satori로 SVG(글자는 도형으로)를 만들고 sharp로 PNG — 서버에 한글 글꼴이 없어도 된다

const KST = 9 * 3600_000;
const DAY = 86_400_000;
const W = 1400, HEAD = 120, WEEKDAY_H = 44, CELL_H = 200; // 칸마다 4건
const DOW = ["일", "월", "화", "수", "목", "금", "토"];

async function loadFont(weight: number, text: string): Promise<ArrayBuffer> {
  const css = await (await fetch(`https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@${weight}&text=${encodeURIComponent(text)}`)).text();
  const url = css.match(/src: url\((.+?)\) format\('(opentype|truetype)'\)/)?.[1];
  if (!url) throw new Error("font css");
  const res = await fetch(url);
  if (!res.ok) throw new Error("font file");
  return res.arrayBuffer();
}

type Item = { title: string; color: string; done: boolean; time: string };

/** 이번 달 달력 그림 — 실패하면 안내 문구 */
export async function buildMonthPng(user: SessionUser, mode: "mine" | "all" = "mine"): Promise<{ png: Buffer; title: string; count: number; overflow: { date: string; d: number; more: number }[] } | string> {
  const k = new Date(Date.now() + KST);
  const y = k.getUTCFullYear(), m = k.getUTCMonth();
  const first = new Date(Date.UTC(y, m, 1) - KST), next = new Date(Date.UTC(y, m + 1, 1) - KST);
  const q: any = { ...certaintyScope(user), startDate: { $lt: next }, endDate: { $gt: first } };
  if (mode === "all") q.allDepts = true; // 부장단이 전체 과로 올린 일정 (모든 과가 본다)
  else {
    // 우리 과 일정만 — 전체 과 일정은 '전체'에서 따로 본다
    const mine = user.teamId ? [String(user.teamId)] : (() => { const sc = visibleTeamIds(user); return sc === "all" ? null : sc; })();
    if (mine && mine.length === 0) return "소속 과가 없어 볼 일정이 없어요. /달력 전체 로 전체 과 일정을 볼 수 있어요.";
    if (mine) q.teamIds = { $in: mine };
    q.allDepts = { $ne: true };
  }
  const [tasks, depts]: [any[], Awaited<ReturnType<typeof getDepts>>] = await Promise.all([
    Task.find(q).select("title startDate endDate allDay status teamIds categoryId").populate("categoryId", "color").sort({ allDay: -1, startDate: 1 }).limit(600).lean() as Promise<any[]>,
    getDepts(),
  ]);
  const color = new Map(depts.map((d) => [d.id, d.color]));

  // 날짜별 칸 — 이번 달 1일이 있는 주 일요일부터 마지막 날이 있는 주 토요일까지
  const lastDate = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const lead = new Date(Date.UTC(y, m, 1)).getUTCDay();
  const weeks = Math.ceil((lead + lastDate) / 7);
  const todayD = k.getUTCDate();
  const days: { d: number | null; items: Item[]; more: number }[] = [];
  for (let i = 0; i < weeks * 7; i++) {
    const d = i - lead + 1;
    if (d < 1 || d > lastDate) { days.push({ d: null, items: [], more: 0 }); continue; }
    const s = new Date(Date.UTC(y, m, d) - KST), e = new Date(s.getTime() + DAY);
    // 종일 일정은 UTC 자정에 날짜로 저장 — 그 날짜로 비교
    const on = tasks.filter((t) => t.allDay
      ? new Date(t.startDate).getTime() <= Date.UTC(y, m, d) && new Date(t.endDate).getTime() >= Date.UTC(y, m, d)
      : new Date(t.startDate) < e && new Date(t.endDate) > s);
    const items: Item[] = on.map((t) => {
      const kt = new Date(new Date(t.startDate).getTime() + KST);
      return {
        title: t.title,
        color: color.get(String(t.teamIds?.[0] ?? "")) ?? t.categoryId?.color ?? "#3182f6",
        done: t.status === "done",
        time: t.allDay ? "" : `${kt.getUTCHours()}:${String(kt.getUTCMinutes()).padStart(2, "0")}`,
      };
    });
    days.push({ d, items: items.slice(0, 4), more: Math.max(0, items.length - 4) });
  }

  const myName = user.teamId ? depts.find((d) => d.id === String(user.teamId))?.name ?? "" : "";
  const title = `${y}년 ${m + 1}월`;
  const sub = mode === "all" ? "전체 과 일정" : myName ? `${myName} 일정` : "일정";
  const H = HEAD + WEEKDAY_H + weeks * CELL_H + 24;
  // 그림에 쓰는 글자만 받는다 (글꼴 크기 줄이기)
  const chars = Array.from(new Set((title + sub + DOW.join("") + "건 일정+0123456789:" + days.flatMap((x) => x.items.map((i) => i.title + i.time)).join("")).split(""))).join("");
  let fonts: { name: string; data: ArrayBuffer; weight: 500 | 800; style: "normal" }[];
  try {
    const [a, b] = await Promise.all([loadFont(500, chars), loadFont(800, chars)]);
    fonts = [{ name: "KR", data: a, weight: 500, style: "normal" }, { name: "KR", data: b, weight: 800, style: "normal" }];
  } catch {
    return "🗓 달력 그림을 만들지 못했어요. /이번주 로 목록을 볼 수 있어요.";
  }

  const svg = await satori(
    (
      <div style={{ width: W, height: H, display: "flex", flexDirection: "column", background: "#f2f4f6", fontFamily: "KR", padding: "0 24px" }}>
        <div style={{ height: HEAD, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", fontSize: 52, fontWeight: 800, color: "#191f28" }}>{title}</div>
          <div style={{ display: "flex", fontSize: 26, fontWeight: 500, color: "#6b7684" }}>{`${sub} ${tasks.length}건`}</div>
        </div>
        <div style={{ display: "flex", height: WEEKDAY_H }}>
          {DOW.map((w, i) => (
            <div key={w} style={{ display: "flex", flex: 1, justifyContent: "center", fontSize: 22, fontWeight: 800, color: i === 0 ? "#f04452" : i === 6 ? "#3182f6" : "#4e5968" }}>{w}</div>
          ))}
        </div>
        <div style={{ display: "flex", flexDirection: "column", background: "#ffffff", borderRadius: 20, overflow: "hidden" }}>
          {Array.from({ length: weeks }, (_, wi) => (
            <div key={wi} style={{ display: "flex", height: CELL_H, borderTop: wi ? "1px solid #e5e8eb" : "none" }}>
              {days.slice(wi * 7, wi * 7 + 7).map((c, di) => (
                <div key={di} style={{ display: "flex", flexDirection: "column", flex: 1, width: (W - 48) / 7, padding: "8px 8px", borderLeft: di ? "1px solid #f2f4f6" : "none", background: c.d === todayD ? "#eef5ff" : "#ffffff" }}>
                  {c.d !== null && (
                    <div style={{ display: "flex", fontSize: 22, fontWeight: 800, marginBottom: 6, color: c.d === todayD ? "#3182f6" : di === 0 ? "#f04452" : di === 6 ? "#3182f6" : "#333d4b" }}>{String(c.d)}</div>
                  )}
                  {c.items.map((it, ii) => (
                    <div key={ii} style={{ display: "flex", alignItems: "center", fontSize: 17, fontWeight: 500, height: 30, marginBottom: 3, padding: "0 6px", borderRadius: 6, background: `${it.color}22`, borderLeft: `4px solid ${it.color}`, color: it.done ? "#8b95a1" : "#191f28", opacity: it.done ? 0.6 : 1, overflow: "hidden", whiteSpace: "nowrap" }}>
                      {it.time ? `${it.time} ${it.title}` : it.title}
                    </div>
                  ))}
                  {c.more > 0 && <div style={{ display: "flex", fontSize: 16, fontWeight: 800, color: "#6b7684" }}>{`+${c.more}`}</div>}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    ),
    { width: W, height: H, fonts },
  );
  const png = await sharp(Buffer.from(svg)).png({ compressionLevel: 9 }).toBuffer();
  const overflow = days.filter((x) => x.d !== null && x.more > 0).map((x) => ({ date: `${y}-${String(m + 1).padStart(2, "0")}-${String(x.d).padStart(2, "0")}`, d: x.d as number, more: x.more }));
  return { png, title: `${title} ${sub}`, count: tasks.length, overflow };
}

export async function sendMonthCalendar(user: SessionUser, chatId: string, mode: "mine" | "all" = "mine"): Promise<TgReply> {
  const r = await buildMonthPng(user, mode);
  if (typeof r === "string") return r;
  const base = (process.env.NEXTAUTH_URL ?? "").replace(/\/$/, "");
  // 넘친 날 — 눌러서 그날 일정 전부 (한 줄에 4개, 최대 20일)
  const dayBtns: TgButton[][] = [];
  const ov = r.overflow.slice(0, 20);
  for (let i = 0; i < ov.length; i += 4) dayBtns.push(ov.slice(i, i + 4).map((o) => ({ text: `📅 ${o.d}일 +${o.more}`, data: `cd:${o.date}:${mode === "all" ? "a" : "m"}` })));
  const caption = `🗓 ${r.title} ${r.count}건${ov.length ? "\n칸이 넘친 날은 아래 날짜를 누르면 그날 일정을 다 보여줘요." : ""}`;
  const ok = await sendTelegramPhoto(chatId, r.png, caption, [...dayBtns, [mode === "all" ? { text: "👥 우리 과 보기", data: "cm:mine" } : { text: "🏢 전체 일정 보기", data: "cm:all" }, ...(base ? [{ text: "🔗 웹 달력", url: `${base}/calendar` }] : [])]]);
  return ok ? "" : "🗓 달력 그림을 보내지 못했어요. /이번주 로 목록을 볼 수 있어요.";
}

/** cd:YYYY-MM-DD — 그날 일정 전부 (새 메시지로) */
export async function handleCalDayCallback(p: { user: SessionUser; chatId: string; callbackId: string; data: string }) {
  const date = p.data.split(":")[1] ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { await answerCallback(p.callbackId); return; }
  const k = new Date(Date.now() + KST);
  const today = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate());
  const offset = Math.round((Date.parse(`${date}T00:00:00Z`) - today) / DAY);
  await answerCallback(p.callbackId);
  const { listDay } = await import("./telegramCommands");
  const { sendReply } = await import("./tgRouter");
  await sendReply(p.chatId, await listDay(p.user, offset, p.data.split(":")[2] === "a" ? "all" : "mine"));
}

/** cm:mine / cm:all — 우리 과 ↔ 전체 일정 달력 바꿔 보기 (새 사진) */
export async function handleCalModeCallback(p: { user: SessionUser; chatId: string; callbackId: string; data: string }) {
  await answerCallback(p.callbackId, "달력을 그리는 중이에요…");
  const { sendReply } = await import("./tgRouter");
  await sendReply(p.chatId, await sendMonthCalendar(p.user, p.chatId, p.data.endsWith("all") ? "all" : "mine"));
}
