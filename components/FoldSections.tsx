"use client";

import { useEffect, useState } from "react";

// 긴 화면 접기 — 휴대폰에서 카드(구역)를 제목만 남기고 접어 두고, 제목을 누르면 편다.
// 서버에서 그린 화면에도 쓸 수 있게 DOM에 data-fold만 붙인다 (모양은 globals.css [data-fold]).
//  · item: 접을 구역 선택자 (main 안에서 찾음) · keep: 처음부터 펴 둘 앞쪽 개수
//  · closeIf: 제목에 이 말이 있으면 접어 둠 (주면 keep 대신 이것만 접는다)
//  · search: 검색 칸을 보여 주고 rows(줄) 단위로 거른다 — 맞는 구역은 펴고 안 맞는 줄·구역은 숨김 (PC에서도)
export default function FoldSections({ item, keep = 99, closeIf, search, rows, placeholder }: {
  item: string; keep?: number; closeIf?: string[]; search?: boolean; rows?: string; placeholder?: string;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<number | null>(null);

  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 760px)").matches;
    if (!mobile) return;
    const root = document.querySelector("main") ?? document.body;
    const off: (() => void)[] = [];
    Array.from(root.querySelectorAll<HTMLElement>(item)).forEach((el, i) => {
      if (el.dataset.fold) return;
      const h = el.querySelector("h2, h3");
      if (!h) return;
      let head = h as HTMLElement;
      while (head.parentElement && head.parentElement !== el) head = head.parentElement;
      if (head.parentElement !== el) return;
      const title = h.textContent ?? "";
      // 처음부터 접어 둘 구역은 마크업에 data-fold-init="closed" (화면이 그려질 때부터 접혀 있게 — globals.css)
      const closed = el.dataset.foldInit ? el.dataset.foldInit === "closed" : closeIf ? closeIf.some((w) => title.includes(w)) : i >= keep;
      el.dataset.fold = closed ? "closed" : "open";
      head.dataset.foldHead = "1";
      head.setAttribute("role", "button");
      head.setAttribute("aria-expanded", String(!closed));
      const onClick = (e: Event) => {
        if ((e.target as HTMLElement).closest("a, button, input, select, textarea, label")) return;
        const open = el.dataset.fold !== "open";
        el.dataset.fold = open ? "open" : "closed";
        head.setAttribute("aria-expanded", String(open));
      };
      head.addEventListener("click", onClick);
      off.push(() => head.removeEventListener("click", onClick));
    });
    return () => off.forEach((f) => f());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  // 주소에 #구역 이 있으면 그 구역은 펴 둔다 (목차 칩·다른 화면의 링크)
  useEffect(() => {
    const openHash = () => {
      const id = decodeURIComponent(location.hash.slice(1));
      const el = id ? document.getElementById(id) : null;
      if (el?.dataset.fold) el.dataset.fold = "open";
    };
    openHash();
    window.addEventListener("hashchange", openHash);
    return () => window.removeEventListener("hashchange", openHash);
  }, []);

  useEffect(() => {
    if (!search) return;
    const root = document.querySelector("main") ?? document.body;
    const word = q.trim().toLowerCase();
    let n = 0;
    root.querySelectorAll<HTMLElement>(item).forEach((el) => {
      const rs = rows ? Array.from(el.querySelectorAll<HTMLElement>(rows)) : [];
      if (!word) { el.removeAttribute("data-fold-hide"); rs.forEach((r) => r.removeAttribute("data-fold-hide")); if (el.dataset.foldSearch) { el.dataset.fold = "closed"; delete el.dataset.foldSearch; } return; }
      const headHit = (el.querySelector("h2, h3")?.textContent ?? "").toLowerCase().includes(word);
      let any = headHit;
      rs.forEach((r) => { const hit = headHit || (r.textContent ?? "").toLowerCase().includes(word); if (hit) { r.removeAttribute("data-fold-hide"); any = true; n += 1; } else r.setAttribute("data-fold-hide", "1"); });
      if (!rs.length && (el.textContent ?? "").toLowerCase().includes(word)) { any = true; n += 1; }
      if (any) { el.removeAttribute("data-fold-hide"); if (el.dataset.fold === "closed") { el.dataset.fold = "open"; el.dataset.foldSearch = "1"; } }
      else el.setAttribute("data-fold-hide", "1");
    });
    setHits(word ? n : null);
  }, [q, search, item, rows]);

  if (!search) return null;
  return (
    <div className="fold-search">
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder ?? "찾기"} aria-label="찾기" />
      {hits !== null && <span className="fold-search-n">{hits > 0 ? `${hits}개 찾았어요` : "맞는 내용이 없어요. 다른 말로 찾아 보세요."}</span>}
    </div>
  );
}
