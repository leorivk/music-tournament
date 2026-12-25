// 미리보기 브랜치 전용. 장면마다 가짜 회원과 방을 만들어 둔다. 모두 진짜 API(브라우저 안의 워커)로 만든다.
import { call, runSql } from "./server";
import { SONGS } from "./songs";

type H = Record<string, string>;
export interface Person {
  name: string;
  h: H;
  token: string;
  realName: string;
}
export interface Seeded {
  path: string;
  /** 이 창의 사람. 없으면 처음 온 사람 */
  me: Person | null;
  /** 옆 폰으로 같이 볼 참가자 */
  guest?: Person;
  code?: string;
  /** 가짜 친구들이 움직이는 방 */
  bots?: Bots;
}
export interface Bots {
  code: string;
  friends: H[];
  /** 가짜 호스트 */
  host?: H;
  /** 아직 안 들어온 친구들 */
  coming?: H[];
}

const link = (i: number) => `https://youtu.be/${SONGS[i % SONGS.length][0]}`;
const FRIENDS: [string, string][] = [
  ["지우", "김지우"],
  ["민트초코", "박민서"],
  ["도윤", "이도윤"],
  ["새벽세시라디오", "최소라"],
  ["여름밤", "정여름"],
];
const PROMPTS = ["밤에 혼자 걸을 때 듣는 노래", "처음 듣자마자 반한 노래", "여행 가는 차 안에서 다 같이 부를 노래"];
export const TITLE = "12월 음감회";

async function person(name: string, realName: string): Promise<Person> {
  const p = await call("POST", "/users", {}, { nickname: name, realName });
  return { name, realName, token: p.token, h: { "x-user-token": p.token } };
}
const make = (h: Person, title: string, mode: "tournament" | "theme") => call<{ code: string }>("POST", "/rooms", h.h, { title, mode }).then((r) => r.code);
const joinAll = async (code: string, ps: Person[]) => {
  for (const p of ps) await call("POST", `/rooms/${code}/join`, p.h, {});
};
const submit = (code: string, p: Person, i: number) => call("POST", `/rooms/${code}/entries`, p.h, { url: link(i), confirmed: true });
const state = (code: string, h: H) => call("GET", `/rooms/${code}/state`, h);

/** 토너먼트 방을 원하는 데까지 */
async function tournament(host: Person, others: Person[], to: "collecting" | "revealed" | "playing" | "late" | "finished", opt: { title?: string; from?: number; skip?: Person[]; half?: Person } = {}) {
  const code = await make(host, opt.title ?? TITLE, "tournament");
  await joinAll(code, others);
  let i = opt.from ?? 0;
  for (const p of [host, ...others]) {
    if (opt.skip?.includes(p)) continue;
    await submit(code, p, i++);
    if (opt.half !== p) await submit(code, p, i++);
  }
  if (to === "collecting") return code;
  await call("POST", `/rooms/${code}/reveal`, host.h, {});
  if (to === "revealed") return code;
  await call("POST", `/rooms/${code}/start`, host.h, { size: 16 });
  // 겨루는 화면에서는 낸 사람 닉네임이 어떻게 나오는지 보이게 켜 둔다
  if (to === "playing" || to === "late") await call("PATCH", `/rooms/${code}`, host.h, { showSubmitters: true });
  if (to === "playing") return code;
  for (let n = 0; n < 40; n++) {
    const s = await state(code, host.h);
    const b = s.bracket;
    if (s.room.status !== "playing") break;
    const left = b.matches.filter((m: any) => !m.isBye && !m.winner).length;
    if (to === "late" && left <= 1) break;
    await call("POST", `/rooms/${code}/matches/${b.currentMatchId}`, host.h, { side: n % 3 === 1 ? "b" : "a" });
  }
  return code;
}

