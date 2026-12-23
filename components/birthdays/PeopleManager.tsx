"use client";
import "./birthday.css";

import { useState } from "react";
import { LoadError } from "@/components/LoadError";
import { birthText } from "@/lib/birthday";
import { ROLE, usePeople, type Person } from "./people";
import ProfileModal from "./ProfileModal";

/** 관리자 → 과원 정보 */
export default function PeopleManager() {
  const { data, failed, load } = usePeople();
  const [team, setTeam] = useState("");
  const [q, setQ] = useState("");
  const [empty, setEmpty] = useState(false);
  const [edit, setEdit] = useState<Person | null>(null);
  if (!data) return failed ? <LoadError onRetry={load} /> : <p className="bd-hint">불러오는 중…</p>;
  const inTeam = data.people.filter((p) => !team || p.teamId === team), none = inTeam.filter((p) => !p.birth).length;
  const list = inTeam.filter((p) => (!q.trim() || p.name.includes(q.trim())) && (!empty || !p.birth));
  return (
    <div className="bd-people">
      <p className="bd-hint">생일·성격·좋아하는 것을 적어 두면 생일관리에서 함께 보여요. 생일은 본인이 설정에서 직접 적을 수도 있어요. 부장단과 그 과 과장만 봐요.</p>
      {data.depts.length > 1 && (
        <div className="dept-tabs" role="group" aria-label="과 선택">
          <button type="button" className={`chip chip-btn${team ? "" : " sel"}`} aria-pressed={!team} onClick={() => setTeam("")}>전체 과</button>
          {data.depts.map((d) => <button type="button" key={d.id} className={`chip chip-btn${team === d.id ? " sel" : ""}`} aria-pressed={team === d.id} onClick={() => setTeam(d.id)}><span className="dot" style={{ background: d.color }} />{d.name}</button>)}
        </div>
      )}
      <div className="field bd-find">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="이름 검색" aria-label="이름 검색" />
        <button type="button" className={`chip chip-btn${empty ? " sel" : ""}`} aria-pressed={empty} onClick={() => setEmpty((v) => !v)}>생일 없음 {none}명</button>
      </div>
      <div className="admin-list">
        {list.map((p) => (
          <button type="button" key={p.id} className="bd-row card" onClick={() => setEdit(p)}>
            <span className="avatar avatar-sm" aria-hidden>{p.name.slice(0, 1)}</span>
            <span className="bd-who"><b>{p.name}</b><small>{[data.depts.length > 1 && data.depts.find((d) => d.id === p.teamId)?.name, ROLE[p.role], p.mbti].filter(Boolean).join(" · ")}</small></span>
            <em className={p.birth ? "" : "none"}>{p.birth ? birthText(p.birth) : "생일 적기"}</em>
          </button>
        ))}
        {!list.length && <p className="bd-empty card">해당하는 사람이 없어요.</p>}
      </div>
      {edit && <ProfileModal person={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </div>
  );
}
