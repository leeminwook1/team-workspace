"use client";
import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "@/components/icons";
import { baseName, convertPhotos, isImage, isPdf, mb, mergePdf, pdfToPhotos, pickPages, safeName, shrinkPdf, Stopped, type ImageType, type Out, type Say, type Shrink } from "@/lib/fileTools";
import { drawPdfPage, openPdf } from "@/lib/pdfjs";
import { saveFile, saveFiles } from "@/lib/saveFile";
import { zip } from "@/lib/zip";
import "./tools.css";

type Tool = "merge" | "pages" | "photos" | "shrink" | "image";
const PDF = ".pdf,application/pdf", IMG = "image/*,.heic,.heif";
const TOOLS: { id: Tool; icon: IconName; name: string; hint: string; accept: string; many: boolean; pick: string }[] = [
  { id: "merge", icon: "files", name: "하나의 PDF로 합치기", hint: "PDF와 사진을 순서대로 묶어요", accept: `${PDF},${IMG}`, many: true, pick: "PDF·사진 고르기" },
  { id: "image", icon: "image", name: "사진 줄이기·변환", hint: "용량·크기·형식을 한꺼번에 바꿔요 (아이폰 HEIC도)", accept: IMG, many: true, pick: "사진 고르기" },
  { id: "shrink", icon: "doc", name: "PDF 용량 줄이기", hint: "메일·카톡에 안 올라갈 때", accept: PDF, many: false, pick: "PDF 고르기" },
  { id: "pages", icon: "clipboard", name: "PDF 나누기·쪽 고르기", hint: "필요한 쪽만 빼거나 돌려요", accept: PDF, many: false, pick: "PDF 고르기" },
  { id: "photos", icon: "camera", name: "PDF를 사진으로", hint: "쪽마다 JPG·PNG 한 장으로", accept: PDF, many: false, pick: "PDF 고르기" },
];
const MAX_FILES = 100, MAX_BYTES = 300 * 1024 * 1024;
type Item = { key: number; file: File };
type Done = { list: Out[]; before: number; note?: string };

function Seg<T extends string | number>({ label, value, set, opts }: { label: string; value: T; set: (v: T) => void; opts: [T, string][] }) {
  return <div className="ft-opt"><b>{label}</b><div className="seg" role="group" aria-label={label}>{opts.map(([v, l]) => <button type="button" key={v} className={v === value ? "on" : ""} aria-pressed={v === value} onClick={() => set(v)}>{l}</button>)}</div></div>;
}