type ThemeTo = "gather" | "pick" | "listen" | "result" | "final";
async function theme(host: Person, others: Person[], to: ThemeTo, opt: { title?: string; from?: number; skip?: Person[]; round?: number; noRate?: Person; prompts?: string[]; pos?: number } = {}) {
  const code = await make(host, opt.title ?? TITLE, "theme");
  await call("PATCH", `/rooms/${code}`, host.h, { prompts: opt.prompts ?? PROMPTS });
  await joinAll(code, others);
  if (to === "gather") return code;
  await call("POST", `/rooms/${code}/start`, host.h, {});
  const step = async (dir: string) => call("POST", `/rooms/${code}/step`, host.h, { step: dir, at: (await state(code, host.h)).theme.at });
  const all = [host, ...others];
  let i = opt.from ?? 0;
  const last = to === "final" ? 2 : (opt.round ?? 0);
  for (let r = 0; r <= last; r++) {
    const stop = r === last;
    for (const p of all) if (!(stop && to === "pick" && opt.skip?.includes(p))) await submit(code, p, i++);
    if (stop && to === "pick") return code;
    await step("next");
    for (let n = 0; n < all.length; n++) {
      const t = (await state(code, host.h)).theme;
      const here = stop && to === "listen" && n === (opt.pos ?? 1);
      for (const [k, p] of all.entries()) {
        if (here && (p === opt.noRate || k === all.length - 1)) continue;
        await call("POST", `/rooms/${code}/rate`, p.h, { entryId: t.songs[t.pos].id, score: 1 + ((k * 2 + n * 3 + r) % 5) }).catch(() => {});
      }
      if (here) return code;
      await step("next");
    }
    if (stop && to === "result") return code;
    await step("next");
  }
  return code;
}

