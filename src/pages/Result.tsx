import { useEffect, useState } from "react";
import type { ResultView } from "../../shared/types";
import { api, copyText } from "../api";
import { Bracket } from "../components/Bracket";
import { SongCard } from "../components/SongCard";
import { SongPlayer } from "../players";
import { Link } from "../router";

// 결과 화면: 우승곡, 누가 어떤 곡을 냈는지, 전체 대진표. 끝난 뒤에는 링크만 있으면 누구나 볼 수 있다.

export default function Result({ code }: { code: string }) {
  const [view, setView] = useState<ResultView | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    api<ResultView>(`/rooms/${code}/result`)
      .then(setView)
      .catch((err) => setError((err as Error).message));
  }, [code]);

  if (error) {
    return (
      <main className="page narrow">
        <p className="error">{error}</p>
        <Link href={`/r/${code}`}>방으로</Link>
      </main>
    );
  }
  if (!view) return <main className="page narrow muted">불러오는 중…</main>;

  const champion = view.champion ? view.songs[view.champion] : null;
  const order = ["우승", "준우승", ...[...view.roundLabels].reverse().slice(1), "추첨에서 빠짐"];
  const rank = (r: string) => {
    const i = order.indexOf(r);
    return i === -1 ? 99 : i;
  };

  return (
    <main className="page">
      <header className="room-head">
        <div className="muted small">곡드컵 결과</div>
        <h1>{view.room.title}</h1>
      </header>

      {champion && (
        <section className="card champion-card">
          <div className="trophy">🏆</div>
          <SongCard song={champion} />
          <div className="champion-player">
            <SongPlayer song={champion} clipSeconds={0} height={152} />
          </div>
        </section>
      )}

      <section className="card">
        <h2>누가 어떤 곡을 냈을까</h2>
        <div className="submitters">
          {view.submitters
            .slice()
            .sort((x, y) => Math.min(...x.songs.map((s) => rank(s.reached))) - Math.min(...y.songs.map((s) => rank(s.reached))))
            .map((p) => (
              <div className="submitter-block" key={p.nickname}>
                <h3>{p.nickname}</h3>
                {p.songs
                  .slice()
                  .sort((a, b) => rank(a.reached) - rank(b.reached))
                  .map((s) => (
                    <div className="submitter-song" key={s.id}>
                      <span className={`reached${s.reached === "우승" ? " gold" : ""}`}>{s.reached}</span>
                      <span>{view.songs[s.id]?.title}</span>
                    </div>
                  ))}
              </div>
            ))}
        </div>
      </section>

      <section className="card">
        <h2>대진표</h2>
        <Bracket view={view} />
      </section>

      <div className="row center">
        <button
          className="primary"
          onClick={async () => {
            await copyText(location.href);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? "복사했어요" : "결과 링크 복사"}
        </button>
        <Link className="button" href="/">
          새 월드컵 만들기
        </Link>
      </div>
    </main>
  );
}
