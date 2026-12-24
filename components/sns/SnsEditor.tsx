"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useConfirm } from "@/components/ConfirmProvider";
import { Icon } from "@/components/icons";
import { useAutoRefresh } from "@/components/useAutoRefresh";
import { photoUrl, PHOTO_EDGE, resizeImage } from "@/lib/imageResize";
import { saveFile, saveFiles } from "@/lib/saveFile";
import { drawShot, fitsAll, getBitmap, loadLogo, newCanvas, photoRect, toJpg, type Logo } from "@/lib/snsDraw";
import { captionIdea, dayName, isDay, KEEP_IDLE, kstDay, MAX_CAPTION, MAX_SHOTS, snsPhoto, type Brand, type Idea, type Look, type Person, type Shot, type SnsDetail } from "@/lib/snsShared";
import { zip } from "@/lib/zip";
import LookFields, { Chips } from "./LookFields";
import PhotoPicker from "./PhotoPicker";
import "./sns.css";

type Edit = { title: string; look: Look; photos: Shot[]; caption: string };
const editOf = (p: SnsDetail): Edit => ({ title: p.title, look: p.look, photos: p.photos, caption: p.caption });
const md = (iso: string) => dayName(kstDay(iso));
const BADGE = { draft: "만드는 중", ready: "올릴 준비 됨", posted: "올림" };

