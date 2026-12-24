"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { createPortal } from "react-dom";
import { Icon } from "@/components/icons";
import { LoadError } from "@/components/LoadError";
import { useConfirm } from "@/components/ConfirmProvider";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { photoUrl } from "@/lib/imageResize";
import PhotoUploader, { type Photo } from "./PhotoUploader";
import ShootPlans from "./ShootPlans";
import ReelModal from "./ReelModal";
import PhotoDeckModal from "./PhotoDeckModal";
import { useSession } from "next-auth/react";
import PhotoCheck, { feedbackDraft } from "./PhotoCheck";
import RetouchModal, { type Retouched } from "./RetouchModal";
import { AssignmentFormModal, dueLabel } from "./AssignmentBoard";

type Person = { id: string; name: string };
type Assignment = {
  id: string; title: string; concept: string; references: Photo[];
  team: { id: string; name: string; color: string } | null; createdBy: Person | null;
  dueDate: string | null; closed: boolean; createdAt: string;
};
type Sub = {
  id: string; user: Person | null; photos: Photo[]; myRefs?: Photo[]; note: string; // myRefs: 제출자가 참고한 레퍼런스
  feedback: string; feedbackBy: string | null; feedbackAt: string | null; updatedAt: string;
  members?: Person[]; invited?: Person[]; // 같이 하기 — 함께 낸 사람(제출자 포함)·수락 대기
};
type Mate = Person & { done: boolean };
type Data = { assignment: Assignment; submissions: Sub[]; pending: Person[]; teammates?: Mate[]; canManage: boolean; canSubmit: boolean; hasPlan?: boolean };

async function toggleBest(assignmentId: string, pathname: string, best: boolean) {
  const res = await fetch(`/api/assignments/${assignmentId}/best`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pathname, best }),
  });
  return res.ok;
}

function relTime(iso: string) {
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  return new Date(iso).toLocaleDateString("ko-KR", { month: "numeric", day: "numeric" });
}

