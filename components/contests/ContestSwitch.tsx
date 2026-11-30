import Link from "next/link";

// 공모전 ↔ 사진 전시 전환 (같은 메뉴 안의 두 화면)
export function ContestSwitch({ current, contests, exhibitions }: { current: "contests" | "exhibitions"; contests: number; exhibitions: number }) {
  return (
    <div className="ct-switch" role="tablist" aria-label="공모전·전시">
      <Link href="/contests" role="tab" aria-selected={current === "contests"} className={current === "contests" ? "on" : undefined}>
        🏆 공모전 <span>{contests}</span>
      </Link>
      <Link href="/contests/exhibitions" role="tab" aria-selected={current === "exhibitions"} className={current === "exhibitions" ? "on" : undefined}>
        🖼 서울 사진 전시 <span>{exhibitions}</span>
      </Link>
    </div>
  );
}
