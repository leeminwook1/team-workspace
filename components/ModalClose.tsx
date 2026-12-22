"use client";

import { useEffect, useRef } from "react";

// 열려 있는 모달 스택 — ESC·뒤로 가기는 맨 위 모달만 닫는다 (모달 위 모달 대응)
const modalStack: symbol[] = [];
const closers = new Map<symbol, () => void>();
const popped = new Set<symbol>(); // 뒤로 가기로 닫힌 모달 (닫힐 때 history.back()을 또 부르지 않게)
let skipPop = 0; // 우리가 부른 history.back()으로 생긴 popstate는 건너뛴다
let popBound = false;
let seq = 0;

// 휴대폰 뒤로 가기 — 창이 열려 있으면 화면을 떠나지 않고 맨 위 창만 닫는다.
// 창이 열릴 때 주소는 그대로 둔 채 기록을 한 칸 쌓고, 뒤로 가기가 오면 그 칸만 빠지면서 창이 닫힌다.
function bindPop() {
  if (popBound) return;
  popBound = true;
  window.addEventListener("popstate", () => {
    if (skipPop > 0) { skipPop -= 1; return; }
    const top = modalStack[modalStack.length - 1];
    if (!top) return;
    popped.add(top);
    closers.get(top)?.();
  });
}

// 모달 우측 상단 닫기(X) 버튼 — 아이콘 내장(별도 import 불필요)
// 이 컴포넌트를 넣는 것만으로 ESC·오버레이(바깥) 클릭·뒤로 가기 닫기가 함께 붙는다.
// 창 안에 무언가 입력한 뒤에는 바깥을 눌러도 닫히지 않는다 (적던 내용이 사라지지 않게 — X·닫기 버튼으로만).
export function ModalClose({ onClose }: { onClose: () => void }) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const id = Symbol("modal");
    const mark = `m${Date.now()}_${(seq += 1)}`;
    modalStack.push(id);
    closers.set(id, () => onCloseRef.current());
    bindPop();
    try { window.history.pushState({ ...(window.history.state ?? {}), __modal: mark }, ""); } catch { /* 기록을 못 쌓으면 뒤로 가기만 예전처럼 */ }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && modalStack[modalStack.length - 1] === id) {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKey);

    // 오버레이(모달 바깥) 클릭 → 닫기 — 모달 내부 클릭은 target이 overlay가 아니라 무시됨
    const overlay = btnRef.current?.closest(".modal-overlay") as HTMLElement | null;
    let dirty = false;
    const onInput = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && !["checkbox", "radio", "search"].includes((t as HTMLInputElement).type)))) dirty = true;
    };
    const onDown = (e: MouseEvent) => {
      if (e.target !== overlay) return;
      if (dirty) { // 적던 내용이 있으면 닫지 않고 살짝 흔들어 알려 준다
        const m = overlay?.querySelector(".modal") as HTMLElement | null;
        if (m) { m.classList.remove("modal-nudge"); void m.offsetWidth; m.classList.add("modal-nudge"); }
        return;
      }
      onCloseRef.current();
    };
    overlay?.addEventListener("mousedown", onDown);
    overlay?.addEventListener("input", onInput);

    return () => {
      const i = modalStack.indexOf(id);
      if (i >= 0) modalStack.splice(i, 1);
      closers.delete(id);
      window.removeEventListener("keydown", onKey);
      overlay?.removeEventListener("mousedown", onDown);
      overlay?.removeEventListener("input", onInput);
      // X·ESC·저장으로 닫혔으면 쌓아 둔 기록 한 칸을 되돌린다. 다른 화면으로 이동해서 닫힌 경우(맨 위 기록이 우리 것이 아님)는 건드리지 않는다.
      if (popped.has(id)) popped.delete(id);
      else if (window.history.state?.__modal === mark) { skipPop += 1; window.history.back(); }
    };
  }, []);

  return (
    <button ref={btnRef} type="button" className="modal-x" onClick={onClose} aria-label="닫기">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
        <path d="M6 6l12 12M18 6L6 18" />
      </svg>
    </button>
  );
}
