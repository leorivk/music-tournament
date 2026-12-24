import { useEffect, useState } from "react";

// 화면마다 몇 초에 한 번씩 새로 불러온다. 그 결과를 여기에 모아서, 연결이 끊긴 동안 어느 화면에서나 같은 알림을 보여 준다.
let misses = 0;
let lost = false;
const listeners = new Set<(v: boolean) => void>();
const retries = new Set<() => void>();

function set(next: boolean) {
  if (next === lost) return;
  lost = next;
  listeners.forEach((f) => f(lost));
}

/** 불러오기가 됐는지 알린다. 한 번 놓친 건 넘어가고, 이어서 두 번 놓치면 끊긴 것으로 본다 */
export function reported(ok: boolean) {
  misses = ok ? 0 : misses + 1;
  set(misses >= 2);
}

/** 지금 바로 다시 불러온다 */
export const retryNow = () => retries.forEach((f) => f());

/** 다시 시도할 때, 인터넷이 돌아왔을 때 부를 일을 맡긴다 */
export function useRetry(run: () => void) {
  useEffect(() => {
    retries.add(run);
    window.addEventListener("online", run);
    return () => {
      retries.delete(run);
      window.removeEventListener("online", run);
    };
  }, [run]);
}

export function useLost(): boolean {
  const [value, setValue] = useState(lost);
  useEffect(() => {
    setValue(lost);
    listeners.add(setValue);
    return () => void listeners.delete(setValue);
  }, []);
  return value;
}

/** 기다린 지 ms가 지나면 true */
export function useSlow(waiting: boolean, ms: number): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const t = window.setTimeout(() => setSlow(true), ms);
    return () => window.clearTimeout(t);
  }, [waiting, ms]);
  return slow;
}
