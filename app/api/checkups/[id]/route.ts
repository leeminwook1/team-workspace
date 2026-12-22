import { connectDB } from "@/lib/mongodb";
import { Checkup } from "@/models/Checkup";
import { PersonalEvent } from "@/models/PersonalEvent";
import { Directive } from "@/models/Directive";
import "@/models/User";
import { badId, json, limitWrites, requireActiveUser } from "@/lib/api";
import { canManageCheckup, carryOver, kstDate, nextWeek, syncPersonalEvents, whenLabel } from "@/lib/checkups";
import { notify } from "@/lib/notify";

const STATES = new Set(["", "ok", "issue", "na"]);

// PATCH /api/checkups/:id — 점검한 사람·관리자
//  { items?, note?, feedback? } 항목 체크·메모·피드백 저장
//  { done: true }               완료 (⚠ 항목은 다음 예정 점검으로)
//  { reopen: true }             완료 취소
//  { date, time, durationMin?, place? }  시간·장소 바꾸기
//  { cancel: true, series?: true }       취소 (series = 이후 반복도 모두)
//  { nextWeek: true }           다음 주 같은 시간으로 한 번 더
export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`checkupedit:${user.id}`, 60, 60_000);
  if (limited) return limited;
  const b = await req.json().catch(() => null);
  if (!b) return json({ error: "잘못된 요청입니다." }, 400);
  await connectDB();
  const c: any = await Checkup.findById(params.id);
  if (!c) return json({ error: "점검을 찾을 수 없어요." }, 404);
  if (!canManageCheckup(user, c)) return json({ error: "점검한 사람만 고칠 수 있어요." }, 403);
  const guestId = String(c.guestId);

  if (b.nextWeek) {
    const r = await nextWeek(c, user);
    if ("error" in r) return json({ error: r.error }, r.status);
    return json({ id: r.id }, 201);
  }

  if (b.cancel) {
    const list: any[] = b.series && c.seriesId
      ? await Checkup.find({ seriesId: c.seriesId, status: "scheduled", startAt: { $gte: c.startAt } })
      : [c];
    for (const x of list) {
      if (x.personalEventIds?.length) await PersonalEvent.deleteMany({ _id: { $in: x.personalEventIds } });
      x.personalEventIds = [];
      x.status = "cancelled";
      await x.save();
    }
    await notify([guestId], {
      type: "checkup",
      title: `📋 점검이 취소됐어요 — ${user.name ?? ""}`,
      body: list.length > 1 ? `${whenLabel(c.startAt)}부터 ${list.length}회 (매주 반복)` : whenLabel(c.startAt, c.durationMin),
      link: "/checkups",
    });
    return json({ cancelled: list.length });
  }

  if (Array.isArray(b.items)) {
    c.items = b.items.slice(0, 40).map((i: any) => ({
      text: String(i?.text ?? "").trim().slice(0, 100),
      state: STATES.has(i?.state) ? i.state : "",
      memo: String(i?.memo ?? "").slice(0, 300),
      carried: !!i?.carried,
    })).filter((i: any) => i.text);
  }
  if (typeof b.note === "string") c.note = b.note.slice(0, 3000);
  if (typeof b.feedback === "string") c.feedback = b.feedback.slice(0, 3000);

  let moved = false;
  if (b.date || b.time) {
    const start = kstDate(String(b.date ?? ""), String(b.time ?? ""));
    if (!start) return json({ error: "날짜와 시간을 골라 주세요." }, 400);
    const dur = b.durationMin ? Math.min(240, Math.max(10, Math.round(Number(b.durationMin)))) : c.durationMin;
    moved = +start !== +c.startAt || dur !== c.durationMin;
    c.startAt = start; c.durationMin = dur; c.endAt = new Date(start.getTime() + dur * 60_000);
    c.remindedHourAt = null;
  }
  if (typeof b.place === "string") { moved = moved || b.place.trim() !== c.place; c.place = b.place.trim().slice(0, 120); }

  let carried: boolean | null = null;
  if (b.done && c.status !== "done") { c.status = "done"; c.doneAt = new Date(); }
  if (b.reopen && c.status === "done") { c.status = "scheduled"; c.doneAt = null; }
  if (moved) await syncPersonalEvents(c);
  await c.save();
  if (b.done) {
    carried = await carryOver(c);
    // 받은 사람에게 결과 — 피드백·⚠·내린 TODO
    const todos = await Directive.countDocuments({ checkupId: c._id });
    const issues = (c.items ?? []).filter((i: any) => i.state === "issue").length;
    const fb = String(c.feedback ?? "").trim();
    await notify([guestId], {
      type: "checkup",
      title: `📋 점검 결과 — ${user.name ?? ""}`,
      body: [fb ? `💬 ${fb.length > 300 ? fb.slice(0, 300) + "…" : fb}` : "", issues ? `⚠ ${issues}개` : "", todos ? `📌 TODO ${todos}개` : ""].filter(Boolean).join("\n") || "점검을 마쳤어요.",
      link: "/checkups",
    });
  }
  if (moved && c.status === "scheduled") {
    await notify([guestId], { type: "checkup", title: `📋 점검 시간이 바뀌었어요 — ${user.name ?? ""}`, body: `🗓 ${whenLabel(c.startAt, c.durationMin)}${c.place ? `\n📍 ${c.place}` : ""}`, link: "/checkups" });
  }
  return json({ ok: true, carried });
}