export default function AssignmentDetail({ id, meId }: { id: string; meId: string }) {
  const router = useRouter();
  const confirm = useConfirm();
  const [data, setData] = useState<Data | null>(null);
  const [loadErr, setLoadErr] = useState(false);
  const [view, setView] = useState<"people" | "wall">("people");
  const [bestOnly, setBestOnly] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [review, setReview] = useState(false);
  const [reel, setReel] = useState(false); // 영상 만들기
  const [deck, setDeck] = useState(false); // 발표 자료 만들기 — 자료를 올릴 수 있는 사람(그 과·관리자)만
  const who = useSession().data?.user as { teamId?: string | null; role?: string } | undefined;
  const [lightbox, setLightbox] = useState<{ photos: (Photo & { who?: string })[]; index: number } | null>(null);
  const [actionErr, setActionErr] = useState("");

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/assignments/${id}`);
      if (res.status === 404 || res.status === 403) { router.replace("/assignments"); return; }
      if (!res.ok) throw new Error();
      setData(await res.json());
      setLoadErr(false);
    } catch {
      setLoadErr(true);
    }
  }, [id, router]);

  useEffect(() => { load(); }, [load]);
  useAutoRefresh(load, ["assignment"]); // 점검 중 새 제출이 바로 보이도록

  if (loadErr && !data) return <LoadError onRetry={load} />;
  if (!data) return <p className="muted-note">불러오는 중…</p>;

  const { assignment: a, submissions, pending, canManage, canSubmit } = data;
  const mine = submissions.find((s) => (s.members ?? []).some((m) => m.id === meId) || s.user?.id === meId) ?? null;
  const invites = submissions.filter((s) => (s.invited ?? []).some((m) => m.id === meId));
  const due = !a.closed ? dueLabel(a.dueDate) : null;
  const allPhotos = submissions.flatMap((s) => s.photos.map((p) => ({ ...p, who: s.user?.name ?? "?" })));

  async function patch(body: object) {
    setActionErr("");
    const res = await fetch(`/api/assignments/${a.id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const d = await res.json().catch(() => ({} as any));
    if (!res.ok) { setActionErr(d.error ?? "처리 실패"); return; }
    load();
  }

  async function remove() {
    const ok = await confirm({
      title: "과제 삭제",
      message: "과제와 모든 제출물·사진이 삭제됩니다. 되돌릴 수 없어요.",
      confirmText: "삭제", danger: true,
    });
    if (!ok) return;
    const res = await fetch(`/api/assignments/${a.id}`, { method: "DELETE" });
    if (res.ok) router.push("/assignments");
    else setActionErr((await res.json().catch(() => ({}))).error ?? "삭제 실패");
  }

  return (
    <div className="asg-detail">
      <Link href="/assignments" className="ev-back"><Icon name="chevronL" size={14} /> 과제 목록</Link>

      {/* 헤더 */}
      <div className="asg-head">
        <div className="asg-head-main">
          <div className="asg-card-meta">
            {a.team && <span className="chip"><span className="dot" style={{ background: a.team.color }} />{a.team.name}</span>}
            {a.closed ? <span className="asg-due asg-due-closed">마감됨</span> : due && <span className={`asg-due asg-due-${due.tone}`}>{due.text}</span>}
            <span className="asg-head-by">{a.createdBy?.name} · {relTime(a.createdAt)}</span>
          </div>
          <h1 className="page-title" style={{ margin: "6px 0 0" }}>{a.title}</h1>
        </div>
        <div className="asg-head-actions">
          {submissions.length > 0 && (
            <button className="btn btn-primary btn-sm" onClick={() => setReview(true)}>
              <Icon name="camera" size={15} /> 점검 모드
            </button>
          )}
          {allPhotos.length > 0 && <button className="btn btn-line btn-sm" onClick={() => setReel(true)}>영상 만들기</button>}
          {allPhotos.length > 0 && a.team && (who?.role === "admin" || String(who?.teamId ?? "") === a.team.id) && <button className="btn btn-line btn-sm" onClick={() => setDeck(true)}>발표 자료 만들기</button>}
          {canManage && (
            <>
              <button className="btn btn-line btn-sm" onClick={() => setEditOpen(true)}>수정</button>
              <button className="btn btn-line btn-sm" onClick={() => patch({ closed: !a.closed })}>{a.closed ? "다시 열기" : "마감하기"}</button>
              <button className="btn btn-danger btn-sm" onClick={remove}>삭제</button>
            </>
          )}
        </div>
      </div>
      {actionErr && <p className="err-msg">{actionErr}</p>}

      {/* 컨셉 + 레퍼런스 */}
      <section className="card asg-brief">
        <div className="detail-section-label" style={{ marginTop: 0 }}>컨셉 · 촬영 가이드</div>
        {a.concept ? <div className="asg-concept">{a.concept}</div> : <p className="muted-note" style={{ padding: 0 }}>설명이 없어요.</p>}
        {a.references.length > 0 && (
          <>
            <div className="detail-section-label">레퍼런스 {a.references.length}장</div>
            <div className="asg-ref-grid">
              {a.references.map((p, i) => (
                <button key={p.pathname} className="asg-ref" onClick={() => setLightbox({ photos: a.references, index: i })}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photoUrl(p.pathname, "thumb")} alt={p.caption || `레퍼런스 ${i + 1}`} loading="lazy" />
                  {p.caption && <span className="asg-ref-cap">{p.caption}</span>}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      {/* 내 제출 */}
      {canSubmit && !a.closed && invites.map((s) => (
        <InviteBanner key={s.id} assignmentId={a.id} s={s} hasOwn={!!mine} onDone={load} />
      ))}
      {/* 출사 계획 — 올리면 과 달력 출사 일정 + 장비 예약 */}
      {a.team && <ShootPlans assignmentId={a.id} teamId={a.team.id} closed={a.closed} meId={meId} onChanged={load} />}

      {canSubmit && (
        <MySubmission assignmentId={a.id} mine={mine} closed={a.closed} onSaved={load} meId={meId} teammates={data.teammates ?? []} refs={a.references} title={a.title} needPlan={data.hasPlan === false} />
      )}

      {/* 제출 현황 */}
      <div className="asg-subs-head">
        <h2>제출 <b>{submissions.length}</b>{pending.length > 0 && <span> · 미제출 {pending.length}</span>}</h2>
        {submissions.length > 0 && (
          <div className="seg" role="tablist" aria-label="보기 방식">
            <button className={view === "people" ? "on" : ""} onClick={() => setView("people")}>사람별</button>
            <button className={view === "wall" ? "on" : ""} onClick={() => setView("wall")}>사진 모아보기</button>
          </div>
        )}
      </div>
      {pending.length > 0 && (
        <p className="asg-pending">
          아직 안 냈어요: {pending.map((p) => p.name).join(", ")}
        </p>
      )}

      {submissions.length === 0 ? (
        <div className="card rsv2-empty">아직 제출한 사람이 없어요.</div>
      ) : view === "people" ? (
        <div className="asg-subs">
          {submissions.map((s) => (
            <SubmissionCard
              key={s.id} s={s} assignmentId={a.id} canManage={canManage} refs={a.references}
              onOpen={(i) => setLightbox({ photos: s.photos.map((p) => ({ ...p, who: s.user?.name })), index: i })}
              onOpenRef={(p) => {
                const refs = s.myRefs ?? [];
                setLightbox({ photos: refs.map((r) => ({ ...r, who: `${s.user?.name ?? "?"} · 참고한 레퍼런스` })), index: Math.max(0, refs.findIndex((r) => r.pathname === p.pathname)) });
              }}
              onChanged={load}
            />
          ))}
        </div>
      ) : (
        <>
          {allPhotos.some((p) => p.best) && (
            <button className={`chip chip-btn${bestOnly ? " sel" : ""}`} style={{ marginBottom: 10 }} onClick={() => setBestOnly((v) => !v)}>
              ★ 베스트 컷만 ({allPhotos.filter((p) => p.best).length})
            </button>
          )}
          <div className="asg-wall">
            {(bestOnly ? allPhotos.filter((p) => p.best) : allPhotos).map((p, i, arr) => (
              <button key={p.pathname} className="asg-wall-item" onClick={() => setLightbox({ photos: arr, index: i })}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photoUrl(p.pathname, "thumb")} alt={p.caption || p.who} loading="lazy" />
                <span className="asg-wall-who">{p.who}</span>
                {p.best && <span className="asg-best-badge">★ 베스트</span>}
              </button>
            ))}
          </div>
        </>
      )}

      {editOpen && a.team && (
        <AssignmentFormModal
          teams={[a.team]}
          initial={{ id: a.id, title: a.title, concept: a.concept, references: a.references, dueDate: a.dueDate, teamId: a.team.id }}
          onClose={() => setEditOpen(false)}
          onSaved={load}
        />
      )}
      {lightbox && <Lightbox photos={lightbox.photos} start={lightbox.index} onClose={() => setLightbox(null)} />}
      {reel && <ReelModal assignment={a} submissions={submissions} onClose={() => setReel(false)} />}
      {deck && <PhotoDeckModal assignment={a} submissions={submissions} onClose={() => setDeck(false)} />}
      {review && (
        <ReviewMode
          assignment={a} submissions={submissions} canManage={canManage}
          onClose={() => setReview(false)} onChanged={load}
        />
      )}
    </div>
  );
}

/* ── 내 제출 (작성·수정·취소) ── */
function MySubmission({ assignmentId, mine, closed, onSaved, meId, teammates, refs, title, needPlan }: {
  assignmentId: string; mine: Sub | null; closed: boolean; onSaved: () => void; meId: string; teammates: Mate[]; refs: Photo[]; title: string;
  needPlan?: boolean; // 출사 계획이 없으면 첫 제출을 막는다 (계획 → 출사 → 사진)
}) {
  const confirm = useConfirm();
  // 같이 하기 — 제출한 사람만 초대·변경. 수락한 사람은 사진·노트만 함께 고친다
  const isOwner = !mine || mine.user?.id === meId;
  const partnersOf = (m: Sub | null) => [...(m?.members ?? []).filter((p) => p.id !== m?.user?.id).map((p) => p.id), ...(m?.invited ?? []).map((p) => p.id)];
  const [partners, setPartners] = useState<string[]>(partnersOf(mine));
  const [withOthers, setWithOthers] = useState(partnersOf(mine).length > 0);
  const [editing, setEditing] = useState(!mine);
  const [photos, setPhotos] = useState<Photo[]>(mine?.photos ?? []);
  const [note, setNote] = useState(mine?.note ?? "");
  // 다른 레퍼런스를 보고 찍었을 때 — 체크하면 참고한 사진을 올린다
  const [useOwnRef, setUseOwnRef] = useState((mine?.myRefs ?? []).length > 0);
  const [myRefs, setMyRefs] = useState<Photo[]>(mine?.myRefs ?? []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // 다른 기기에서 저장했거나 피드백이 갱신되면 보기 모드 내용 동기화
  useEffect(() => {
    if (!editing) {
      setPhotos(mine?.photos ?? []); setNote(mine?.note ?? "");
      setMyRefs(mine?.myRefs ?? []); setUseOwnRef((mine?.myRefs ?? []).length > 0);
      setPartners(partnersOf(mine)); setWithOthers(partnersOf(mine).length > 0);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine, editing]);

  async function save() {
    setErr("");
    if (photos.length === 0) { setErr("사진을 1장 이상 올려주세요."); return; }
    if (useOwnRef && myRefs.length === 0) { setErr("참고한 레퍼런스 사진을 올리거나 체크를 풀어주세요."); return; }
    setBusy(true);
    const res = await fetch(`/api/assignments/${assignmentId}/submission`, {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ photos, note, myRefs: useOwnRef ? myRefs : [], ...(isOwner ? { partners: withOthers ? partners : [] } : {}) }),
    });
    const d = await res.json().catch(() => ({} as any));
    setBusy(false);
    if (!res.ok) { setErr(d.error ?? "제출에 실패했어요."); return; }
    setEditing(false);
    onSaved();
  }

  async function cancelSubmission() {
    const ok = await confirm({ title: "제출 취소", message: "제출한 사진과 설명이 모두 삭제돼요.", confirmText: "제출 취소", danger: true });
    if (!ok) return;
    const res = await fetch(`/api/assignments/${assignmentId}/submission`, { method: "DELETE" });
    if (res.ok) { setPhotos([]); setNote(""); setMyRefs([]); setUseOwnRef(false); setPartners([]); setWithOthers(false); setEditing(true); onSaved(); }
  }

  async function leave() {
    const ok = await confirm({ title: "같이 하기 빠지기", message: "이 과제에서 빠지면 내 몫은 미제출이 돼요. 사진은 그대로 남아요.", confirmText: "빠지기", danger: true });
    if (!ok || !mine) return;
    const res = await fetch(`/api/assignments/${assignmentId}/partner`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "leave", submissionId: mine.id }) });
    const d = await res.json().catch(() => ({} as any));
    if (!res.ok) { setErr(d.error ?? "처리하지 못했어요."); return; }
    onSaved();
  }

  // 보정하기 — 돌아온 사진은 바로 제출하지 않고, 전·후를 보고 저장하게 한다 (저장하면 보정 전 사진은 지워진다)
  const [retouch, setRetouch] = useState<{ start?: string; tips: Record<string, string[]> } | null>(null);
  const backRef = useRef<HTMLDivElement>(null);
  const activeRefs = editing ? (useOwnRef && myRefs.length ? myRefs : refs) : mine?.myRefs?.length ? mine.myRefs : refs;
  const changed = photos.filter((p) => p.from);
  function retouched(list: Retouched[]) {
    const to = new Map(list.map((x) => [x.id, x.pathname]));
    setPhotos((v) => v.map((p) => (to.has(p.pathname) ? { ...p, pathname: to.get(p.pathname)!, from: p.from ?? p.pathname } : p)));
    setRetouch(null); setErr(""); setEditing(true);
    setTimeout(() => backRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 150);
  }
  const revert = (p: Photo) => setPhotos((v) => v.map((x) => (x.pathname === p.pathname ? { ...x, pathname: p.from!, from: undefined } : x)));
  const saveLabel = busy ? "저장 중…" : mine ? "수정 저장" : "제출하기";

  const accepted = (mine?.members ?? []).filter((p) => p.id !== meId);
  const waiting = mine?.invited ?? [];
  const mates = teammates.filter((t) => t.id !== meId);

  if (closed && !mine) {
    return <div className="card asg-mine"><p className="muted-note" style={{ padding: 0 }}>마감된 과제예요. 제출하지 않았어요.</p></div>;
  }
  if (!mine && needPlan) {
    return (
      <section className="card asg-mine asg-locked">
        <div className="asg-mine-head"><h2>내 과제 제출</h2></div>
        <ol className="asg-steps">
          <li className="now"><b>① 출사 계획 올리기</b> — 위 &lsquo;출사 계획&rsquo;에서 날짜·장소·장비를 올려 주세요</li>
          <li><b>② 출사 다녀오기</b></li>
          <li><b>③ 사진 제출</b> — 계획을 올리면 여기서 제출할 수 있어요</li>
        </ol>
        <p className="muted-note" style={{ padding: 0 }}>같이 가는 사람으로 태그된 계획이 있으면 바로 제출할 수 있어요.</p>
      </section>
    );
  }

  return (
    <section className={`card asg-mine${mine && !editing ? " done" : ""}`}>
      <div className="asg-mine-head">
        <h2>{mine ? (editing ? "내 제출 수정" : accepted.length ? "✅ 같이 제출 완료" : "✅ 제출 완료") : "내 과제 제출"}</h2>
        {editing && (
          <label className="asg-ownref-check" title="과제 레퍼런스가 아닌 다른 사진을 보고 찍었다면 체크하고 그 사진을 올려주세요">
            <input type="checkbox" checked={useOwnRef} onChange={(e) => setUseOwnRef(e.target.checked)} />
            다른 레퍼런스 참고
          </label>
        )}
        {mine && !editing && !closed && (
          <div style={{ display: "flex", gap: 6 }}>
            <button className="btn btn-line btn-sm" onClick={() => setEditing(true)}>수정</button>
            {isOwner
              ? <button className="btn btn-ghost btn-sm" onClick={cancelSubmission}>제출 취소</button>
              : <button className="btn btn-ghost btn-sm" onClick={leave}>빠지기</button>}
          </div>
        )}
      </div>

      {retouch && <RetouchModal title={title} photos={photos} refs={activeRefs} start={retouch.start} tips={retouch.tips} onDone={retouched} onClose={() => setRetouch(null)} />}
      {editing ? (
        <>
          {changed.length > 0 && (
            <div className="rt-back" ref={backRef}>
              <b>보정한 사진 {changed.length}장이 들어왔어요</b>
              <p>아직 {mine ? "저장" : "제출"}되지 않았어요. 확인하고 <b>{mine ? "수정 저장" : "제출하기"}</b> 버튼을 눌러 주세요. {mine ? "저장" : "제출"}하면 보정 전 사진은 지워져요.</p>
              <ul>
                {changed.map((p) => (
                  <li key={p.pathname}>
                    <div className="rt-pair">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <figure><img src={photoUrl(p.from!, "thumb")} alt="보정 전" /><figcaption>전</figcaption></figure>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <figure><img src={photoUrl(p.pathname, "thumb")} alt="보정 후" /><figcaption>후</figcaption></figure>
                    </div>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => revert(p)}>보정 전으로</button>
                  </li>
                ))}
              </ul>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>{saveLabel}</button>
            </div>
          )}
          {useOwnRef && (
            <div className="asg-ownref">
              <div className="asg-ownref-label">📌 참고한 레퍼런스 <em>과제 레퍼런스 대신 보고 찍은 사진</em></div>
              <PhotoUploader value={myRefs} onChange={setMyRefs} captionPlaceholder="어디서 본 사진인지 (선택)" />
            </div>
          )}
          {useOwnRef && <div className="asg-ownref-label" style={{ marginTop: 14 }}>📸 내가 찍은 사진</div>}
          <PhotoUploader value={photos} onChange={setPhotos} captionPlaceholder="이 컷의 의도·설정 (선택)" readInfo />
          <PhotoCheck photos={photos} refs={activeRefs} onRetouch={closed ? undefined : (start, tips) => setRetouch({ start, tips })} />
          {isOwner && mates.length > 0 && (
            <div className="asg-mates">
              <label className="asg-ownref-check">
                <input type="checkbox" checked={withOthers} onChange={(e) => setWithOthers(e.target.checked)} />
                🤝 다른 과원과 같이 했어요
              </label>
              {withOthers && (
                <>
                  <div className="tf-chips">
                    {mates.map((m) => {
                      const on = partners.includes(m.id);
                      const isAcc = accepted.some((p) => p.id === m.id);
                      const blocked = m.done && !on; // 이미 따로 낸 사람
                      return (
                        <button key={m.id} type="button" disabled={blocked} title={blocked ? "이미 과제를 냈어요" : undefined}
                          className={`chip chip-btn${on ? " sel" : ""}`}
                          onClick={() => setPartners((p) => (on ? p.filter((x) => x !== m.id) : [...p, m.id]))}>
                          {m.name}{on && (isAcc ? " ✓" : mine ? " · 대기" : "")}{blocked && " (제출함)"}
                        </button>
                      );
                    })}
                  </div>
                  <p className="asg-mates-hint">고른 사람에게 알림이 가고, 상대가 수락하면 같이 낸 걸로 돼요.</p>
                </>
              )}
            </div>
          )}
          <div className="field" style={{ marginTop: 12 }}>
            <label>촬영 노트</label>
            <textarea
              value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} rows={3}
              placeholder="어떻게 찍었는지, 어려웠던 점, 레퍼런스와 다르게 시도한 점 등"
            />
          </div>
          {err && <p className="err-msg">{err}</p>}
          <div className="modal-actions" style={{ marginTop: 10 }}>
            {mine && <button type="button" className="btn btn-ghost" onClick={() => { setEditing(false); setErr(""); }}>취소</button>}
            <button className="btn btn-primary" disabled={busy} onClick={save}>{saveLabel}</button>
          </div>
        </>
      ) : mine && (
        <>
          <p className="asg-mine-sum">사진 {mine.photos.length}장{(mine.myRefs ?? []).length > 0 && ` · 참고 레퍼런스 ${mine.myRefs!.length}장`} · {relTime(mine.updatedAt)} 저장</p>
          {(accepted.length > 0 || waiting.length > 0) && (
            <p className="asg-mates-sum">
              🤝 {accepted.length > 0 && <>같이 한 사람: <b>{accepted.map((p) => p.name).join(", ")}</b></>}
              {waiting.length > 0 && <span>{accepted.length > 0 && " · "}수락 대기: {waiting.map((p) => p.name).join(", ")}</span>}
            </p>
          )}
          {err && <p className="err-msg">{err}</p>}
          {mine.feedback && (
            <div className="asg-feedback"><b>💬 {mine.feedbackBy ?? "과장"}</b> {mine.feedback}</div>
          )}
          <PhotoCheck photos={mine.photos} refs={activeRefs} onRetouch={closed ? undefined : (start, tips) => setRetouch({ start, tips })} />
        </>
      )}
    </section>
  );
}

