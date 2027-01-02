import crypto from "crypto";
import { put, del } from "@vercel/blob";
import { connectDB } from "@/lib/mongodb";
import { Event } from "@/models/Event";
import { json, requireActiveUser, badId, limitWrites } from "@/lib/api";
import { canManageEventDoc, canOwnEvent } from "@/lib/permissions";
import { blobEnabled } from "@/lib/assignmentPhotos";
import { allowedType, FILE_CATS, MAX_FILE, MAX_EVENT_TOTAL } from "@/lib/eventFiles";
import { thumbPath } from "@/lib/photoResize";
import { touchChanged } from "@/lib/changes";

export const dynamic = "force-dynamic";

const cat = (v: unknown) => (FILE_CATS.some((c) => c.key === v) ? String(v) : "etc");

// POST /api/events/:id/files — 자료 올리기 (합류한 과·부장단)
//  · multipart: file + category  → 파일 (파일당 4MB, 행사당 300MB)
//  · JSON { kind: "link", url, name, category } → 링크 (큰 원본은 드라이브 링크로)
export async function POST(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const limited = await limitWrites(`evfile:${user.id}`, 60, 10 * 60_000);
  if (limited) return limited;
  await connectDB();
  const ev: any = await Event.findOne({ _id: params.id, deletedAt: null });
  if (!ev) return json({ error: "프로젝트를 찾을 수 없어요." }, 404);
  if (!canManageEventDoc(user, (ev.teamIds ?? []).map(String))) return json({ error: "합류한 과·부장단만 자료를 올릴 수 있어요." }, 403);

  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) {
    const b = await req.json().catch(() => null);
    let url = String(b?.url ?? "").trim();
    if (url && !/^https?:\/\//i.test(url)) url = `https://${url}`;
    try { if (!url || !["http:", "https:"].includes(new URL(url).protocol)) throw new Error(); } catch { return json({ error: "링크 주소를 확인해 주세요." }, 400); }
    ev.files.push({ kind: "link", url: url.slice(0, 1000), name: String(b?.name ?? "").trim().slice(0, 200) || url.slice(0, 80), category: cat(b?.category), uploadedBy: user.id, at: new Date() });
    await ev.save();
    await touchChanged("event");
    return json({ ok: true }, 201);
  }

  if (!blobEnabled()) return json({ error: "파일 저장소가 연결되지 않았어요. 관리자에게 문의해 주세요." }, 503);
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return json({ error: "파일이 없어요." }, 400);
  const name = (String(form?.get("name") ?? "") || file.name || "파일").slice(0, 200);
  if (!allowedType(file.type, name)) return json({ error: "이미지·PDF·한글·오피스·텍스트·압축 파일만 올릴 수 있어요." }, 400);
  if (file.size > MAX_FILE) return json({ error: "파일은 4MB까지예요. 큰 원본은 드라이브에 올리고 링크로 붙여 주세요." }, 400);
  const used = (ev.files ?? []).reduce((n: number, f: any) => n + (f.size ?? 0), 0);
  if (used + file.size > MAX_EVENT_TOTAL) return json({ error: "이 프로젝트 자료가 300MB를 넘어요. 오래된 자료를 정리하거나 링크로 붙여 주세요." }, 400);
  const ext = (name.match(/\.([a-z0-9]{1,6})$/i)?.[1] ?? "bin").toLowerCase();
  const pathname = `events/${String(ev._id)}/${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${ext}`;
  await put(pathname, file, { access: "private", contentType: file.type || "application/octet-stream", addRandomSuffix: false } as any);
  ev.files.push({ kind: "file", name, category: cat(form?.get("category")), pathname, size: file.size, contentType: file.type, uploadedBy: user.id, at: new Date() });
  await ev.save();
  await touchChanged("event");
  return json({ ok: true }, 201);
}

// DELETE /api/events/:id/files?f=<fileId> — 올린 사람·합류한 과·부장단
export async function DELETE(req: Request, { params }: { params: { id: string } }) {
  { const bad = badId(params.id); if (bad) return bad; }
  const { user, error } = await requireActiveUser();
  if (error) return error;
  const fid = new URL(req.url).searchParams.get("f") ?? "";
  await connectDB();
  const ev: any = await Event.findOne({ _id: params.id, deletedAt: null });
  if (!ev) return json({ error: "프로젝트를 찾을 수 없어요." }, 404);
  const f = (ev.files ?? []).find((x: any) => String(x._id) === fid);
  if (!f) return json({ error: "자료를 찾을 수 없어요." }, 404);
  // 올린 사람·행사 주인(주관 과·부장단·만든 사람)만 — 합류한 다른 과가 남의 원본을 지우던 문제 (보안 점검 2026-12-15)
  if (String(f.uploadedBy) !== user.id && !canOwnEvent(user, ev)) return json({ error: "자료는 올린 사람이나 주관 과만 지울 수 있어요." }, 403);
  if (f.pathname && blobEnabled()) await del([f.pathname, thumbPath(f.pathname)]).catch(() => {});
  ev.files = ev.files.filter((x: any) => String(x._id) !== fid);
  await ev.save();
  await touchChanged("event");
  return json({ ok: true });
}