export default function SnsEditor({ id, from }: { id: string; from: string }) {
  const [post, setPost] = useState<SnsDetail | null>(null), [brand, setBrand] = useState<Brand | null>(null), [edit, setEdit] = useState<Edit | null>(null);
  const [logo, setLogo] = useState<Logo | null>(null), [sel, setSel] = useState(0), [adjust, setAdjust] = useState(false), [ratio, setRatio] = useState(1);
  const [fail, setFail] = useState(""), [err, setErr] = useState(""), [note, setNote] = useState(""), [say, setSay] = useState(""), [state, setState] = useState<"" | "saving" | "stale" | "error">("");
  const [ideas, setIdeas] = useState<Idea[]>([]), [picker, setPicker] = useState(false), [made, setMade] = useState<{ blob: Blob; name: string; url: string }[]>([]), [phone, setPhone] = useState(false), [url, setUrl] = useState(""), [agree, setAgree] = useState<boolean | null>(null), [sent, setSent] = useState<number[]>([]);
  const [people, setPeople] = useState<Person[]>([]), [on, setOn] = useState(""), [planIn, setPlanIn] = useState<string | null>(null);
  const now = useRef<{ post: SnsDetail | null; edit: Edit | null; dirty: boolean; run: Promise<boolean> | null; timer: number; busy: boolean }>({ post: null, edit: null, dirty: false, run: null, timer: 0, busy: false }).current;
  const host = useRef<HTMLDivElement>(null), mini = useRef<HTMLDivElement>(null), file = useRef<HTMLInputElement>(null), bmp = useRef<{ path: string; b: ImageBitmap } | null>(null), drag = useRef<{ x: number; y: number } | null>(null), turn = useRef(0), nth = useRef(0), began = useRef(false);
  const confirm = useConfirm(), router = useRouter();

  const take = useCallback((p: SnsDetail, all: boolean) => { now.post = p; setPost(p); if (all) { now.edit = editOf(p); setEdit(now.edit); setState(""); } }, [now]);
  const load = useCallback(async (force = false) => {
    try {
      const r = await fetch(`/api/sns/${id}`, { cache: "no-store" }), d = await r.json();
      if (!r.ok) { setFail(d.error); return; }
      setBrand((b) => (b && JSON.stringify(b) === JSON.stringify(d.brand) ? b : d.brand));
      if (force || !now.post || (!now.dirty && !now.run && !now.busy && d.post.rev !== now.post.rev)) { now.dirty = false; take(d.post, true); }
      else if (!now.run && !now.busy && d.post.rev === now.post.rev && JSON.stringify(d.post) !== JSON.stringify(now.post)) take(d.post, false); // 올릴 날처럼 내용 밖의 것만 바뀜
      setPeople(d.people ?? []);
      setFail("");
    } catch { if (!now.post) setFail("불러오지 못했어요. 인터넷 연결을 확인해 주세요."); }
  }, [id, now, take]);
  useEffect(() => { load(); setPhone(window.matchMedia("(pointer: coarse)").matches); }, [load]);
  useAutoRefresh(load, ["sns"]);

  useEffect(() => { if (!note) return; const t = window.setTimeout(() => setNote(""), 6000); return () => window.clearTimeout(t); }, [note]);

  // ── 저장 — 고치면 잠시 뒤 저절로. 하나가 끝난 뒤 다음 것을 보낸다
  const save = useCallback((quick = false): Promise<boolean> => {
    window.clearTimeout(now.timer);
    if (now.run) return now.run.then((ok) => (ok && now.dirty ? save(quick) : ok));
    if (!now.dirty || !now.edit || !now.post) return Promise.resolve(true);
    const e = now.edit; now.dirty = false; setState("saving");
    now.run = (async () => {
      try {
        let cover: string | undefined;
        if (!quick && e.photos[0]) cover = await coverOf(e).catch(() => undefined);
        const r = await fetch(`/api/sns/${id}`, { method: "PUT", keepalive: quick, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...e, cover, rev: now.post!.rev }) }), d = await r.json();
        if (r.ok) { take(d.post, false); setState(""); setErr(""); return true; }
        now.dirty = r.status !== 409; setErr(d.error); setState(r.status === 409 ? "stale" : "error"); return false;
      } catch { now.dirty = true; setState("error"); setErr("저장하지 못했어요. 인터넷 연결을 확인해 주세요."); return false; } finally { now.run = null; }
    })();
    return now.run;
    async function coverOf(x: Edit) {
      const l = await loadLogo(brand?.logo ?? "", brand?.teamName ?? ""), b = await createImageBitmap(await (await fetch(snsPhoto(x.photos[0].pathname, true))).blob());
      try { return (await drawShot({ look: x.look, shot: x.photos[0], bitmap: b, logo: l, title: x.title, no: 0, width: 270 })).toDataURL("image/jpeg", 0.8); } finally { b.close(); }
    }
  }, [id, now, take, brand]);
  const change = useCallback((f: (e: Edit) => Edit) => {
    if (!now.edit || now.post?.status !== "draft") return;
    now.edit = f(now.edit); now.dirty = true; setEdit(now.edit);
    window.clearTimeout(now.timer); now.timer = window.setTimeout(() => save(), 900);
  }, [now, save]);
  const saveRef = useRef(save); saveRef.current = save;
  useEffect(() => { const off = () => { if (document.hidden) saveRef.current(true); }; document.addEventListener("visibilitychange", off); return () => { document.removeEventListener("visibilitychange", off); saveRef.current(true); bmp.current?.b.close(); bmp.current = null; }; }, []);

  // ── 사진 넣기
  const add = useCallback(async (list: { name: string; src: string; get: () => Promise<Blob> }[]) => {
    const room = MAX_SHOTS - (now.edit?.photos.length ?? 0), go = list.slice(0, room), bad: string[] = [];
    setErr(list.length > room ? `사진은 ${MAX_SHOTS}장까지 넣을 수 있어요.` : ""); now.busy = true;
    for (let i = 0; i < go.length; i++) {
      setSay(`사진 넣는 중 ${i + 1}/${go.length}`);
      try {
        const r = await fetch(`/api/sns/${id}/photo`, { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: await go[i].get() }), d = await r.json();
        if (!r.ok) throw new Error(d.error);
        change((e) => ({ ...e, photos: [...e.photos, { pathname: d.pathname, src: go[i].src, mode: "auto", x: 0.5, y: 0.5, zoom: 1 }] }));
      } catch (e) { bad.push((e as Error).message || go[i].name); }
    }
    now.busy = false; setSay("");
    if (bad.length) setErr(`${bad.length}장을 넣지 못했어요. ${bad[0]}`);
  }, [id, now, change]);
  const fromAsg = useCallback((paths: string[]) => add(paths.map((p) => ({ name: "과제 사진", src: p, get: async () => {
    const r = await fetch(photoUrl(p)); if (!r.ok) throw new Error("과제 사진을 불러오지 못했어요.");
    const b = await r.blob(); return b.type === "image/jpeg" ? b : resizeImage(new File([b], "photo", { type: b.type }), PHOTO_EDGE);
  } }))), [add]);
  const teamId = post?.teamId;
  useEffect(() => {
    if (!teamId) return;
    fetch(`/api/sns/ideas?team=${teamId}`).then((r) => r.json()).then((d) => {
      const all: Idea[] = d.ideas ?? []; setIdeas(all);
      if (!from || began.current) return;
      began.current = true; window.history.replaceState(window.history.state, "", `/sns/${id}`);
      if (now.post?.status !== "draft" || now.edit?.photos.length) return;
      const it = all.find((x) => x.id === from), best = it?.photos.filter((p) => p.best && !p.used).slice(0, 10) ?? [];
      if (best.length) fromAsg(best.map((p) => p.pathname)); else if (it) { setIdeas([it, ...all.filter((x) => x !== it)]); setPicker(true); }
    }).catch(() => {});
  }, [teamId, from, id, now, fromAsg]);

  // ── 미리보기
  const logoPath = post && post.status !== "draft" ? post.logo : brand?.logo;
  useEffect(() => { if (!brand) return; let on = true; loadLogo(logoPath ?? "", brand.teamName).then((l) => { if (on) setLogo(l); }).catch(() => { if (on) setErr("로고를 불러오지 못했어요."); }); return () => { on = false; }; }, [logoPath, brand]);
  const at = edit ? Math.min(sel, Math.max(0, edit.photos.length - 1)) : 0, shot = edit?.photos[at], gone = !!post?.purged;
  useEffect(() => {
    if (!edit || !shot || !logo || gone) return;
    const mine = ++turn.current;
    (async () => {
      try {
        if (bmp.current?.path !== shot.pathname) { const b = await getBitmap(shot.pathname); if (mine !== turn.current) { b.close(); return; } bmp.current?.b.close(); bmp.current = { path: shot.pathname, b }; setRatio(b.width / b.height); }
        const c = await drawShot({ look: edit.look, shot, bitmap: bmp.current.b, logo, title: edit.title, no: at, width: 760 });
        if (mine === turn.current) { host.current?.replaceChildren(c); if (mini.current) { const m = newCanvas(c.width / 2, c.height / 2); m.g.drawImage(c, 0, 0, m.c.width, m.c.height); mini.current.replaceChildren(m.c); } }
      } catch { if (mine === turn.current) setErr("사진을 불러오지 못했어요. 잠시 뒤 다시 해 주세요."); }
    })();
  }, [edit, shot, logo, at, gone]);
  const setShot = (p: Partial<Shot>) => change((e) => ({ ...e, photos: e.photos.map((x, i) => (i === at ? { ...x, ...p } : x)) }));
  function onMove(ev: React.PointerEvent) {
    const c = host.current?.querySelector("canvas"), b = bmp.current?.b, s = now.edit?.photos[at];
    if (!drag.current || !c || !b || !s || !edit) return;
    const k = c.width / c.clientWidth, r = photoRect(edit.look, c.width, c.height), z = Math.max(r.w / b.width, r.h / b.height) * s.zoom;
    const over = { x: b.width * z - r.w, y: b.height * z - r.h }, clamp = (v: number) => Math.min(1, Math.max(0, v));
    setShot({ x: over.x > 1 ? clamp(s.x - ((ev.clientX - drag.current.x) * k) / over.x) : s.x, y: over.y > 1 ? clamp(s.y - ((ev.clientY - drag.current.y) * k) / over.y) : s.y });
    drag.current = { x: ev.clientX, y: ev.clientY };
  }
  function shift(d: number) { const j = at + d; change((e) => { const a = [...e.photos]; [a[at], a[j]] = [a[j], a[at]]; return { ...e, photos: a }; }); setSel(j); }

  // 내용이 바뀌면 만들어 둔 사진은 버린다 — 옛 사진이 저장되지 않게
  const rev = post?.rev;
  useEffect(() => { setMade((m) => { m.forEach((x) => URL.revokeObjectURL(x.url)); return []; }); setSent([]); }, [rev]);

  // ── 확인·확정·올림
  async function act(body: Record<string, unknown>, done = "") {
    setErr(""); setNote("");
    if (!(await save())) return;
    now.busy = true;
    try {
      const r = await fetch(`/api/sns/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, rev: now.post!.rev }) }), d = await r.json();
      if (!r.ok) { setErr(d.error); if (r.status === 409) setState("stale"); return; }
      take(d.post, true); setOn(""); setUrl(""); setNote(done);
    } catch { setErr("하지 못했어요. 인터넷 연결을 확인해 주세요."); } finally { now.busy = false; }
  }

  async function build() {
    if (made.length) return made;
    if (!edit || !logo) return [];
    const out: typeof made = [], from = now.post?.rev;
    setErr(""); setNote("");
    try {
      for (let i = 0; i < edit.photos.length; i++) { // 휴대폰 메모리를 아끼려고 한 장씩
        setSay(`사진 만드는 중 ${i + 1}/${edit.photos.length}`);
        const b = await getBitmap(edit.photos[i].pathname);
        try { const c = await drawShot({ look: edit.look, shot: edit.photos[i], bitmap: b, logo, title: edit.title, no: i, width: 1080 }), blob = await toJpg(c); c.width = c.height = 0; out.push({ blob, name: `${String(i + 1).padStart(2, "0")}.jpg`, url: URL.createObjectURL(blob) }); } finally { b.close(); }
      }
      if (now.post?.rev !== from) { out.forEach((x) => URL.revokeObjectURL(x.url)); setErr("그 사이 게시물이 바뀌었어요. 새 내용을 확인하고 다시 만들어 주세요."); return []; }
      setMade(out); return out;
    } catch (e) { out.forEach((x) => URL.revokeObjectURL(x.url)); setErr(`${out.length + 1}번째 사진에서 멈췄어요. ${(e as Error).message}`); return []; } finally { setSay(""); }
  }
  async function saveZip() {
    const list = await build(); if (!list.length || !edit) return;
    const files = [...list, ...(edit.caption.trim() ? [{ name: "글.txt", blob: new Blob(["\ufeff" + edit.caption.replace(/\n/g, "\r\n")]) }] : [])];
    if (await saveFile(await zip(files), `${edit.title.replace(/[\\/:*?"<>|]/g, " ").trim() || "SNS"}.zip`)) setNote("압축 파일로 저장했어요.");
  }

  if (fail) return <div className="card sns-none"><p>{fail}</p><Link className="btn btn-line btn-sm" href="/sns">SNS 관리로</Link></div>;
  if (!post || !edit || !brand) return <p className="muted-note">불러오는 중…</p>;
  const day = on || (post.postedAt ? kstDay(post.postedAt) : kstDay());
  const plan = (d: string, owner: string) => act({ action: "plan", on: d, owner });
  const locked = post.status !== "draft", n = edit.photos.length, tags = (edit.caption.match(/#[^\s#]+/g) ?? []).length;
  const box = photoRect(edit.look, 1080, edit.look.ratio === "1:1" ? 1080 : edit.look.ratio === "4:5" ? 1350 : 1920), whole = !!shot && fitsAll(shot, ratio, box.w / box.h);
  return (
    <div className="sns-edit">
      <div className="sns-top">
        <Link href="/sns" aria-label="SNS 관리로"><Icon name="chevronL" /></Link>
        <input aria-label="제목" value={edit.title} maxLength={80} disabled={locked} onChange={(e) => change((x) => ({ ...x, title: e.target.value }))} />
        <span className={`st ${post.status}`}>{post.asked ? "확인 기다리는 중" : BADGE[post.status]}</span>
      </div>
      {err && <p className="err-msg" role="alert">{err}{(state === "stale" || state === "error") && <button type="button" className="btn btn-line btn-xs" onClick={() => { setErr(""); if (state === "stale") load(true); else save(); }}>{state === "stale" ? "새 내용 보기" : "다시 저장"}</button>}</p>}
      {note && <p className="sns-note" role="status">{note}</p>}

      <div className="sns-cols">
        <section className="card sns-view" aria-label="미리보기">
          {gone ? <div className="sns-empty">{post.cover && /* eslint-disable-next-line @next/next/no-img-element */ <img src={post.cover} alt="" />}<p>올린 게시물이라 사진 파일은 지웠어요. 글과 링크는 남아 있어요.</p></div>
            : !n ? <div className="sns-empty"><Icon name="image" size={34} /><p>{post.cover ? "사진 파일은 지워졌어요. 올리려면 사진을 다시 넣어 주세요." : "올릴 사진을 넣어 주세요."}</p></div>
            : <div ref={host} className={`sns-canvas${adjust && !whole && !locked ? " adjust" : ""}`} onPointerDown={(e) => { if (adjust && !whole && !locked) { drag.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); } }} onPointerMove={onMove} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }} />}
          {n > 0 && !gone && <ul className="sns-strip">{edit.photos.map((p, i) => <li key={p.pathname}><button type="button" aria-label={`${i + 1}번째 사진`} aria-pressed={i === at} onClick={() => { setSel(i); setAdjust(false); }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={snsPhoto(p.pathname, true)} alt="" loading="lazy" /><i>{i + 1}</i></button></li>)}</ul>}
          {!locked && <>
            {shot && <div className="sns-tools">
              <button type="button" disabled={at === 0} onClick={() => shift(-1)}>앞으로</button>
              <button type="button" disabled={at === n - 1} onClick={() => shift(1)}>뒤로</button>
              <button type="button" aria-pressed={adjust} onClick={() => setAdjust(!adjust)}>자리 맞추기</button>
              <button type="button" className="del" onClick={() => change((e) => ({ ...e, photos: e.photos.filter((_, i) => i !== at) }))}>빼기</button>
            </div>}
            {adjust && shot && <div className="sns-adjust">
              <Chips label="맞추는 방법" list={[{ id: "fill", label: "꽉 채우기" }, { id: "fit", label: "사진 전체 보이기" }]} value={whole ? "fit" : "fill"} onPick={(mode) => setShot({ mode })} />
              {!whole && <><label>크게 <input type="range" min={1} max={3} step={0.05} value={shot.zoom} onChange={(e) => setShot({ zoom: Number(e.target.value) })} /></label><p className="sns-hint">사진을 끌어서 보일 자리를 옮겨요.</p></>}
            </div>}
            <div className="sns-btns">
              <button type="button" className="btn btn-line" disabled={!!say || n >= MAX_SHOTS} onClick={() => file.current?.click()}><Icon name="plus" size={16} />사진 올리기</button>
              {!!ideas.length && <button type="button" className="btn btn-line" disabled={!!say || n >= MAX_SHOTS} onClick={() => setPicker(true)}><Icon name="image" size={16} />과제 사진</button>}
              <input ref={file} type="file" hidden multiple accept="image/*" onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; add(l.map((f) => ({ name: f.name, src: "", get: () => resizeImage(f, PHOTO_EDGE) }))); }} />
            </div>
          </>}
          {say && <p className="sns-hint" role="status">{say}</p>}
          {post.status !== "posted" && <p className="sns-hint">사진은 잠깐만 보관해요. 인스타에 올리면 바로, 올리지 않으면 {KEEP_IDLE}일 뒤 지워져요{post.planOn && " (올릴 날부터)"}.</p>}
        </section>

        <div className="sns-side">
          {!locked && <section className="card"><h2>꾸미기</h2>
            {n > 0 && <div ref={mini} className="sns-mini" aria-hidden="true" />}
            <LookFields look={edit.look} set={(p) => change((e) => ({ ...e, look: { ...e.look, ...p } }))} flat={logo?.flat} />
            <div className="field"><label htmlFor="sns-info">장소·날짜</label><input id="sns-info" value={edit.look.info} maxLength={60} placeholder="예: 경복궁 · 2026년 11월 8일" onChange={(e) => change((x) => ({ ...x, look: { ...x.look, info: e.target.value } }))} />{edit.look.template === "clean" && !edit.look.cover && <p className="sns-hint">‘깔끔’에서는 사진에 나오지 않고 글 추천에만 써요.</p>}</div>
            <label className="sns-check"><input type="checkbox" checked={edit.look.cover} onChange={(e) => change((x) => ({ ...x, look: { ...x.look, cover: e.target.checked } }))} />첫 장을 제목이 있는 표지로</label>
            {logo?.temp && <p className="sns-hint">지금은 임시 로고예요. SNS 관리의 [로고·기본 모양]에서 바꿀 수 있어요.</p>}
          </section>}

          <section className="card"><h2>글</h2>
            <textarea aria-label="게시물 글" rows={7} maxLength={MAX_CAPTION} value={edit.caption} disabled={locked} placeholder="같이 올릴 글을 적거나 추천을 받아 보세요." onChange={(e) => change((x) => ({ ...x, caption: e.target.value }))} />
            <p className="sns-hint">{edit.caption.length}/{MAX_CAPTION}자{tags > 5 && ` · 해시태그 ${tags}개 — 인스타가 5개까지만 받을 수 있어요`}</p>
            <div className="sns-btns">
              {!locked && <button type="button" className="btn btn-line btn-sm" onClick={async () => {
                const own = edit.caption.trim() && ![0, 1, 2, 3].some((i) => captionIdea({ ...edit, info: edit.look.info, tags: brand.tags, team: brand.teamName }, i) === edit.caption);
                if (own && !(await confirm({ title: "글 추천", message: "적어 둔 글이 추천 글로 바뀌어요.", confirmText: "바꾸기" }))) return;
                const text = captionIdea({ title: edit.title, info: edit.look.info, tags: brand.tags, team: brand.teamName }, nth.current++); change((x) => ({ ...x, caption: text }));
              }}>{edit.caption.trim() ? "다른 글 추천" : "글 추천받기"}</button>}
              <button type="button" className="btn btn-line btn-sm" disabled={!edit.caption.trim()} onClick={async () => { try { await navigator.clipboard.writeText(edit.caption); setNote("글을 복사했어요."); } catch { setErr("복사하지 못했어요. 글을 길게 눌러 복사해 주세요."); } }}>글 복사</button>
            </div>
          </section>

          {post.status === "draft" && <section className="card"><h2>확정</h2>
            <label className="sns-check"><input type="checkbox" checked={agree ?? !!post.consent} disabled={!n || !!say || agree !== null} onChange={(e) => { setAgree(e.target.checked); act({ action: "consent", on: e.target.checked }).finally(() => setAgree(null)); }} />사진에 나온 분께 올려도 되는지 확인했어요</label>
            <p className="sns-hint">{post.consent ? `${post.consent.name} · ${md(post.consent.at)}` : "사진을 새로 넣으면 다시 확인해 주세요."}</p>
            {post.canApprove ? <button type="button" className="btn btn-primary btn-lg" disabled={!n || !post.consent || !!say} onClick={() => act({ action: "approve" }, "확정했어요. 이제 저장해서 올리면 돼요.")}>확정하기</button>
              : <button type="button" className="btn btn-primary btn-lg" disabled={!n || !post.consent || !!say || post.asked} onClick={() => act({ action: "ask" }, "과장·부과장에게 확인을 부탁했어요.")}>{post.asked ? "확인 기다리는 중" : "과장님께 확인 부탁하기"}</button>}
          </section>}

          {post.status !== "posted" && <section className="card"><h2>올릴 날</h2>
            <div className="sns-two">
              <div className="field"><label htmlFor="sns-plan">날짜</label><input id="sns-plan" type="date" min={kstDay()} value={planIn ?? post.planOn} disabled={!!say} onBlur={() => setPlanIn(null)} onChange={(e) => { const v = e.target.value; setPlanIn(v); if (isDay(v) && v >= kstDay()) plan(v, post.ownerId).finally(() => setPlanIn(null)); }} /></div>
              <div className="field"><label htmlFor="sns-owner">올릴 사람</label><select id="sns-owner" value={post.ownerId} disabled={!!say} onChange={(e) => plan(post.planOn, e.target.value)}>{!people.some((p) => p.id === post.ownerId) && <option value={post.ownerId}>{post.owner || "고르기"}</option>}{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            </div>
            <p className="sns-hint">{!post.planOn ? "정해 두면 달력에 보이고, 그날 아침 9시쯤 올릴 사람에게 텔레그램으로 알려 줘요." : post.planOn < kstDay() ? "예정일이 지났어요. 날짜를 다시 정하거나, 올렸으면 [인스타에 올렸어요]를 눌러 주세요." : `${dayName(post.planOn)} · ${post.owner} 님이 올려요.`}</p>
            {post.planOn && <button type="button" className="btn btn-ghost btn-sm" onClick={() => plan("", post.ownerId)}>날짜 비우기</button>}
          </section>}

          {locked && <section className="card"><h2>저장해서 올리기</h2>
            {post.approved && <p className="sns-hint">{post.approved.name} 확정 · {md(post.approved.at)}</p>}
            {!gone && <>
              {phone ? <>
                {!made.length ? <button type="button" className="btn btn-primary btn-lg" disabled={!!say || !logo} onClick={build}>{say || `사진 ${n}장 만들기`}</button>
                  // 휴대폰은 한 번에 보낼 수 있는 장수가 정해져 있어 열 장씩 나눈다
                  : Array.from({ length: Math.ceil(made.length / 10) }, (_, i) => made.slice(i * 10, i * 10 + 10)).map((part, i) => <button key={i} type="button" className={`btn btn-lg ${sent.includes(i) ? "btn-line" : "btn-primary"}`} onClick={async () => { if (await saveFiles(part)) { setSent((s) => [...s, i]); setNote("저장 창에서 ‘이미지 저장’을 고르면 사진 앱에 들어가요."); } }}>{made.length <= 10 ? "사진 앱에 저장" : `${i * 10 + 1}~${i * 10 + part.length}번째 사진 저장`}{sent.includes(i) && " ✓"}</button>)}
                <button type="button" className="btn btn-line sns-wide" disabled={!!say || !logo} onClick={saveZip}>압축 파일로 받기</button>
              </> : <button type="button" className="btn btn-primary btn-lg" disabled={!!say || !logo} onClick={saveZip}>{say || `사진 ${n}장 압축 파일로 저장`}</button>}
              {!!made.length && <ul className="sns-made">{made.map((m) => <li key={m.name}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={m.url} alt={m.name} /></li>)}</ul>}
              {phone && !!made.length && <p className="sns-hint">저장 창이 안 열리면 사진을 길게 눌러 저장해 주세요.</p>}
            </>}
            {post.postedAt && <p className="sns-hint">{md(post.postedAt)} 올림{post.postedBy && ` · ${post.postedBy}`}</p>}
            <div className="field"><label htmlFor="sns-on">올린 날</label><input id="sns-on" type="date" max={kstDay()} value={day} onChange={(e) => setOn(e.target.value)} /></div>
            <div className="field"><label htmlFor="sns-link">인스타 게시물 주소 (선택)</label><input id="sns-link" inputMode="url" value={url || post.link} placeholder="https://www.instagram.com/p/…" onChange={(e) => setUrl(e.target.value)} /></div>
            <button type="button" className="btn btn-line sns-wide" disabled={post.status === "posted" && (!url || url === post.link) && day === kstDay(post.postedAt!)} onClick={async () => { if (post.status === "ready" && !(await confirm({ title: "올린 게시물로 옮기기", message: `${dayName(day)}에 올린 것으로 기록해요. 사진 파일은 바로 지워지니, 필요한 사진은 먼저 저장해 두세요.`, confirmText: "올렸어요" }))) return; act({ action: "posted", link: url || post.link, on: day }, post.status === "posted" ? "고쳤어요." : `올린 게시물로 옮겼어요. 사진 파일은 지웠어요.`); }}>{post.status === "posted" ? "날짜·주소 저장" : "인스타에 올렸어요"}</button>
            {post.status === "posted" && <button type="button" className="btn btn-ghost sns-wide" onClick={async () => { if (await confirm({ title: "아직 안 올렸어요", message: "‘만드는 중’으로 돌아가요. 글은 그대로 있고, 사진은 지워져서 다시 넣고 확정도 다시 받아야 해요.", confirmText: "되돌리기" })) act({ action: "unpost" }, "만드는 중으로 되돌렸어요. 사진을 다시 넣어 주세요."); }}>아직 안 올렸어요</button>}
            {post.status === "ready" && <button type="button" className="btn btn-ghost sns-wide" onClick={async () => { if (await confirm({ title: "다시 고치기", message: "확정이 풀려서 고친 뒤 다시 확정해야 해요.", confirmText: "고치기" })) act({ action: "reopen" }); }}>고치기</button>}
          </section>}

          <div className="sns-foot"><span>{state === "saving" ? "저장하는 중…" : state ? "저장 안 됨" : locked ? "" : "저절로 저장돼요"}</span>
            {post.canDelete && <button type="button" className="btn btn-ghost btn-sm del" onClick={async () => {
              if (!(await confirm({ title: "게시물 지우기", message: "사진과 글이 모두 지워져요. 되돌릴 수 없어요.", confirmText: "지우기", danger: true }))) return;
              const r = await fetch(`/api/sns/${id}`, { method: "DELETE" }), d = await r.json().catch(() => ({}));
              if (r.ok) { now.dirty = false; router.push("/sns"); } else setErr(d.error ?? "지우지 못했어요.");
            }}>게시물 지우기</button>}</div>
        </div>
      </div>
      {picker && <PhotoPicker ideas={ideas} room={MAX_SHOTS - n} have={edit.photos.map((p) => p.src)} onClose={() => setPicker(false)} onPick={(l) => { setPicker(false); fromAsg(l); }} />}
    </div>
  );
}
