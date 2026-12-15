import type { BracketData, Song } from "../../shared/types";

// 라운드별 대진표
export function Bracket({ data, songs }: { data: BracketData; songs: Record<string, Song> }) {
  const name = (id: string | null) => (id ? (songs[id]?.title ?? "?") : "");
  return (
    <div className="bracket">
      {data.roundLabels.map((label, r) => (
        <div className="bracket-round" key={r}>
          <h4>{label}</h4>
          {data.matches
            .filter((m) => m.round === r)
            .map((m) => (
              <div className={`bracket-match${m.id === data.currentMatchId ? " current" : ""}`} key={m.id}>
                {m.isBye ? (
                  <>
                    <div className="slot win">{name(m.a)}</div>
                    <div className="slot muted">부전승</div>
                  </>
                ) : (
                  (["a", "b"] as const).map((side) => {
                    const id = m[side];
                    const cls = m.winner ? (m.winner === id ? " win" : " lose") : "";
                    return (
                      <div key={side} className={`slot${cls}`}>
                        {name(id) || <span className="muted">?</span>}
                      </div>
                    );
                  })
                )}
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}
