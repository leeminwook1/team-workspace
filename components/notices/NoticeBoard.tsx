"use client";
import { ModalClose } from "@/components/ModalClose";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { Icon } from "@/components/icons";
import { useConfirm } from "@/components/ConfirmProvider";
import { LoadError } from "@/components/LoadError";
import { useAutoRefresh } from "@/components/useAutoRefresh";

type Person = { id: string; name: string } | null;
type Notice = {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  createdBy: Person;
  createdAt: string;
  updatedAt: string;
  isNew: boolean;
  team: { id: string; name: string; color: string } | null; // null = 전체 공지
};
type Dept = { id: string; name: string; color: string };

// 피드백 게시판과 동일한 표기 — 최근은 상대시간, 오래되면 날짜
function fmtDate(iso: string) {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  return new Date(iso).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });
}

export default function NoticeBoard({ canCreate, targets = null, tabDepts = [] }: { canCreate: boolean; targets?: Dept[] | null; tabDepts?: Dept[] }) {
  // 탭 — "all" = 📢 전체 공지, 그 외 = 과 id (그 과 공지)
  const [tab, setTab] = useState<string | null>(null);
  const { data: session } = useSession();
  const user = session?.user;
  const [items, setItems] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState(false);
  const [editTarget, setEditTarget] = useState<Notice | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notices");
      if (!res.ok) throw new Error(String(res.status));
      setItems((await res.json()).notices ?? []);
      setLoadErr(false);
    } catch {
      setLoadErr(true);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["notice"]);

  // 이 화면을 열면 열람 시각 기록 — 이후 올라온 공지만 '안 읽음'으로 남음 (한 번만)
  useEffect(() => {
    fetch("/api/notices/read", { method: "POST" }).catch(() => {});
  }, []);

  const canEdit = (n: Notice) => user?.role === "admin" || n.createdBy?.id === user?.id;

  const tabs = [{ id: "all", name: "📢 전체 공지", color: "" }, ...tabDepts.map((d) => ({ id: d.id, name: `${d.name} 공지`, color: d.color }))];
  const inTab = (n: Notice, id: string) => (id === "all" ? !n.team : n.team?.id === id);
  // 처음 열 때 — 안 읽은 공지가 있는 탭, 없으면 과원은 우리 과 공지 / 부장단은 전체 공지
  const curTab = tab ?? (tabs.find((t) => items.some((n) => n.isNew && inTab(n, t.id)))?.id ?? (tabDepts.length === 1 ? tabDepts[0].id : "all"));
  const shown = items.filter((n) => inTab(n, curTab));

  return (
    <div className="notices">
      <div className="page-head">
        <div>
          <h1 className="page-title">공지사항</h1>
          <p className="page-sub">모든 과에 알리는 전체 공지와 과 공지를 나눠 보여줘요. 새 공지가 올라오면 알림이 가요.</p>
        </div>
        {canCreate && (
          <button className="btn btn-primary btn-sm" onClick={() => setCreateOpen(true)}>
            <Icon name="plus" size={16} strokeWidth={2.4} /> 공지 올리기
          </button>
        )}
      </div>

      {loading ? (
        <p className="muted-note">불러오는 중…</p>
      ) : loadErr ? (
        <LoadError onRetry={() => { setLoading(true); load(); }} />
      ) : (
        <>
          <div className="notice-tabs" role="tablist" aria-label="공지 구분">
            {tabs.map((t) => {
              const list = items.filter((n) => inTab(n, t.id));
              const fresh = list.filter((n) => n.isNew).length;
              return (
                <button key={t.id} role="tab" aria-selected={curTab === t.id} className={`notice-tab${curTab === t.id ? " on" : ""}`} onClick={() => setTab(t.id)}>
                  {t.color && <span className="dot" style={{ background: t.color }} />}
                  {t.name}
                  <span className="notice-tab-n">{list.length}</span>
                  {fresh > 0 && <span className="notice-tab-new" aria-label={`새 공지 ${fresh}개`} />}
                </button>
              );
            })}
          </div>
          {shown.length === 0 ? (
            <p className="muted-note">{curTab === "all" ? "아직 전체 공지가 없어요." : "아직 이 과 공지가 없어요."}</p>
          ) : (
            <div className="dir-list">
              {shown.map((n) => (
                <NoticeCard key={n.id} notice={n} canEdit={canEdit(n)} onEdit={() => setEditTarget(n)} onChanged={load} />
              ))}
            </div>
          )}
        </>
      )}

      {createOpen && (
        <NoticeModal targets={targets} initialTarget={curTab === "all" ? "" : curTab} onClose={() => setCreateOpen(false)} onSaved={() => { setCreateOpen(false); load(); }} />
      )}
      {editTarget && (
        <NoticeModal notice={editTarget} onClose={() => setEditTarget(null)} onSaved={() => { setEditTarget(null); load(); }} />
      )}
    </div>
  );
}

