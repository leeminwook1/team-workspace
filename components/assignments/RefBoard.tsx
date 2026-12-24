"use client";
import "./refs.css";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { LoadError } from "@/components/LoadError";
import { useConfirm } from "@/components/ConfirmProvider";
import { ModalClose } from "@/components/ModalClose";
import { photoUrl } from "@/lib/imageResize";
import { MOODS, moodGap, type MoodId } from "@/lib/moods";
import type { Measure } from "@/lib/photoCheck";
import { saveFile, saveFiles } from "@/lib/saveFile";
import RetouchModal from "./RetouchModal";
import { useMeasured } from "./useMeasured";

// 레퍼런스 모음 — 과제마다 올린 레퍼런스를 분위기별로 찾아보고, 그 느낌으로 내 사진(행사 사진 등)을 맞춘다.
type Ref = { pathname: string; caption: string; by: string; assignmentId: string; title: string; team: { id: string; name: string; color: string } | null; m: Measure | null; moods: MoodId[] };
const nameOf = (id: MoodId) => MOODS.find((x) => x.id === id)!.name;

export default function RefBoard() {
  const { data, err, busy, load } = useMeasured<{ refs: Ref[]; left: number }>("/api/assignments/refs");
  const [mood, setMood] = useState<MoodId | "">("");
  const [team, setTeam] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Ref | null>(null);
  const all = useMemo(() => data?.refs ?? [], [data]);
  const teams = useMemo(() => Array.from(new Map(all.filter((r) => r.team).map((r) => [r.team!.id, r.team!])).values()), [all]);
  const word = q.trim().toLowerCase();
  const base = all.filter((r) => (!team || r.team?.id === team) && (!word || `${r.title} ${r.caption} ${r.by}`.toLowerCase().includes(word)));
  const shown = mood ? base.filter((r) => r.moods.includes(mood)) : base;

  return (
    <div className="asg rf">
      <Link href="/assignments" className="ev-back"><Icon name="chevronL" size={14} /> 과제</Link>
      <div className="page-head">
        <div>
          <h1 className="page-title">레퍼런스 모음</h1>
          <p className="page-sub">마음에 드는 느낌을 고르면 내 사진을 그 색감으로 맞출 수 있어요.</p>
        </div>
      </div>
      {err ? <LoadError onRetry={load} /> : !data ? <p className="muted-note">불러오는 중…</p> : !all.length ? (
        <p className="muted-note">아직 레퍼런스가 없어요. 과제를 낼 때 올린 레퍼런스 사진이 여기에 모여요.</p>
      ) : (
        <>
          <div className="rf-find">
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="과제 이름·설명으로 찾기" aria-label="레퍼런스 찾기" />
            {teams.length > 1 && (
              <select value={team} onChange={(e) => setTeam(e.target.value)} aria-label="과">
                <option value="">모든 과</option>
                {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            )}
          </div>
          <div className="rf-moods" role="group" aria-label="분위기">
            <button className={`chip chip-btn${!mood ? " sel" : ""}`} aria-pressed={!mood} onClick={() => setMood("")}>전체 {base.length}</button>
            {MOODS.map((x) => {
              const n = base.filter((r) => r.moods.includes(x.id)).length;
              return n || mood === x.id ? <button key={x.id} className={`chip chip-btn${mood === x.id ? " sel" : ""}`} aria-pressed={mood === x.id} onClick={() => setMood(mood === x.id ? "" : x.id)}>{x.name} {n}</button> : null;
            })}
          </div>
          {busy && data.left > 0 && <p className="rf-wait" role="status">새 사진의 분위기를 살펴보는 중이에요. {data.left}장 남았어요.</p>}
          {!shown.length ? <p className="muted-note">맞는 레퍼런스가 없어요. 다른 분위기를 골라 보세요.</p> : (
            <div className="asg-wall">
              {shown.map((r) => (
                <button key={r.pathname} className="asg-wall-item" onClick={() => setOpen(r)}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photoUrl(r.pathname, "thumb")} alt={r.caption || r.title} loading="lazy" style={r.m ? { aspectRatio: `${r.m.w} / ${r.m.h}` } : undefined} />
                  <span className="asg-wall-who">{r.title}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {open && <RefModal key={open.pathname} one={open} all={all} onPick={setOpen} onClose={() => setOpen(null)} />}
    </div>
  );
}

const EDITOR_MAX = 12; // 사진 편집기가 한 번에 받는 장수
type Mine = { pathname: string; caption: string; blob: Blob; name: string };
type Out = { name: string; blob: Blob; url: string };

/** 카메라 원본은 커서(20MB 넘기도 함) 줄여서 넘긴다. 결과가 곧 완성본이라 되도록 크게 — PC 4096px, 휴대폰은 메모리 때문에 3072px */
async function ready(file: File, edge: number): Promise<Blob> {
  const b = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    const k = Math.min(1, edge / Math.max(b.width, b.height)), c = document.createElement("canvas");
    c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
    const x = c.getContext("2d")!; x.imageSmoothingQuality = "high"; x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(b, 0, 0, c.width, c.height);
    const out = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.95));
    c.width = 0;
    if (!out) throw new Error();
    return out;
  } finally { b.close(); }
}

function RefModal({ one: r, all, onPick, onClose }: { one: Ref; all: Ref[]; onPick: (r: Ref) => void; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [mine, setMine] = useState<Mine[] | null>(null);
  const [out, setOut] = useState<Out[]>([]);
  const confirm = useConfirm();
  const [saved, setSaved] = useState(false);
  const [turn, setTurn] = useState(0); // 닫기를 취소하면 뒤로 가기를 다시 등록
  async function close() {
    if (out.length && !saved && !(await confirm({ title: "저장하지 않고 닫기", message: `보정한 사진 ${out.length}장을 아직 저장하지 않았어요. 닫으면 사라져요.`, confirmText: "그냥 닫기", danger: true }))) { setTurn((n) => n + 1); return; }
    onClose();
  }
  const edge = useMemo(() => (window.matchMedia("(pointer: coarse)").matches ? 3072 : 4096), []);
  const live = useRef<Out[]>([]); live.current = out;
  useEffect(() => () => live.current.forEach((x) => URL.revokeObjectURL(x.url)), []);
  const near = useMemo(() => (r.m ? all.filter((x) => x.m && x.pathname !== r.pathname).map((x) => ({ x, d: moodGap(r.m!, x.m!) })).filter((x) => x.d < 0.35).sort((a, b) => a.d - b.d).slice(0, 6).map((x) => x.x) : []), [r, all]);

  async function pick(files: File[]) {
    setErr("");
    const list = files.slice(0, EDITOR_MAX), ok: Mine[] = [], bad: string[] = [];
    for (const [i, f] of Array.from(list.entries())) {
      setBusy(`사진 준비 중 ${i + 1}/${list.length}`);
      try { ok.push({ pathname: `mine-${i}`, caption: "", blob: await ready(f, edge), name: f.name }); } catch { bad.push(f.name); }
    }
    setBusy("");
    const note = [files.length > EDITOR_MAX ? `한 번에 ${EDITOR_MAX}장까지라 앞의 ${EDITOR_MAX}장만 열었어요.` : "", bad.length ? `${bad.join(", ")} 은(는) 열 수 없었어요. JPG나 PNG로 넣어 주세요.` : ""].filter(Boolean).join(" ");
    if (note) setErr(note);
    if (ok.length) setMine(ok);
  }
  function back(list: { id: string; file: Blob }[]) {
    const got = list.flatMap((x) => { const p = mine?.find((m) => m.pathname === x.id); return p ? [{ name: `${p.name.replace(/\.[^.]+$/, "")} 보정.jpg`, blob: x.file, url: URL.createObjectURL(x.file) }] : []; });
    out.forEach((x) => URL.revokeObjectURL(x.url));
    setOut(got); setSaved(false); setMine(null);
  }
  const save = (p: Promise<boolean>) => p.then((ok) => { if (ok) setSaved(true); }).catch(() => setErr("저장하지 못했어요. 사진을 길게 눌러 저장해 주세요."));

  return (
    <div className="modal-overlay">
      <div className="modal modal-lg rf-one" onClick={(e) => e.stopPropagation()}>
        <ModalClose key={turn} onClose={close} />
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; if (l.length) void pick(l); }} />
        {out.length > 0 ? (
          <>
            <h2>보정한 사진 {out.length}장</h2>
            <p className="rf-hint">서버에 남지 않아요. 창을 닫기 전에 꼭 저장해 주세요.</p>
            <div className={`rf-out${out.length === 1 ? " one" : ""}`}>
              {out.map((x) => (
                <button key={x.url} onClick={() => save(saveFile(x.blob, x.name))} aria-label={`${x.name} 저장`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={x.url} alt="" />
                  <span>이 사진 저장</span>
                </button>
              ))}
            </div>
            {err && <p className="err-msg" role="alert">{err}</p>}
            <div className="modal-actions">
              <button className="btn btn-line" onClick={() => input.current?.click()} disabled={!!busy}>{busy || "다른 사진 맞추기"}</button>
              <button className="btn btn-primary" onClick={() => save(saveFiles(out))}>{out.length > 1 ? `${out.length}장 모두 저장` : "저장하기"}</button>
            </div>
          </>
        ) : (
          <>
            <h2>레퍼런스</h2>
            <div className="rf-pic">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photoUrl(r.pathname)} alt={r.caption || r.title} />
            </div>
            {r.moods.length > 0 && <div className="rf-tags">{r.moods.map((x) => <span key={x} className="chip">{nameOf(x)}</span>)}</div>}
            {r.caption && <p className="rf-cap">{r.caption}</p>}
            <p className="rf-from"><Link href={`/assignments/${r.assignmentId}`}>{r.title}</Link>{r.by ? ` · ${r.by} 님이 참고한 사진` : ""}</p>
            <div className="rf-go">
              <button className="btn btn-primary" disabled={!!busy} onClick={() => input.current?.click()}>{busy || "이 느낌으로 내 사진 맞추기"}</button>
              <p className="rf-hint">행사 사진도 돼요. {EDITOR_MAX}장까지 고르면 사진 편집기가 열리고, <b>레퍼런스 느낌으로</b>를 누르면 색감을 맞춰줘요. 내 사진은 서버에 올리지 않아요.</p>
              {err && <p className="err-msg" role="alert">{err}</p>}
            </div>
            {near.length > 0 && (
              <section className="rf-near">
                <h3>느낌이 비슷한 레퍼런스</h3>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <div>{near.map((x) => <button key={x.pathname} onClick={() => onPick(x)} aria-label={`${x.title} 레퍼런스 보기`}><img src={photoUrl(x.pathname, "thumb")} alt="" loading="lazy" /></button>)}</div>
              </section>
            )}
          </>
        )}
      </div>
      {mine && <RetouchModal title={r.title} photos={mine} refs={[{ pathname: r.pathname, caption: r.caption }]} tips={{}} place="허브" edge={edge} onFiles={back} onClose={() => setMine(null)} />}
    </div>
  );
}
