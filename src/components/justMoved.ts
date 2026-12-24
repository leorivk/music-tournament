import { useEffect, useState } from "react";

/** 넘기는 버튼을 빠르게 두 번 눌러 다음 것까지 지나치지 않게, 화면이 바뀐 직후에는 잠깐 쉰다 */
export function useJustMoved(at: string): boolean {
  const [seen, setSeen] = useState(at);
  useEffect(() => {
    const timer = window.setTimeout(() => setSeen(at), 1200);
    return () => window.clearTimeout(timer);
  }, [at]);
  return seen !== at;
}
