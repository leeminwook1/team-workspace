import { VIDEO_EDITOR } from "./videoEditor";

/** 편집대를 새 창으로 열고 재료를 넘긴다. 누른 바로 그 순간에 불러야 팝업 차단에 걸리지 않는다. 멈추려면 돌려준 함수를 부른다 */
export function sendReel(data: object, on: { sent: () => void; fail: (why: string) => void }): () => void {
  const job = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;
  const win = window.open(`${VIDEO_EDITOR}/?from=hub&job=${job}`, "_blank");
  if (!win) { on.fail("새 창이 막혔어요. 주소창 옆에서 팝업을 허용한 뒤 다시 눌러 주세요."); return () => {}; }
  let over = false;
  const onMessage = (e: MessageEvent) => {
    if (e.origin !== VIDEO_EDITOR || e.source !== win || e.data?.job !== job) return;
    if (e.data.type === "ready") win.postMessage({ app: "hub", type: "reel", v: 1, job, ...data }, VIDEO_EDITOR);
    if (e.data.type === "received" && !over) { stop(); on.sent(); }
  };
  const end = (why: string) => { if (!over) { stop(); on.fail(why); } };
  const watch = setInterval(() => { if (win.closed) end("영상 편집 창이 닫혔어요. 다시 만들려면 버튼을 눌러 주세요."); }, 1000);
  const limit = setTimeout(() => end("영상 편집기가 응답하지 않아요. 열린 창을 닫고 다시 눌러 주세요."), 110_000);
  const stop = () => { over = true; window.removeEventListener("message", onMessage); clearInterval(watch); clearTimeout(limit); };
  window.addEventListener("message", onMessage);
  return stop;
}
