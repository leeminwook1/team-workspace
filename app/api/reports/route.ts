import { z } from "zod";
import { connectDB } from "@/lib/mongodb";
import { WorkReport } from "@/models/WorkReport";
import { User } from "@/models/User";
import "@/models/Team";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { canSeeReport, filledSectionsSchema, periodOf, seesAllDocs, validPeriod, type ReportKind } from "@/lib/docs";
import { isDeptLead } from "@/lib/permissions";
import { touchChanged } from "@/lib/changes";
import { testDeptIds } from "@/lib/dept";

const KINDS = ["daily", "weekly", "monthly"] as const;
const saveSchema = z.object({ kind: z.enum(KINDS), period: z.string(), sections: filledSectionsSchema.min(1).max(20) });

const ser = (r: any) => ({
  id: String(r._id), kind: r.kind, period: r.period, role: r.role ?? "",
  user: r.userId?.name ? { id: String(r.userId._id), name: r.userId.name } : null,
  team: r.teamId?.name ? { id: String(r.teamId._id), name: r.teamId.name, color: r.teamId.color } : null,
  sections: (r.sections ?? []).map((s: any) => ({ title: s.title, body: s.body ?? "" })),
  updatedAt: r.updatedAt,
});

// GET /api/reports?kind=&period=&team=&mine=1
//  · mine=1: 내 보고 (최근 것부터)
//  · 그 외: 모아 보기 — 부장단·관리자는 전체(과 선택), 과장·부과장은 우리 과. 그 기간에 안 낸 과장·부과장(부장단 화면) / 과원(과장 화면)도 함께
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  await connectDB();
  const sp = new URL(req.url).searchParams;
  const kind = (KINDS as readonly string[]).includes(sp.get("kind") ?? "") ? (sp.get("kind") as ReportKind) : "weekly";

  if (sp.get("mine") === "1") {
    const list = await WorkReport.find({ userId: user.id, kind }).populate("userId", "name").populate("teamId", "name color").sort({ period: -1 }).limit(60).lean();
    return json({ reports: list.map(ser), current: periodOf(kind) });
  }

  const all = seesAllDocs(user);
  if (!all && !isDeptLead(user.role)) return json({ error: "모아 보기는 과장·부과장·부장단만 볼 수 있어요." }, 403);
  const period = sp.get("period") && validPeriod(kind, sp.get("period")!) ? sp.get("period")! : periodOf(kind);
  const pick = sp.get("team");
  const team = all ? (pick && /^[0-9a-f]{24}$/i.test(pick) ? pick : null) : String(user.teamId);
  const q: any = { kind, period, ...(team ? { teamId: team } : {}) };
  const list = await WorkReport.find(q).populate("userId", "name").populate("teamId", "name color").sort({ teamId: 1, updatedAt: 1 }).lean();
  const visible = list.filter((r: any) => canSeeReport(user, { userId: r.userId?._id, teamId: r.teamId?._id }));

  // 아직 안 낸 사람 — 과 사람 모두(과장·부과장·과원). 부장단 '모든 과' 보기에서도 과원까지 (화면에서 과별로 묶어 보여 준다)
  const who: any = { status: "active", teamId: team ? team : { $ne: null }, role: { $in: ["leader", "vice_leader", "member"] } };
  const tests = (await testDeptIds()).filter((t) => t !== String(user.teamId));
  if (tests.length && user.role !== "admin" && !team) who.teamId = { $nin: tests };
  const people: any[] = await User.find(who).select("name role teamId").populate("teamId", "name").lean();
  const done = new Set(visible.map((r: any) => String(r.userId?._id)));
  const missing = people.filter((p) => !done.has(String(p._id)) && String(p._id) !== user.id).map((p) => ({ id: String(p._id), name: p.name, role: p.role, team: p.teamId?.name ?? "", teamId: p.teamId?._id ? String(p.teamId._id) : "" }));
  return json({ reports: visible.map(ser), period, missing });
}

// POST /api/reports — 내 보고 저장 (같은 기간이면 덮어쓰기)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`report:${user.id}`, 30, 60_000);
  if (limited) return limited;
  const parsed = saveSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
  const d = parsed.data;
  // '과장님 FB' 칸은 과장·부과장·부장단만 — 과원이 보내 온 값은 비운다 (화면에서만 숨기던 것)
  if (user.role === "member") d.sections = d.sections.map((s) => (/FB|피드백/i.test(s.title) ? { ...s, body: "" } : s));
  if (!validPeriod(d.kind, d.period)) return json({ error: "기간이 올바르지 않아요." }, 400);
  if (d.period > periodOf(d.kind)) return json({ error: "아직 오지 않은 기간의 보고는 쓸 수 없어요." }, 400);
  if (!d.sections.some((s) => s.body.trim())) return json({ error: "내용을 한 칸 이상 적어 주세요." }, 400);
  await connectDB();
  const r = await WorkReport.findOneAndUpdate(
    { userId: user.id, kind: d.kind, period: d.period },
    { $set: { sections: d.sections, teamId: user.teamId ?? null, role: user.role } },
    { upsert: true, new: true }
  );
  await touchChanged("report");
  return json({ id: String(r._id) });
}
