// 방을 지울 때 다시 적은 방 이름이 맞는지. 화면과 서버가 같은 기준으로 본다.
// 한글이 풀어쓰기로 들어오거나 띄어쓰기가 여러 칸인 것처럼 눈에 안 보이는 차이는 같은 것으로 본다.
const clean = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

export function sameTitle(typed: string, title: string): boolean {
  return clean(typed) === clean(title);
}
