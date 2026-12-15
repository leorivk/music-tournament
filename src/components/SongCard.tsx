import type { ReactNode } from "react";
import type { Song } from "../../shared/types";
import { fmtTime } from "../api";

export function PlatformBadge({ platform }: { platform: Song["platform"] }) {
  return <span className={`badge badge-${platform}`}>{platform === "youtube" ? "YouTube" : "Spotify"}</span>;
}

export function SongCard({ song, children, compact }: { song: Song; children?: ReactNode; compact?: boolean }) {
  return (
    <div className={`song-card${compact ? " compact" : ""}`}>
      {song.thumbnail ? <img className="thumb" src={song.thumbnail} alt="" loading="lazy" /> : <div className="thumb" />}
      <div className="song-meta">
        <div className="song-title" title={song.title}>
          {song.title}
        </div>
        <div className="song-sub">
          <PlatformBadge platform={song.platform} />
          {song.artist && <span className="artist">{song.artist}</span>}
          {song.platform === "youtube" && song.startSeconds > 0 && <span className="muted">{fmtTime(song.startSeconds)}부터</span>}
          {song.submitter && <span className="submitter">{song.submitter} 님이 냄</span>}
        </div>
        {children}
      </div>
    </div>
  );
}
