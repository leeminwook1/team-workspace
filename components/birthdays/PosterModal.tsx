"use client";
import "./maker.css";

import { useEffect, useMemo, useRef, useState } from "react";
import { ModalClose } from "@/components/ModalClose";
import RetouchModal from "@/components/assignments/RetouchModal";
import { drawPoster, GROUPS, loadPosterFonts, MAX_PICS, recommend, SIZES, THEMES, type Group, type Pic, type SizeId, type ThemeId } from "@/lib/poster";
import { findFace } from "@/lib/faceCheck";
import { saveFile } from "@/lib/saveFile";
import { dayText, wishes } from "@/lib/birthday";
import type { Person } from "./people";

// 생일 포스터 — 사진을 넣으면 테마별로 바로 보여주고, 골라서 저장한다. 사진은 이 기기 안에서만 다룬다.
type Shot = { id: string; file: Blob; name: string; url: string; small: ImageBitmap; ratio: number; face?: Pic["face"] };
const FULL = 2560;
async function shrink(file: Blob, edge: number) {
  const b = await createImageBitmap(file, { imageOrientation: "from-image" }), k = edge / Math.max(b.width, b.height);
  if (k >= 1) return b;
  try { return await createImageBitmap(b, { resizeWidth: Math.round(b.width * k), resizeHeight: Math.round(b.height * k), resizeQuality: "high" }); } finally { b.close(); }
}

