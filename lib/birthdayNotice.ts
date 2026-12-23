import { AppSetting } from "@/models/AppSetting";
import { MemberProfile } from "@/models/MemberProfile";
import { User } from "@/models/User";
import { birthText, dayText, daysTo, nextBirthday, todayKst } from "./birthday";
import { getDepts } from "./dept";
import { notify } from "./notify";
import { BOARD_ROLES } from "./permissions";

// 생일 알림 — 아침 알림 묶음에서 하루 한 번. 받는 사람은 부장단(모든 과)과 그 과 과장뿐이고, 생일인 본인에게는 가지 않는다.
//  · 달마다 한 번: 이번 달·다음 달 생일 (한 달 전부터 준비하게)  · 일주일 전  · 당일
// 하루 빠져도 놓치지 않게 "1일인가"가 아니라 "이번 달에 아직 안 보냈나"로 본다.
type Row = { id: string; name: string; teamId: string; team: string; test: boolean; on: string; left: number; text: string; quiet: boolean; weekSent: string; daySent: string };

export async function sendBirthdayNotices(today = todayKst()) {
  const list: any[] = await MemberProfile.find({ month: { $ne: null }, day: { $ne: null } }).select("userId month day lunar quiet weekSent daySent").lean();
  if (!list.length) return 0;
  const depts = new Map((await getDepts()).map((d) => [d.id, d]));
  const users: any[] = await User.find({ status: "active", $or: [{ _id: { $in: list.map((p) => p.userId) } }, { role: { $in: [...BOARD_ROLES, "leader"] } }] }).select("name role teamId").lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));
  const rows = list.flatMap((p): Row[] => {
    const u = byId.get(String(p.userId)), on = nextBirthday(p, today);
    if (!u || !on) return [];
    const d = depts.get(String(u.teamId));
    return [{ id: String(u._id), name: u.name, teamId: String(u.teamId ?? ""), team: d?.name ?? "", test: !!d?.isTest, on, left: daysTo(today, on), text: birthText(p), quiet: !!p.quiet, weekSent: p.weekSent ?? "", daySent: p.daySent ?? "" }];
  });
  const readers = users.filter((u) => u.role === "leader" || BOARD_ROLES.includes(u.role)).map((u) => ({ id: String(u._id), teamId: String(u.teamId ?? ""), board: u.role !== "leader" }));
  const sees = (r: (typeof readers)[number], b: Row) => r.id !== b.id && (r.teamId === b.teamId || (r.board && !b.test));
  let sent = 0;

  for (const b of rows) {
    const day = b.left === 0 && b.daySent !== b.on, week = b.left > 0 && b.left <= 7 && b.weekSent !== b.on;
    if (!day && !week) continue;
    // 표시를 먼저 잡아 두 번 보내지 않는다
    const key = day ? "daySent" : "weekSent";
    if (!(await MemberProfile.updateOne({ userId: b.id, [key]: { $ne: b.on } }, { $set: { [key]: b.on } })).modifiedCount) continue;
    const to = readers.filter((r) => sees(r, b)).map((r) => r.id);
    const who = `${b.name} 님${b.team ? ` (${b.team})` : ""}`;
    await notify(to, {
      type: "birthday", link: `/birthdays?who=${b.id}`,
      title: day ? `🎂 오늘은 ${b.name} 님 생일이에요` : `🎂 ${b.name} 님 생일이 ${b.left}일 남았어요`,
      body: `${who} · ${dayText(b.on)}\n${b.quiet ? "본인이 조용히 지나가고 싶다고 했어요." : day ? "축하 인사를 전해 주세요." : "영상·포스터·선물을 준비해 보세요."}`,
    });
    sent += to.length;
  }

  // 이번 달·다음 달
  const ym = today.slice(0, 7), [y, m] = ym.split("-").map(Number), next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  const near = rows.filter((b) => b.on.startsWith(ym) || b.on.startsWith(next)).sort((a, b) => a.on.localeCompare(b.on));
  if (near.length) {
    let mine = false;
    try { const r = await AppSetting.updateOne({ key: "birthdayMonthOn", value: { $ne: ym } }, { $set: { value: ym } }, { upsert: true }); mine = r.modifiedCount + r.upsertedCount > 0; } catch (e: any) { if (e?.code !== 11000) throw e; }
    if (mine) for (const r of readers) {
      const l = near.filter((b) => sees(r, b));
      if (!l.length) continue;
      await notify([r.id], { type: "birthday", link: "/birthdays", title: `🎂 이번 달·다음 달 생일 ${l.length}명`, body: l.slice(0, 15).map((b) => `${dayText(b.on)} ${b.name}${r.board && b.team ? ` (${b.team})` : ""}`).join("\n") + (l.length > 15 ? `\n외 ${l.length - 15}명` : "") });
      sent++;
    }
  }
  return sent;
}
