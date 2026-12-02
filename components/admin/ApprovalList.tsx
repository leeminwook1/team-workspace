"use client";

import { useCallback, useEffect, useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";

type PendingUser = {
  id: string; name: string; email: string; requestedAt: string;
  role?: string | null; teamId?: string | null; // 신청자가 희망한 직급
};

const TEAM_ROLE_VALUES = ["leader", "vice_leader", "member"];
const isTeamRole = (r: string) => TEAM_ROLE_VALUES.includes(r);
// 부과장·과원은 승인 권한자 누구나, 과장 이상(과장·부장단·시스템 관리자)은 시스템 관리자만 (서버 canGrantRole과 같게)
const ROLE_LABEL: Record<string, string> = {
  member: "과원", vice_leader: "부과장", leader: "과장", deputy: "총교관", secretary: "서무", manager: "부장", admin: "시스템 관리자",
};
function roleOptions(isAdmin: boolean) {
  const base = [
    { value: "member", label: "과원" },
    { value: "vice_leader", label: "부과장" },
  ];
  if (!isAdmin) return base;
  return [
    ...base,
    { value: "leader", label: "과장" },
    { value: "deputy", label: "총교관 (부장단)" },
    { value: "secretary", label: "서무 (부장단)" },
    { value: "manager", label: "부장 (부장단)" },
    { value: "admin", label: "시스템 관리자" },
  ];
}

type Dept = { id: string; name: string; color: string };

export default function ApprovalList({ isAdmin, depts = [], canPickDept = false }: { isAdmin: boolean; depts?: Dept[]; canPickDept?: boolean }) {
  const [users, setUsers] = useState<PendingUser[]>([]);
  const [loaded, setLoaded] = useState(false);
  // 사용자별 선택값 (역할 하나 + 소속 팀)
  const [sel, setSel] = useState<Record<string, { role: string; teamId: string }>>({});
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState("");
  const confirm = useConfirm();
  const ROLES = roleOptions(isAdmin);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/pending");
    if (res.ok) {
      const data = await res.json();
      setUsers(data.users ?? []);
    }
    setLoaded(true);
  }, []);

  useEffect(() => { load(); }, [load]);

  function getSel(u: PendingUser) {
    // 관리자가 바꾸기 전에는 신청자가 희망한 역할·팀이 기본 선택
    const wantedRole = u.role && ROLES.some((r) => r.value === u.role) ? u.role : "member";
    const wantedTeam = u.teamId ?? "";
    return sel[u.id] ?? { role: wantedRole, teamId: wantedTeam };
  }

  async function approve(u: PendingUser) {
    const s = getSel(u);
    setBusy(u.id);
    setErr("");
    const body = { role: s.role, teamId: isTeamRole(s.role) ? s.teamId || null : null }; // 과원 직급이면 소속 과
    try {
      const res = await fetch(`/api/admin/users/${u.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "승인 실패"); return; }
      load();
    } catch {
      setErr("네트워크 오류로 승인하지 못했어요.");
    } finally {
      setBusy("");
    }
  }

  async function reject(u: PendingUser) {
    const ok = await confirm({
      title: "가입 거절",
      message: `${u.name}(${u.email})의 가입 신청을 거절할까요?\n거절하면 신청 내역이 삭제됩니다.`,
      confirmText: "거절",
      danger: true,
    });
    if (!ok) return;
    setBusy(u.id);
    try {
      const res = await fetch(`/api/admin/users/${u.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "거절 실패"); return; }
      load();
    } catch {
      setErr("네트워크 오류로 거절하지 못했어요.");
    } finally {
      setBusy("");
    }
  }

  if (!loaded) return <p style={{ color: "var(--ink-faint)" }}>불러오는 중…</p>;

  if (users.length === 0) {
    return (
      <div className="card" style={{ padding: 40, textAlign: "center", color: "var(--ink-faint)" }}>
        승인 대기 중인 가입 신청이 없습니다.
      </div>
    );
  }

  return (
    <div className="card table-wrap">
      {err && <p className="err-msg" style={{ padding: "8px 14px 0" }}>{err}</p>}
      <table className="table table-center">
        <thead>
          <tr>
            <th>이름</th><th>이메일</th>{depts.length > 1 && <th>소속 과</th>}<th>직급</th>
            <th style={{ width: 160 }}>처리</th>
          </tr>
        </thead>
        <tbody>
          {users.map((u) => {
            const s = getSel(u);
            return (
              <tr key={u.id}>
                <td>{u.name}</td>
                <td data-label="이메일" style={{ color: "var(--ink-soft)" }}>{u.email}</td>
                {depts.length > 1 && (
                  <td data-label="소속 과">
                    {!isTeamRole(s.role) ? <span style={{ color: "var(--ink-faint)" }}>—</span> : canPickDept ? (
                      <select value={s.teamId} onChange={(e) => setSel({ ...sel, [u.id]: { ...s, teamId: e.target.value } })} className="mini-select">
                        <option value="">과 선택</option>
                        {depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                      </select>
                    ) : (depts.find((d) => d.id === s.teamId)?.name ?? "—")}
                  </td>
                )}
                <td data-label="직급">
                  <select
                    value={s.role}
                    onChange={(e) => setSel({ ...sel, [u.id]: { ...s, role: e.target.value } })}
                    className="mini-select"
                  >
                    {ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                  </select>
                  {/* 과장 이상으로 신청했는데 관리자가 아니면 — 관리자 승인 대상이라고 알려준다 */}
                  {!isAdmin && u.role && !ROLES.some((r) => r.value === u.role) && (
                    <div className="appr-hint">{ROLE_LABEL[u.role] ?? u.role}(으)로 신청 · 관리자 승인 필요</div>
                  )}
                </td>
                <td className="td-actions">
                  <div style={{ display: "flex", gap: 6, justifyContent: "center" }}>
                    <button className="btn btn-primary btn-sm" disabled={busy === u.id} onClick={() => approve(u)}>승인</button>
                    <button className="btn btn-danger btn-sm" disabled={busy === u.id} onClick={() => reject(u)}>거절</button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
