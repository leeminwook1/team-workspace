// 담당자 지정 알림 — 어떤 일정인지(제목·때·장소·분류·내용)와 누가 지정했는지를 한 번에
//
//   📌 담당자로 지정됐어요 — 12월 정기 촬영
//   ┃ 👤 홍길동 님이 지정했어요
//   ┃ 🗓 12/20(토) 14:00–16:00
//   ┃ 📍 본당 · 🏷 촬영
//   ┃ 👥 같이: 김철수, 이영희
//   ┃ 📝 내용 …
import { Category } from "@/models/Category";
import { User } from "@/models/User";
import { Task } from "@/models/Task";
import { TeamNoticeQueue } from "@/models/TeamNoticeQueue";
import { notify } from "./notify";
import { agendaLines } from "./meeting";
import { boardTeamId } from "./dept";

const KST = 9 * 3600_000;
const DOW = ["일", "월", "화", "수", "목", "금", "토"];
const k = (d: Date | string) => new Date(new Date(d).getTime() + KST);
const md = (d: Date | string) => { const x = k(d); return `${x.getUTCMonth() + 1}/${x.getUTCDate()}(${DOW[x.getUTCDay()]})`; };
const hm = (d: Date | string) => { const x = k(d); return `${String(x.getUTCHours()).padStart(2, "0")}:${String(x.getUTCMinutes()).padStart(2, "0")}`; };

