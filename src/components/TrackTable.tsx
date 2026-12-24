import { fillThumb } from "../thumb";
import type { ReactNode } from "react";
import type { Song } from "../../shared/types";
import { fmtTime } from "../api";

// PC 화면의 곡 목록: 스포티파이 앨범 트랙 목록처럼 번호, 제목, 아티스트, 낸 사람, 길이를 열로 나눈다.
// 낸 사람 열은 서버가 낸 사람(닉네임)을 보내 준 경우에만 생긴다. 본명은 여기 나오지 않는다.
export interface TrackRow {
  song: Song;
  /** 맨 오른쪽 버튼(빼기 등) */
  action?: ReactNode;
  /** 첫 열에 번호 대신 보여 줄 값(결과 화면의 '우승', '공동 3위') */
  no?: ReactNode;
  /** 우승곡 */
  top?: boolean;
}

export function TrackTable({ rows, noLabel }: { rows: TrackRow[]; noLabel?: string }) {
  const showSubmitter = rows.some((r) => r.song.submitter);
  // 버튼이 있는 표에만 마지막 열을 둔다. '정말 빼기'를 펼쳐도 다른 열이 밀리지 않게 너비를 고정한다.
  const showAction = rows.some((r) => r.action);
  // 유튜브 곡은 길이를 모를 때가 많다. 아는 곡이 하나도 없으면 빈 열을 두지 않는다
  const showLength = rows.some((r) => r.song.durationSeconds);
  // 번호 · 제목 · 아티스트 · (낸 사람) · 길이 · 버튼
  const template = [
    noLabel ? "6.5rem" : "2.5rem",
    "minmax(0, 3fr)",
    "minmax(0, 1.5fr)",
    showSubmitter ? "minmax(0, 1fr)" : "",
    showLength ? "4rem" : "",
    showAction ? "10.5rem" : "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={`track-table${noLabel ? " ranked" : ""}`} role="table" style={{ "--cols": template } as React.CSSProperties}>
      <div className="track-head" role="row">
        <span role="columnheader">{noLabel ?? "#"}</span>
        <span role="columnheader">제목</span>
        <span role="columnheader">아티스트</span>
        {showSubmitter && <span role="columnheader">낸 사람</span>}
        {showLength && (
          <span role="columnheader" className="num">
            길이
          </span>
        )}
        {showAction && (
          <span role="columnheader" className="sr-only">
            관리
          </span>
        )}
      </div>
      {rows.map(({ song, action, no, top }, i) => (
        <div key={song.id} className="track-row" role="row">
          <span className={`track-no${top ? " top" : ""}`} role="cell">
            {no ?? i + 1}
          </span>
          <span className="track-main" role="cell">
            {song.thumbnail ? <img className="track-thumb" src={fillThumb(song.thumbnail)} alt="" loading="lazy" /> : <span className="track-thumb" />}
            <span className="track-text">
              <span className="track-title" title={song.title}>
                {song.title}
              </span>
              {song.platform === "youtube" && song.startSeconds > 0 && <span className="track-sub">{fmtTime(song.startSeconds)}부터</span>}
            </span>
          </span>
          <span className="track-artist" role="cell" title={song.artist ?? ""}>
            {song.artist ?? ""}
          </span>
          {showSubmitter && (
            <span className="track-submitter" role="cell">
              {song.submitter ?? ""}
            </span>
          )}
          {showLength && (
            <span className="track-len num" role="cell">
              {song.durationSeconds ? fmtTime(song.durationSeconds) : ""}
            </span>
          )}
          {showAction && (
            <span className="track-action" role="cell">
              {action}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
