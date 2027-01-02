import mongoose from "mongoose";
import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import { json, requireActiveUser, badId } from "@/lib/api";
import { canManageEventDoc, canOwnEvent } from "@/lib/permissions";
import { cleanBlocks } from "@/lib/eventFiles";
import { touchChanged } from "@/lib/changes";

export const dynamic = "force-dynamic";

// PUT /api/events/:id/docs { id?, title, blocks } — 문서 저장 (새로 만들기·고치기). 합류한 과·부장단
// DELETE /api/events/:id/docs?doc=<id>
async function load(id: string, user: any) {
  await connectDB();
  const ev: any = await Event.findOne({ _id: id, deletedAt: null });
  if (!ev) return { err: json({ error: "프로젝트를 찾을 수 없어요." }, 404) };
  if (!canManageEventDoc(user, (ev.teamIds ?? []).map(String))) return { err: json({ error: "합류한 과·부장단만 문서를 고칠 수 있어요." }, 403) };
  return { ev };
}

export async function PUT(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const b = await req.json().catch(() => null);
  const title = String(b?.title ?? "").trim().slice(0, 100);
  if (!title) return json({ error: "문서 제목을 적어 주세요." }, 400);
  const { ev, err } = await load(params.id, user);
  if (err) return err;
  const blocks = cleanBlocks(b?.blocks);
  const docId = typeof b?.id === "string" && mongoose.isValidObjectId(b.id) ? b.id : null;
  const cur = docId ? (ev.docs ?? []).find((d: any) => String(d._id) === docId) : null;
  // 동시 편집 — 불러온 뒤 다른 사람이 고쳤으면 덮어쓰지 않는다
  if (cur && b?.baseUpdatedAt && new Date(cur.updatedAt).getTime() > Date.parse(b.baseUpdatedAt) + 500 && String(cur.updatedBy) !== user.id) {
    return json({ error: "그 사이 다른 사람이 이 문서를 고쳤어요. 다시 열어서 고쳐 주세요.", conflict: true }, 409);
  }
  if (cur) { cur.title = title; cur.blocks = blocks; cur.updatedBy = user.id; cur.updatedAt = new Date(); ev.markModified("docs"); }
  else {
    if ((ev.docs ?? []).length >= 20) return json({ error: "문서는 프로젝트당 20개까지예요." }, 400);
    ev.docs.push({ title, blocks, createdBy: user.id, updatedBy: user.id, updatedAt: new Date() });
  }
  await ev.save();
  await touchChanged("event");
  const saved = cur ?? ev.docs[ev.docs.length - 1];
  return json({ id: String(saved._id), updatedAt: saved.updatedAt });
}

export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const docId = new URL(req.url).searchParams.get("doc") ?? "";
  const { ev, err } = await load(params.id, user);
  if (err) return err;
  // 지우기는 만든 사람·행사 주인(주관 과·부장단·만든 사람)만 — 동의 없이 합류한 과가 남의 문서를 지우던 문제 (보안 점검 2026-12-15)
  const doc = (ev.docs ?? []).find((d: any) => String(d._id) === docId);
  if (!doc) return json({ error: "문서를 찾을 수 없어요." }, 404);
  if (String(doc.createdBy ?? "") !== user.id && !canOwnEvent(user, ev)) return json({ error: "문서는 만든 사람이나 주관 과만 지울 수 있어요." }, 403);
  ev.docs = (ev.docs ?? []).filter((d: any) => String(d._id) !== docId);
  await ev.save();
  await touchChanged("event");
  return json({ ok: true });
}
