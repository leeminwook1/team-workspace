import { connectDB } from "@/lib/mongodb";
import { json, limitWrites, requireActiveUser } from "@/lib/api";
import { SHEET_HEAD, shootSheet } from "@/lib/shootList";
import { makeXlsx } from "@/lib/xlsx";

export const dynamic = "force-dynamic";

// GET /api/shoots/export?team&period&who&q — 촬영 목록 엑셀 (화면에서 고른 조건 그대로, 모든 쪽)
export async function GET(req: Request) {
  const { user, error } = await requireActiveUser(); if (error) return error;
  const slow = await limitWrites(`shootxlsx:${user.id}`, 20, 10 * 60_000); if (slow) return slow;
  await connectDB();
  const r = await shootSheet(user, Object.fromEntries(new URL(req.url).searchParams));
  if (!r) return json({ error: "촬영 목록을 볼 수 없는 과예요." }, 403);
  const file = await makeXlsx("촬영 목록", SHEET_HEAD, r.rows, [12, 34, 44, 54, 44]);
  return new Response(file, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="shoots.xlsx"; filename*=UTF-8''${encodeURIComponent(`${r.name}.xlsx`)}`,
      "Cache-Control": "no-store",
    },
  });
}
