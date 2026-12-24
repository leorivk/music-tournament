import { useMemo } from "react";
import { qrMatrix } from "../qr";

/** 주소를 담은 QR 코드. 어두운 화면에서도 카메라가 읽게 흰 바탕과 여백을 같이 그린다. */
export function Qr({ text, label, className = "" }: { text: string; label: string; className?: string }) {
  const m = useMemo(() => qrMatrix(text), [text]);
  if (!m) return null;
  const size = m.length + 6;
  const d = m.flatMap((row, r) => row.map((on, c) => (on ? `M${c + 3} ${r + 3}h1v1h-1z` : ""))).join("");
  return (
    <svg className={`qr ${className}`} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label={label}>
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}
