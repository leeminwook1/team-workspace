"use client";
import { useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { isTodoSection, parseTodoLines, type ParsedTodo } from "@/lib/minutesTodos";

// 양식 회의록의 할 일 칸 → TODO로 보내기, 보낸 것의 완료 여부
type Person = { id: string; name: string };
export type MinutesTodoDoc = { id: string; title: string; date: string; team: { id: string } | null; canEdit: boolean; sections?: { title: string; body: string }[]; todos?: { title: string; userName: string; directiveId: string; done: boolean; gone: boolean }[] };
const SENDERS = ["admin", "manager", "deputy", "secretary", "leader", "vice_leader"]; // TODO를 보낼 수 있는 직급

export default function MinutesTodos({ m, onDone }: { m: MinutesTodoDoc; onDone: () => void }) {
  const { data: session } = useSession();
  const role = (session?.user as any)?.role ?? "";
  const [people, setPeople] = useState<Person[]>([]);
  const [pick, setPick] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => { fetch("/api/users").then((r) => r.json()).then((d) => setPeople(d.users ?? [])).catch(() => {}); }, []);
  const sent = m.todos ?? [];
  const found: ParsedTodo[] = useMemo(() => {
    const txt = (m.sections ?? []).filter((s) => isTodoSection(s.title)).map((s) => s.body).join("\n");
    // 이미 보낸 것(같은 제목·담당)은 빼고
    return parseTodoLines(txt, people).filter((t) => !sent.some((x) => x.title === t.title && x.userName === t.userName));
  }, [m.sections, people, sent]);
  useEffect(() => { setPick(new Set(found.map((_, i) => i))); }, [found.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const canSend = m.canEdit && SENDERS.includes(role);
  if (sent.length === 0 && (found.length === 0 || !canSend)) return null;

  async function send() {
    setBusy(true); setMsg("");
    const made: { title: string; userId: string; directiveId: string }[] = [];
    const fails: string[] = [];
    const dl = new Date(new Date(m.date).getTime() + 9 * 3600_000);
    for (let i = 0; i < found.length; i++) {
      const t = found[i];
      if (!pick.has(i)) continue;
      const res = await fetch("/api/directives", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: t.title, body: `「${m.title}」 회의록(${dl.getUTCMonth() + 1}/${dl.getUTCDate()})에서 정한 할 일`,
          dueDate: t.due ? `${t.due}T23:59:00+09:00` : null, priority: "normal",
          assignments: [{ userId: t.userId, note: "" }], ...(m.team ? { teamId: m.team.id } : {}),
        }),
      }).catch(() => null);
      const d = await res?.json().catch(() => ({}));
      if (res?.ok && d?.id) made.push({ title: t.title, userId: t.userId, directiveId: d.id });
      else fails.push(`${t.title}(${t.userName}): ${d?.error ?? "실패"}`);
    }
    if (made.length) await fetch(`/api/minutes/${m.id}/todos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ todos: made }) }).catch(() => null);
    setBusy(false);
    setMsg(`${made.length}개를 TODO로 보냈어요.${fails.length ? ` 못 보낸 것: ${fails.join(", ")}` : ""}`);
    if (made.length) onDone();
  }

  return (
    <section className="mn-sec mn-todos">
      <h3>✅ 할 일 → TODO</h3>
      {sent.length > 0 && (
        <ul className="mn-todo-list">
          {sent.map((t) => (
            <li key={t.directiveId} className={t.done ? "done" : ""}>
              <span>{t.gone ? "🗑" : t.done ? "✅" : "⏳"}</span> {t.title} <em>· {t.userName}</em>{t.gone && <em> (TODO 삭제됨)</em>}
            </li>
          ))}
        </ul>
      )}
      {canSend && found.length > 0 && (
        <>
          <p className="mn-todo-hint">할 일 칸에서 담당자가 적힌 줄 {found.length}개를 찾았어요. 보내면 담당자에게 알림이 가고, 마감일 아침에 리마인더가 가요.</p>
          <ul className="mn-todo-list">
            {found.map((t, i) => (
              <li key={i}>
                <label>
                  <input type="checkbox" checked={pick.has(i)} onChange={() => setPick((p) => { const n = new Set(p); if (n.has(i)) n.delete(i); else n.add(i); return n; })} />
                  {t.title} <em>· {t.userName}{t.due ? ` · ${Number(t.due.slice(5, 7))}/${Number(t.due.slice(8))}까지` : ""}</em>
                </label>
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-primary btn-sm" disabled={busy || pick.size === 0} onClick={send}>{busy ? "보내는 중…" : `선택한 ${pick.size}개 TODO로 보내기`}</button>
        </>
      )}
      {msg && <p className="rsvp-msg">{msg}</p>}
    </section>
  );
}