/** 12/20(토) 14:00–16:00 · 종일 · 12/20(토)~12/22(월) */
export function whenText(t: { startDate?: Date | string; endDate?: Date | string; allDay?: boolean }): string {
  if (!t.startDate) return "";
  const end = t.endDate ?? t.startDate;
  // 종일 일정의 끝은 다음 날 0시로 저장되는 경우가 있어 1분 당겨 본다
  const endDay = t.allDay ? new Date(new Date(end).getTime() - 60_000) : end;
  const sameDay = md(t.startDate) === md(endDay) || new Date(endDay) < new Date(t.startDate);
  if (t.allDay) return sameDay ? `${md(t.startDate)} 종일` : `${md(t.startDate)}~${md(endDay)} 종일`;
  return sameDay ? `${md(t.startDate)} ${hm(t.startDate)}–${hm(end)}` : `${md(t.startDate)} ${hm(t.startDate)} ~ ${md(end)} ${hm(end)}`;
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

/**
 * 담당자 지정 알림을 보낸다.
 * task — 저장된 일정(문서·lean 둘 다). to — 받을 사람(지정한 본인은 알아서 뺀다).
 * by — 지정한 사람. head — 제목 앞부분(기본 "담당자로 지정됐어요"). note — 맨 위에 덧붙일 한 줄(협업 요청 등).
 */
export async function notifyAssigned(
  task: any,
  to: string[],
  by: { id?: string; name?: string | null },
  opts?: { head?: string; note?: string; type?: string; link?: string }
) {
  const targets = Array.from(new Set(to.map(String))).filter((id) => id && id !== by.id);
  if (!task || targets.length === 0) return;
  try {
    const [cat, people]: [any, any[]] = await Promise.all([
      task.categoryId ? Category.findById(task.categoryId).select("name").lean() : null,
      User.find({ _id: { $in: (task.assignees ?? []).map(String) } }).select("name").lean(),
    ]);
    const nameOf = new Map(people.map((p) => [String(p._id), p.name as string]));
    const desc = String(task.description ?? "").trim();
    const agenda = agendaLines(task.agenda);
    const place = [task.location && `📍 ${task.location}`, cat?.name && `🏷 ${cat.name}`].filter(Boolean).join(" · ");

    for (const uid of targets) {
      const others = (task.assignees ?? []).map(String).filter((a: string) => a !== uid).map((a: string) => nameOf.get(a)).filter(Boolean);
      const lines = [
        opts?.note,
        by.name ? `👤 ${by.name} 님이 지정했어요` : "",
        whenText(task) && `🗓 ${whenText(task)}`,
        place,
        others.length ? `👥 같이: ${others.slice(0, 6).join(", ")}${others.length > 6 ? ` 외 ${others.length - 6}명` : ""}` : "",
        desc ? `📝 ${clip(desc.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 4).join("\n"), 300)}` : "",
        agenda.length ? `📋 안건\n${agenda.map((l) => `· ${l}`).join("\n")}` : "",
      ].filter(Boolean);
      await notify([uid], {
        type: opts?.type ?? "task_assigned",
        title: `📌 ${opts?.head ?? "담당자로 지정됐어요"} — ${task.title}`,
        body: lines.join("\n"),
        link: opts?.link ?? `/calendar?task=${String(task._id)}`,
      });
    }
  } catch (e) {
    console.error("[notifyAssigned] 실패:", e);
  }
}

// ─────────────────────────────────────────────────────────────
// 담당자 없이 올린 일정 → 그 과 과원 전원에게 "새 일정" 알림
//  · 확정 일정만 (미정·제안은 확정될 때 — app/api/tasks/[id])
//  · 참석 확인·촬영 가능 여부를 받는 사람은 그 요청이 따로 가므로 뺀다, 올린 본인도 뺀다
//  · 여러 개를 한 번에 올리면(여러 개 등록·텔레그램 여러 줄) 사람마다 한 번에 묶어서
//  · 전체 과 일정은 모든 과 사람에게, 부장단·과장 모임은 부장단에게만(과장은 참석 확인으로 받음)
const confirmedTask = (t: any) => !t.certainty || t.certainty === "confirmed";
const shortWhen = (t: any) => {
  const w = whenText(t);
  return w.replace(/ 종일$/, "");
};

// 🏢 전체 과·여러 과 일정(부장단이 올림)은 각 과 과장·부과장(+부장단)에게만 — 과원은 과장이
// [우리 과 일정으로 가져오기]를 하면 그때 받는다 (lib/taskAdopt.ts → byLine으로 "가져왔어요")
export const WIDE_LEADS = ["leader", "vice_leader"];

// ── 모아 보내기 ──────────────────────────────────────────────
// 일정을 하나씩 여러 개 올리면 받는 사람에게 알림이 그만큼 쏟아진다. 그래서
//  · 처음 올린 것은 바로 보내고, 같은 사람이 10분 안에 이어서 올린 것은 모았다가 "새 일정 N개" 한 통으로
//  · 밤(22~7시)에 올린 것은 아침 7시 뒤에 묶어서 — 12시간 안에 시작하는 일정은 밤이라도 그대로
//  · 모아 둔 것은 30분마다 도는 /api/cron/frequent 가 보낸다 (flushTeamNotices). 그 사이 지운 일정은 빠진다
// TEAM_NOTICE_BUNDLE=off 면 모으지 않고 모두 바로 보낸다.
export const BURST_MS = 10 * 60_000; // 이 안에 또 올리면 "이어서 올리는 중"
const SETTLE_MS = 3 * 60_000; // 마지막으로 올린 뒤 이만큼 조용하면 보낸다
const MAX_WAIT_MS = 30 * 60_000; // 계속 올리고 있어도 이만큼 기다렸으면 보낸다
const SOON_MS = 12 * 3600_000;
const STALE_CLAIM_MS = 10 * 60_000;

/** 지금 올린 일정 알림을 어떻게 할지 — now: 바로 / later: 모았다가 / 날짜: 그때(아침)까지 둔다 */
export function teamNoticePlan(now: Date, starts: (Date | string | undefined)[], lastAt: Date | null): "now" | "later" | Date {
  const h = k(now).getUTCHours();
  const soon = starts.some((s) => s && new Date(s).getTime() - now.getTime() < SOON_MS);
  if ((h >= 22 || h < 7) && !soon) {
    const x = k(now);
    const seven = Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate() + (h >= 22 ? 1 : 0), 7) - KST;
    return new Date(seven);
  }
  return lastAt && now.getTime() - lastAt.getTime() < BURST_MS ? "later" : "now";
}

type TeamNoticeOpts = { repeatCount?: number; byLine?: string };
export async function notifyTeamNewTasks(tasks: any[], by: { id?: string; name?: string | null }, opts?: TeamNoticeOpts) {
  const list = tasks.filter((t) => t && confirmedTask(t) && !(t.assignees ?? []).length);
  if (list.length === 0) return;
  if (process.env.TEAM_NOTICE_BUNDLE === "off" || !by.id) return sendTeamNewTasks(list, by, opts);
  let plan: "now" | "later" | Date = "now";
  try {
    const now = new Date();
    const last: any = await TeamNoticeQueue.findOne({ by: by.id, at: { $gte: new Date(now.getTime() - BURST_MS) } }).sort({ at: -1 }).select("at").lean();
    plan = teamNoticePlan(now, list.map((t) => t.startDate), last?.at ?? null);
    if (plan === "now") await TeamNoticeQueue.create({ by: by.id, byName: by.name ?? "", sent: true, at: now });
    else {
      await TeamNoticeQueue.insertMany(list.map((t) => ({
        by: by.id, byName: by.name ?? "", taskId: t._id, sent: false, at: now,
        holdUntil: plan instanceof Date ? plan : null,
        byLine: opts?.byLine ?? "", repeatCount: opts?.repeatCount ?? 0,
        shape: t.allDepts ? { allDepts: true, teamIds: (t.teamIds ?? []).map(String) } : null,
      })));
    }
  } catch (e) {
    console.error("[notifyTeamNewTasks] 모으기 실패 — 바로 보냄:", e);
    plan = "now";
  }
  if (plan === "now") await sendTeamNewTasks(list, by, opts);
}

