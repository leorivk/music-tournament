import { useEffect } from "react";
import { tokens } from "./api";
import { Link, navigate, usePath } from "./router";
import Home from "./pages/Home";
import Room from "./pages/Room";

// 화면은 두 개뿐: 처음 화면과 방 화면.
export default function App() {
  const path = usePath();
  const host = path.match(/^\/h\/([A-Za-z0-9]+)/);
  const room = path.match(/^\/r\/([A-Za-z0-9]+)/);

  // 예전 호스트 링크(/h/코드#k=토큰)는 토큰만 저장하고 방 화면으로 보낸다.
  useEffect(() => {
    if (!host) return;
    const code = host[1].toUpperCase();
    const k = new URLSearchParams(location.hash.slice(1)).get("k");
    if (k) tokens.setHost(code, k);
    navigate(`/r/${code}`, true);
  }, [host?.[1]]); // eslint-disable-line react-hooks/exhaustive-deps

  if (host) return null;
  if (room) return <Room code={room[1].toUpperCase()} />;
  if (path === "/" || path === "") return <Home />;
  return (
    <main className="page narrow">
      <h1>페이지를 찾지 못했어요</h1>
      <p>
        <Link href="/">처음으로</Link>
      </p>
    </main>
  );
}
