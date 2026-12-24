// 미리보기 브랜치 전용. 진짜 워커 코드를 브라우저 안에서, 브라우저 안의 DB로 돌린다.
// 진짜 서버와 진짜 DB에는 아무것도 보내지 않는다.
import initSqlJs from "sql.js";
import wasmUrl from "sql.js/dist/sql-wasm-browser.wasm?url";
import worker, { type Env } from "../../worker/index";
import { SONGS } from "./songs";

type Db = InstanceType<Awaited<ReturnType<typeof initSqlJs>>["Database"]>;
const realFetch = window.fetch.bind(window);
const sql = initSqlJs({ locateFile: () => wasmUrl });

let db: Db | null = null;
let world = "";
let stamp = "";
let dirty = false;

const enc = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const dec = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

function open(SQL: Awaited<typeof sql>, bytes?: Uint8Array) {
  db?.close();
  db = new SQL.Database(bytes);
  db.run("PRAGMA foreign_keys = ON");
}

// ---- D1 흉내
class Stmt {
  constructor(
    readonly q: string,
    readonly args: unknown[] = [],
  ) {}
  bind(...args: unknown[]) {
    if (args.some((a) => a === undefined)) throw new Error(`D1_TYPE_ERROR undefined: ${this.q}`);
    return new Stmt(this.q, args);
  }
  exec() {
    const st = db!.prepare(this.q);
    try {
      st.bind(this.args.map((a) => (typeof a === "boolean" ? Number(a) : a)) as never);
      const results: Record<string, unknown>[] = [];
      while (st.step()) results.push(st.getAsObject());
      const changes = /^\s*(insert|update|delete|replace|create|alter|drop)/i.test(this.q) ? db!.getRowsModified() : 0;
      if (changes || /^\s*(create|alter|drop)/i.test(this.q)) dirty = true;
      const id = db!.exec("SELECT last_insert_rowid()")[0].values[0][0];
      return { results, success: true, meta: { changes, last_row_id: id } };
    } finally {
      st.free();
    }
  }
  async all() {
    return this.exec();
  }
  async run() {
    return this.exec();
  }
  async first(col?: string) {
    const r = this.exec().results[0];
    return r ? (col ? r[col] : r) : null;
  }
}
const D1 = {
  prepare: (q: string) => new Stmt(q),
  async batch(list: Stmt[]) {
    db!.run("BEGIN");
    try {
      const out = list.map((s) => s.exec());
      db!.run("COMMIT");
      return out;
    } catch (e) {
      db!.run("ROLLBACK");
      throw e;
    }
  },
};
const env = {
  DB: D1,
  ADMIN_PASSWORD: "1234",
  SPOTIFY_CLIENT_ID: "x",
  SPOTIFY_CLIENT_SECRET: "x",
  GOOGLE_CLIENT_ID: "x",
  GOOGLE_CLIENT_SECRET: "x",
} as unknown as Env;

