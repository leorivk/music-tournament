import type { ReactNode } from "react";
import "./ui.css";

/**
 * 이 화면에서 지금 할 일. 폰에서는 엄지가 닿는 맨 아래에 붙어 있고, PC에서는 놓은 자리에 그대로 있다.
 * note는 왜 지금 누르는지 또는 무엇을 기다리는지 한 줄.
 */
export function Dock({ note, strong, counting, children }: { note?: ReactNode; strong?: boolean; counting?: boolean; children?: ReactNode }) {
  return (
    <div className="dock" role="group" aria-label="지금 할 일">
      {note && (
        <p className={`dock-note${strong ? " strong" : ""}`} role={counting ? undefined : "status"}>
          {note}
        </p>
      )}
      {children && <div className="dock-row">{children}</div>}
    </div>
  );
}