/* ── 같이 하기 초대 받음 ── */
function InviteBanner({ assignmentId, s, hasOwn, onDone }: { assignmentId: string; s: Sub; hasOwn: boolean; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function act(action: "accept" | "decline") {
    setBusy(true); setErr("");
    const res = await fetch(`/api/assignments/${assignmentId}/partner`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, submissionId: s.id }) });
    const d = await res.json().catch(() => ({} as any));
    setBusy(false);
    if (!res.ok) { setErr(d.error ?? "처리하지 못했어요."); return; }
    onDone();
  }
  const owner = s.members?.[0]?.name ?? s.user?.name ?? "";
  return (
    <section className="card asg-invite">
      <div>
        <b>🤝 {owner} 님이 이 과제를 같이 하자고 해요</b>
        <p>사진 {s.photos.length}장{s.note ? ` · ${s.note.slice(0, 40)}${s.note.length > 40 ? "…" : ""}` : ""}. 수락하면 같이 낸 걸로 되고, 사진도 함께 고칠 수 있어요.</p>
        {hasOwn && <p className="asg-invite-warn">이미 따로 낸 제출이 있어요. 수락하려면 내 제출을 먼저 취소해주세요.</p>}
        {err && <p className="err-msg">{err}</p>}
      </div>
      <div className="asg-invite-actions">
        <button className="btn btn-primary btn-sm" disabled={busy || hasOwn} onClick={() => act("accept")}>수락</button>
        <button className="btn btn-line btn-sm" disabled={busy} onClick={() => act("decline")}>거절</button>
      </div>
    </section>
  );
}