export default function PosterModal({ person: p, team, onMade, onClose }: { person: Person; team: string; onMade: () => void; onClose: () => void }) {
  const [shots, setShots] = useState<Shot[]>([]);
  const [text, setText] = useState(() => ({ title: "생일 축하해요", name: p.name, message: wishes({ name: p.name, team })[2].text.replace(/ ?🎂/, ""), date: p.on ? dayText(p.on).replace(/ ?\(.*/, "") : "", from: team ? `${team} 일동` : "" }));
  const [theme, setTheme] = useState<ThemeId | null>(null); // null = 추천 첫 번째
  const [group, setGroup] = useState<Group>("trend");
  const [color, setColor] = useState(0);
  const [size, setSize] = useState<SizeId>("a4");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [polish, setPolish] = useState<{ kind: "photos" | "poster"; items: { pathname: string; caption: string; blob: Blob; name: string }[] } | null>(null);
  const [done, setDone] = useState<{ blob: Blob; url: string } | null>(null);
  const live = useRef<Shot[]>([]); live.current = shots;
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => { for (const s of live.current) { URL.revokeObjectURL(s.url); s.small.close(); } }, []);
  useEffect(() => { const u = done?.url; return () => { if (u) URL.revokeObjectURL(u); }; }, [done]);

  const order = useMemo(() => recommend(shots, group), [shots, group]);
  const cur = theme ?? order[0], look = THEMES.find((t) => t.id === cur)!;
  const pics = useMemo((): Pic[] => shots.map((s) => ({ get: async () => s.small, ratio: s.ratio, face: s.face })), [shots]);

  async function face(b: ImageBitmap): Promise<Pic["face"]> {
    const k = Math.min(1, 700 / Math.max(b.width, b.height)), c = document.createElement("canvas"); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
    c.getContext("2d")!.drawImage(b, 0, 0, c.width, c.height);
    const f = await findFace(c).catch(() => null);
    return f ? { x: f.cx, y: (f.top + f.bottom) / 2, h: f.bottom - f.top } : undefined;
  }
  async function add(files: File[]) {
    setErr(""); setDone(null);
    const room = MAX_PICS - shots.length, bad: string[] = [];
    if (files.length > room) setErr(`사진은 ${MAX_PICS}장까지 넣을 수 있어서 앞의 ${room}장만 넣었어요.`);
    for (const [i, f] of Array.from(files.slice(0, room).entries())) {
      setBusy(`사진 여는 중 ${i + 1}/${Math.min(room, files.length)}`);
      try {
        const small = await shrink(f, 900), one: Shot = { id: `${Date.now()}-${i}`, file: f, name: f.name, url: URL.createObjectURL(f), small, ratio: small.width / small.height };
        one.face = await face(small);
        setShots((v) => [...v, one]);
      } catch { bad.push(f.name); }
    }
    if (bad.length) setErr(`${bad.join(", ")} 은(는) 열 수 없었어요. JPG나 PNG로 넣어 주세요.`);
    setBusy("");
  }
  const drop = (s: Shot) => { setDone(null); setShots((v) => v.filter((x) => x !== s)); URL.revokeObjectURL(s.url); setTimeout(() => s.small.close(), 3000); };
  const lead = (s: Shot) => { setDone(null); setShots((v) => [s, ...v.filter((x) => x !== s)]); };

  async function render(): Promise<Blob | null> {
    setBusy("포스터 만드는 중"); setErr("");
    try {
      await loadPosterFonts(Object.values(text).join(""));
      // 저장본은 원본을 한 장씩 펼쳐 그리고 바로 닫는다 (휴대폰 메모리)
      const cv = await drawPoster({ theme: cur, color, w: SIZES[size].w, h: SIZES[size].h, text, pics: shots.map((s) => ({ get: () => shrink(s.file, FULL), done: (b) => b.close(), ratio: s.ratio, face: s.face })) });
      const b = await new Promise<Blob | null>((ok) => cv.toBlob(ok, "image/jpeg", 0.93));
      cv.width = 0;
      if (!b) throw new Error();
      return b;
    } catch { setErr("포스터를 만들지 못했어요. 사진 수를 줄이거나 다시 눌러 주세요."); return null; } finally { setBusy(""); }
  }
  const finish = (blob: Blob) => { setDone({ blob, url: URL.createObjectURL(blob) }); onMade(); };
  const change = (k: keyof typeof text) => (e: { target: { value: string } }) => { setDone(null); setText((v) => ({ ...v, [k]: e.target.value })); };

  /** 카메라 원본은 커서(20MB 넘기도 함) 편집기에 줄여서 넘긴다. 포스터에 쓰는 크기라 잃는 것이 없다 */
  async function retouch() {
    setErr(""); const items = [];
    try {
      for (const [i, s] of Array.from(shots.entries())) {
        setBusy(`사진 준비 중 ${i + 1}/${shots.length}`);
        const b = await shrink(s.file, FULL), c = document.createElement("canvas"); c.width = b.width; c.height = b.height;
        c.getContext("2d")!.drawImage(b, 0, 0); b.close();
        const blob = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.95)); c.width = 0;
        if (!blob) throw new Error();
        items.push({ pathname: s.id, caption: "", blob, name: `사진 ${i + 1}` });
      }
      setPolish({ kind: "photos", items });
    } catch { setErr("사진을 준비하지 못했어요. 사진 수를 줄이거나 다시 눌러 주세요."); } finally { setBusy(""); }
  }
  async function back(list: { id: string; file: Blob }[]) {
    const kind = polish?.kind; setPolish(null);
    if (kind === "poster") { finish(list[0].file); return; }
    setBusy("사진 바꾸는 중");
    for (const x of list) {
      const small = await shrink(x.file, 900), f = await face(small);
      setShots((v) => v.map((s) => (s.id === x.id ? { ...s, file: x.file, url: URL.createObjectURL(x.file), small, ratio: small.width / small.height, face: f } : s)));
    }
    setBusy("");
  }

  return (
    <div className="modal-overlay">
      <div className="modal modal-lg mk" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h2>{p.name} 님 생일 포스터</h2>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; if (l.length) add(l); }} />
        {done ? (
          <div className="mk-done">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={done.url} alt="완성한 포스터" />
            <p>포스터가 완성됐어요.</p>
            <button className="btn btn-primary" onClick={() => saveFile(done.blob, `생일 포스터 ${p.name}.jpg`).catch(() => setErr("저장하지 못했어요. 그림을 길게 눌러 저장해 주세요."))}>저장하기</button>
            <button className="btn btn-line" onClick={() => setPolish({ kind: "poster", items: [{ pathname: "poster", caption: "", blob: done.blob, name: "포스터" }] })}>사진 편집기에서 다듬기</button>
            <button className="btn btn-ghost" onClick={() => setDone(null)}>다른 모양으로</button>
            {err && <p className="err-msg" role="alert">{err}</p>}
          </div>
        ) : !shots.length ? (
          <div className="mk-empty">
            <p>사진을 넣으면 어울리는 포스터를 바로 보여드려요.<br />1장부터 {MAX_PICS}장까지 넣을 수 있어요.</p>
            <button className="btn btn-primary" disabled={!!busy} onClick={() => input.current?.click()}>{busy || "사진 고르기"}</button>
            <small>사진은 서버에 올리지 않고 이 기기에서만 써요.</small>
            {err && <p className="err-msg" role="alert">{err}</p>}
          </div>
        ) : (
          <div className="mk-body">
            <div className="mk-view"><Preview theme={cur} color={color} size={size} pics={pics} text={text} width={560} /></div>
            <div className="mk-side">
              <section>
                <div className="mk-head"><h3>테마</h3><div className="seg">{GROUPS.map((x) => <button type="button" key={x.id} className={group === x.id ? "on" : ""} aria-pressed={group === x.id} onClick={() => { if (group === x.id) return; setGroup(x.id); setTheme(null); setColor(0); }}>{x.name}</button>)}</div></div>
                <div className="mk-themes">
                  {order.map((id, i) => { const t = THEMES.find((x) => x.id === id)!; return (
                    <button type="button" key={id} aria-pressed={cur === id} onClick={() => { setTheme(id); setColor(0); }}>
                      <Preview theme={id} color={0} size={size} pics={pics} text={text} width={200} />
                      <b>{t.name}</b>{i < 2 && <em>추천</em>}
                    </button>
                  ); })}
                </div>
                <p className="mk-hint">{look.about}</p>
              </section>
              <section className="mk-row">
                <div><h3>색</h3><div className="mk-colors">{look.colors.map((c, i) => <button type="button" key={c.name} aria-label={c.name} title={c.name} aria-pressed={color === i} onClick={() => setColor(i)} style={{ background: `linear-gradient(135deg, ${c.bg} 50%, ${c.accent} 50%)` }} />)}</div></div>
                <div><h3>크기</h3><div className="seg">{(Object.keys(SIZES) as SizeId[]).map((k) => <button type="button" key={k} className={size === k ? "on" : ""} aria-pressed={size === k} onClick={() => setSize(k)}>{SIZES[k].label}</button>)}</div></div>
              </section>
              <section>
                <div className="mk-head"><h3>사진 {shots.length}장</h3><div>
                  <button type="button" className="btn btn-line btn-sm" disabled={!!busy} onClick={retouch}>사진 보정</button>
                  {shots.length < MAX_PICS && <button type="button" className="btn btn-line btn-sm" disabled={!!busy} onClick={() => input.current?.click()}>더 넣기</button>}
                </div></div>
                <ul className="mk-shots">
                  {shots.map((s, i) => (
                    <li key={s.id}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <button type="button" className="mk-lead" aria-label={`사진 ${i + 1}${i ? "을 대표로" : " (대표)"}`} onClick={() => i && lead(s)}><img src={s.url} alt="" />{i === 0 && <em>대표</em>}</button>
                      <button type="button" className="mk-x" aria-label={`사진 ${i + 1} 빼기`} onClick={() => drop(s)}>×</button>
                    </li>
                  ))}
                </ul>
                {shots.length > 1 && <p className="mk-hint">누른 사진이 대표로 크게 나와요.</p>}
              </section>
              <section>
                <h3>글</h3>
                <div className="field"><label htmlFor="mk-t">제목</label><input id="mk-t" maxLength={30} value={text.title} onChange={change("title")} /></div>
                <div className="field"><label htmlFor="mk-n">이름</label><input id="mk-n" maxLength={20} value={text.name} onChange={change("name")} /></div>
                <div className="field"><label htmlFor="mk-m">축하 글</label><textarea id="mk-m" rows={2} maxLength={120} value={text.message} onChange={change("message")} /></div>
                <div className="mk-two">
                  <div className="field"><label htmlFor="mk-d">날짜</label><input id="mk-d" maxLength={20} value={text.date} onChange={change("date")} /></div>
                  <div className="field"><label htmlFor="mk-f">보내는 사람</label><input id="mk-f" maxLength={30} value={text.from} onChange={change("from")} /></div>
                </div>
              </section>
            </div>
          </div>
        )}
        {!done && shots.length > 0 && (
          <div className="modal-actions mk-actions">
            {err && <p className="err-msg" role="alert">{err}</p>}
            <button className="btn btn-primary" disabled={!!busy} onClick={async () => { const b = await render(); if (b) finish(b); }}>{busy || "포스터 만들기"}</button>
          </div>
        )}
      </div>
      {polish && <RetouchModal title={`${p.name} 님 생일 포스터`} place="포스터" edge={polish.kind === "poster" ? SIZES.a4.h : undefined} photos={polish.items} refs={[]} tips={{}} onFiles={back} onClose={() => setPolish(null)} />}
    </div>
  );
}

function Preview({ theme, color, size, pics, text, width }: { theme: ThemeId; color: number; size: SizeId; pics: Pic[]; text: Parameters<typeof drawPoster>[0]["text"]; width: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const h = Math.round((width * SIZES[size].h) / SIZES[size].w);
  useEffect(() => {
    let on = true;
    // 글을 쓰는 동안 매번 그리지 않게 잠깐 기다린다
    const t = setTimeout(async () => {
      const paint = async () => { const c = await drawPoster({ theme, color, w: width, h, pics, text }).catch(() => null); if (on && c && ref.current) { ref.current.width = width; ref.current.height = h; ref.current.getContext("2d")!.drawImage(c, 0, 0); } };
      await loadPosterFonts(Object.values(text).join(""));
      if (on) await paint();
    }, 120);
    return () => { on = false; clearTimeout(t); };
  }, [theme, color, h, width, pics, text]);
  return <canvas ref={ref} width={width} height={h} role="img" aria-label="포스터 미리보기" />;
}
