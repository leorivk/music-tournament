import { lazy, Suspense, useEffect } from "react";
import { tokens, useProfile } from "./api";
import { Link, navigate, usePath } from "./router";
import { Boundary, LostBar, Notice } from "./components/States";
import { Shell } from "./components/Shell";
import Lobby from "./pages/Lobby";
import Room from "./pages/Room";
import Welcome from "./pages/Welcome";

// 관리자 화면은 거의 아무도 안 들어가니 따로 떼어 내서 필요할 때만 받는다
// 큰 화면(TV)은 참가하는 폰에서는 필요 없다
const Screen = lazy(() => import("./pages/Screen"));
const Admin = lazy(() => import("./pages/Admin"));

// 처음엔 본명·닉네임을 한 번 받고, 그다음 방 목록 → 방.
export default function App() {
  return (
    <Boundary>
      <Pages />
      <LostBar />
    </Boundary>
  );
}

function Pages() {
  const path = usePath();
  const profile = useProfile();
  const host = path.match(/^\/h\/([A-Za-z0-9]+)/);
  const tv = path.match(/^\/tv\/([A-Za-z0-9]+)/);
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
  // 관리자 화면은 내 정보 없이 비밀번호로만 들어간다
  if (path === "/admin" || path === "/admin/") return (
      <Suspense fallback={<main className="page narrow-skel muted">관리자 화면을 여는 중…</main>}>
        <Admin />
      </Suspense>
    );
  // 큰 화면은 TV에 연결한 노트북에서 주소만 치고 여니 내 정보를 묻지 않는다
  if (tv) return (
      <Suspense fallback={<main className="tv" aria-busy="true" />}>
        <Screen code={tv[1].toUpperCase()} />
      </Suspense>
    );
  if (!profile) return <Welcome code={room?.[1].toUpperCase()} />;
  if (room) {
    const code = room[1].toUpperCase();
    return (
      <Shell>
        <Room key={code} code={code} />
      </Shell>
    );
  }
  if (path === "/" || path === "")
    return (
      <Shell>
        <Lobby />
      </Shell>
    );
  return (
    <main className="page narrow">
      <Notice
        title="없는 페이지예요"
        action={
          <Link className="button primary" href="/">
            방 목록 보기
          </Link>
        }
      >
        주소가 조금 다른 것 같아요.
      </Notice>
    </main>
  );
}
