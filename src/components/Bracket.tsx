import { useEffect, useRef } from "react";
import type { BracketData, Song } from "../../shared/types";

// 라운드별 대진표
export function Bracket({ data, songs }: { data: BracketData; songs: Record<string, Song> }) {
  const name = (id: string | null) => (id ? (songs[id]?.title ?? "?") : "");
  // 옆으로 긴 대진표는 지금 겨루는 곳부터 보인다
  const now = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // 새 브라우저에서는 값을 돌려주는 함수라, 그대로 돌려주면 창을 닫을 때 화면이 멈춘다
    now.current?.scrollIntoView({ block: "nearest", inline: "center" });
  }, []);
  const byes = (r: number) => data.matches.filter((m) => m.round === r && m.isBye).length;
  return (
    <div className="bracket">
      {data.roundLabels.map((label, r) => (
        <div className="bracket-round" key={r}>
          <h4>{label}</h4>
          {/* 겨루지 않고 올라간 곡은 다음 칸에 그대로 나오므로 몇 곡인지만 적는다 */}
          {byes(r) > 0 && <p className="muted small">{byes(r)}곡은 바로 올라가요</p>}
          {data.matches
            .filter((m) => m.round === r && !m.isBye)
            .map((m) => (
              <div ref={m.id === data.currentMatchId ? now : undefined} className={`bracket-match${m.id === data.currentMatchId ? " current" : ""}`} key={m.id}>
                {(["a", "b"] as const).map((side) => {
                  const id = m[side];
                  const cls = m.winner ? (m.winner === id ? " win" : " lose") : "";
                  return (
                    <div key={side} className={`slot${cls}`}>
                      {name(id) || <span className="muted">?</span>}
                    </div>
                  );
                })}
              </div>
            ))}
        </div>
      ))}
    </div>
  );
}
