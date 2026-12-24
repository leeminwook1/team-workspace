"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Icon, type IconName } from "./icons";

type Item = { href: string; label: string; icon: IconName; desc: string; group: string; fixed: boolean };

/** 메뉴 숨기기 — 바로 저장
 *  · 과(기본): 관리자 → 우리 과 → 우리 과 메뉴 (과장) — 과 사람 모두에게 적용
 *  · 나(mine): 설정 → 내 메뉴 (부장단·과장·부과장) — 나에게만. 과에서 숨긴 메뉴(locked)는 꺼진 채로 잠김 */
export default function MenuSettings({ teamId = "", teamName = "", items, initialHidden, mine = false, locked = [] }: {
  teamId?: string; teamName?: string; items: Item[]; initialHidden: string[]; mine?: boolean; locked?: string[];
}) {
  const router = useRouter();
  const [hidden, setHidden] = useState<string[]>(initialHidden);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(next: string[]) {
    const prev = hidden;
    setHidden(next);
    setMsg(null);
    const res = mine
      ? await fetch("/api/me/menu", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hidden: next }) })
      : await fetch(`/api/teams/${teamId}/menu`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hiddenNav: next }) });
    if (!res.ok) {
      setHidden(prev);
      const data = await res.json().catch(() => ({}));
      setMsg({ ok: false, text: data.error ?? "저장하지 못했어요. 잠시 후 다시 시도해주세요." });
      return;
    }
    setMsg({ ok: true, text: mine ? "저장했어요. 나에게만 적용돼요." : `저장했어요. ${teamName} 사람 모두에게 적용돼요.` });
    router.refresh(); // 사이드바에 바로 반영
  }
  const toggle = (href: string) => save(hidden.includes(href) ? hidden.filter((h) => h !== href) : [...hidden, href]);

  const groups = items.reduce<{ name: string; list: Item[] }[]>((acc, it) => {
    const last = acc[acc.length - 1];
    if (last && last.name === it.group) last.list.push(it);
    else acc.push({ name: it.group, list: [it] });
    return acc;
  }, []);

  return (
    <section className="card settings-card menu-settings" data-fold-init={mine ? "closed" : undefined}>
      {mine ? (<>
        <h2 className="settings-h">내 메뉴</h2>
        <p className="settings-desc">내가 안 쓰는 메뉴를 끄면 <b>내</b> 사이드바와 모바일 &lsquo;더보기&rsquo;에서만 숨겨져요. 다른 사람에게는 그대로 보이고, 숨겨도 알림 링크나 주소로 들어가면 그대로 열려요. TODO·확인 필요처럼 한 메뉴에 모인 화면도 하나씩 끌 수 있어요.</p>
      </>) : (<>
        <h2 className="settings-h">우리 과 메뉴 <span className="menu-team">{teamName}</span></h2>
        <p className="settings-desc">과에서 잘 안 쓰는 메뉴를 끄면 <b>{teamName} 사람 모두</b>의 사이드바와 모바일 &lsquo;더보기&rsquo;에서 숨겨져요. 숨겨도 주소로 들어가면 그대로 열려요.</p>
      </>)}
      {groups.map((g, gi) => (
        <div className="menu-group" key={gi}>
          {g.name && <div className="menu-group-name">{g.name}</div>}
          {g.list.map((it) => {
            const on = !hidden.includes(it.href);
            return (
              <div className="switch-row menu-row" key={it.href}>
                <span className="menu-row-label">
                  <Icon name={it.icon} size={18} />
                  <span><b>{it.label}</b><em>{it.desc}</em></span>
                </span>
                {it.fixed ? (
                  <span className="menu-fixed">항상 표시</span>
                ) : locked.includes(it.href) ? (
                  <span className="menu-fixed">과에서 숨김</span>
                ) : (
                  <button type="button" role="switch" aria-checked={on} aria-label={`${it.label} 메뉴 표시`} className={`toggle${on ? " on" : ""}`} onClick={() => toggle(it.href)}>
                    <span className="toggle-knob" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ))}
      {hidden.length > 0 && (
        <button type="button" className="btn btn-line btn-sm" style={{ marginTop: 10 }} onClick={() => save([])}>모두 다시 보이기</button>
      )}
      {msg && <p className={msg.ok ? "ok-msg" : "err-msg"} style={{ marginTop: 8 }}>{msg.text}</p>}
    </section>
  );
}