/** 모아 둔 '새 일정' 알림 보내기 (30분마다) — 올린 사람·안내 문구별로 한 통씩. 보낸 묶음 수 */
export async function flushTeamNotices(now = new Date()): Promise<number> {
  const free = { $or: [{ claim: "" }, { claimAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }] };
  const due = { sent: false, $and: [free, { $or: [{ holdUntil: null }, { holdUntil: { $lte: now } }] }] };
  const waiting: any[] = await TeamNoticeQueue.aggregate([{ $match: due }, { $group: { _id: "$by", first: { $min: "$at" }, last: { $max: "$at" } } }]);
  let sent = 0;
  for (const w of waiting) {
    // 아직 이어서 올리는 중이면 다음 차례에 (너무 오래 기다린 것은 그냥 보낸다)
    if (now.getTime() - new Date(w.last).getTime() < SETTLE_MS && now.getTime() - new Date(w.first).getTime() < MAX_WAIT_MS) continue;
    const claim = `${now.getTime()}-${Math.random().toString(36).slice(2)}`;
    await TeamNoticeQueue.updateMany({ by: w._id, ...due }, { $set: { claim, claimAt: now } });
    const rows: any[] = await TeamNoticeQueue.find({ claim }).sort({ at: 1 }).lean();
    if (rows.length === 0) continue;
    const found: any[] = await Task.find({ _id: { $in: rows.map((r) => r.taskId).filter(Boolean) }, deletedAt: null }).lean();
    const byId = new Map(found.map((t) => [String(t._id), t]));
    const groups = new Map<string, { rows: any[]; tasks: any[] }>();
    for (const r of rows) {
      const t = byId.get(String(r.taskId));
      if (!t) continue; // 그 사이 지운 일정
      if (!groups.has(r.byLine)) groups.set(r.byLine, { rows: [], tasks: [] });
      const g = groups.get(r.byLine)!;
      if (g.tasks.some((x) => String(x._id) === String(t._id))) continue;
      g.rows.push(r);
      g.tasks.push(r.shape ? { ...t, ...r.shape } : t);
    }
    for (const [byLine, g] of Array.from(groups.entries())) {
      await sendTeamNewTasks(g.tasks, { id: String(w._id), name: rows[0].byName || null }, {
        byLine: byLine || undefined,
        repeatCount: g.tasks.length === 1 ? g.rows[0].repeatCount || undefined : undefined,
      });
      sent++;
    }
    await TeamNoticeQueue.deleteMany({ claim });
  }
  return sent;
}