/* ── 제출물 카드 (사람별 보기) ── */
function SubmissionCard({ s, assignmentId, canManage, refs, onOpen, onOpenRef, onChanged }: {
  s: Sub; assignmentId: string; canManage: boolean; refs: Photo[]; onOpen: (i: number) => void; onOpenRef: (p: Photo) => void; onChanged: () => void;
}) {
  return (
    <div className="card asg-sub">
      <div className="asg-sub-head">
        <span className="avatar" aria-hidden>{s.user?.name?.slice(0, 1) ?? "?"}</span>
        <b>{s.user?.name ?? "?"}</b>
        <span className="asg-sub-meta">{(s.members?.length ?? 1) > 1 && "🤝 "}사진 {s.photos.length}장 · {relTime(s.updatedAt)}{(s.invited?.length ?? 0) > 0 && ` · 수락 대기 ${s.invited!.map((p) => p.name).join(", ")}`}</span>
      </div>
      {s.note && <p className="asg-sub-note">{s.note}</p>}
      {(s.myRefs ?? []).length > 0 && (
        <div className="asg-sub-refs">
          <span className="asg-sub-refs-label">📌 참고한 레퍼런스</span>
          {s.myRefs!.map((p) => (
            <button key={p.pathname} className="asg-sub-ref" onClick={() => onOpenRef(p)} title={p.caption || "참고한 레퍼런스"}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(p.pathname, "thumb")} alt={p.caption || "참고한 레퍼런스"} loading="lazy" />
            </button>
          ))}
        </div>
      )}
      <div className="asg-sub-grid">
        {s.photos.map((p, i) => (
          <div className="asg-sub-photo-wrap" key={p.pathname}>
            <button className="asg-sub-photo" onClick={() => onOpen(i)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(p.pathname, "thumb")} alt={p.caption || `사진 ${i + 1}`} loading="lazy" />
              {p.caption && <span className="asg-ref-cap">{p.caption}</span>}
            </button>
            {canManage ? (
              <button
                className={`asg-star${p.best ? " on" : ""}`}
                aria-label={p.best ? "베스트 컷 해제" : "베스트 컷 선정"}
                title={p.best ? "베스트 컷 해제" : "베스트 컷으로 선정"}
                onClick={async () => { if (await toggleBest(assignmentId, p.pathname, !p.best)) onChanged(); }}
              >★</button>
            ) : p.best && <span className="asg-best-badge">★ 베스트</span>}
          </div>
        ))}
      </div>
      <FeedbackBox s={s} assignmentId={assignmentId} canManage={canManage} refs={refs} onChanged={onChanged} />
    </div>
  );
}

