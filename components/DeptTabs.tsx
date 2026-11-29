import Link from "next/link";

// 부장단·관리자용 과 선택 탭 (서버 컴포넌트에서 링크로 전환). 과가 하나뿐이면 표시하지 않는다.
export function DeptTabs({ depts, current, href, all }: {
  depts: { id: string; name: string; color: string }[];
  current: string | null; // null = 전체
  href: (teamId: string | null) => string;
  all?: boolean; // '전체' 탭 표시
}) {
  if (depts.length < 2) return null;
  return (
    <div className="dept-tabs" role="tablist" aria-label="과 선택">
      {all && (
        <Link href={href(null)} className={`chip chip-btn${current == null ? " sel" : ""}`} role="tab" aria-selected={current == null}>전체 과</Link>
      )}
      {depts.map((d) => (
        <Link key={d.id} href={href(d.id)} className={`chip chip-btn${current === d.id ? " sel" : ""}`} role="tab" aria-selected={current === d.id}>
          <span className="dot" style={{ background: d.color }} />{d.name}
        </Link>
      ))}
    </div>
  );
}
