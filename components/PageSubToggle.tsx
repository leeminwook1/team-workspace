"use client";

import { useEffect } from "react";

// 휴대폰 — 화면 설명(.page-sub)은 두 줄만 보이고, 누르면 다 펴진다 (목록이 바로 보이게)
export default function PageSubToggle() {
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.(".page-sub") as HTMLElement | null;
      if (!el || (e.target as HTMLElement).closest("a, button")) return;
      if (el.hasAttribute("data-open")) el.removeAttribute("data-open"); else el.setAttribute("data-open", "1");
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);
  return null;
}
