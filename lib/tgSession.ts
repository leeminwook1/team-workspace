import { encode } from "next-auth/jwt";
import type { NextResponse } from "next/server";

export const SESSION_SEC = 2 * 60 * 60; // lib/auth.ts session.maxAge 와 같게

/** next-auth와 같은 세션 쿠키를 만들어 응답에 싣는다.
 *  embedded: 미니 앱(iframe일 수 있음) — SameSite=None·Partitioned 로 iframe 안에서도 쓰이게 */
export async function attachSession(res: NextResponse, u: any, opts?: { embedded?: boolean }) {
  const token = await encode({
    token: { sub: String(u._id), name: u.name, email: u.email, role: u.role ?? "member", teamId: u.teamId ? String(u.teamId) : null, status: u.status, refreshedAt: Date.now() },
    secret: process.env.NEXTAUTH_SECRET!,
    maxAge: SESSION_SEC,
  });
  const secure = (process.env.NEXTAUTH_URL ?? "").startsWith("https://");
  const name = `${secure ? "__Secure-" : ""}next-auth.session-token`;
  const attrs = [`${name}=${token}`, "Path=/", `Max-Age=${SESSION_SEC}`, "HttpOnly"];
  if (secure && opts?.embedded) attrs.push("Secure", "SameSite=None", "Partitioned");
  else { attrs.push("SameSite=Lax"); if (secure) attrs.push("Secure"); }
  res.headers.append("Set-Cookie", attrs.join("; "));
}
