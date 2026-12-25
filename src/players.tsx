// 유튜브 IFrame Player API와 스포티파이 Embed iFrame API를 감싼 플레이어.
// 두 플랫폼 모두 공식 임베드 플레이어로만 재생한다(음원을 직접 다루지 않음).

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { Song } from "../shared/types";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
    onSpotifyIframeApiReady?: (api: any) => void;
  }
}

/** 플레이어 스크립트를 받는다. 못 받거나 너무 늦으면 실패로 끝내고, 다음에 부르면 처음부터 다시 받는다 */
function once(src: string, arm: (ready: (api: any) => void) => void): () => Promise<any> {
  let p: Promise<any> | null = null;
  // 너무 늦게 와서 실패로 끝낸 뒤에라도 왔으면, 다음에는 이것을 쓴다
  let got: any = null;
  return () =>
    got ? Promise.resolve(got) :
    (p ??= new Promise<any>((resolve, reject) => {
      const s = document.createElement("script");
      const fail = () => {
        p = null;
        s.remove();
        reject(new Error("플레이어를 불러오지 못했어요."));
      };
      const timer = window.setTimeout(fail, 12_000);
      arm((api) => {
        window.clearTimeout(timer);
        got = api;
        resolve(api);
      });
      s.src = src;
      s.async = true;
      s.onerror = () => {
        window.clearTimeout(timer);
        fail();
      };
      document.head.appendChild(s);
    }));
}

const fetchYouTube = once("https://www.youtube.com/iframe_api", (ready) => {
  window.onYouTubeIframeAPIReady = () => ready(window.YT);
});
const loadYouTube = (): Promise<any> => (window.YT?.Player ? Promise.resolve(window.YT) : fetchYouTube());
const loadSpotify = once("https://open.spotify.com/embed/iframe-api/v1", (ready) => {
  window.onSpotifyIframeApiReady = ready;
});

export interface PlayerHandle {
  /** 시작 지점부터 재생. at을 주면 시작 지점을 거기로 옮겨서 */
  playFromStart(at?: number): void;
  /** 멈췄으면 이어서, 재생 중이면 멈춤 */
  toggle(): void;
  pause(): void;
  /** 플레이어를 못 받았을 때 처음부터 다시 받는다 */
  reload(): void;
}

export interface PlayerInfo {
  playing: boolean;
  /** 플레이어가 알려 주는 재생 가능 길이(초) */
  durationSeconds?: number;
  /** 스포티파이에 로그인하지 않은 브라우저라 30초 미리듣기만 나온다. 이때는 시작 지점을 따를 수 없어 미리듣기 처음부터 튼다 */
  preview?: boolean;
  /** 시작점(하이라이트)부터 들은 시간(초) */
  elapsedSeconds?: number;
  /** 정한 시간만큼 다 들었거나 곡이 끝남 */
  ended?: boolean;
  error?: string;
  /** 곡이 아니라 플레이어를 못 받은 것. 다시 불러오면 나올 수 있다 */
  reloadable?: boolean;
}

interface Props {
  song: Song;
  /** 0이면 끝까지 */
  clipSeconds: number;
  onInfo?: (info: PlayerInfo) => void;
  height?: number;
  /** 진행 화면처럼 앱 버튼으로만 조작할 때: 유튜브 자체 조작 막대와 끝 화면 추천을 줄인다 */
  bare?: boolean;
  /** 준비되면 바로 튼다. 그 화면에서 한 번이라도 누른 뒤여야 브라우저가 소리를 허락한다 */
  autoPlay?: boolean;
}

const YT_ERRORS: Record<number, string> = {
  2: "영상 주소가 잘못됐어요.",
  5: "이 브라우저에서 재생할 수 없는 영상이에요.",
  100: "삭제됐거나 비공개가 된 영상이에요.",
  101: "영상 주인이 다른 사이트 재생을 막았어요.",
  150: "영상 주인이 다른 사이트 재생을 막았어요.",
};

