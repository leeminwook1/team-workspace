// 휴대폰 뒤로 가기 — 창(모달·날짜 창)이 열려 있으면 화면을 떠나지 않고 맨 위 창만 닫는다.
// 창이 열릴 때 주소는 그대로 둔 채 기록을 한 칸 쌓고, 뒤로 가기가 오면 그 칸만 빠지면서 창이 닫힌다.
type Entry = { mark: string; close: () => void; open: boolean };

const stack: Entry[] = []; // 열려 있는 창 — 맨 뒤가 맨 위
let pushed: Entry[] = []; // 기록에 쌓아 둔 칸 — 맨 뒤가 맨 위 (닫혔지만 아직 안 걷은 칸 포함)
const waiting: Entry[] = []; // 기록에 쌓기를 기다리는 창
let going = false; // 우리가 부른 history.go()가 끝나기를 기다리는 중 — 그 popstate는 뒤로 가기로 치지 않는다
let queued = false;
let bound = false;
let seq = 0;

// 칸을 걷는 history.go()는 조금 뒤에 끝난다. 그 사이 "저장하고 다른 화면으로"가 겹치면 이동이 취소되거나 되돌려지므로,
// 그동안의 주소 바꾸기는 잡아 두었다가 끝난 뒤 차례로 한다.
let finish: (() => void) | null = null;
function goBack(n: number) {
  going = true;
  const h = window.history;
  const { pushState, replaceState } = h;
  const held: (() => void)[] = [];
  h.pushState = (...a) => { held.push(() => h.pushState(...a)); };
  h.replaceState = (...a) => { held.push(() => h.replaceState(...a)); };
  const timer = window.setTimeout(() => finish?.(), 1000); // popstate가 끝내 안 오면 풀어 준다
  finish = () => {
    window.clearTimeout(timer);
    finish = null;
    going = false;
    h.pushState = pushState;
    h.replaceState = replaceState;
    held.forEach((f) => f());
    settle();
  };
  h.go(-n);
}

// 닫힌 창의 칸을 걷고, 새로 열린 창의 칸을 쌓는다.
// 창 여러 개가 한꺼번에 닫히거나(닫히는 순서는 제각각) 닫히자마자 다른 창이 열려도 기록이 남지 않게, 모아서 한 번에 처리한다.
function settle() {
  queued = false;
  if (going) return; // 끝나면 popstate에서 다시 부른다
  const top = pushed[pushed.length - 1];
  if (top && window.history.state?.__modal !== top.mark) pushed = []; // 다른 화면으로 이동함 — 지난 칸은 건드리지 않는다
  let n = 0;
  while (pushed.length && !pushed[pushed.length - 1].open) { pushed.pop(); n += 1; }
  if (n) { goBack(n); return; }
  for (const e of waiting.splice(0)) {
    if (!e.open) continue; // 기다리는 사이 이미 닫힘
    try {
      window.history.pushState({ ...(window.history.state ?? {}), __modal: e.mark }, "");
      pushed.push(e);
    } catch { /* 기록을 못 쌓으면 뒤로 가기만 예전처럼 */ }
  }
}
function schedule() {
  if (queued) return;
  queued = true;
  queueMicrotask(settle);
}
function bind() {
  if (bound) return;
  bound = true;
  // 브라우저는 popstate를 등록한 순서대로 알려 준다 — 라우터보다 먼저 받아야 해서 app/layout.tsx의 첫 스크립트가 받아 넘겨준다
  (window as unknown as { __backClose?: (ev: PopStateEvent) => void }).__backClose = (ev) => {
    // 우리가 칸을 걷은 것 — 주소·화면은 그대로라 라우터에 알리지 않는다 (알리면 진행 중인 화면 이동이 취소된다)
    if (finish) { ev.stopImmediatePropagation(); finish(); return; }
    const top = stack[stack.length - 1];
    if (!top) return;
    if (pushed[pushed.length - 1] === top) pushed.pop(); // 이 칸은 뒤로 가기로 이미 빠졌다
    top.close();
  };
}

/** 창을 열 때 부른다. isTop = 맨 위 창인가(ESC용), release = 창이 닫힐 때(effect 정리) 부른다 */
export function openBackClose(close: () => void) {
  const e: Entry = { mark: `m${Date.now()}_${(seq += 1)}`, close, open: true };
  stack.push(e);
  waiting.push(e);
  bind();
  schedule();
  return {
    isTop: () => stack[stack.length - 1] === e,
    release: () => {
      e.open = false;
      const i = stack.indexOf(e);
      if (i >= 0) stack.splice(i, 1);
      schedule();
    },
  };
}