function FeedbackBox({ s, assignmentId, canManage, refs, onChanged, dark }: {
  s: Sub; assignmentId: string; canManage: boolean; refs: Photo[]; onChanged: () => void; dark?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(s.feedback);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (!editing) setText(s.feedback); }, [s.feedback, editing]);

  // 자동 피드백으로 초안 — 이미 쓴 글은 지우지 않고 아래에 붙인다. 저장은 과장이 읽고 나서 직접
  const [drafting, setDrafting] = useState(false);
  const [draftErr, setDraftErr] = useState("");
  async function draft() {
    setDrafting(true); setDraftErr("");
    try {
      const d = await feedbackDraft(s.photos, s.myRefs?.length ? s.myRefs : refs);
      if (d) setText((t) => (t.trim() ? `${t.trimEnd()}\n\n${d}` : d).slice(0, 2000));
      else setDraftErr("초안에 쓸 내용을 찾지 못했어요. 직접 적어주세요.");
    } finally { setDrafting(false); }
  }

  async function save() {
    setBusy(true);
    const res = await fetch(`/api/assignments/${assignmentId}/feedback`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: s.user?.id, feedback: text }),
    });
    setBusy(false);
    if (res.ok) { setEditing(false); onChanged(); }
  }

  if (editing) {
    return (
      <div className={`asg-fb-edit${dark ? " dark" : ""}`}>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={text.length > 80 ? 8 : 3} maxLength={2000} placeholder="잘된 점, 다음에 시도해볼 점" autoFocus />
        {draftErr && <p className="err-msg">{draftErr}</p>}
        <div style={{ display: "flex", gap: 6, justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button className="btn btn-line btn-sm" style={{ marginRight: "auto" }} disabled={drafting} onClick={draft}>{drafting ? "사진 보는 중…" : "자동 피드백으로 초안"}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>취소</button>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? "저장 중…" : "피드백 저장"}</button>
        </div>
      </div>
    );
  }
  if (s.feedback) {
    return (
      <div className={`asg-feedback${dark ? " dark" : ""}`}>
        <b>💬 {s.feedbackBy ?? "과장"}</b> {s.feedback}
        {canManage && <button className="asg-fb-btn" onClick={() => setEditing(true)}>수정</button>}
      </div>
    );
  }
  return canManage ? (
    <button className={`asg-fb-add${dark ? " dark" : ""}`} onClick={() => setEditing(true)}>💬 피드백 남기기</button>
  ) : null;
}