export async function seed(scene: string): Promise<Seeded> {
  const me = await person("하늘", "윤하늘");
  const fr: Person[] = [];
  for (const [n, r] of FRIENDS) fr.push(await person(n, r));
  const [a, b, c, d, e] = fr;
  const four = [a, b, c, d];
  const R = (code: string) => `/r/${code}`;
  const hs = (ps: Person[]) => ps.map((p) => p.h);

  // 홈과 첫 화면
  if (scene === "new") {
    await tournament(a, [b, c], "collecting");
    return { path: "/", me: null };
  }
  if (scene === "home-empty") return { path: "/", me };
  if (scene === "home" || scene === "home-many") {
    const f1 = await tournament(a, [b, me, c], "finished", { title: "11월 정기 모임", from: 8 });
    const f2 = await theme(me, [a, b, c], "final", { title: "겨울이 오기 전에", from: 4 });
    const p1 = await theme(b, [a, c, me], "listen", { title: "출근길 플레이리스트", from: 2 });
    const c1 = await tournament(me, [a, b, c, d], "collecting", { skip: [me] });
    const c2 = await tournament(c, [a, b], "collecting", { title: "재즈만 받아요", from: 12 });
    for (const [i, code] of [f1, f2, p1, c2, c1].entries()) runSql("UPDATE rooms SET created_at = ? WHERE code = ?", Date.now() - (5 - i) * 26 * 3600e3, code);
    if (scene === "home-many") for (let i = 0; i < 9; i++) await make(fr[i % 5], ["토요일 저녁 같이 듣기", "비 오는 날", "신입 환영회", "긴 이름을 가진 방은 이렇게 보여요 정말로 길게 써 봤어요 어디서 잘릴까요"][i % 4], i % 2 ? "theme" : "tournament");
    return { path: "/", me };
  }
  if (scene === "nope") return { path: "/nope", me };
  if (scene === "closed") return { path: "/r/ZZZZZZ", me };
  if (scene === "tv-closed") return { path: "/tv/ZZZZZZ", me };
  if (scene === "admin" || scene === "admin-in") {
    // 가짜 데이터의 비밀번호를 미리 넣어 둔 관리자 화면
    // (entry.tsx에서 넣는다)
    await tournament(a, [b, c, me], "finished", { title: "11월 정기 모임", from: 8 });
    await theme(me, four, "pick", { skip: [a] });
    await tournament(b, [a, c], "collecting", { title: "재즈만 받아요" });
    return { path: "/admin", me };
  }

  // 대진표만: b-<곡 수>-<정해진 판 수>. 대진표가 열린 채로 보인다
  const br = scene.match(/^b-(\d+)-(\d+)$/);
  if (br) {
    const [n, done] = [Number(br[1]), Number(br[2])];
    const code = await make(me, TITLE, "tournament");
    await joinAll(code, four);
    const ps = [me, ...four];
    await call("PATCH", `/rooms/${code}`, me.h, { perPerson: Math.max(2, Math.ceil(n / 5)), maxSize: 32, showSubmitters: true });
    for (let i = 0; i < n; i++) await submit(code, ps[i % 5], i);
    await call("POST", `/rooms/${code}/reveal`, me.h, {});
    await call("POST", `/rooms/${code}/start`, me.h, { size: 32 });
    for (let k = 0; k < done; k++) {
      const s = await state(code, me.h);
      if (s.room.status !== "playing") break;
      await call("POST", `/rooms/${code}/matches/${s.bracket.currentMatchId}`, me.h, { side: k % 3 === 1 ? "b" : "a" });
    }
    return { path: `${R(code)}#bracket`, me, guest: b, code };
  }

  const m = scene.match(/^(t|m)-(host|guest|new|join|late|tv)-?([a-z]*)$/);
  if (!m) throw new Error(`없는 장면: ${scene}`);
  const [, mode, who, at] = m;
  const isHost = who === "host" || who === "tv";
  const asMe = who === "new" ? null : me;
  // 보는 사람이 방에 이미 들어와 있는지
  const inside = !["new", "join", "late"].includes(who);
  const host = isHost ? me : a;
  const others = isHost ? four : inside ? [b, me, c, d] : [b, c, d];

  if (mode === "t") {
    let code: string;
    if (who === "host" && at === "empty") code = await make(me, TITLE, "tournament");
    else if (at === "live") {
      code = await make(host, TITLE, "tournament");
      return { path: R(code), me: asMe, guest: b, code, bots: { code, friends: [], coming: hs(isHost ? four : [b, c, d]), host: isHost ? undefined : host.h } };
    } else {
      const to = who === "late" ? "playing" : at === "reveal" ? "revealed" : at === "play" || at === "mixed" ? "playing" : at === "last" ? "late" : at === "done" || at === "list" ? "finished" : "collecting";
      code = await tournament(host, others, to, { skip: at === "" || at === "collect" ? [me, d] : at === "half" ? [d] : [], half: at === "half" ? me : undefined });
      runSql("UPDATE entries SET duration_seconds = 180 + (rowid * 37) % 110");
      // 진짜 스포티파이 곡 하나와 유튜브 곡 하나가 겨루는 판
      if (at === "mixed") {
        const s = await state(code, host.h);
        const now = s.bracket.matches.find((x: any) => x.id === s.bracket.currentMatchId);
        runSql("UPDATE entries SET platform = 'spotify', external_id = '4cOdK2wGLETKBW3PvgPWqT', title = 'Never Gonna Give You Up', artist = 'Rick Astley', thumbnail = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', duration_seconds = 214, start_seconds = 43 WHERE id = ?", now.b);
      }
      if (at === "list") {
        for (const p of ["spotify", "youtube"]) runSql("INSERT OR REPLACE INTO oauth_accounts (provider, account_name, access_token, access_expires, refresh_token, connected_at) VALUES (?, ?, ?, ?, ?, ?)", p, "모임 계정", "x", Date.now() + 9e9, "x", Date.now());
        await call("POST", `/rooms/${code}/playlists`, host.h, { providers: ["spotify"] });
      }
    }
    return { path: who === "tv" ? `/tv/${code}` : R(code), me: asMe, guest: b, code };
  }

  let code: string;
  if (who === "host" && at === "empty") code = await make(me, TITLE, "theme");
  else if (at === "live") {
    code = await theme(host, isHost ? [] : [me], "gather");
    return { path: R(code), me: asMe, guest: b, code, bots: { code, friends: [], coming: hs(isHost ? four : [b, c, d]), host: isHost ? undefined : host.h } };
  } else {
    const to: ThemeTo = who === "late" ? "listen" : at === "pick" || at === "sent" || at === "all" ? "pick" : at === "listen" || at === "rated" ? "listen" : at === "round" ? "result" : at === "final" ? "final" : "gather";
    code = await theme(host, others, to, { skip: at === "pick" ? [me, d] : at === "sent" ? [d] : [], noRate: at === "listen" ? me : undefined });
  }
  void e;
  return { path: who === "tv" ? `/tv/${code}` : R(code), me: asMe, guest: b, code };
}

