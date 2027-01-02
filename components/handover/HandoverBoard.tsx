"use client";
import "./handover.css";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import type { HandoverItem, HandoverKind } from "@/lib/handover";

type Person = { id: string; name: string; role: string; active: boolean; lead: boolean };
const ROLE: Record<string, string> = { manager: "부장", secretary: "서무", deputy: "총교관", leader: "과장", vice_leader: "부과장", member: "과원" };
const SECTIONS: { kind: HandoverKind; title: string; hint: string }[] = [
  { kind: "task", title: "담당 일정", hint: "일정에 붙은 장비 예약도 함께 넘어가요" },
  { kind: "todo", title: "받은 TODO", hint: "" },
  { kind: "sent", title: "맡긴 TODO", hint: "다 됐는지 확인하는 사람이 바뀌어요" },
  { kind: "event", title: "프로젝트", hint: "" },
  { kind: "reservation", title: "장비 예약", hint: "" },
  { kind: "resource", title: "장비 담당", hint: "" },
];
const day = (v: string | null) => (v ? new Date(v).toLocaleDateString("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", weekday: "short" }) : "");

export default function HandoverBoard({ teamId, teams, initialFrom }: { teamId: string; teams: { id: string; name: string; color: string }[]; initialFrom: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [people, setPeople] = useState<Person[] | null>(null);
  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState("");
  const [items, setItems] = useState<HandoverItem[] | null>(null);
  const [locked, setLocked] = useState(0);
  const [off, setOff] = useState<Set<string>>(new Set()); // 빼기로 한 것 — 기본은 모두 넘긴다
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [loadErr, setLoadErr] = useState(false);
  const [done, setDone] = useState("");
  const reqNo = useRef(0);

  const load = useCallback(async (who: string) => {
    const no = (reqNo.current += 1);
    setItems(null); setLoadErr(false);
    try {
      let res = await fetch(`/api/handover?team=${teamId}${who ? `&from=${who}` : ""}`);
      if (who && (res.status === 404 || res.status === 400)) { setFrom(""); res = await fetch(`/api/handover?team=${teamId}`); } // 이 과 사람이 아니면 고르기부터
      if (!res.ok) throw new Error();
      const d = await res.json();
      if (no !== reqNo.current) return; // 그 사이 다른 사람을 골랐다
      setPeople(d.people ?? []);
      setItems(d.items ?? null);
      setLocked(d.locked ?? 0);
      setOff(new Set());
    } catch {
      if (no === reqNo.current) setLoadErr(true);
    }
  }, [teamId]);
  useEffect(() => { load(from); }, [load, from]);

  const giver = people?.find((p) => p.id === from), taker = people?.find((p) => p.id === to);
  // 받는 사람이 과원이면 맡긴 일의 확인·총괄은 넘길 수 없다
  const blocked = useCallback((it: HandoverItem) => !!it.leadOnly && !!taker && !taker.lead, [taker]);
  const picked = useMemo(() => (items ?? []).filter((it) => !off.has(it.key) && !blocked(it)), [items, off, blocked]);

  function toggle(keys: string[], on: boolean) {
    setOff((s) => { const n = new Set(s); for (const k of keys) if (on) n.delete(k); else n.add(k); return n; });
  }

  async function submit() {
    if (!giver || !taker || picked.length === 0) return;
    const ok = await confirm({
      title: "인수인계",
      message: `${giver.name}님의 일 ${picked.length}건을 ${taker.name}님에게 넘길까요?\n${taker.name}님에게 알림이 가요. 한 번에 되돌리는 기능은 없어요.`,
      confirmText: "넘기기",
    });
    if (!ok) return;
    setBusy(true); setErr(""); setDone("");
    try {
      const res = await fetch("/api/handover", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ team: teamId, from, to, keys: picked.map((p) => p.key), note }) });
      const d = await res.json().catch(() => ({} as any));
      if (!res.ok) { setErr(d.error ?? "넘기지 못했어요."); return; }
      if (d.moved) { setDone(`${giver.name}님의 일 ${d.moved}건을 ${taker.name}님에게 넘겼어요.`); setNote(""); }
      const left = (d.failed?.length ?? 0) + (d.gone ?? 0);
      if (left) setErr(`${left}건은 넘기지 못했어요. 그 사이 바뀌었을 수 있어요 — 아래 목록을 확인해 주세요.`);
      await load(from);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch {
      setErr("네트워크 오류로 넘겼는지 확인하지 못했어요. 목록을 다시 불러와 확인해 주세요.");
      load(from);
    } finally {
      setBusy(false);
    }
  }

  const row = (it: HandoverItem) => {
    const no = blocked(it), on = !no && !off.has(it.key);
    return (
      <div className={`ho-row${on ? "" : " off"}`} key={it.key}>
        <button type="button" className="ho-pick" role="checkbox" aria-checked={on} disabled={no} onClick={() => toggle([it.key], !on)}>
          <span className={`assign-check${on ? " on" : ""}`} aria-hidden>{on ? "✓" : ""}</span>
          <span className="ho-txt">
            <b>{it.title}</b>
            <small>{[it.sub !== it.title ? it.sub : "", day(it.date)].filter(Boolean).join(" · ")}{no && <em> 과장·부과장만 받을 수 있어요</em>}</small>
          </span>
        </button>
        {it.link && <Link href={it.link} className="ho-open" aria-label={`${it.title} 열기`}>보기</Link>}
      </div>
    );
  };

  return (
    <div className="ho">
      <h1 className="page-title" style={{ marginBottom: 4 }}>인수인계</h1>
      <p className="page-sub">담당자가 바뀔 때, 맡고 있던 남은 일을 다른 사람에게 한 번에 넘겨요.</p>

      {teams.length > 1 && (
        <div className="field ho-team">
          <label htmlFor="ho-team">과</label>
          <select id="ho-team" value={teamId} onChange={(e) => router.push(`/handover?team=${e.target.value}`)}>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
      )}
      {done && <p className="ho-done" role="status">✓ {done}</p>}
      {err && <p className="err-msg" role="alert">{err}</p>}
      {loadErr && <LoadError onRetry={() => load(from)} />}

      {people && (
        <section className="card ho-who">
          <div className="field">
            <label htmlFor="ho-from">누구의 일을</label>
            <select id="ho-from" value={from} disabled={busy} onChange={(e) => { setFrom(e.target.value); if (e.target.value === to) setTo(""); setDone(""); setErr(""); }}>
              <option value="">넘기는 사람 고르기</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name} · {ROLE[p.role] ?? p.role}{p.active ? "" : " (비활성)"}</option>)}
            </select>
          </div>
          <span className="ho-arrow" aria-hidden>→</span>
          <div className="field">
            <label htmlFor="ho-to">누구에게</label>
            <select id="ho-to" value={to} disabled={busy} onChange={(e) => setTo(e.target.value)}>
              <option value="">받는 사람 고르기</option>
              {people.filter((p) => p.active && p.id !== from).map((p) => <option key={p.id} value={p.id}>{p.name} · {ROLE[p.role] ?? p.role}</option>)}
            </select>
          </div>
        </section>
      )}

      {from && !items && !loadErr && <p className="ho-empty">남은 일을 모으는 중…</p>}
      {!from && people && <p className="ho-empty">넘기는 사람을 고르면 남은 일이 여기에 나와요.</p>}
      {from && items?.length === 0 && <p className="ho-empty">{giver?.name}님이 맡고 있는 남은 일이 없어요.</p>}

      {items && items.length > 0 && (
        <>
          <p className="ho-tip">모두 골라 두었어요. 넘기지 않을 것은 체크를 빼 주세요. 나눠서 넘기려면 일부만 고르고, 받는 사람을 바꿔 한 번 더 하면 돼요.</p>
          {SECTIONS.map((s) => {
            const list = items.filter((it) => it.kind === s.kind);
            if (list.length === 0) return null;
            const can = list.filter((it) => !blocked(it));
            const n = can.filter((it) => !off.has(it.key)).length;
            const groups = s.kind === "event" ? Array.from(new Set(list.map((it) => it.link!))) : [];
            return (
              <section className="card ho-sec" key={s.kind}>
                <header>
                  <div><h2>{s.title} <span>{n}/{list.length}</span></h2>{s.hint && <p>{s.hint}</p>}</div>
                  {can.length > 0 && <button type="button" className="btn btn-line btn-sm" onClick={() => toggle(can.map((it) => it.key), n < can.length)}>{n < can.length ? "모두 고르기" : "모두 빼기"}</button>}
                </header>
                {groups.length > 0
                  ? groups.map((g) => { const gl = list.filter((it) => it.link === g); return <div key={g}><h3>{gl[0].group}</h3>{gl.map((it) => row(it))}</div>; })
                  : list.map((it) => row(it))}
              </section>
            );
          })}
          <div className="field">
            <label htmlFor="ho-note">전할 말 (선택)</label>
            <textarea id="ho-note" rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="예: 성탄 행사 자료는 공유 폴더에 있어요" />
          </div>
        </>
      )}
      {locked > 0 && <p className="ho-tip">내 권한으로 바꿀 수 없는 일이 {locked}건 더 있어요 (전체 과 일정·다른 과가 관리하는 일 등). 올린 사람이나 부장단에게 부탁해 주세요.</p>}
      {items && <p className="ho-tip">개인 일정, 본인만 보는 직접 할 일, 참석 응답, 면담·점검, 과제는 넘어가지 않아요.</p>}

      {items && items.length > 0 && (
        <div className="ho-bar">
          <span>{!to ? "받는 사람을 골라 주세요" : picked.length === 0 ? "넘길 일을 골라 주세요" : `${taker?.name}님에게`}</span>
          <button type="button" className="btn btn-primary" disabled={busy || !to || picked.length === 0} onClick={submit}>{busy ? "넘기는 중…" : `${picked.length}건 넘기기`}</button>
        </div>
      )}
    </div>
  );
}
