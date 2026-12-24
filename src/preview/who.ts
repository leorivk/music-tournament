// 미리보기 브랜치 전용. 어느 판을 누구로 보고 있는지. 창마다 달라야 해서 window.name에 적는다.
export interface Who {
  world: string;
  as: string;
}
const LAST = "pv:last";
export function readWho(): Who | null {
  const m = window.name.match(/^pv:([a-z0-9-]+):([a-z0-9]+)$/) ?? localStorage.getItem(LAST)?.match(/^pv:([a-z0-9-]+):([a-z0-9]+)$/);
  return m ? { world: m[1], as: m[2] } : null;
}
export function setWho(w: Who) {
  window.name = `pv:${w.world}:${w.as}`;
  if (window.top === window) localStorage.setItem(LAST, window.name);
}
/** 앱이 쓰는 mt: 칸을 판과 사람마다 나눈다 */
export function splitStorage() {
  const p = Storage.prototype;
  const { getItem, setItem, removeItem } = p;
  const k = (key: string) => {
    const w = key.startsWith("mt:") ? readWho() : null;
    return w ? `${w.world}|${w.as}|${key}` : key;
  };
  p.getItem = function (key) {
    return getItem.call(this, k(key));
  };
  p.setItem = function (key, v) {
    setItem.call(this, k(key), v);
  };
  p.removeItem = function (key) {
    removeItem.call(this, k(key));
  };
}
