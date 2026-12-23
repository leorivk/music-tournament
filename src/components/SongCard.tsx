import type { ReactNode } from "react";
import type { Song } from "../../shared/types";
import { fmtTime } from "../api";
import { fillThumb } from "../thumb";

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
