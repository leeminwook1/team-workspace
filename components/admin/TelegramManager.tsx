"use client";

import { useCallback, useEffect, useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { Icon } from "@/components/icons";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { BOT_URL, reopenFixes, TG_KIND, type TgKind } from "@/lib/tgHealthText";
import "@/components/tgBroken.css";

type Fail = { kind: TgKind; at: string } | null;
const day = (iso: string) => new Date(iso).toLocaleDateString("ko-KR", { month: "long", day: "numeric", timeZone: "Asia/Seoul" });

type Row = {
  id: string;
  name: string;
  email: string;
  role: string;
  team: { id: string; name: string; color: string } | null;
  linked: boolean;
  chatIdTail: string | null;
  fail: Fail;
};

const ROLE_LABEL: Record<string, string> = {
  admin: "시스템 관리자", manager: "부장", secretary: "서무", deputy: "총교관",
  leader: "과장", vice_leader: "부과장", member: "과원",
};

export default function TelegramManager() {
  const confirm = useConfirm();
  const [rows, setRows] = useState<Row[]>([]);
  const [groups, setGroups] = useState<{ id: string; name: string; fail: Fail }[]>([]);
  const [checking, setChecking] = useState(false), [checkMsg, setCheckMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [menuMsg, setMenuMsg] = useState("");
  // 봇 입장 암호 — 봇에 이 암호를 보낸 사람에게만 ☰ HCH 열기(미니 앱 가입 신청)가 열린다
  const [joinCode, setJoinCodeState] = useState("");
  const [joinInput, setJoinInput] = useState("");
  const [joinMsg, setJoinMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function saveJoin(v: string) {
    setBusy(true); setJoinMsg(null);
    try {
      const res = await fetch("/api/admin/telegram", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ joinCode: v }) });
      const d = await res.json().catch(() => ({} as any));
      if (!res.ok) { setJoinMsg({ ok: false, text: d.error ?? "저장하지 못했어요." }); return; }
      setJoinCodeState(d.joinCode ?? ""); setJoinInput("");
      setJoinMsg({ ok: true, text: d.joinCode ? "입장 암호를 바꿨어요. 예전 암호로는 더 들어올 수 없어요(이미 들어온 사람은 그대로)." : "입장 암호를 껐어요. 봇으로는 가입 신청할 수 없어요." });
    } catch { setJoinMsg({ ok: false, text: "네트워크 오류로 저장하지 못했어요." }); }
    finally { setBusy(false); }
  }

  // 봇 명령 메뉴 등록 — 텔레그램 / 입력 시 자동완성 메뉴 표시
  async function registerMenu() {
    setBusy(true); setErr(""); setMenuMsg("");
    try {
      const res = await fetch("/api/admin/telegram", { method: "POST" });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "등록 실패"); return; }
      setMenuMsg(`✓ 봇 소개·명령 메뉴 ${data.registered}개 등록 완료 — 연동한 대화방 ${data.chats ?? 0}곳에만 메뉴가 보여요 (외부인에겐 메뉴 없음).`);
    } catch {
      setErr("네트워크 오류로 등록하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/telegram");
    if (res.ok) { const d = await res.json(); setRows(d.users ?? []); setGroups(d.groups ?? []); setJoinCodeState(d.joinCode ?? ""); }
    setLoaded(true);
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["user"]); // 자동 반영

  // 모두에게 닿는지 확인 — 메시지는 가지 않는다
  async function checkAll() {
    setChecking(true); setCheckMsg(null);
    const r = await fetch("/api/admin/telegram/check", { method: "POST" }).catch(() => null), d = await r?.json().catch(() => null);
    if (r?.ok) setCheckMsg({ ok: true, text: `${d.total}곳을 확인했어요. 잘 가는 곳 ${d.ok} · 안 가는 곳 ${d.broken}${d.unknown ? ` · 확인 못 한 곳 ${d.unknown} (잠시 뒤 다시 눌러 주세요)` : ""}` });
    else setCheckMsg({ ok: false, text: d?.error ?? "확인하지 못했어요. 잠시 뒤 다시 눌러 주세요." });
    await load(); setChecking(false);
  }
  async function copyHelp(u: Row) {
    const text = u.fail && reopenFixes(u.fail.kind)
      ? `${u.name} 님, 허브 텔레그램 알림이 안 가고 있어요.\n${BOT_URL} 을 열고 아래쪽 차단 해제(또는 시작)를 눌러 주세요.`
      : `${u.name} 님, 허브 텔레그램 알림이 안 가고 있어요.\n${location.origin}/settings 에서 [연동 코드 발급]을 누르고, 나온 코드를 ${BOT_URL} 에 보내 다시 연결해 주세요.`;
    try { await navigator.clipboard.writeText(text); setCheckMsg({ ok: true, text: `${u.name} 님에게 보낼 안내를 복사했어요. 카카오톡 등에 붙여 보내세요.` }); } catch { await confirm({ title: "보낼 안내", message: text, alert: true }); }
  }

  async function unlink(u: Row) {
    const ok = await confirm({
      title: "텔레그램 연동 해제",
      message: `${u.name} 님의 텔레그램 연동을 해제할까요?\n해제하면 텔레그램 알림·봇 명령을 사용할 수 없고, 본인이 설정에서 다시 연동해야 합니다.`,
      confirmText: "연동 해제", danger: true,
    });
    if (!ok) return;
    setBusy(true); setErr("");
    try {
      const res = await fetch("/api/admin/telegram", {
        method: "DELETE", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: u.id }),
      });
      const data = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(data.error ?? "해제 실패"); return; }
      load();
    } catch {
      setErr("네트워크 오류로 해제하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) return <p style={{ color: "var(--ink-faint)" }}>불러오는 중…</p>;

  const linked = rows.filter((r) => r.linked);
  const unlinked = rows.filter((r) => !r.linked);
  const broken = linked.filter((r) => r.fail), brokenGroups = groups.filter((g) => g.fail);
  const pct = rows.length ? Math.round((linked.length / rows.length) * 100) : 0;

  return (
    <div style={{ maxWidth: 720 }}>
      {err && <p className="err-msg">{err}</p>}

      {/* 알림이 안 가는 사람 — 연결했지만 끊긴 곳 */}
      <section className="card tgx">
        <div className="tgx-head">
          <h2>{broken.length + brokenGroups.length ? <>알림이 안 가는 곳 <em>{broken.length + brokenGroups.length}</em></> : "아직 실패한 알림이 없어요"}</h2>
          <button className="btn btn-line btn-sm" disabled={checking || busy} onClick={checkAll}>{checking ? "확인 중…" : "지금 모두 확인"}</button>
        </div>
        <p className="muted-note">알림을 보내다 실패하면 여기에 나오고, 다시 가면 저절로 사라져요. [지금 모두 확인]은 메시지를 보내지 않아요.</p>
        {checkMsg && <p className={checkMsg.ok ? "ok-msg" : "err-msg"} role="status">{checkMsg.text}</p>}
        <ul>
          {brokenGroups.map((g) => <li key={g.id}><b>{g.name} 그룹방</b><span>{day(g.fail!.at)}부터</span><p>{TG_KIND[g.fail!.kind].why}. {TG_KIND[g.fail!.kind].fix}.</p></li>)}
          {broken.map((u) => (
            <li key={u.id}>
              <b>{u.name}</b><span>{u.team ? `${u.team.name} · ` : ""}{ROLE_LABEL[u.role] ?? u.role} · {day(u.fail!.at)}부터</span>
              <p>{TG_KIND[u.fail!.kind].why}. {TG_KIND[u.fail!.kind].fix}.</p>
              <div className="tgx-foot"><button className="btn btn-line btn-sm" onClick={() => copyHelp(u)}>보낼 안내 복사</button></div>
            </li>
          ))}
        </ul>
      </section>

      {/* 요약 */}
      <div className="tg-summary">
        <span className="tg-pct">{pct}%</span>
        <div style={{ flex: 1 }}>
          <div className="tg-summary-line">활성 사용자 {rows.length}명 중 <b>{linked.length}명</b> 연동</div>
          <div className="tg-summary-sub">연동한 사용자는 알림을 텔레그램으로도 받고, 봇 명령(/일정·/대여 등)을 쓸 수 있어요.</div>
        </div>
        <button className="btn btn-line btn-sm" disabled={busy} onClick={registerMenu} style={{ flex: "none" }}>
          명령 메뉴 등록
        </button>
      </div>
      {menuMsg && <p className="ok-msg" style={{ marginTop: -8 }}>{menuMsg}</p>}

      <div className="card tg-join">
        <div className="admin-section-title" style={{ marginTop: 0 }}>봇 입장 암호</div>
        <p className="tg-summary-sub" style={{ margin: "0 0 10px" }}>
          봇에 이 암호를 보낸 사람에게만 <b>HCH 열기</b> 버튼이 열려서 텔레그램에서 바로 가입 신청할 수 있어요(승인되면 텔레그램 연결까지 끝).
          암호를 모르는 사람은 봇에서 아무것도 볼 수 없어요. 과 단톡방 등에만 알려 주세요.
        </p>
        <div className="tg-join-now">지금 암호: {joinCode ? <b className="tg-join-code">{joinCode}</b> : <span style={{ color: "var(--ink-faint)" }}>없음 (봇으로 가입 신청 꺼짐)</span>}</div>
        <form className="tg-join-row" onSubmit={(e) => { e.preventDefault(); if (joinInput.trim()) saveJoin(joinInput); }}>
          <input value={joinInput} onChange={(e) => setJoinInput(e.target.value)} placeholder={joinCode ? "새 암호 (4~40자)" : "암호 정하기 (4~40자)"} maxLength={40} aria-label="입장 암호" />
          <button className="btn btn-primary btn-sm" disabled={busy || !joinInput.trim()}>{joinCode ? "바꾸기" : "정하기"}</button>
          {joinCode && <button type="button" className="btn btn-line btn-sm" disabled={busy} onClick={async () => { if (await confirm({ title: "입장 암호 끄기", message: "끄면 봇으로는 새로 가입 신청할 수 없어요. 웹 가입은 그대로예요.", confirmText: "끄기" })) saveJoin(""); }}>끄기</button>}
        </form>
        {joinMsg && <p className={joinMsg.ok ? "ok-msg" : "err-msg"} style={{ marginTop: 8 }}>{joinMsg.text}</p>}
      </div>

      <div className="admin-section-title">연동됨 {linked.length}명</div>
      <div className="admin-list">
        {linked.map((u) => (
          <div className="admin-item" key={u.id}>
            <div className="admin-item-main">
              <span className="avatar avatar-sm" aria-hidden>{u.name.slice(0, 1)}</span>
              <div style={{ minWidth: 0 }}>
                <div className="admin-item-title">{u.name}</div>
                <div className="admin-item-sub">{u.email}</div>
              </div>
              <span className="chip">{ROLE_LABEL[u.role] ?? u.role}</span>
              {u.team && <span className="chip"><span className="dot" style={{ background: u.team.color }} />{u.team.name}</span>}
              {u.fail ? <span className="chip">⚠️ 알림 안 감</span> : <span className="tg-linked-badge"><Icon name="check" size={12} strokeWidth={2.8} /> 연동됨 {u.chatIdTail}</span>}
            </div>
            <div className="admin-item-actions">
              <button className="btn btn-danger btn-sm" disabled={busy} onClick={() => unlink(u)}>해제</button>
            </div>
          </div>
        ))}
        {linked.length === 0 && (
          <div className="card" style={{ padding: 30, textAlign: "center", color: "var(--ink-faint)" }}>
            아직 연동한 사용자가 없습니다. 각자 <b>설정 → 텔레그램 알림</b>에서 연동할 수 있어요.
          </div>
        )}
      </div>

      {unlinked.length > 0 && (
        <>
          <div className="admin-section-title" style={{ marginTop: 22 }}>미연동 {unlinked.length}명</div>
          <div className="admin-list tg-unlinked">
            {unlinked.map((u) => (
              <div className="admin-item off" key={u.id}>
                <div className="admin-item-main">
                  <span className="avatar avatar-sm" aria-hidden>{u.name.slice(0, 1)}</span>
                  <div style={{ minWidth: 0 }}>
                    <div className="admin-item-title">{u.name}</div>
                    <div className="admin-item-sub">{u.email}</div>
                  </div>
                  <span className="chip">{ROLE_LABEL[u.role] ?? u.role}</span>
                  {u.team && <span className="chip"><span className="dot" style={{ background: u.team.color }} />{u.team.name}</span>}
                </div>
              </div>
            ))}
          </div>
          <p className="muted-note" style={{ marginTop: 10 }}>
            미연동 사용자에게는 앱 내 알림만 갑니다. 텔레그램 연동은 본인만 할 수 있어요 (설정 → 텔레그램 알림 → 연동 코드 발급).
          </p>
        </>
      )}
    </div>
  );
}
