"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";

type TeamOpt = { id: string; name: string; color: string };
const ROLE_OPTS = [
  { value: "member", label: "과원" },
  { value: "vice_leader", label: "부과장" },
  { value: "leader", label: "과장" },
];
// 부장단 — 소속 과 없이 전체 과를 본다 (승인하는 사람이 직급을 확정)
const BOARD_OPTS = [
  { value: "manager", label: "부장" },
  { value: "deputy", label: "총교관" },
  { value: "secretary", label: "서무" },
];
const BOARD = "board"; // 소속 선택값 — 부장단

export default function RegisterPage() {
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [teams, setTeams] = useState<TeamOpt[]>([]);
  const [teamId, setTeamId] = useState("");
  const [role, setRole] = useState("member");
  const isBoard = teamId === BOARD;
  const [err, setErr] = useState("");
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  // 활성 팀 목록 로드 → 첫 팀 기본 선택
  useEffect(() => {
    fetch("/api/register/teams")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.teams) {
          setTeams(d.teams);
          if (d.teams.length === 1) setTeamId(d.teams[0].id); // 여러 과면 직접 고르게
        }
      })
      .catch(() => {});
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (teams.length > 1 && !teamId) { setErr("소속을 골라주세요."); return; }
    setLoading(true);
    const res = await fetch("/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, teamId: teamId && teamId !== BOARD ? teamId : null, role }),
    });
    const data = await res.json();
    setLoading(false);
    if (!res.ok) {
      setErr(data.error ?? "가입 신청에 실패했습니다.");
      return;
    }
    setDone(true);
  }

  if (done) {
    return (
      <div className="auth-wrap">
        <div className="card auth-card" style={{ textAlign: "center" }}>
          <div className="icon-badge ok"><Icon name="check" size={30} strokeWidth={2.4} /></div>
          <h1>가입 신청 완료</h1>
          <p className="sub">
            소속 과의 과장 또는 관리자가 승인하면
            <br />
            로그인 후 이용할 수 있습니다.
          </p>
          <Link href="/login" className="btn btn-primary btn-lg">로그인으로</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-wrap">
      <div className="card auth-card">
        <div className="brand" style={{ marginBottom: 22 }}>
          <img className="glyph glyph-img" src="/chq-icon.svg" alt="" />
          <span className="word">C<b>HQ</b></span>
        </div>
        <h1>가입 신청</h1>
        <p className="sub">문화부 구성원이라면 누구나 — 소속 과를 고르고 승인 후 이용할 수 있어요.</p>
        <form onSubmit={onSubmit}>
          <div className="field">
            <label htmlFor="name">이름</label>
            <input
              id="name" placeholder="홍길동" value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })} required
            />
          </div>
          <div className="field">
            <label htmlFor="email">이메일</label>
            <input
              id="email" type="email" placeholder="you@team.com" value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })} required
            />
          </div>
          <div className="field">
            <label htmlFor="password">비밀번호 (8자 이상)</label>
            <input
              id="password" type="password" placeholder="••••••••" value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={8}
            />
          </div>
          {teams.length > 0 && (
            <div className="field">
              <label>소속</label>
              <div className="tf-chips" role="radiogroup" aria-label="소속">
                {teams.map((t) => (
                  <button type="button" key={t.id} role="radio" aria-checked={teamId === t.id}
                    className={`chip chip-btn${teamId === t.id ? " sel" : ""}`}
                    onClick={() => { setTeamId(t.id); if (isBoard) setRole("member"); }}>
                    <span className="dot" style={{ background: t.color }} />{t.name}
                  </button>
                ))}
                <button type="button" role="radio" aria-checked={isBoard}
                  className={`chip chip-btn${isBoard ? " sel" : ""}`}
                  onClick={() => { setTeamId(BOARD); if (!isBoard) setRole("manager"); }}>
                  부장단
                </button>
              </div>
            </div>
          )}
          <div className="field">
            <label htmlFor="role">직급{isBoard ? " (부장단은 전체 과를 봐요)" : ""}</label>
            <select id="role" value={role} onChange={(e) => setRole(e.target.value)}>
              {(isBoard ? BOARD_OPTS : ROLE_OPTS).map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
          {err && <p className="err-msg">{err}</p>}
          <button className="btn btn-primary btn-lg" disabled={loading}>
            {loading ? "신청 중…" : "가입 신청하기"}
          </button>
        </form>
        <div className="auth-foot">
          이미 계정이 있나요? <Link href="/login">로그인</Link>
        </div>
      </div>
    </div>
  );
}
