// 미리보기 브랜치 전용. 유튜브·스포티파이가 막힌 곳에서도 재생되는 척한다. play=1 제 속도, quick 열 배, dead 플레이어를 못 받음, blocked 곡마다 재생 막힘
/** 스포티파이에 로그인한 척: 215초짜리 곡 전체가 나온다. 한 번 틀기 전의 seek는 진짜처럼 듣지 않는다 */
function spotify(mount: HTMLElement, o: any, speed: number) {
  const on: Record<string, ((e: any) => void)[]> = {};
  const el = document.createElement("div");
  el.style.cssText = `width:100%;height:${o.height}px;background:#06526d;border-radius:12px;color:#fff;display:flex;align-items:center;padding:0 16px;box-sizing:border-box;font:700 14px sans-serif`;
  el.textContent = "스포티파이 플레이어 자리";
  mount.replaceWith(el);
  let at = (o.startAt ?? 0) * 1000;
  let paused = true;
  let started = false;
  const say = () => on.playback_update?.forEach((f) => f({ data: { isPaused: paused, isBuffering: false, position: at, duration: 215000, playingURI: o.uri } }));
  const timer = window.setInterval(() => {
    if (paused) return;
    at = Math.min(215000, at + 250 * speed);
    if (at >= 215000) paused = true;
    say();
  }, 250);
  setTimeout(() => on.ready?.forEach((f) => f({})), 300);
  const go = (p: boolean) => ((paused = p), setTimeout(say, 60));
  return {
    addListener: (n: string, f: (e: any) => void) => (on[n] ??= []).push(f),
    play: () => ((started = true), go(false)),
    pause: () => go(true),
    togglePlay: () => go(!paused),
    seek: (s: number) => started && s && setTimeout(() => ((at = s * 1000), say()), 120),
    restart: () => ((started = true), (at = 0), go(false)),
    destroy: () => (clearInterval(timer), el.remove()),
  };
}

type Cb = Record<string, ((e: any) => void) | undefined>;
export function installFakePlayer(mode: string) {
  if (!mode) return;
  const speed = mode === "quick" ? 10 : 1;
  const State = { ENDED: 0, PLAYING: 1, PAUSED: 2 };
  class Player {
    el = document.createElement("div");
    at = 0;
    from = 0;
    end = 240;
    running = false;
    timer: number;
    ev: Cb;
    constructor(mount: HTMLElement, o: any) {
      this.ev = o.events ?? {};
      this.from = this.at = o.playerVars?.start ?? 0;
      this.end = o.playerVars?.end ?? 240;
      this.el.style.cssText = `width:100%;height:100%;background:#000 center/cover url(https://i.ytimg.com/vi/${o.videoId}/hqdefault.jpg)`;
      mount.replaceWith(this.el);
      this.timer = window.setInterval(() => {
        if (!this.running) return;
        this.at += 0.25 * speed;
        if (this.at >= this.end) {
          this.running = false;
          this.say(State.ENDED);
        }
      }, 250);
      setTimeout(() => this.ev.onReady?.({ target: this }), 300);
    }
    say(data: number) {
      this.ev.onStateChange?.({ data, target: this });
    }
    playVideo() {
      if (mode === "blocked") return void setTimeout(() => this.ev.onError?.({ data: 150 }), 300);
      if (this.at >= this.end) this.at = this.from;
      this.running = true;
      setTimeout(() => this.say(State.PLAYING), 200);
    }
    loadVideoById(o: any) {
      this.from = this.at = o.startSeconds ?? 0;
      this.end = o.endSeconds ?? 240;
      this.playVideo();
    }
    pauseVideo() {
      this.running = false;
      this.say(State.PAUSED);
    }
    getCurrentTime() {
      return this.at;
    }
    getDuration() {
      return 240;
    }
    mute() {}
    destroy() {
      clearInterval(this.timer);
      this.el.remove();
    }
  }
  const append = HTMLHeadElement.prototype.appendChild;
  HTMLHeadElement.prototype.appendChild = function <T extends Node>(node: T): T {
    if (node instanceof HTMLScriptElement && /youtube\.com|spotify\.com/.test(node.src)) {
      setTimeout(() => {
        if (mode === "dead") return void node.dispatchEvent(new Event("error"));
        if (node.src.includes("youtube")) {
          window.YT = { Player, PlayerState: State };
          window.onYouTubeIframeAPIReady?.();
        } else window.onSpotifyIframeApiReady?.({ createController: (m: HTMLElement, o: any, cb: (c: any) => void) => cb(spotify(m, o, speed)) });
      }, 200);
      return node;
    }
    return append.call(this, node) as T;
  };
}