/* ── 라이트박스 (사진 크게 보기, ←→ 이동) ── */
function Lightbox({ photos, start, onClose }: { photos: (Photo & { who?: string })[]; start: number; onClose: () => void }) {
  const [i, setI] = useState(start);
  const go = useCallback((d: number) => setI((x) => (x + d + photos.length) % photos.length), [photos.length]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, onClose]);
  const p = photos[i];
  if (!p) return null;

  return createPortal(
    <div className="lb" onClick={onClose}>
      <button className="lb-close" aria-label="닫기" onClick={onClose}>✕</button>
      {photos.length > 1 && <button className="lb-nav lb-prev" aria-label="이전" onClick={(e) => { e.stopPropagation(); go(-1); }}><Icon name="chevronL" size={26} /></button>}
      <figure className="lb-fig" onClick={(e) => e.stopPropagation()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photoUrl(p.pathname)} alt={p.caption || ""} />
        <figcaption>
          {p.who && <b>{p.who}</b>} {p.caption}
          <span className="lb-count">{i + 1} / {photos.length}</span>
        </figcaption>
      </figure>
      {photos.length > 1 && <button className="lb-nav lb-next" aria-label="다음" onClick={(e) => { e.stopPropagation(); go(1); }}><Icon name="chevronR" size={26} /></button>}
    </div>,
    document.body
  );
}

