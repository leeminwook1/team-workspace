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
import { notify } from "./notify";
import { agendaLines } from "./meeting";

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
