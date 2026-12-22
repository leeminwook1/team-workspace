import { redirect } from "next/navigation";
import { NAV_DEFS } from "@/lib/nav";

// 사진 편집(PixelForge) — 메뉴에서는 새 창으로 열고, 주소로 직접 들어오면 그쪽으로 보낸다
export default function EditorPage() {
  redirect(NAV_DEFS.find((d) => d.href === "/editor")?.external ?? "/home");
}