/** 이 판의 DB를 잡고 일을 한다. 다른 창이 바꿨으면 새로 읽고, 바꿨으면 저장한다 */
export async function withDb<T>(w: string, fn: () => Promise<T>, fresh = false): Promise<T> {
  const SQL = await sql;
  return navigator.locks.request(`pv:${w}`, async () => {
    const saved = localStorage.getItem(`pv:db:${w}`);
    const mark = saved?.slice(0, saved.indexOf("|")) ?? "";
    if (fresh || !db || world !== w || mark !== stamp) {
      open(SQL, saved && !fresh ? dec(saved.slice(saved.indexOf("|") + 1)) : undefined);
      world = w;
      stamp = mark;
      dirty = fresh;
    }
    try {
      return await fn();
    } finally {
      if (dirty) {
        stamp = `${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
        const bytes = db!.export();
        db!.run("PRAGMA foreign_keys = ON");
        localStorage.setItem(`pv:db:${w}`, `${stamp}|${enc(bytes)}`);
        dirty = false;
      }
    }
  });
}
export const runSql = (q: string, ...args: unknown[]) => {
  dirty = true;
  return new Stmt(q, args).exec().results;
};

// ---- 바깥 서비스 흉내
const ok = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
export const flag = (name: string) => localStorage.getItem(`pv:${name}`) ?? "";
async function outside(u: URL, init?: RequestInit): Promise<Response> {
  if (u.pathname === "/oembed" && u.hostname.includes("youtube")) {
    const id = (u.searchParams.get("url") ?? "").match(/v=([^&]+)/)?.[1] ?? "";
    if (/^blocked/.test(id)) return ok({}, 401);
    if (/^nosuch/.test(id)) return ok({}, 404);
    const s = SONGS.find((x) => x[0] === id);
    const real = await Promise.race([realFetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null), new Promise<null>((r) => setTimeout(r, 3000, null))]);
    if (!real && s) return ok({ title: s[1], author_name: s[2], thumbnail_url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` });
    return ok(real ?? { title: "붙여 넣은 영상", author_name: "유튜브", thumbnail_url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` });
  }
  if (u.hostname === "open.spotify.com") {
    if (u.pathname === "/oembed") return ok({ title: "스포티파이 곡", thumbnail_url: null });
    return new Response("<html></html>");
  }
  if (/spotify|google/.test(u.hostname)) {
    await new Promise((r) => setTimeout(r, 200));
    if (flag("playlist") === "fail") return ok({ error: { message: "미리보기에서 일부러 낸 오류" } }, 500);
    if (/search/.test(u.pathname)) {
      const q = u.searchParams.get("q") ?? "";
      const s = SONGS.find((x) => q.includes(x[1].split(" (")[0])) ?? SONGS[0];
      return ok({ tracks: { items: [{ uri: `spotify:track:${s[0]}`, name: s[1], artists: [{ name: s[2] }], duration_ms: 200000, popularity: 50 }] }, items: [] });
    }
    return ok({ id: "preview", snapshot_id: "x", external_urls: { spotify: "https://open.spotify.com/" }, init: !!init });
  }
  return ok({}, 404);
}

let inWorker = 0;
/** 워커를 바로 부른다. withDb 안에서만 */
export async function callWorker(req: Request): Promise<Response> {
  const waits: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => waits.push(p), passThroughOnException() {} } as unknown as ExecutionContext;
  inWorker++;
  try {
    const res = await worker.fetch(req as never, env, ctx);
    await Promise.all(waits);
    return res;
  } finally {
    inWorker--;
  }
}
export async function call<T = any>(method: string, path: string, headers: Record<string, string> = {}, body?: unknown): Promise<T> {
  const res = await callWorker(new Request(`${location.origin}/api${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }));
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${data.error}`);
  return data;
}

/** 장면을 만드는 동안에도 바깥 서비스는 흉내로만 */
export function stubOutside() {
  window.fetch = (input, init) => {
    const u = new URL(input instanceof Request ? input.url : String(input), location.href);
    return inWorker && u.origin !== location.origin ? outside(u, init) : realFetch(input, init);
  };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export function installFetch(getWorld: () => string) {
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(input instanceof Request ? input.url : String(input), location.href);
    if (u.origin === location.origin && u.pathname.startsWith("/api/")) {
      const net = flag("net");
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      const dead = new Promise<never>((_, no) => signal?.addEventListener("abort", () => no(new DOMException("aborted", "AbortError"))));
      dead.catch(() => {});
      const wait = <T,>(p: Promise<T>) => Promise.race([p, dead]);
      if (net === "offline") {
        await wait(sleep(250));
        throw new TypeError("Failed to fetch");
      }
      if (net === "hang") return wait(new Promise<Response>(() => {}));
      if (net === "error") {
        await wait(sleep(250));
        return ok({ error: "서버에서 문제가 생겼어요. 잠시 뒤 다시 해 주세요." }, 500);
      }
      await wait(sleep(net === "slow" ? 4000 : 120));
      const req = new Request(input, init);
      return wait(withDb(getWorld(), () => callWorker(req)));
    }
    if (inWorker && u.origin !== location.origin) return outside(u, init);
    return realFetch(input, init);
  };
}
