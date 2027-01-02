import { disableChatMenu } from "@/lib/telegram";
import bcrypt from "bcryptjs";
import { connectDB } from "@/lib/mongodb";
import { User } from "@/models/User";
import { requireActiveUser, json } from "@/lib/api";
import { meUpdateSchema } from "@/lib/validations";

// PATCH /api/me — 내 계정(이름·비밀번호·텔레그램 연동) 수정. 세션 유저 본인만 (id 파라미터 없음)
export async function PATCH(req: Request) {
  const { user, error } = await requireActiveUser();
  if (error) return error;

  const body = await req.json().catch(() => null);
  const parsed = meUpdateSchema.safeParse(body);
  if (!parsed.success) return json({ error: parsed.error.issues[0].message }, 400);
  const d = parsed.data;

  await connectDB();
  const me: any = await User.findById(user.id);
  if (!me) return json({ error: "계정을 찾을 수 없습니다." }, 404);

  if (d.name !== undefined) me.name = d.name.trim();

  if (d.newPassword) {
    if (!d.currentPassword) return json({ error: "현재 비밀번호를 입력하세요." }, 400);
    const ok = await bcrypt.compare(d.currentPassword, me.passwordHash);
    if (!ok) return json({ error: "현재 비밀번호가 일치하지 않습니다." }, 400);
    me.passwordHash = await bcrypt.hash(d.newPassword, 10);
    me.mustChangePassword = false;
  }

  // 텔레그램 — 여기서는 연동 해제만 (연결은 /연동 코드·미니 앱에서 텔레그램 본인 확인을 거쳐서만)
  const telegramTest: boolean | null = null;
  const unlinkChat = d.telegramChatId === "" && me.telegramChatId ? String(me.telegramChatId) : "";
  if (d.telegramChatId === "") me.telegramChatId = "";

  // 즐겨찾기 장비 — 전체 교체
  if (d.favResources !== undefined) me.favResources = d.favResources;
  if (d.mobileNav !== undefined) me.mobileNav = d.mobileNav.length ? Array.from(new Set(d.mobileNav)) : undefined;

  // 텔레그램 알림 수신 설정 — 전달된 항목만 갱신
  if (d.notifyPrefs) {
    for (const k of ["assign", "due", "late", "directive", "equip", "weekly", "contest", "plan", "birthday", "equipTeam"] as const) {
      if (typeof d.notifyPrefs[k] === "boolean") me.set(`notifyPrefs.${k}`, d.notifyPrefs[k]);
    }
  }

  await me.save();
  if (unlinkChat) await disableChatMenu(unlinkChat); // 연동 해제 — 그 대화방 메뉴도 끈다
  return json({ name: me.name, ...(telegramTest !== null ? { telegramTest } : {}) });
}
