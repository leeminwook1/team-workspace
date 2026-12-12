"use client";

import Script from "next/script";
import { useCallback, useEffect, useState } from "react";
import { Icon } from "@/components/icons";
import { TG_MINI_KEY } from "@/components/TgOpenWeb";

// 텔레그램 미니 앱 입구 — 봇 대화방 ☰ 메뉴 버튼으로 열린다.
//  · 연동된 사람: 텔레그램이 넘겨준 initData로 자동 로그인(/api/tg/webapp) → 홈 대시보드
//  · 처음인 사람: 여기서 바로 가입 신청(/api/tg/register) — 텔레그램 계정이 함께 저장돼 승인되면 연동까지 끝
//  · 계정은 있는데 연동 안 한 사람: 이메일·비밀번호로 한 번 로그인(/api/tg/link) → 연동 + 로그인
// 텔레그램 밖(일반 브라우저)에서 열면 로그인 화면으로.

declare global {
  interface Window { Telegram?: { WebApp?: any } }
}

type Account = { id: string; name: string; role: string };
type State =
  | { kind: "loading" }
  | { kind: "choose"; accounts: Account[] }
  | { kind: "notLinked" }
  | { kind: "signup" }
  | { kind: "login" }
  | { kind: "pending"; msg: string }
  | { kind: "external"; name: string }
  | { kind: "error"; msg: string };

type TeamOpt = { id: string; name: string; color: string };
const ROLE_OPTS = [
  { value: "member", label: "과원" },
  { value: "vice_leader", label: "부과장" },
  { value: "leader", label: "과장" },
];
const BOARD_OPTS = [
  { value: "manager", label: "부장" },
  { value: "deputy", label: "총교관" },
  { value: "secretary", label: "서무" },
];
const BOARD = "board";

const initData = () => window.Telegram?.WebApp?.initData ?? "";

