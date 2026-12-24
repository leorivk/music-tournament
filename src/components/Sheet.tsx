import { useLayoutEffect, useRef, type ReactNode } from "react";
import "./ui.css";

/**
 * 보던 화면 위에 한 겹 올라오는 창. 폰에서는 아래에서 올라오고 PC에서는 가운데에 뜬다.
 * 뒤 화면이 그대로 있어서 닫으면 하던 자리로 돌아온다. Esc, 바깥 누르기, 닫은 뒤 포커스 돌려주기는 <dialog>가 맡는다.
 */
export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  // 창 안에서 누르고 바깥에서 뗀 경우(글자를 드래그로 고르다 나간 경우)는 닫지 않는다
  const downOutside = useRef(false);
  useLayoutEffect(() => {
    const d = ref.current;
    d?.showModal();
    // 닫기 버튼에 포커스가 가 있으면 엔터 한 번에 창이 닫힌다
    d?.focus();
    return () => d?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={`sheet${wide ? " wide" : ""}`}
      aria-label={title}
      tabIndex={-1}
      onCancel={(e) => {
        e.preventDefault();
        // 적던 칸이 있으면 칸을 벗어난 것으로 해서, 적은 것이 저장된 뒤에 닫힌다
        (document.activeElement as HTMLElement | null)?.blur();
        onClose();
      }}
      onMouseDown={(e) => {
        downOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && downOutside.current) onClose();
        downOutside.current = false;
      }}
    >
      <div className="sheet-body">
        <header className="sheet-head">
          <h2>{title}</h2>
          <button type="button" className="ghost" onClick={onClose}>
            닫기
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