export const SongPlayer = forwardRef<PlayerHandle, Props>(function SongPlayer({ song, clipSeconds, onInfo, height, bare, autoPlay }, ref) {
  const hostRef = useRef<HTMLDivElement>(null);
  const playerRef = useRef<any>(null);
  const playingRef = useRef(false);
  const startedRef = useRef(false);
  // 플레이어가 준비되기 전에 누른 듣기. 준비되면 바로 튼다
  const wantedRef = useRef(false);
  const [tries, setTries] = useState(0);
  const infoRef = useRef(onInfo);
  infoRef.current = onInfo;

  const start = song.startSeconds;
  const end = clipSeconds > 0 ? start + clipSeconds : undefined;
  // 트는 도중에 바꿀 수 있는 값이라, 만들어 둔 플레이어는 늘 여기서 읽는다
  const range = useRef({ start, end });
  range.current = { start, end };
  // 멈춘 사이에 듣는 시간이 바뀌었으면, 이어 틀 때 여기서부터 새 시간으로 튼다
  const resumeAt = useRef<number | null>(null);
  // 스포티파이: 틀라고 한 지점. 거기 닿았다는 소식이 올 때까지, 옮기기 전 자리에서 온 소식은 넘긴다
  const aim = useRef<number | null>(null);
  const aimTimer = useRef(0);
  // 스포티파이: 만들 때 맞춰 둔 시작 지점. 아직 한 번도 안 튼 동안만
  const cued = useRef<number | null>(null);
  const previewOnly = useRef(false);

  useEffect(() => {
    const host = hostRef.current!;
    // 플레이어 API가 이 요소를 iframe으로 바꿔 버리므로 React가 모르는 자식 요소를 따로 만든다.
    const mount = document.createElement("div");
    host.appendChild(mount);
    let cancelled = false;
    let ytTimer: number | undefined;
    playingRef.current = false;
    startedRef.current = false;
    resumeAt.current = null;
    aim.current = null;
    previewOnly.current = false;
    const noPlayer = () => {
      if (!cancelled) infoRef.current?.({ playing: false, reloadable: true, error: `${song.platform === "youtube" ? "유튜브" : "스포티파이"}를 불러오지 못했어요.` });
    };

    if (song.platform === "youtube") {
      loadYouTube().then((YT) => {
        if (cancelled) return;
        playerRef.current = new YT.Player(mount, {
          width: "100%",
          height: "100%",
          videoId: song.externalId,
          playerVars: {
            start,
            end,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            ...(bare ? { controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3 } : {}),
          },
          events: {
            onReady: () => {
              if (wantedRef.current) playNow.current();
              else if (autoPlay) playerRef.current?.playVideo?.();
            },
            onStateChange: (e: any) => {
              const playing = e.data === YT.PlayerState.PLAYING;
              playingRef.current = playing;
              if (playing) startedRef.current = true;
              const from = range.current.start;
              const elapsed = Math.max(0, (playerRef.current?.getCurrentTime?.() ?? from) - from);
              infoRef.current?.({ playing, elapsedSeconds: elapsed, ended: e.data === YT.PlayerState.ENDED, durationSeconds: playerRef.current?.getDuration?.() || undefined });
            },
            onError: (e: any) => infoRef.current?.({ playing: false, error: YT_ERRORS[e.data] ?? "이 영상은 지금 나오지 않아요." }),
          },
        });
      }, noPlayer);
      // 재생 중엔 0.25초마다 들은 시간을 알린다
      ytTimer = window.setInterval(() => {
        const p = playerRef.current;
        if (!playingRef.current || !p?.getCurrentTime) return;
        infoRef.current?.({ playing: true, elapsedSeconds: Math.max(0, p.getCurrentTime() - range.current.start) });
      }, 250);
    } else {
      loadSpotify().then((api) => {
        if (cancelled) return;
        cued.current = range.current.start;
        // startAt을 만들 때 주면 첫 듣기부터 그 지점에서 나온다(문서에는 loadUri에만 적혀 있지만 실제로 된다. 안 되면 아래에서 옮긴다)
        api.createController(mount, { uri: `spotify:track:${song.externalId}`, startAt: range.current.start || undefined, width: "100%", height: height ?? 152 }, (controller: any) => {
          if (cancelled) {
            controller.destroy?.();
            return;
          }
          playerRef.current = controller;
          controller.addListener("ready", () => {
            if (autoPlay || wantedRef.current) playNow.current();
          });
          controller.addListener("playback_update", (e: any) => {
            const { isPaused, isBuffering, position, duration } = e.data ?? {};
            // 끝까지 간 곡은 멈췄다는 말 없이 끝에 서 있기도 한다
            playingRef.current = !isPaused && !(duration > 0 && position >= duration - 50);
            // 미리듣기는 곡의 어느 대목인지 알 수 없어서 늘 미리듣기 처음부터 튼다
            if (!previewOnly.current && duration > 0 && duration < 35_000 && (song.durationSeconds ?? 0) * 1000 > duration + 5000) {
              previewOnly.current = true;
              if (aim.current) return seekSpotify.current(0);
            }
            if (aim.current !== null) {
              if (position < aim.current * 1000 - 1000 || position > aim.current * 1000 + 4000) return;
              // 거기 닿았어도 소리가 나기 시작해야 다 된 것이다
              if (!isPaused && !isBuffering) aim.current = null;
            }
            const from = previewOnly.current ? 0 : range.current.start;
            const end = range.current.end && range.current.end - range.current.start + from;
            const playing = !isPaused && !isBuffering;
            if (playing) startedRef.current = true;
            const reachedEnd = (end && position >= end * 1000) || (duration > 0 && (position >= duration - 50 || (isPaused && position >= duration - 400)));
            infoRef.current?.({
              playing: !isPaused && !reachedEnd,
              durationSeconds: duration ? duration / 1000 : undefined,
              elapsedSeconds: Math.max(0, (position ?? 0) / 1000 - from),
              preview: previewOnly.current,
              ended: !!reachedEnd,
            });
            if (end && !isPaused && position >= end * 1000) controller.pause();
          });
        });
      }, noPlayer);
    }

    return () => {
      cancelled = true;
      window.clearInterval(ytTimer);
      window.clearTimeout(aimTimer.current);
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
  }, [song.id, song.externalId, song.platform, tries]);

  // 시작 지점이나 듣는 시간을 바꾸면: 나오는 중이면 끊지 않고 이어 가고(시작 지점을 바꿨으면 거기로 옮겨 가고), 멈춰 있으면 다음에 틀 때부터 따른다
  const applied = useRef({ start, end });
  useEffect(() => {
    const was = applied.current;
    applied.current = { start, end };
    const p = playerRef.current;
    // 아직 안 튼 곡은 틀 때 새 값을 쓴다
    if ((was.start === start && was.end === end) || !startedRef.current || !p) return;
    const moved = was.start !== start;
    if (song.platform === "spotify") {
      // 스포티파이는 끝낼 때를 위에서 직접 본다
      if (!moved) return;
      if (playingRef.current) return seekSpotify.current(start);
      startedRef.current = false;
      infoRef.current?.({ playing: false, elapsedSeconds: 0, ended: true });
      return;
    }
    if (!p.getCurrentTime) return;
    const at = moved ? start : (resumeAt.current ?? p.getCurrentTime());
    const over = !moved && ((!!end && at >= end) || (!playingRef.current && !!was.end && at >= was.end - 0.5));
    if (over || (moved && !playingRef.current)) {
      if (playingRef.current) p.pauseVideo?.();
      startedRef.current = false;
      infoRef.current?.({ playing: false, elapsedSeconds: moved ? 0 : Math.max(0, at - start), ended: true });
    } else if (playingRef.current) p.loadVideoById({ videoId: song.externalId, startSeconds: at, endSeconds: end });
    else {
      resumeAt.current = at;
      infoRef.current?.({ playing: false, elapsedSeconds: Math.max(0, at - start) });
    }
  }, [song.platform, song.externalId, start, end]);

  // 스포티파이는 한 번 틀기 시작해야 옮길 수 있다: 멈춰 있으면 먼저 틀고 옮긴다
  // 그래도 거기서 안 나오면 두 번까지 다시 해 본다
  const seekSpotify = useRef((at: number, again = 2) => {
    const p = playerRef.current;
    if (!p) return;
    if (previewOnly.current) at = 0;
    aim.current = at;
    window.clearTimeout(aimTimer.current);
    aimTimer.current = window.setTimeout(() => {
      if (aim.current === null) return;
      if (again) seekSpotify.current(at, again - 1);
      else aim.current = null;
    }, 1500);
    if (!playingRef.current) p.play?.();
    // 0을 주면 만들 때 준 startAt으로 가 버려서, 처음은 0에 아주 가까운 값으로 간다
    if (cued.current !== at) p.seek?.(at || 0.01);
    cued.current = null;
  });

  const playNow = useRef(() => {});
  useImperativeHandle(
    ref,
    () => {
      const playFromStart = (at = start) => {
        const p = playerRef.current;
        const until = clipSeconds > 0 ? at + clipSeconds : undefined;
        // 새 시작 지점은 여기서 바로 튼다. 뒤이어 같은 값이 내려와도 다시 틀지 않는다
        range.current = applied.current = { start: at, end: until };
        resumeAt.current = null;
        wantedRef.current = !p || (song.platform === "youtube" && !p.loadVideoById);
        if (wantedRef.current) return;
        if (song.platform === "youtube") {
          p.loadVideoById({ videoId: song.externalId, startSeconds: at, endSeconds: until });
        } else seekSpotify.current(at);
      };
      playNow.current = () => playFromStart();
      return {
        playFromStart,
        reload: () => setTries((n) => n + 1),
        toggle() {
          const p = playerRef.current;
          if (!startedRef.current) return playFromStart();
          if (!p) return;
          if (song.platform === "youtube") {
            if (playingRef.current) p.pauseVideo?.();
            else if (resumeAt.current !== null) {
              p.loadVideoById({ videoId: song.externalId, startSeconds: resumeAt.current, endSeconds: end });
              resumeAt.current = null;
            } else p.playVideo?.();
          } else {
            p.togglePlay?.();
          }
        },
        pause() {
          wantedRef.current = false;
          aim.current = null;
          const p = playerRef.current;
          if (!p) return;
          if (song.platform === "youtube") p.pauseVideo?.();
          // 막 틀어서 아직 소리가 안 나는 곡도 멈춘다
          else p.pause?.();
        },
      };
    },
    [song.platform, song.externalId, start, end, clipSeconds],
  );

  return <div ref={hostRef} className={`player player-${song.platform}`} style={height ? { height } : undefined} />;
});

/**
 * 곡을 낼 때, 이 브라우저에서 유튜브 영상이 실제로 재생되는지 소리 없이 잠깐 틀어 본다.
 * 퍼가기 막힘·지역 제한·삭제처럼 진행 화면에서 "Video unavailable"이 뜰 영상을 미리 잡는다.
 * 재생되면 null, 막혔으면 안내 문구. 시간 안에 판단이 안 되면(자동 재생 차단 등) null로 넘긴다.
 */
export function checkYouTubePlayable(videoId: string, timeoutMs = 9000): Promise<string | null> {
  return loadYouTube().then(
    (YT) =>
      new Promise<string | null>((resolve) => {
        const mount = document.createElement("div");
        Object.assign(mount.style, { position: "fixed", left: "-10000px", top: "0", width: "320px", height: "180px" });
        document.body.appendChild(mount);
        let player: any = null;
        let done = false;
        const finish = (result: string | null) => {
          if (done) return;
          done = true;
          window.clearTimeout(timer);
          try {
            player?.destroy?.();
          } catch {
            /* 무시 */
          }
          mount.remove();
          resolve(result);
        };
        const timer = window.setTimeout(() => finish(null), timeoutMs);
        player = new YT.Player(mount, {
          width: 320,
          height: 180,
          videoId,
          playerVars: { autoplay: 1, mute: 1, playsinline: 1, controls: 0 },
          events: {
            onReady: (e: any) => {
              e.target.mute?.();
              e.target.playVideo?.();
            },
            onStateChange: (e: any) => {
              if (e.data === YT.PlayerState.PLAYING) finish(null);
            },
            onError: (e: any) => finish(YT_ERRORS[e.data] ?? "이 영상은 재생되지 않아요."),
          },
        });
      }),
    // 플레이어를 못 받으면 미리 틀어 볼 수 없을 뿐, 곡은 낼 수 있다
    () => null,
  );
}