export default function TelegramEntry() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [admitted, setAdmitted] = useState(false); // 봇에 입장 암호를 보낸 텔레그램 — 가입 신청 가능
  const [ready, setReady] = useState(false);
  const [accountId, setAccountId] = useState<string | null>(null);

  // 로그인 쿠키가 실제로 먹었는지 확인 → 홈, 막혔으면(텔레그램 PC·웹의 iframe) 브라우저로 열기 안내
  const afterLogin = useCallback(async (name: string) => {
    const s = await fetch("/api/auth/session", { credentials: "include", cache: "no-store" }).then((r) => r.json()).catch(() => null);
    if (s?.user) {
      // 미니 앱으로 들어왔다는 표시 — PC 텔레그램이면 화면 위에 [웹사이트에서 보기]가 뜬다
      try { sessionStorage.setItem(TG_MINI_KEY, window.Telegram?.WebApp?.platform || "unknown"); } catch {}
      window.location.replace("/home");
      return;
    }
    setState({ kind: "external", name });
  }, []);

  const start = useCallback(async (chosen?: string) => {
    const wa = window.Telegram?.WebApp;
    if (!wa?.initData) { window.location.replace("/login"); return; } // 텔레그램 밖
    wa.ready();
    wa.expand(); // 화면 가득
    try { wa.setHeaderColor?.("#3182f6"); } catch {}
    const res = await fetch("/api/tg/webapp", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ initData: wa.initData, accountId: chosen ?? undefined }) });
    const d = await res.json().catch(() => ({}));
    // 이 텔레그램에 연동된 계정이 여럿 — 열 때마다 고른다
    if (res.ok && d.choose) { setState({ kind: "choose", accounts: d.choose }); return; }
    if (chosen) setAccountId(chosen);
    if (res.ok) { await afterLogin(d.name ?? ""); return; }
    if (d.linked === false) { setAdmitted(!!d.admitted); setState({ kind: "notLinked" }); return; }
    if (res.status === 403) { setState({ kind: "pending", msg: d.error ?? "승인 대기 중이에요." }); return; }
    setState({ kind: "error", msg: d.error ?? "열지 못했어요. 잠시 후 다시 시도해 주세요." });
  }, [afterLogin]);

  useEffect(() => { if (ready) start(); }, [ready]); // eslint-disable-line react-hooks/exhaustive-deps

  // 브라우저 새 창으로 로그인된 채 열기 — 누를 때마다 새 1회용 링크(2분)를 받는다
  const openInBrowser = async () => {
    const wa = window.Telegram?.WebApp;
    const res = await fetch("/api/tg/webapp", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ initData: initData(), accountId: accountId ?? undefined }) });
    const d = await res.json().catch(() => ({}));
    if (!d.handoff) { setState({ kind: "error", msg: d.error ?? "링크를 만들지 못했어요." }); return; }
    if (wa?.openLink) wa.openLink(d.handoff); else window.open(d.handoff, "_blank");
  };

  return (
    <>
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" onReady={() => setReady(true)} onError={() => window.location.replace("/login")} />
      <div className="auth-wrap">
        <div className="card auth-card">
          {state.kind === "loading" && (
            <div style={{ textAlign: "center" }}>
              <img src="/chq-icon.svg" alt="" width={56} height={56} style={{ margin: "0 auto 12px", display: "block" }} />
              <h1>HCH 여는 중…</h1>
              <p className="sub">텔레그램 계정을 확인하고 있어요.</p>
            </div>
          )}

          {state.kind === "choose" && (
            <div style={{ textAlign: "center" }}>
              <img src="/chq-icon.svg" alt="" width={56} height={56} style={{ margin: "0 auto 12px", display: "block" }} />
              <h1>어느 계정으로 열까요?</h1>
              <p className="sub">이 텔레그램에 계정이 {state.accounts.length}개 연동돼 있어요.</p>
              <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                {state.accounts.map((a) => (
                  <button key={a.id} className="btn btn-line" style={{ justifyContent: "space-between", display: "flex" }}
                    onClick={() => { setState({ kind: "loading" }); start(a.id); }}>
                    <b>{a.name}</b><span style={{ color: "var(--ink-faint)", fontSize: 13 }}>{a.role}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {state.kind === "notLinked" && (
            <div style={{ textAlign: "center" }}>
              <img src="/chq-icon.svg" alt="" width={56} height={56} style={{ margin: "0 auto 12px", display: "block" }} />
              <h1>HCH(허브)에 오신 걸 환영해요</h1>
              <p className="sub">문화부 업무일정 HCH예요. 처음이면 여기서 바로 가입 신청할 수 있고, 승인되면 텔레그램 알림까지 바로 연결돼요.</p>
              <div style={{ display: "grid", gap: 8, marginTop: 8 }}>
                {admitted
                  ? <button className="btn btn-primary btn-lg" onClick={() => setState({ kind: "signup" })}>처음이에요 — 가입 신청</button>
                  : <p className="muted-note" style={{ padding: 0 }}>처음이면 봇 대화방에 <b>입장 암호</b>를 먼저 보내 주세요.</p>}
                <button className="btn btn-line" onClick={() => setState({ kind: "login" })}>계정이 있어요 — 로그인</button>
              </div>
            </div>
          )}

          {state.kind === "signup" && <SignupForm onBack={() => setState({ kind: "notLinked" })} onDone={(msg) => setState({ kind: "pending", msg })} />}
          {state.kind === "login" && (
            <LoginForm
              onBack={() => setState({ kind: "notLinked" })}
              onPending={(msg) => setState({ kind: "pending", msg })}
              onLoggedIn={(name) => afterLogin(name)}
            />
          )}

          {state.kind === "pending" && (
            <div style={{ textAlign: "center" }}>
              <div className="icon-badge wait"><Icon name="clock" size={30} strokeWidth={1.9} /></div>
              <h1>승인을 기다리고 있어요</h1>
              <p className="sub">{state.msg}<br />과장이나 관리자가 승인하면 텔레그램으로 알려 드리고, 그다음부터는 ☰ 버튼으로 바로 열려요.</p>
              <button className="btn btn-line" onClick={() => window.Telegram?.WebApp?.close?.()}>닫기</button>
            </div>
          )}

          {state.kind === "external" && (
            <div style={{ textAlign: "center" }}>
              <img src="/chq-icon.svg" alt="" width={56} height={56} style={{ margin: "0 auto 12px", display: "block" }} />
              <h1>{state.name ? `${state.name} 님, ` : ""}브라우저에서 열어 주세요</h1>
              <p className="sub">
                이 텔레그램(PC·웹)에서는 앱 안에서 로그인을 유지할 수 없어요.
                <br />아래 버튼을 누르면 <b>로그인된 채로</b> 브라우저에서 열려요. 휴대폰 텔레그램에서는 바로 열려요.
              </p>
              <button className="btn btn-primary" onClick={openInBrowser}>브라우저에서 열기</button>
            </div>
          )}

          {state.kind === "error" && (
            <div style={{ textAlign: "center" }}>
              <div className="icon-badge wait"><Icon name="clock" size={30} strokeWidth={1.9} /></div>
              <h1>열지 못했어요</h1>
              <p className="sub">{state.msg}</p>
              <button className="btn btn-primary" onClick={() => { setState({ kind: "loading" }); start(accountId ?? undefined); }}>다시 시도</button>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

/* ── 가입 신청 (텔레그램 계정 함께 저장) ── */
function SignupForm({ onBack, onDone }: { onBack: () => void; onDone: (msg: string) => void }) {
  const tgName = (() => { try { const u = window.Telegram?.WebApp?.initDataUnsafe?.user; return [u?.last_name, u?.first_name].filter(Boolean).join("") || ""; } catch { return ""; } })();
  const [form, setForm] = useState({ name: tgName, email: "", password: "" });
  const [teams, setTeams] = useState<TeamOpt[]>([]);
  const [teamId, setTeamId] = useState("");
  const [role, setRole] = useState("member");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const isBoard = teamId === BOARD;
  useEffect(() => {
    fetch("/api/register/teams", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((d) => d?.teams && setTeams(d.teams)).catch(() => {});
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (!teamId) { setErr("소속을 골라주세요."); return; }
    setBusy(true);
    const res = await fetch("/api/tg/register", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...form, teamId: isBoard ? null : teamId, role, initData: initData() }),
    });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(d.error ?? "가입 신청에 실패했어요."); return; }
    onDone("가입 신청을 보냈어요.");
  }

  return (
    <form onSubmit={submit}>
      <h1 style={{ marginBottom: 4 }}>가입 신청</h1>
      <p className="sub" style={{ marginTop: 0 }}>이 텔레그램 계정이 함께 연결돼요. 웹에서도 같은 이메일·비밀번호로 로그인할 수 있어요.</p>
      <div className="field"><label>이름</label><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="홍길동" required /></div>
      <div className="field"><label>이메일</label><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@team.com" required /></div>
      <div className="field"><label>비밀번호 (8자 이상)</label><input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} minLength={8} required /></div>
      <div className="field">
        <label>소속</label>
        <div className="tf-chips" role="radiogroup" aria-label="소속">
          {teams.map((t) => (
            <button type="button" key={t.id} role="radio" aria-checked={teamId === t.id} className={`chip chip-btn${teamId === t.id ? " sel" : ""}`}
              onClick={() => { setTeamId(t.id); if (isBoard) setRole("member"); }}>
              <span className="dot" style={{ background: t.color }} />{t.name}
            </button>
          ))}
          <button type="button" role="radio" aria-checked={isBoard} className={`chip chip-btn${isBoard ? " sel" : ""}`}
            onClick={() => { setTeamId(BOARD); if (!isBoard) setRole("manager"); }}>부장단</button>
        </div>
      </div>
      <div className="field">
        <label>직급</label>
        <select value={role} onChange={(e) => setRole(e.target.value)}>
          {(isBoard ? BOARD_OPTS : ROLE_OPTS).map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
      </div>
      {err && <p className="err-msg">{err}</p>}
      <button className="btn btn-primary btn-lg" style={{ width: "100%" }} disabled={busy}>{busy ? "신청 중…" : "가입 신청하기"}</button>
      <button type="button" className="btn btn-ghost" style={{ width: "100%", marginTop: 6 }} onClick={onBack}>← 뒤로</button>
    </form>
  );
}

/* ── 계정이 있는 사람 — 한 번 로그인하면 텔레그램 연동 ── */
function LoginForm({ onBack, onPending, onLoggedIn }: { onBack: () => void; onPending: (msg: string) => void; onLoggedIn: (name: string) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr(""); setBusy(true);
    const res = await fetch("/api/tg/link", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "include", body: JSON.stringify({ email, password, initData: initData() }) });
    const d = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(d.error ?? "로그인하지 못했어요."); return; }
    if (d.pending) { onPending(d.message ?? "텔레그램을 연동했어요."); return; }
    onLoggedIn(d.name ?? "");
  }
  return (
    <form onSubmit={submit}>
      <h1 style={{ marginBottom: 4 }}>로그인</h1>
      <p className="sub" style={{ marginTop: 0 }}>웹에서 쓰던 이메일·비밀번호로 한 번만 로그인하면 이 텔레그램이 연동돼요. 다음부터는 ☰ 버튼으로 바로 열려요.</p>
      <div className="field"><label>이메일</label><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></div>
      <div className="field"><label>비밀번호</label><input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></div>
      {err && <p className="err-msg">{err}</p>}
      <button className="btn btn-primary btn-lg" style={{ width: "100%" }} disabled={busy}>{busy ? "로그인 중…" : "로그인하고 연동하기"}</button>
      <button type="button" className="btn btn-ghost" style={{ width: "100%", marginTop: 6 }} onClick={onBack}>← 뒤로</button>
    </form>
  );
}