export default function FileTools() {
  const [tool, setTool] = useState<Tool>("merge"), [items, setItems] = useState<Item[]>([]);
  const [say, setSay] = useState(""), [err, setErr] = useState(""), [done, setDone] = useState<Done | null>(null), [over, setOver] = useState(false), [phone, setPhone] = useState(false), [sent, setSent] = useState<number[]>([]);
  const [fit, setFit] = useState<"a4" | "photo">("a4"), [type, setType] = useState<ImageType>("jpeg"), [edge, setEdge] = useState(0), [limit, setLimit] = useState(0), [quality, setQuality] = useState(0.85);
  const [how, setHow] = useState<Shrink>("clear"), [ptype, setPtype] = useState<"jpeg" | "png">("jpeg"), [pedge, setPedge] = useState(2400);
  const [pages, setPages] = useState<{ on: boolean; turn: number; src: string }[]>([]), [each, setEach] = useState(false);
  const input = useRef<HTMLInputElement>(null), key = useRef(0), stop = useRef(false), out = useRef<HTMLElement>(null);
  const t = TOOLS.find((x) => x.id === tool)!, files = items.map((x) => x.file), total = files.reduce((n, f) => n + f.size, 0), first = files[0];
  useEffect(() => { setPhone(window.matchMedia("(pointer: coarse)").matches); return () => { stop.current = true; }; }, []);
  useEffect(() => { if (done) out.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [done]);
  // 고른 것이나 설정이 바뀌면 전에 만든 결과는 치운다 — 옛 파일을 저장하지 않게
  const chosen = pages.map((p) => (p.on ? p.turn : "-")).join(); // 작은 그림이 늦게 그려지는 것은 바뀐 것이 아니다
  useEffect(() => { setDone(null); setSent([]); }, [tool, items, fit, type, edge, limit, quality, how, ptype, pedge, chosen, each]);

  function choose(id: Tool) { if (say || id === tool) return; setTool(id); setItems([]); setErr(""); }
  function add(list: File[]) {
    const ok = list.filter((f) => (tool === "image" ? isImage(f) : tool === "merge" ? isImage(f) || isPdf(f) : isPdf(f))), office = list.some((f) => /\.(hwpx?|docx?|pptx?|xlsx?)$/i.test(f.name));
    setErr(ok.length === list.length ? "" : office ? "한글·워드·파워포인트·엑셀은 그 프로그램에서 PDF로 저장한 뒤 넣어 주세요." : `여기서 쓸 수 없는 파일 ${list.length - ok.length}개는 뺐어요.`);
    if (!ok.length) return;
    const next = [...(t.many ? items : []), ...(t.many ? ok : ok.slice(0, 1)).map((file) => ({ key: ++key.current, file }))];
    if (next.length > MAX_FILES) return setErr(`한 번에 ${MAX_FILES}개까지 할 수 있어요.`);
    if (next.reduce((n, x) => n + x.file.size, 0) > MAX_BYTES) return setErr(`한 번에 ${mb(MAX_BYTES)}까지 할 수 있어요. 나눠서 해 주세요.`);
    setItems(next);
  }
  const move = (i: number, d: number) => setItems((v) => { const n = [...v]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });

  // 쪽 고르기 — 작은 그림을 차례로 그린다
  useEffect(() => {
    setPages([]);
    if (tool !== "pages" || !first) return;
    let on = true; const urls: string[] = [];
    (async () => {
      let doc: any;
      try {
        doc = await openPdf(await first.arrayBuffer()); if (!on) return;
        setPages(Array.from({ length: doc.numPages }, () => ({ on: true, turn: 0, src: "" })));
        for (let i = 0; on && i < doc.numPages; i++) {
          const c = await drawPdfPage(doc, i, 300), b = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/jpeg", 0.75)); c.width = c.height = 0;
          if (!on || !b) return;
          const src = URL.createObjectURL(b); urls.push(src); setPages((v) => v.map((p, k) => (k === i ? { ...p, src } : p)));
        }
      } catch (e) { if (on) { setErr((e as Error).message); setItems([]); } } finally { void doc?.destroy(); }
    })();
    return () => { on = false; urls.forEach((u) => URL.revokeObjectURL(u)); };
  }, [tool, first]);
  const picked = pages.map((p, i) => ({ ...p, i })).filter((p) => p.on);

  async function run() {
    stop.current = false; setErr(""); setDone(null); setSent([]); setSay("준비하는 중");
    const tell: Say = (s) => { if (stop.current) throw new Stopped(); setSay(s); };
    try {
      let r: Done;
      if (tool === "merge") r = { list: [{ name: `${safeName(baseName(first.name))}${files.length > 1 ? " 합침" : ""}.pdf`, blob: await mergePdf(files, fit, tell) }], before: total };
      else if (tool === "pages") r = { list: await pickPages(first, picked, each, tell), before: 0 };
      else if (tool === "photos") r = { list: await pdfToPhotos(first, ptype, pedge, tell), before: 0 };
      else if (tool === "shrink") {
        const blob = await shrinkPdf(first, how, tell);
        if (blob.size >= first.size * 0.97) { setErr(how === "flat" ? "이미 충분히 작은 PDF라 더 줄지 않아요." : "줄일 사진이 거의 없는 PDF예요. ‘쪽을 그림으로’를 골라 보세요."); return; }
        r = { list: [{ name: `${safeName(baseName(first.name))} (줄임).pdf`, blob }], before: first.size };
      } else {
        const { list, bad } = await convertPhotos(files, { type, edge, limit, quality }, tell), big = limit ? list.filter((x) => x.blob.size > limit).length : 0;
        if (bad.length) setErr(`${bad.length}장은 바꾸지 못했어요. ${bad[0]}`);
        if (!list.length) return;
        r = { list, before: bad.length ? 0 : total, note: big ? `${big}장은 정한 용량까지 줄지 않았어요. JPG로 바꾸면 더 작아져요.` : "" };
      }
      if (!stop.current) setDone(r);
    } catch (e) { if (!(e instanceof Stopped)) setErr((e as Error).message || "바꾸지 못했어요. 다른 창을 닫고 다시 해 주세요."); } finally { setSay(""); }
  }
  async function saveZip() { if (done) await saveFile(await zip(done.list), `${safeName(baseName(first.name))}.zip`); }

  const n = done?.list.length ?? 0, after = done?.list.reduce((s, x) => s + x.blob.size, 0) ?? 0, photosOut = tool === "image" || tool === "photos";
  const ready = tool === "pages" ? picked.length > 0 : items.length > 0;
  return (
    <div className="ft">
      <div className="page-head"><div><h1 className="page-title">파일 변환</h1><p className="page-sub">PDF를 합치고 나누거나, 사진 용량과 형식을 바꿔요. 파일은 서버로 가지 않고 이 기기에서만 바뀌어요.</p></div></div>
      <div className="ft-tools" role="group" aria-label="무엇을 할까요">
        {TOOLS.map((x) => <button type="button" key={x.id} className={`card${x.id === tool ? " on" : ""}`} aria-pressed={x.id === tool} disabled={!!say} onClick={() => choose(x.id)}><Icon name={x.icon} /><span><b>{x.name}</b><small>{x.hint}</small></span></button>)}
      </div>

      <section className="card ft-work" aria-label={t.name}>
        <button type="button" className={`ft-drop${over ? " over" : ""}${items.length ? " slim" : ""}`} disabled={!!say} onClick={() => input.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); if (!say) add(Array.from(e.dataTransfer.files)); }}>
          <Icon name="plus" /><b>{!items.length ? t.pick : t.many ? "더 넣기" : "다른 PDF 고르기"}</b>{!items.length && !phone && <small>여기로 끌어다 놓아도 돼요</small>}
        </button>
        <input ref={input} type="file" hidden accept={t.accept} multiple={t.many} onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; if (l.length) add(l); }} />

        {items.length > 0 && <ul className="ft-files">{items.map((x, i) => <li key={x.key}>
          <span className="n">{x.file.name}<small>{mb(x.file.size)}</small></span>
          {tool === "merge" && items.length > 1 && <><button type="button" aria-label={`${x.file.name} 위로`} disabled={!i || !!say} onClick={() => move(i, -1)}>↑</button><button type="button" aria-label={`${x.file.name} 아래로`} disabled={i === items.length - 1 || !!say} onClick={() => move(i, 1)}>↓</button></>}
          <button type="button" aria-label={`${x.file.name} 빼기`} disabled={!!say} onClick={() => setItems((v) => v.filter((y) => y.key !== x.key))}>×</button>
        </li>)}</ul>}

        {items.length > 0 && <fieldset disabled={!!say}>
          {tool === "merge" && files.some((f) => !isPdf(f)) && <Seg label="사진이 들어갈 쪽" value={fit} set={setFit} opts={[["a4", "A4에 맞추기"], ["photo", "여백 없이"]]} />}
          {tool === "image" && <>
            <Seg label="형식" value={type} set={setType} opts={[["jpeg", "JPG"], ["png", "PNG"], ["webp", "WebP"]]} />
            <Seg label="긴 변 크기" value={edge} set={setEdge} opts={[[0, "그대로"], [2560, "2560"], [1920, "1920"], [1080, "1080"]]} />
            <Seg label="한 장 용량" value={limit} set={setLimit} opts={[[0, "제한 없음"], [2097152, "2MB 아래"], [1048576, "1MB 아래"], [512000, "500KB 아래"]]} />
            {type !== "png" && <Seg label="화질" value={quality} set={setQuality} opts={[[0.92, "선명하게"], [0.85, "보통"], [0.7, "작게"]]} />}
            <p className="ft-hint">{type === "png" ? "PNG는 글씨·로고에 좋고, 사진은 오히려 커질 수 있어요." : "찍은 곳 같은 촬영 정보는 지워져요."}</p>
          </>}
          {tool === "shrink" && <><Seg label="얼마나 줄일까요" value={how} set={setHow} opts={[["clear", "선명하게"], ["small", "작게"], ["flat", "쪽을 그림으로"]]} />
            <p className="ft-hint">{how === "flat" ? "위 두 가지로 줄지 않을 때 써요. 쪽마다 그림 한 장이 돼서 글자를 복사하거나 검색할 수 없어요." : "안에 든 사진만 줄이고 글자는 그대로 둬요."}</p></>}
          {tool === "photos" && <><Seg label="형식" value={ptype} set={setPtype} opts={[["jpeg", "JPG"], ["png", "PNG"]]} /><Seg label="크기" value={pedge} set={setPedge} opts={[[1600, "보통"], [2400, "크게"], [3500, "인쇄용"]]} /></>}
          {tool === "pages" && (!pages.length ? <p className="ft-hint">쪽을 불러오는 중…</p> : <>
            <div className="ft-pick"><b>{pages.length}쪽 중 {picked.length}쪽 골랐어요</b><button type="button" onClick={() => setPages((v) => v.map((p) => ({ ...p, on: picked.length < v.length })))}>{picked.length < pages.length ? "모두 고르기" : "모두 빼기"}</button></div>
            <ul className="ft-pages">{pages.map((p, i) => <li key={i} className={p.on ? "on" : ""}>
              <button type="button" className="pg" aria-pressed={p.on} aria-label={`${i + 1}쪽`} onClick={() => setPages((v) => v.map((x, k) => (k === i ? { ...x, on: !x.on } : x)))}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {p.src && <img src={p.src} alt="" style={{ transform: `rotate(${p.turn}deg)` }} />}</button>
              <span>{i + 1}쪽<button type="button" aria-label={`${i + 1}쪽 오른쪽으로 돌리기`} onClick={() => setPages((v) => v.map((x, k) => (k === i ? { ...x, turn: (x.turn + 90) % 360 } : x)))}>⟳</button></span>
            </li>)}</ul>
            <Seg label="저장" value={each ? 1 : 0} set={(v) => setEach(!!v)} opts={[[0, "고른 쪽을 한 파일로"], [1, "한 쪽씩 따로"]]} /></>)}
        </fieldset>}

        {err && <p className="err-msg" role="alert">{err}</p>}
        {items.length > 0 && (say ? <div className="ft-run"><p role="status">{say}</p><button type="button" className="btn btn-line" onClick={() => { stop.current = true; setSay("멈추는 중"); }}>그만하기</button></div>
          : !done && <button type="button" className="btn btn-primary btn-lg" disabled={!ready} onClick={run}>{{ merge: files.length > 1 ? `${files.length}개 합치기` : "PDF로 만들기", image: `${items.length}장 바꾸기`, shrink: "용량 줄이기", pages: `${picked.length}쪽 만들기`, photos: "사진으로 바꾸기" }[tool]}</button>)}
      </section>

      {done && <section ref={out} className="card ft-done" aria-label="결과">
        <h2>다 됐어요</h2>
        <p role="status">{n > 1 ? `파일 ${n}개 · ` : ""}{done.before > 0 && after < done.before ? <>{mb(done.before)} → <b>{mb(after)}</b> ({Math.round((1 - after / done.before) * 100)}% 줄었어요)</> : <b>{mb(after)}</b>}</p>
        {done.note && <p className="ft-hint">{done.note}</p>}
        {n === 1 ? <button type="button" className="btn btn-primary btn-lg" onClick={() => saveFile(done.list[0].blob, done.list[0].name)}>저장하기</button> : <>
          {/* 휴대폰은 한 번에 보낼 수 있는 장수가 정해져 있어 열 장씩 */}
          {phone && photosOut && Array.from({ length: Math.ceil(n / 10) }, (_, i) => done.list.slice(i * 10, i * 10 + 10)).map((part, i) => <button key={i} type="button" className={`btn btn-lg ${sent.includes(i) ? "btn-line" : "btn-primary"}`} onClick={async () => { if (await saveFiles(part)) setSent((s) => [...s, i]); }}>{n <= 10 ? "사진 앱에 저장" : `${i * 10 + 1}~${i * 10 + part.length}번째 저장`}{sent.includes(i) && " ✓"}</button>)}
          <button type="button" className={`btn btn-lg ${phone && photosOut ? "btn-line" : "btn-primary"}`} onClick={saveZip}>압축 파일로 모두 저장</button>
          <ul className="ft-files">{done.list.map((x) => <li key={x.name}><span className="n">{x.name}<small>{mb(x.blob.size)}</small></span><button type="button" className="t" onClick={() => saveFile(x.blob, x.name)}>저장</button></li>)}</ul></>}
      </section>}
    </div>
  );
}
