import type { BracketView } from "../../shared/types";

// 라운드별로 대결을 나열하는 대진표
export function Bracket({ view, highlight }: { view: BracketView; highlight?: number | null }) {
  const rounds = view.roundLabels.map((label, r) => ({
    label,
    matches: view.matches.filter((m) => m.round === r),
  }));
  const name = (id: string | null) => (id ? (view.songs[id]?.title ?? "?") : "");
  return (
    <div className="bracket">
      {rounds.map((round, r) => (
        <div className="bracket-round" key={r}>
          <h3>{round.label}</h3>
          {round.matches.map((m) =>
            m.isBye ? (
              <div className="bracket-match bye" key={m.id}>
                <div className="slot win">{name(m.a)}</div>
                <div className="slot muted">부전승</div>
              </div>
            ) : (
              <div className={`bracket-match${m.id === highlight ? " current" : ""}`} key={m.id}>
                <div className={`slot${m.winner && m.winner === m.a ? " win" : ""}${m.winner && m.winner !== m.a ? " lose" : ""}`}>
                  {name(m.a) || <span className="muted">?</span>}
                </div>
                <div className={`slot${m.winner && m.winner === m.b ? " win" : ""}${m.winner && m.winner !== m.b ? " lose" : ""}`}>
                  {name(m.b) || <span className="muted">?</span>}
                </div>
              </div>
            ),
          )}
        </div>
      ))}
    </div>
  );
}
