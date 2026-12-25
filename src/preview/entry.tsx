// 미리보기 브랜치 전용 시작점. 가짜 서버를 깔고 나서 진짜 앱(main.tsx)을 그대로 띄운다.
import { flag, installFetch, stubOutside, withDb } from "./server";
import { installFakePlayer } from "./fakePlayer";
import { readWho, setWho, splitStorage } from "./who";
import { botStep, seed, type Bots } from "./scenes";

const q = new URLSearchParams(location.search);
const set = (k: string, v: string) => (v ? localStorage.setItem(`pv:${k}`, v) : localStorage.removeItem(`pv:${k}`));
for (const k of ["net", "play", "bar", "playlist", "tvgo"]) if (q.has(k)) set(k, q.get(k)!);

/** 장면을 만드는 동안은 방 코드와 대진이 늘 같게 나오도록 난수를 고정한다 */
async function steady<T>(fn: () => Promise<T>): Promise<T> {
  let n = 20261224;
  const real = crypto.getRandomValues;
  crypto.getRandomValues = function (a: any) {
    const bytes = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    for (let i = 0; i < bytes.length; i++) bytes[i] = ((n = (n * 48271) % 2147483647) >> 8) & 255;
    return a;
  };
  try {
    return await fn();
  } finally {
    crypto.getRandomValues = real;
  }
}

async function start() {
  const scene = q.get("scene");
  if (scene) {
    const world = `${scene}${q.get("w") ?? ""}`;
    if (!q.has("net")) set("net", "");
    for (const k of Object.keys(localStorage)) if (k.startsWith(`${world}|`) || k === `pv:bots:${world}` || k === `pv:db:${world}`) delete localStorage[k];
    // 예전 장면이 자리를 다 차지하지 않게 한다
    const dbs = Object.keys(localStorage).filter((k) => k.startsWith("pv:db:"));
    if (dbs.length > 16) for (const k of dbs) delete localStorage[k];
    stubOutside();
    const s = await steady(() => withDb(world, () => seed(scene), true));
    setWho({ world, as: "me" });
    const user = (p: { token: string; realName: string; name: string } | null) => p && JSON.stringify({ token: p.token, realName: p.realName, nickname: p.name });
    if (s.me) localStorage[`${world}|me|mt:user`] = user(s.me);
    if (s.guest) localStorage[`${world}|guest|mt:user`] = user(s.guest);
    if (s.bots) localStorage[`pv:bots:${world}`] = JSON.stringify({ b: s.bots, mem: {} });
    if (q.get("go") === "both") return location.replace(`/both.html#${s.path}`);
    return location.replace(q.get("go") === "tv" ? s.path.replace("/r/", "/tv/") : s.path);
  }
  const as = q.get("as");
  const who = readWho();
  if (!who) return location.replace("/start.html");
  setWho({ ...who, as: as ?? who.as });
  if (as) history.replaceState(null, "", location.pathname + location.hash);

  splitStorage();
  if (who.world.startsWith("admin-in")) sessionStorage.setItem("mt:admin", "1234");
  installFetch(() => readWho()!.world);
  installFakePlayer(flag("play"));
  await import("../main");
  if (flag("bar") !== "0") (await import("./bar")).mountBar();

  if (location.hash === "#bracket") {
    const t = setInterval(() => {
      const b = [...document.querySelectorAll<HTMLButtonElement>(".stage-top button")].find((x) => x.textContent === "대진표");
      const f = [...document.querySelectorAll<HTMLElement>("details.fold:not([open]) summary")].find((x) => x.textContent?.includes("대진표"));
      if (b ?? f) clearInterval(t), (b ?? f)!.click();
    }, 300);
  }

  // 여러 화면을 한꺼번에 찍을 때: 큰 화면의 첫 버튼을 대신 누른다
  if (flag("tvgo") && location.pathname.startsWith("/tv/")) {
    const t = setInterval(() => {
      const b = document.querySelector<HTMLButtonElement>(".tv-center button.primary");
      if (b) clearInterval(t), b.click();
    }, 300);
  }

  const key = `pv:bots:${who.world}`;
  const guard = localStorage.getItem(key) !== null;
  if (guard)
    setInterval(() => {
      if (flag("pause")) return;
      void navigator.locks.request("pv:bots", { ifAvailable: true }, async (lock) => {
        const raw = localStorage.getItem(key);
        const user = localStorage.getItem("mt:user");
        if (!lock || !raw || !user) return;
        const { b, mem } = JSON.parse(raw) as { b: Bots; mem: Record<string, number> };
        await withDb(who.world, () => botStep(b, mem, { "x-user-token": JSON.parse(user).token })).catch((e) => console.warn("bot", e));
        localStorage.setItem(key, JSON.stringify({ b, mem }));
      });
    }, 900);
}
start().catch((e) => {
  document.body.textContent = `미리보기를 준비하지 못했어요: ${e}`;
  console.error(e);
});
