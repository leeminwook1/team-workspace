import { connectDB } from "@/lib/mongodb";
import { Notice } from "@/models/Notice";
import { User } from "@/models/User";
import { requireActiveUser, json, limitWrites } from "@/lib/api";
import { canCreateNotice, canPostNoticeTo, canViewAllTeams } from "@/lib/permissions";
import { ownOrSharedFilter } from "@/lib/scope";
import { getDeptById } from "@/lib/dept";
import "@/models/Team";
import { noticeCreateSchema } from "@/lib/validations";
import { logActivity } from "@/lib/activity";
import { touchChanged } from "@/lib/changes";
import { notify } from "@/lib/notify";

function serialize(n: any, lastReadAt: Date | null) {
  return {
    id: String(n._id),
    title: n.title,
    body: n.body ?? "",
    pinned: !!n.pinned,
    team: n.teamId?.name ? { id: String(n.teamId._id), name: n.teamId.name, color: n.teamId.color } : null, // null = 전체 공지
    createdBy: n.createdBy?.name
      ? { id: String(n.createdBy._id ?? n.createdBy), name: n.createdBy.name }
      : (n.createdBy ? { id: String(n.createdBy), name: "" } : null),
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
    // 마지막 열람 이후 올라온 공지 = 안 읽음 (readBy 배열 대신 사용자 lastNoticeReadAt 기준)
    isNew: !lastReadAt || new Date(n.createdAt) > new Date(lastReadAt),
  };
}

// GET /api/notices — 우리 과 공지 + 전체 공지 (부장단·관리자는 전부). 고정 우선, 최신순. 부작용 없는 순수 조회.
export async function GET() {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const [list, me] = await Promise.all([
    Notice.find(ownOrSharedFilter(user, "teamId")).populate("createdBy", "name").populate("teamId", "name color").sort({ pinned: -1, createdAt: -1 }).limit(100).lean(),
    User.findById(user.id).select("lastNoticeReadAt").lean() as any,
  ]);
  const lastReadAt = me?.lastNoticeReadAt ?? null;
  return json({ notices: list.map((n) => serialize(n, lastReadAt)) });
}

// POST /api/notices — 공지 올리기 (과장: 자기 과 / 부장단·관리자: 고른 과 또는 전체)
export async function POST(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;
  if (!canCreateNotice(user)) return json({ error: "공지를 올릴 권한이 없습니다." }, 403);

  const limited = await limitWrites(`notice:${user.id}`, 10, 10 * 60_000);
  if (limited) return limited;

  const body = await req.json().catch(() => null);
  const parsed = noticeCreateSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);

  await connectDB();
  const d = parsed.data;
  // 과장은 항상 자기 과로. 부장단·관리자는 고른 과(없으면 전체)
  const teamId = canViewAllTeams(user) ? (d.teamId && (await getDeptById(d.teamId)) ? d.teamId : null) : user.teamId;
  if (!canPostNoticeTo(user, teamId)) return json({ error: "이 대상으로 공지를 올릴 권한이 없습니다." }, 403);
  const created = await Notice.create({
    title: d.title, body: d.body, pinned: d.pinned, teamId,
    createdBy: user.id,
  });
  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetTitle: `공지: ${created.title}` });
  await touchChanged("notice");

  // 대상 과 구성원(전체 공지면 전원)에게 알림 (작성자 제외)
  const users: any[] = await User.find({ status: "active", ...(teamId ? { teamId } : {}) }).select("_id").lean();
  await notify(users.map((u) => String(u._id)).filter((id) => id !== user.id), {
    type: "notice",
    title: teamId ? "📢 새 공지가 올라왔어요" : "📢 전체 공지가 올라왔어요",
    body: created.title,
    link: "/notices",
  });

  return json({ id: String(created._id) }, 201);
}
