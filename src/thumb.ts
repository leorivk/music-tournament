// 유튜브 hqdefault 썸네일은 4:3 안에 16:9 영상이 들어 있어 위아래에 검은 띠가 있다.
// 정사각형이나 작은 칸에 꽉 채울 때는 띠가 없는 16:9 mqdefault를 쓴다.
export function fillThumb(url: string): string {
  return url.replace(/^(https:\/\/i\.ytimg\.com\/vi\/[^/]+\/)(?:hq|sd)default\.jpg$/, "$1mqdefault.jpg");
}
