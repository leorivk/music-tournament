// 미리보기 브랜치 전용. 한 브라우저에서 여러 명이 따로 해 볼 수 있게, 이름마다 저장 공간을 나눈다.
// 이름은 방 코드이기도 하다: /?t=host1 로 시작하면 방 주소가 /r/HOST1, 큰 화면이 /tv/HOST1 이라 링크를 따라가도 이름이 이어진다.
const inPath = location.pathname.match(/^\/(?:r|tv|h)\/([A-Za-z0-9]+)/)?.[1].toUpperCase();
const q = new URLSearchParams(location.search).get("t")?.toUpperCase().replace(/[^A-Z0-9]/g, "");
export const T = inPath ? (inPath === "DEMO" ? "" : inPath) : q || (sessionStorage.getItem("who") ?? "");
sessionStorage.setItem("who", T);

if (T) {
  const p = Storage.prototype;
  const { getItem, setItem, removeItem } = p;
  const k = (key: string) => (key.startsWith("mt:") ? `${T}|${key}` : key);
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
