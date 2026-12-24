import type { ReactNode } from "react";
import type { Song } from "../../shared/types";
import { fmtTime } from "../api";
import { fillThumb } from "../thumb";

/** 여기서 못 트는 곡도 같이 들을 수는 있게 원래 자리로 보낸다 */
export const originalLink = (s: Pick<Song, "platform" | "externalId" | "startSeconds">) =>
  s.platform === "youtube" ? `https://www.youtube.com/watch?v=${s.externalId}&t=${s.startSeconds}s` : `https://open.spotify.com/track/${s.externalId}`;

export function PlatformBadge({ platform }: { platform: Song["platform"] }) {
  return <span className="badge">{platform === "youtube" ? "YouTube" : "Spotify"}</span>;
}

export function SongCard({ song, children, tag, top }: { song: Song; children?: ReactNode; tag?: ReactNode; top?: boolean }) {
  return (
    <div className="song-card">
      {song.thumbnail ? <img className="thumb" src={fillThumb(song.thumbnail)} alt="" loading="lazy" /> : <div className="thumb" />}
      <div className="song-meta">
        <div className="song-title" title={song.title}>
          {song.title}
        </div>
        <div className="song-sub">
          {song.artist && <span>{song.artist}</span>}
          <PlatformBadge platform={song.platform} />
          {song.platform === "youtube" && song.startSeconds > 0 && <span>{fmtTime(song.startSeconds)}부터</span>}
        </div>
        {song.submitter && <div className="submitter">{song.submitter}</div>}
      </div>
      {tag && <div className={`song-tag${top ? " top" : ""}`}>{tag}</div>}
      {children}
    </div>
  );
}
