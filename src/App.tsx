import { Link, usePath } from "./router";
import Home from "./pages/Home";
import Join from "./pages/Join";
import Host from "./pages/Host";
import Play from "./pages/Play";
import Result from "./pages/Result";

export default function App() {
  const path = usePath();
  let m: RegExpMatchArray | null;

  if ((m = path.match(/^\/h\/([A-Za-z0-9]+)\/play\/?$/))) return <Play code={m[1].toUpperCase()} />;
  if ((m = path.match(/^\/h\/([A-Za-z0-9]+)\/?$/))) return <Host code={m[1].toUpperCase()} />;
  if ((m = path.match(/^\/r\/([A-Za-z0-9]+)\/result\/?$/))) return <Result code={m[1].toUpperCase()} />;
  if ((m = path.match(/^\/r\/([A-Za-z0-9]+)\/?$/))) return <Join code={m[1].toUpperCase()} />;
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
