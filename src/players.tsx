// 유튜브 IFrame Player API와 스포티파이 Embed iFrame API를 감싼 플레이어.
// 두 플랫폼 모두 공식 임베드 플레이어로만 재생한다(음원을 직접 다루지 않음).

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { Song } from "../shared/types";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
    onSpotifyIframeApiReady?: (api: any) => void;
  }
}

let ytPromise: Promise<any> | null = null;
function loadYouTube(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!ytPromise) {
    ytPromise = new Promise((resolve) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prev?.();
        resolve(window.YT);
      };
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      document.head.appendChild(s);
    });
  }
  return ytPromise;
}

let spotifyPromise: Promise<any> | null = null;
function loadSpotify(): Promise<any> {
  if (!spotifyPromise) {
    spotifyPromise = new Promise((resolve) => {
      window.onSpotifyIframeApiReady = (api) => resolve(api);
      const s = document.createElement("script");
      s.src = "https://open.spotify.com/embed/iframe-api/v1";
      s.async = true;
      document.head.appendChild(s);
    });
  }
  return spotifyPromise;
}

export interface PlayerHandle {
  /** 처음(하이라이트 시작점)부터 재생 */
  playFromStart(): void;
  /** 멈췄으면 이어서, 재생 중이면 멈춤 */
  toggle(): void;
  pause(): void;
}

export interface PlayerInfo {
  playing: boolean;
  /** 스포티파이가 알려 주는 재생 가능 길이(초). 30 근처면 미리듣기만 나오는 것 */
  durationSeconds?: number;
  error?: string;
}

interface Props {
  song: Song;
  /** 0이면 끝까지 */
  clipSeconds: number;
  onInfo?: (info: PlayerInfo) => void;
  height?: number;
}

const YT_ERRORS: Record<number, string> = {
  2: "영상 주소가 잘못됐어요.",
  5: "이 브라우저에서 재생할 수 없는 영상이에요.",
  100: "삭제됐거나 비공개가 된 영상이에요.",
  101: "영상 주인이 다른 사이트 재생을 막았어요.",
  150: "영상 주인이 다른 사이트 재생을 막았어요.",
};

export const SongPlayer = forwardRef<PlayerHandle, Props>(function SongPlayer({ song, clipSeconds, onInfo, height }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const playingRef = useRef(false);
  const startedRef = useRef(false);
  const infoRef = useRef(onInfo);
  infoRef.current = onInfo;

  const start = song.platform === "youtube" ? song.startSeconds : 0;
  const end = clipSeconds > 0 ? start + clipSeconds : undefined;

  useEffect(() => {
    const host = hostRef.current!;
    // 플레이어 API가 이 요소를 iframe으로 바꿔 버리므로 React가 모르는 자식 요소를 따로 만든다.
    const mount = document.createElement("div");
    host.appendChild(mount);
    let cancelled = false;
    playingRef.current = false;
    startedRef.current = false;

    if (song.platform === "youtube") {
      loadYouTube().then((YT) => {
        if (cancelled) return;
        playerRef.current = new YT.Player(mount, {
          width: "100%",
          height: "100%",
          videoId: song.externalId,
          playerVars: { start, end, playsinline: 1, rel: 0, modestbranding: 1 },
          events: {
            onStateChange: (e: any) => {
              const playing = e.data === YT.PlayerState.PLAYING;
              playingRef.current = playing;
              if (playing) startedRef.current = true;
              infoRef.current?.({ playing });
            },
            onError: (e: any) => infoRef.current?.({ playing: false, error: YT_ERRORS[e.data] ?? `재생 오류(${e.data})` }),
          },
        });
      });
    } else {
      loadSpotify().then((api) => {
        if (cancelled) return;
        api.createController(mount, { uri: `spotify:track:${song.externalId}`, width: "100%", height: height ?? 152 }, (controller: any) => {
          if (cancelled) {
            controller.destroy?.();
            return;
          }
          playerRef.current = controller;
          controller.addListener("playback_update", (e: any) => {
            const { isPaused, isBuffering, position, duration } = e.data ?? {};
            const playing = !isPaused && !isBuffering;
            playingRef.current = !isPaused;
            if (playing) startedRef.current = true;
            infoRef.current?.({ playing: !isPaused, durationSeconds: duration ? duration / 1000 : undefined });
            if (end && !isPaused && position >= end * 1000) controller.pause();
          });
        });
      });
    }

    return () => {
      cancelled = true;
      try {
        if (song.platform === "youtube") playerRef.current?.destroy?.();
        else playerRef.current?.destroy?.();
      } catch {
        /* 무시 */
      }
      playerRef.current = null;
      host.innerHTML = "";
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [song.id, song.externalId, song.platform, start, end]);

  useImperativeHandle(
    ref,
    () => {
      const playFromStart = () => {
        const p = playerRef.current;
        if (!p) return;
        if (song.platform === "youtube") {
          p.loadVideoById?.({ videoId: song.externalId, startSeconds: start, endSeconds: end });
        } else {
          p.seek?.(0);
          p.play?.();
        }
      };
      return {
        playFromStart,
        toggle() {
          const p = playerRef.current;
          if (!p) return;
          if (!startedRef.current) return playFromStart();
          if (song.platform === "youtube") {
            if (playingRef.current) p.pauseVideo?.();
            else p.playVideo?.();
          } else {
            p.togglePlay?.();
          }
        },
        pause() {
          const p = playerRef.current;
          if (!p) return;
          if (song.platform === "youtube") p.pauseVideo?.();
          else if (playingRef.current) p.pause?.();
        },
      };
    },
    [song.platform, song.externalId, start, end],
  );

  return <div ref={hostRef} className={`player player-${song.platform}`} style={height ? { height } : undefined} />;
});