// ---------------------------------------------------------------- 가짜 친구들
let songAt = 3;
/** 한 번에 한 가지씩 움직인다. 움직였으면 true */
export async function botStep(b: Bots, mem: Record<string, number>, watcher: H): Promise<boolean> {
  const due = (key: string, ms: number) => {
    const t = Date.now();
    if (!mem[key]) {
      mem[key] = t + ms;
      return false;
    }
    return t >= mem[key];
  };
  const post = (path: string, h: H, body: unknown = {}) => call("POST", `/rooms/${b.code}${path}`, h, body);
  const s = await state(b.code, b.host ?? watcher);
  const st = s.room.status;
  const T = s.theme;
  const collecting = st === "collecting";
  if (b.coming?.length && (collecting || T) && due(`come${b.coming.length}`, 2500)) {
    const h = b.coming.shift()!;
    await post("/join", h).then(() => b.friends.push(h), () => {});
    return true;
  }
  const pickNow = T ? st === "playing" && T.phase === "pick" : collecting;
  if (pickNow) {
    for (const [i, h] of [...b.friends, ...(b.host ? [b.host] : [])].entries()) {
      const mine = await state(b.code, h);
      const n = mine.me?.entries.length ?? 0;
      if (mine.me && n < (T ? 1 : s.room.perPerson) && due(`song${i}${T ? T.round : ""}.${n}`, 2500 + i * 2200)) {
        for (let k = 0; k < 30; k++) if (await post("/entries", h, { url: link(songAt++), confirmed: true }).then(() => true, () => false)) break;
        return true;
      }
    }
  }
  if (T && st === "playing" && T.phase === "listen") {
    const song = T.songs[T.pos];
    for (const [i, h] of [...b.friends, ...(b.host ? [b.host] : [])].entries())
      if (due(`rate${T.at}.${i}`, 5000 + i * 2500) && !mem[`did${T.at}.${i}`]) {
        mem[`did${T.at}.${i}`] = 1;
        await post("/rate", h, { entryId: song.id, score: 2 + ((i + T.pos) % 4) }).catch(() => {});
        return true;
      }
  }
  // 가짜 호스트: 내 차례가 끝나면 넘긴다
  if (b.host && !b.coming?.length) {
    const step = async () => post("/step", b.host!, { step: "next", at: T.at });
    if (T) {
      if (collecting && due("start", 6000)) return post("/start", b.host).then(() => true);
      if (st === "playing" && T.phase === "pick" && T.submitted >= s.participants.length && due(`go${T.at}`, 4000)) return step().then(() => true);
      if (st === "playing" && T.phase === "listen" && T.songs[T.pos].rated >= T.songs[T.pos].raters && due(`go${T.at}`, 6000)) return step().then(() => true);
      if (st === "playing" && T.phase === "result" && due(`go${T.at}`, 12000)) return step().then(() => true);
    } else {
      const joined = await state(b.code, watcher);
      if (collecting && s.participants.length > 1 && (joined.me?.entries.length ?? 0) >= s.room.perPerson && s.room.entryCount >= s.participants.length * s.room.perPerson && due("reveal", 6000)) return post("/reveal", b.host).then(() => true);
      if (st === "revealed" && due("tstart", 9000)) return post("/start", b.host, { size: 16 }).then(() => true);
      if (st === "playing" && due(`m${s.bracket.currentMatchId}`, 9000)) return post(`/matches/${s.bracket.currentMatchId}`, b.host, { side: Math.random() < 0.5 ? "a" : "b" }).then(() => true);
    }
  }
  return false;
}
