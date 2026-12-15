import { useEffect, useState } from "react";

// PC처럼 넓은 화면인지. 넓으면 스포티파이 데스크톱 앱처럼 왼쪽 사이드바 배치를 쓴다.
export const WIDE_QUERY = "(min-width: 1024px)";

export function useWide(): boolean {
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia(WIDE_QUERY).matches);
  useEffect(() => {
    const m = window.matchMedia(WIDE_QUERY);
    const on = () => setWide(m.matches);
    on();
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}