async function sendTeamNewTasks(tasks: any[], by: { id?: string; name?: string | null }, opts?: TeamNoticeOpts) {
  const list = tasks.filter((t) => t && confirmedTask(t) && !(t.assignees ?? []).length);
  if (list.length === 0) return;
  try {
    const teamIds = Array.from(new Set(list.flatMap((t) => (t.teamIds ?? []).map(String))));
    const people: any[] = await User.find({ teamId: { $in: teamIds }, status: "active" }).select("_id teamId role").lean();
    const board = list.some((t) => t.allDepts) ? await boardTeamId() : null;
    const cats: any[] = await Category.find({ _id: { $in: list.map((t) => t.categoryId).filter(Boolean) } }).select("name").lean();
    const catName = new Map(cats.map((c) => [String(c._id), c.name as string]));

    // 받는 사람별 일정 묶음
    const byUser = new Map<string, any[]>();
    for (const t of list) {
      const teams = new Set((t.teamIds ?? []).map(String));
      // 참석 확인 대상·과장 일정을 보는 사람은 따로 알림이 간다
      const skip = new Set<string>([String(by.id ?? ""), ...((t.rsvp?.on || t.audience ? t.rsvp?.targets : []) ?? []).map(String)]);
      for (const p of people) {
        const uid = String(p._id);
        if (!teams.has(String(p.teamId)) || skip.has(uid)) continue;
        if (t.allDepts && String(p.teamId) !== board && !WIDE_LEADS.includes(p.role)) continue; // 전체 과 일정 — 과원은 가져올 때
        if (!byUser.has(uid)) byUser.set(uid, []);
        byUser.get(uid)!.push(t);
      }
    }

    // 같은 묶음을 받는 사람끼리 한 번에 보낸다
    const groups = new Map<string, { ids: string[]; tasks: any[] }>();
    for (const [uid, ts] of Array.from(byUser.entries())) {
      const key = ts.map((t) => String(t._id)).join(",");
      if (!groups.has(key)) groups.set(key, { ids: [], tasks: ts });
      groups.get(key)!.ids.push(uid);
    }
    for (const { ids, tasks: ts } of Array.from(groups.values())) {
      if (ts.length === 1) {
        const t = ts[0];
        const desc = String(t.description ?? "").trim();
        const place = [t.location && `📍 ${t.location}`, t.categoryId && catName.get(String(t.categoryId)) && `🏷 ${catName.get(String(t.categoryId))}`].filter(Boolean).join(" · ");
        await notify(ids, {
          type: "team_task",
          title: `${t.allDepts ? "🏢" : "📅"} 새 일정 — ${t.title}`,
          body: [
            opts?.byLine ?? (t.allDepts
              ? `👤 ${by.name ?? "부장단"} 님이 올린 🏢 ${(t.teamIds ?? []).length > 2 ? "전체 과" : "여러 과"} 일정\n우리 과도 맡을 일이 있으면 일정에서 [우리 과 일정으로 가져오기] — 가져오면 과원에게 알려요`
              : by.name ? `👤 ${by.name} 님이 올렸어요 · 담당자 없이 과 전체 일정` : "담당자 없이 과 전체 일정"),
            `🗓 ${whenText(t)}`,
            opts?.repeatCount && opts.repeatCount > 1 ? `🔁 반복 ${opts.repeatCount}회 — 첫 회차 기준이에요` : "",
            place,
            desc ? `📝 ${clip(desc.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3).join("\n"), 200)}` : "",
          ].filter(Boolean).join("\n"),
          link: `/calendar?task=${String(t._id)}`,
        });
      } else {
        const sorted = [...ts].sort((a, b) => +new Date(a.startDate) - +new Date(b.startDate));
        await notify(ids, {
          type: "team_task",
          title: `📅 새 일정 ${ts.length}개가 올라왔어요`,
          body: [
            opts?.byLine ?? (by.name ? `👤 ${by.name} 님이 올렸어요${sorted.some((t) => t.allDepts) ? " · 🏢 표시는 전체 과 일정 (우리 과로 가져오면 과원에게 알려요)" : " · 담당자 없이 과 전체 일정"}` : ""),
            ...sorted.slice(0, 12).map((t) => `· ${t.allDepts ? "🏢 " : ""}${shortWhen(t)} ${t.title}`),
            sorted.length > 12 ? `… 외 ${sorted.length - 12}개` : "",
          ].filter(Boolean).join("\n"),
          link: "/calendar",
        });
      }
    }
  } catch (e) {
    console.error("[notifyTeamNewTasks] 실패:", e);
  }
}

/** 부장단·과장 일정(참석 확인 없이) — 볼 수 있는 사람(부장단 + 과장·부과장)에게 안내 */
export async function notifyAudience(task: any, to: string[], by: { id?: string; name?: string | null }) {
  const ids = to.map(String).filter((u) => u !== String(by.id ?? ""));
  if (ids.length === 0) return;
  try {
    const cat: any = task.categoryId ? await Category.findById(task.categoryId).select("name").lean() : null;
    const desc = String(task.description ?? "").trim();
    const place = [task.location && `📍 ${task.location}`, cat?.name && `🏷 ${cat.name}`].filter(Boolean).join(" · ");
    const who = task.audience === "leads" ? "부장단·과장·부과장" : "부장단·과장";
    await notify(ids, {
      type: "team_task",
      title: `👔 ${who} 일정 — ${task.title}`,
      body: [
        by.name ? `👤 ${by.name} 님이 올렸어요 · ${who}만 보는 일정이에요` : `${who}만 보는 일정이에요`,
        `🗓 ${whenText(task)}`,
        place,
        desc ? `📝 ${clip(desc.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 3).join("\n"), 200)}` : "",
      ].filter(Boolean).join("\n"),
      link: `/calendar?task=${String(task._id)}`,
    });
  } catch (e) {
    console.error("[notifyAudience] 실패:", e);
  }
}