/* ── 점검 모드 — 모일 때 화면 공유용 전체화면 슬라이드
   순서: 레퍼런스 → 제출자별 사진. ←→ 사진 이동(사람 경계 넘어감), 하단에서 사람 바로가기, R로 레퍼런스 비교 */
function ReviewMode({ assignment: a, submissions, canManage, onClose, onChanged }: {
  assignment: Assignment; submissions: Sub[]; canManage: boolean; onClose: () => void; onChanged: () => void;
}) {
  // 슬라이드 평탄화: 레퍼런스(있으면) + 제출자별 사진
  const slides = useMemo(() => {
    const out: { kind: "ref" | "sub"; subIdx: number; photo: Photo; photoIdx: number }[] = [];
    a.references.forEach((p, i) => out.push({ kind: "ref", subIdx: -1, photo: p, photoIdx: i }));
    submissions.forEach((s, si) => s.photos.forEach((p, pi) => out.push({ kind: "sub", subIdx: si, photo: p, photoIdx: pi })));
    return out;
  }, [a.references, submissions]);
  const [i, setI] = useState(0);
  const [showRef, setShowRef] = useState(false);
  const cur = slides[Math.min(i, slides.length - 1)];
  const sub = cur?.kind === "sub" ? submissions[cur.subIdx] : null;

  const go = useCallback((d: number) => setI((x) => Math.max(0, Math.min(slides.length - 1, x + d))), [slides.length]);
  const jumpTo = (subIdx: number) => {
    const k = slides.findIndex((s) => (subIdx < 0 ? s.kind === "ref" : s.kind === "sub" && s.subIdx === subIdx));
    if (k >= 0) setI(k);
  };

  useEffect(() => {
    document.documentElement.requestFullscreen?.().catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" || e.key === " ") { e.preventDefault(); go(1); }
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key.toLowerCase() === "r") setShowRef((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    };
  }, [go, onClose]);

  if (!cur) return null;
  const sectionTotal = cur.kind === "ref" ? a.references.length : sub?.photos.length ?? 0;
  // 비교할 레퍼런스 — 제출자가 따로 참고한 사진이 있으면 그것, 없으면 과제 레퍼런스
  const ownRefs = sub?.myRefs ?? [];
  const compareRefs = ownRefs.length > 0 ? ownRefs : a.references;

  return createPortal(
    <div className="rv">
      <div className="rv-top">
        <span className="rv-title">{a.title}</span>
        <span className="rv-who">
          {cur.kind === "ref" ? "📌 레퍼런스" : <>📸 <b>{sub?.user?.name}</b></>}
          <span className="rv-count">{cur.photoIdx + 1} / {sectionTotal}</span>
        </span>
        <div className="rv-top-actions">
          {compareRefs.length > 0 && cur.kind === "sub" && (
            <button className={`rv-btn${showRef ? " on" : ""}`} onClick={() => setShowRef((v) => !v)}>
              {ownRefs.length > 0 ? "참고한 레퍼런스 비교 (R)" : "레퍼런스 비교 (R)"}
            </button>
          )}
          <button className="rv-btn" onClick={onClose}>닫기 (Esc)</button>
        </div>
      </div>

      <div className="rv-body">
        <div className="rv-stage">
          {showRef && cur.kind === "sub" && (
            <div className="rv-refs">
              {compareRefs.map((p) => (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={p.pathname} src={photoUrl(p.pathname, "thumb")} alt="레퍼런스" />
              ))}
            </div>
          )}
          <button className="rv-nav rv-prev" aria-label="이전" disabled={i === 0} onClick={() => go(-1)}><Icon name="chevronL" size={30} /></button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="rv-img" src={photoUrl(cur.photo.pathname)} alt={cur.photo.caption || ""} />
          <button className="rv-nav rv-next" aria-label="다음" disabled={i === slides.length - 1} onClick={() => go(1)}><Icon name="chevronR" size={30} /></button>
        </div>

        <aside className="rv-side">
          {cur.kind === "ref" ? (
            <>
              <div className="rv-label">컨셉</div>
              <p className="rv-text">{a.concept || "설명 없음"}</p>
            </>
          ) : sub && (
            <>
              {ownRefs.length > 0 && <p className="rv-text">📌 과제 레퍼런스 대신 <b>다른 사진 {ownRefs.length}장</b>을 참고했어요 (R로 비교)</p>}
              {sub.note && (<><div className="rv-label">촬영 노트</div><p className="rv-text">{sub.note}</p></>)}
              <div className="rv-label">피드백</div>
              <FeedbackBox s={sub} assignmentId={a.id} canManage={canManage} refs={a.references} onChanged={onChanged} dark />
            </>
          )}
          {cur.photo.caption && (<><div className="rv-label">이 사진</div><p className="rv-text">{cur.photo.caption}</p></>)}
          {cur.kind === "sub" && (canManage ? (
            <button
              className={`rv-btn${cur.photo.best ? " on" : ""}`} style={{ width: "100%", marginTop: 4 }}
              onClick={async () => { if (await toggleBest(a.id, cur.photo.pathname, !cur.photo.best)) onChanged(); }}
            >★ {cur.photo.best ? "베스트 컷 (해제하려면 클릭)" : "이 사진을 베스트 컷으로"}</button>
          ) : cur.photo.best && <p className="rv-text">★ 베스트 컷</p>)}
        </aside>
      </div>

      {/* 사람 바로가기 */}
      <div className="rv-people">
        {a.references.length > 0 && (
          <button className={`rv-chip${cur.kind === "ref" ? " on" : ""}`} onClick={() => jumpTo(-1)}>📌 레퍼런스</button>
        )}
        {submissions.map((s, si) => (
          <button key={s.id} className={`rv-chip${cur.kind === "sub" && cur.subIdx === si ? " on" : ""}`} onClick={() => jumpTo(si)}>
            {s.user?.name ?? "?"} <span>{s.photos.length}</span>
          </button>
        ))}
      </div>
    </div>,
    document.body
  );
}
