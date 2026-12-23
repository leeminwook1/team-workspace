"use client";

import { useEffect, useRef } from "react";
import { openBackClose } from "./backClose";

// 모달 우측 상단 닫기(X) 버튼 — 아이콘 내장(별도 import 불필요)
// 이 컴포넌트를 넣는 것만으로 ESC·오버레이(바깥) 클릭·뒤로 가기 닫기가 함께 붙는다.
// 창 안에 무언가 입력한 뒤에는 바깥을 눌러도 닫히지 않는다 (적던 내용이 사라지지 않게 — X·닫기 버튼으로만).
export function ModalClose({ onClose }: { onClose: () => void }) {
  const btnRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const back = openBackClose(() => onCloseRef.current()); // ESC·뒤로 가기는 맨 위 창만 닫는다 (모달 위 모달 대응)

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && back.isTop()) {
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
      window.removeEventListener("keydown", onKey);
      overlay?.removeEventListener("mousedown", onDown);
      overlay?.removeEventListener("input", onInput);
      back.release();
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