function NoticeCard({ notice: n, canEdit, onEdit, onChanged }: {
  notice: Notice; canEdit: boolean; onEdit: () => void; onChanged: () => void;
}) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  // 긴 공지는 접어두고 펼쳐 보기
  const long = n.body.length > 280 || n.body.split("\n").length > 6;
  const [open, setOpen] = useState(false);

  async function togglePin() {
    setBusy(true);
    const res = await fetch(`/api/notices/${n.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pinned: !n.pinned }),
    });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      await confirm({ title: "변경 실패", message: data.error ?? "처리하지 못했어요.", confirmText: "확인", alert: true });
    }
    onChanged();
  }
  async function remove() {
    const ok = await confirm({ title: "공지 삭제", message: "이 공지를 삭제할까요?", confirmText: "삭제", danger: true });
    if (!ok) return;
    setBusy(true);
    const res = await fetch(`/api/notices/${n.id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      await confirm({ title: "삭제 실패", message: data.error ?? "삭제하지 못했어요.", confirmText: "확인", alert: true });
    }
    onChanged();
  }

  return (
    <div className={`dir-card notice-card${n.pinned ? " pinned" : ""}`}>
      <div className="dir-top">
        {n.pinned && <span className="badge notice-pin">📌 고정</span>}
        {n.isNew && <span className="badge notice-new">NEW</span>}
        <span className="dir-meta-r">{n.createdBy?.name ?? "?"} · {fmtDate(n.createdAt)}</span>
      </div>
      <h3 className="dir-title">{n.title}</h3>
      {n.body && (
        <>
          <p className={`dir-body${long && !open ? " notice-clamp" : ""}`}>{n.body}</p>
          {long && (
            <button className="notice-more" onClick={() => setOpen(!open)}>
              {open ? "접기" : "더 보기"}
            </button>
          )}
        </>
      )}
      {canEdit && (
        <div className="dir-actions">
          <button className="btn btn-line btn-xs" disabled={busy} onClick={togglePin}>
            {n.pinned ? "고정 해제" : "📌 고정"}
          </button>
          <button className="btn btn-line btn-xs" disabled={busy} onClick={onEdit}>수정</button>
          <button className="btn btn-danger btn-xs dir-del" disabled={busy} onClick={remove}>삭제</button>
        </div>
      )}
    </div>
  );
}

function NoticeModal({ notice, targets = null, initialTarget = "", onClose, onSaved }: { notice?: Notice; targets?: Dept[] | null; initialTarget?: string; onClose: () => void; onSaved: () => void }) {
  // 대상 — "" = 전체 공지 (부장단·관리자만 고름). 보고 있던 탭이 기본
  const [target, setTarget] = useState(initialTarget);
  const [title, setTitle] = useState(notice?.title ?? "");
  const [body, setBody] = useState(notice?.body ?? "");
  const [pinned, setPinned] = useState(notice?.pinned ?? false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setBusy(true);
    const res = await fetch(notice ? `/api/notices/${notice.id}` : "/api/notices", {
      method: notice ? "PATCH" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(notice ? { title, body, pinned } : { title, body, pinned, ...(targets ? { teamId: target || null } : {}) }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) { setErr(data.error ?? "저장 실패"); return; }
    onSaved();
  }

  return (
    <div className="modal-overlay">
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{notice ? "공지 수정" : "공지 올리기"}</h2>
        {!notice && !targets && <p className="page-sub" style={{ marginTop: -4 }}>우리 과 구성원에게 알림이 가요.</p>}
        <form onSubmit={submit}>
          {!notice && targets && targets.length > 0 && (
            <div className="field">
              <label>대상</label>
              <div className="tf-chips" role="radiogroup" aria-label="공지 대상">
                <button type="button" role="radio" aria-checked={target === ""} className={`chip chip-btn${target === "" ? " sel" : ""}`} onClick={() => setTarget("")}>📢 전체 과</button>
                {targets.map((d) => (
                  <button type="button" role="radio" key={d.id} aria-checked={target === d.id} className={`chip chip-btn${target === d.id ? " sel" : ""}`} onClick={() => setTarget(d.id)}>
                    <span className="dot" style={{ background: d.color }} />{d.name}
                  </button>
                ))}
              </div>
              <p className="rsv-form-hint" style={{ margin: "6px 0 0" }}>{target ? "그 과 구성원에게만 보이고 알림이 가요." : "모든 과 구성원에게 보이고 알림이 가요."}</p>
            </div>
          )}
          <div className="field">
            <label>제목</label>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 7월 전체 회의 안내" required />
          </div>
          <div className="field">
            <label>내용 (선택)</label>
            <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={7} placeholder="공지 내용" />
          </div>
          <label className="notice-pin-check">
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
            목록 맨 위에 고정
          </label>
          {err && <p className="err-msg">{err}</p>}
          <div className="modal-actions">
            <button className="btn btn-primary" disabled={busy}>{busy ? "저장 중…" : notice ? "수정 저장" : "공지 올리기"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
