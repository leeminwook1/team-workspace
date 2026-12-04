import Link from "next/link";

// 공모전 ↔ 서울 전시 ↔ 클래스 전환 (같은 메뉴 안의 세 화면)
export function ContestSwitch({ current, contests, exhibitions, classes }: {
  current: "contests" | "exhibitions" | "classes"; contests: number; exhibitions: number; classes?: number;
}) {
  return (
    <div className="ct-switch" role="tablist" aria-label="공모전·전시·클래스">
      <Link href="/contests" role="tab" aria-selected={current === "contests"} className={current === "contests" ? "on" : undefined}>
        🏆 공모전 <span>{contests}</span>
      </Link>
      <Link href="/contests/exhibitions" role="tab" aria-selected={current === "exhibitions"} className={current === "exhibitions" ? "on" : undefined}>
        🖼 서울 전시 <span>{exhibitions}</span>
      </Link>
      <Link href="/contests/classes" role="tab" aria-selected={current === "classes"} className={current === "classes" ? "on" : undefined}>
        🎓 클래스{classes !== undefined && <> <span>{classes}</span></>}
      </Link>
    </div>
  );
}
