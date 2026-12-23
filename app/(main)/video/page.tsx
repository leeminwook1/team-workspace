import { redirect } from "next/navigation";
import { NAV_DEFS } from "@/lib/nav";

// 영상 편집(편집대) — 메뉴에서는 새 창으로 열고, 주소로 직접 들어오면 그쪽으로 보낸다
export default function VideoPage() {
  redirect(NAV_DEFS.find((d) => d.href === "/video")?.external ?? "/home");
}
