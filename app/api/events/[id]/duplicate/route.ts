import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import { requireActiveUser, json, badId } from "@/lib/api";
import { canManageEventDoc } from "@/lib/permissions";
import { logActivity } from "@/lib/activity";
import { canSeeItem, cleanVis } from "@/lib/itemVisibility";

// POST /api/events/:id/duplicate — 행사 복제 (템플릿 재사용)
// 필드·투두 목록을 복사하되, 투두 상태는 '할 일'로 초기화하고 담당자·마감·행사일은 비운다.
// 포지션은 자리·메모는 그대로, 사람만 비운다 (같은 장소 행사의 배치 재사용).
export async function POST(_req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;

  await connectDB();
  const src: any = await Event.findOne({ _id: params.id, deletedAt: null }).lean(); // 삭제한 행사는 복제하지 않는다
  if (!src) return json({ error: "프로젝트를 찾을 수 없습니다." }, 404);
  if (!canManageEventDoc(user, (src.teamIds ?? []).map(String))) return json({ error: "프로젝트를 복제할 권한이 없습니다." }, 403);

  const title = `${src.title} (복사)`;
  // 공개 범위 — 내가 볼 수 있는 항목만 복사하고, 범위는 그대로 (복사본에선 복제한 사람이 만든 사람)
  const items = (src.items ?? []).filter((it: any) => canSeeItem(user, it)).map((it: any) => ({
    title: it.title,
    visibility: cleanVis(it.visibility), createdBy: user.id,
    status: "todo", // 진행 상태 초기화
    teamId: null,
    assigneeId: null, // 담당자 비움
    dueDate: null, // 마감 비움
    note: it.note ?? "",
  }));
  // 식순은 템플릿 가치가 커서 그대로 복사 (시간·순서·비고 유지)
  const program = (src.program ?? []).map((p: any) => ({ time: p.time ?? "", title: p.title, note: p.note ?? "", must: !!p.must }));
  const positions = (src.positions ?? []).map((p: any) => ({ name: p.name, note: p.note ?? "", userIds: [] }));

  const created = await Event.create({
    title,
    description: src.description ?? "",
    teamIds: src.teamIds ?? [],
    eventDate: null, // 새 행사일은 사용자가 지정
    location: src.location ?? "",
    meetTime: src.meetTime ?? "",
    meetPlace: src.meetPlace ?? "",
    brief: src.brief ?? {},
    items,
    program,
    positions,
    // 유형·마일스톤도 복사 — 행사일 기준(D-n)이라 새 행사일을 정하면 날짜가 맞춰진다. 단계·완료는 처음부터
    type: src.type ?? "",
    milestones: (src.milestones ?? []).filter((m: any) => canSeeItem(user, m)).map((m: any) => ({ title: m.title, visibility: cleanVis(m.visibility), createdBy: user.id, offset: m.offset ?? null, date: m.offset === null || m.offset === undefined ? m.date ?? null : null, time: m.time ?? "", round: m.round ?? "", mtype: m.mtype ?? "" })),
    color: src.color ?? "", ongoing: !!src.ongoing,
    // 문서(마스터플랜·대본 일정표)는 틀로 복사, 자료 파일은 복사하지 않는다
    docs: (src.docs ?? []).map((d: any) => ({ title: d.title, blocks: d.blocks ?? [], updatedBy: user.id, updatedAt: new Date() })),
    // 지난 행사의 회고 — 새 행사 맨 위에 보여 준다
    ...(src.retro?.good || src.retro?.bad || src.retro?.next ? { prevRetro: { title: src.title, date: src.eventDate ?? null, good: src.retro.good ?? "", bad: src.retro.bad ?? "", next: src.retro.next ?? "" } } : {}),
    managerId: user.id,
    createdBy: user.id, // 복제한 사람이 소유자
  });

  await logActivity({ actorId: user.id, actorName: user.name, action: "create", targetType: "event", targetTitle: created.title });
  return json({ id: String(created._id) }, 201);
}
