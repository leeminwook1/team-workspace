"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { signOut } from "next-auth/react";
import { Icon } from "@/components/icons";
import SessionTimer from "@/components/SessionTimer";

// 모바일 상단 프로필 메뉴 — 설정·화면 모드·사용 안내·로그아웃을 한곳에 (상단바를 가볍게)
export default function UserMenu({ name, role }: { name: string; role: string }) {
  const [open, setOpen] = useState(false);
  const [dark, setDark] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const cur = document.documentElement.getAttribute("data-theme");
    setDark(cur ? cur === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches);
    const out = (e: MouseEvent | TouchEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", out);
    document.addEventListener("touchstart", out);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", out);
      document.removeEventListener("touchstart", out);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  function toggleTheme() {
    const next = dark ? "light" : "dark";
    setDark(!dark);
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("theme", next);
  }

  return (
    <div className="um" ref={ref}>
      <button type="button" className="avatar um-btn" aria-label="내 메뉴 열기" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {name.slice(0, 1)}
      </button>
      {open && (
        <div className="um-pop" role="menu">
          <div className="um-head">
            <span className="avatar" aria-hidden>{name.slice(0, 1)}</span>
            <div>
              <div className="um-name">{name}</div>
              <div className="um-role">{role}</div>
            </div>
          </div>
          <div className="um-timer"><SessionTimer /></div>
          <Link href="/settings" className="um-item" role="menuitem" onClick={() => setOpen(false)}>
            <Icon name="gear" size={18} /> 내 계정 · 설정
          </Link>
          <button type="button" className="um-item" role="menuitem" onClick={toggleTheme}>
            <span className="um-emoji" aria-hidden>{dark ? "☀️" : "🌙"}</span> {dark ? "밝은 화면으로" : "어두운 화면으로"}
          </button>
          <Link href="/help" className="um-item" role="menuitem" onClick={() => setOpen(false)}>
            <span className="um-emoji" aria-hidden>📖</span> 사용 안내
          </Link>
          <button type="button" className="um-item um-out" role="menuitem" onClick={() => signOut({ callbackUrl: "/login" })}>
            <span className="um-emoji" aria-hidden>↩</span> 로그아웃
          </button>
        </div>
      )}
    </div>
  );
}
