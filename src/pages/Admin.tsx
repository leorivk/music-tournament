import { useCallback, useEffect, useState } from "react";
import type { AdminConnection, AdminRoom, AdminRoomDetail, PlaylistProvider } from "../../shared/types";
import { api, ApiError, copyText } from "../api";
import { statusLabel } from "../rooms";
import { Link } from "../router";

// 관리자 화면: 방 정리, 호스트 링크 다시 발급, 곡·참가자 빼기.
// 비밀번호는 이 탭에만 기억하고(탭을 닫으면 다시 물어봄), 모든 요청마다 서버가 확인한다.

const KEY = "mt:admin";

function fmtDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function Admin() {
  const [password, setPassword] = useState(() => sessionStorage.getItem(KEY) ?? "");
  const [ok, setOk] = useState(false);
  const [checking, setChecking] = useState(false);
  const [rooms, setRooms] = useState<AdminRoom[] | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [filter, setFilter] = useState("");

  const flash = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast((t) => (t === m ? "" : t)), 2400);
  }, []);

  const call = useCallback(
    async <T,>(path: string, method?: string, body?: unknown): Promise<T> => {
      try {
        return await api<T>(`/admin${path}`, { admin: password, method, body });
      } catch (err) {
        if (err instanceof ApiError && (err.status === 401 || err.status === 503 || err.status === 429)) {
          sessionStorage.removeItem(KEY);
          setOk(false);
        }
        throw err;
      }
    },
    [password],
  );

  const load = useCallback(async () => {
    setError("");
    try {
      setRooms(await call<AdminRoom[]>("/rooms"));
    } catch (err) {
      setError((err as Error).message);
    }
  }, [call]);

  // 저장된 비밀번호가 있으면 바로 확인해 본다
  useEffect(() => {
    if (password && !ok) login();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function login(e?: React.FormEvent) {
    e?.preventDefault();
    setError("");
    setChecking(true);
    try {
      await api("/admin/check", { admin: password, body: {} });
      sessionStorage.setItem(KEY, password);
      setOk(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    if (ok) load();
  }, [ok, load]);

  if (!ok) {
    return (
      <main className="page narrow">
        <header className="room-head">
          <Link href="/" className="back">
            방 목록
          </Link>
          <h1>관리자</h1>
        </header>
        <form className="card stack" onSubmit={login}>
          <label>
            관리자 비밀번호
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="primary" disabled={!password || checking}>
            {checking ? "확인하는 중…" : "관리자 화면 열기"}
          </button>
        </form>
      </main>
    );
  }

  const q = filter.trim().toLowerCase();
  const shown = (rooms ?? []).filter(
    (r) => !q || [r.title, r.code, r.hostNickname ?? "", r.hostRealName ?? ""].some((v) => v.toLowerCase().includes(q)),
  );

  return (
    <main className="page admin">
      <header className="room-head">
        <div className="row between">
          <Link href="/" className="back">
            방 목록
          </Link>
          <button
            className="ghost small"
            onClick={() => {
              sessionStorage.removeItem(KEY);
              setPassword("");
              setOk(false);
            }}
          >
            관리자 나가기
          </button>
        </div>
        <h1>관리자</h1>
      </header>

      <section className="block">
        <div className="row between wrap">
          <h2>전체 방 {rooms?.length ?? ""}</h2>
          <input className="admin-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="방 이름, 코드, 만든 사람으로 찾기" />
        </div>
        {error && (
          <p className="error top-gap">
            방 목록을 불러오지 못했어요. {error}{" "}
            <button className="link" onClick={load}>
              다시 불러오기
            </button>
          </p>
        )}
        {rooms === null ? (
          !error && <p className="muted small top-gap">불러오는 중…</p>
        ) : shown.length === 0 ? (
          <p className="muted small top-gap">{q ? "찾는 방이 없어요. 다른 말로 찾아 보세요" : "아직 만든 방이 없어요"}</p>
        ) : (
          <div className="admin-list">
            {shown.map((r) => (
              <AdminRoomRow
                key={r.code}
                room={r}
                open={open === r.code}
                onToggle={() => setOpen((v) => (v === r.code ? null : r.code))}
                call={call}
                reload={load}
                flash={flash}
              />
            ))}
          </div>
        )}
      </section>
      <Connections call={call} flash={flash} />
      {toast && <div className="toast">{toast}</div>}
    </main>
  );
}

type Call = <T>(path: string, method?: string, body?: unknown) => Promise<T>;

function AdminRoomRow({
  room,
  open,
  onToggle,
  call,
  reload,
  flash,
}: {
  room: AdminRoom;
  open: boolean;
  onToggle: () => void;
  call: Call;
  reload: () => Promise<void>;
  flash: (m: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmCode, setConfirmCode] = useState("");
  const [link, setLink] = useState("");
  const [renewing, setRenewing] = useState(false);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      flash((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const host = room.hostNickname ? `${room.hostNickname}${room.hostRealName ? ` (${room.hostRealName})` : ""}` : "만든 사람 정보 없음";

  return (
    <div className={`admin-room${room.hidden ? " is-hidden" : ""}`}>
      <div className="admin-room-head">
        <div className="grow">
          <div className="room-title">
            {room.title}
            {room.hidden && <span className="pill">숨김</span>}
          </div>
          <div className="muted small">
            {room.code} · {host} · {fmtDate(room.createdAt)} · {room.participantCount}명 · 곡 {room.entryCount}개 ·{" "}
            <span className={`status status-${room.status}`}>{statusLabel(room)}</span>
          </div>
        </div>
        <div className="row wrap admin-actions">
          <button onClick={onToggle} aria-expanded={open}>
            {open ? "곡과 참가자 접기" : "곡과 참가자 보기"}
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await call(`/rooms/${room.code}`, "PATCH", { hidden: !room.hidden });
                await reload();
                flash(room.hidden ? "방 목록에 다시 보여요" : "방 목록에서 숨겼어요. 링크로는 계속 들어갈 수 있어요");
              })
            }
          >
            {room.hidden ? "목록에 다시 보이기" : "목록에서 숨기기"}
          </button>
          <button
            disabled={busy}
            onClick={() => (setLink(""), setRenewing((v) => !v))}
          >
            호스트 링크 새로 받기
          </button>
          <button className="danger" disabled={busy} onClick={() => setConfirming((v) => !v)}>
            이 방 지우기
          </button>
        </div>
      </div>

      {renewing && (
        <div className="admin-note">
          <p className="small">새로 받으면 예전 호스트 링크로는 진행할 수 없어요. 방을 만든 사람의 기기는 그대로 호스트예요.</p>
          <div className="row wrap">
            <button onClick={() => setRenewing(false)}>그대로 두기</button>
            <button
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const res = await call<{ code: string; hostToken: string }>(`/rooms/${room.code}/host-link`, "POST", {});
                  const url = `${location.origin}/h/${res.code}#k=${res.hostToken}`;
                  setRenewing(false);
                  setLink(url);
                  flash((await copyText(url)) ? "새 호스트 링크를 복사했어요" : "새 호스트 링크를 만들었어요");
                })
              }
            >
              새 링크 받기
            </button>
          </div>
        </div>
      )}

      {link && (
        <div className="admin-note">
          <p className="small">새 호스트 링크예요</p>
          <input readOnly value={link} onFocus={(e) => e.target.select()} />
        </div>
      )}

      {confirming && (
        <form
          className="admin-note danger-zone"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              await call(`/rooms/${room.code}`, "DELETE", { confirmCode });
              flash("방을 지웠어요");
              await reload();
            });
          }}
        >
          <p className="small">
            '{room.title}' 방과 곡 {room.entryCount}개, 참가자 {room.participantCount}명, 대진표가 모두 지워지고 되살릴 수 없어요. 지우려면 방 코드{" "}
            <strong>{room.code}</strong>를 넣어 주세요.
          </p>
          <div className="row">
            <input className="grow" value={confirmCode} onChange={(e) => setConfirmCode(e.target.value)} placeholder={room.code} autoComplete="off" />
            <button type="button" onClick={() => setConfirming(false)}>
              그대로 두기
            </button>
            <button className="danger" disabled={busy || confirmCode.trim().toUpperCase() !== room.code}>
              이 방 지우기
            </button>
          </div>
        </form>
      )}

      {open && <AdminRoomDetailView code={room.code} call={call} reload={reload} flash={flash} />}
    </div>
  );
}

function AdminRoomDetailView({ code, call, reload, flash }: { code: string; call: Call; reload: () => Promise<void>; flash: (m: string) => void }) {
  const [detail, setDetail] = useState<AdminRoomDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // 빼면 되돌릴 수 없어서 한 번 더 묻는다. 지금 묻고 있는 줄
  const [asking, setAsking] = useState("");
  const takeOut = (id: string, label: string, go: () => unknown) =>
    asking === id ? (
      <>
        <button className="ghost" onClick={() => setAsking("")}>
          그대로 두기
        </button>
        <button className="danger" disabled={busy} onClick={go}>
          {label}
        </button>
      </>
    ) : (
      <button className="ghost" disabled={busy} onClick={() => setAsking(id)}>
        빼기
      </button>
    );

  const load = useCallback(() => {
    setError("");
    call<AdminRoomDetail>(`/rooms/${code}`).then(setDetail, (err) => setError((err as Error).message));
  }, [code, call]);
  useEffect(load, [load]);

  async function remove(path: string, done: string) {
    setBusy(true);
    try {
      setDetail(await call<AdminRoomDetail>(path, "DELETE"));
      flash(done);
      await reload();
    } catch (err) {
      flash((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (error)
    return (
      <p className="error admin-detail">
        곡과 참가자를 불러오지 못했어요. {error}{" "}
        <button className="link" onClick={load}>
          다시 불러오기
        </button>
      </p>
    );
  if (!detail) return <p className="muted small admin-detail">불러오는 중…</p>;

  return (
    <div className="admin-detail">
      {!detail.canEdit && <p className="hint">이미 시작한 방이라 곡이나 참가자를 뺄 수 없어요.</p>}
      <h4>참가자 {detail.participants.length}명</h4>
      <ul className="admin-items">
        {detail.participants.map((p) => (
          <li key={p.id}>
            <span className="grow">
              <strong>{p.nickname}</strong> <span className="muted">{p.realName ?? ""} · 곡 {p.entryCount}개</span>
            </span>
            {detail.canEdit && (
              takeOut(p.id, p.entryCount ? "곡까지 빼기" : "빼기", () => remove(`/rooms/${code}/participants/${p.id}`, `${p.nickname} 님과 그 곡을 뺐어요`))
            )}
          </li>
        ))}
      </ul>
      <h4>곡 {detail.entries.length}개</h4>
      <ul className="admin-items">
        {detail.entries.map((e) => (
          <li key={e.id}>
            <span className="grow">
              <strong>{e.title}</strong> <span className="muted">{e.artist ?? ""} · {e.submitter}</span>
            </span>
            {detail.canEdit && (
              takeOut(e.id, "이 곡 빼기", () => remove(`/rooms/${code}/entries/${e.id}`, "곡을 뺐어요"))
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------- 플레이리스트 계정 연결

const PROVIDER_LABEL: Record<PlaylistProvider, string> = { spotify: "스포티파이", youtube: "유튜브 (유튜브 뮤직)" };

function Connections({ call, flash }: { call: Call; flash: (m: string) => void }) {
  const [list, setList] = useState<AdminConnection[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<PlaylistProvider | null>(null);
  const [confirm, setConfirm] = useState<PlaylistProvider | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      setList(await call<AdminConnection[]>("/connections"));
    } catch (err) {
      setError((err as Error).message);
    }
  }, [call]);

  useEffect(() => {
    load();
    // 연결하고 돌아왔으면 알려 주고 주소를 정리한다
    const params = new URLSearchParams(location.search);
    const connected = params.get("connected");
    if (connected === "spotify" || connected === "youtube") {
      flash(`${PROVIDER_LABEL[connected]} 계정을 연결했어요`);
      history.replaceState(null, "", "/admin");
    }
  }, [load, flash]);

  async function connect(p: PlaylistProvider) {
    setBusy(p);
    setError("");
    try {
      const { url } = await call<{ url: string }>(`/connections/${p}`, "POST", {});
      location.href = url;
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  }

  async function unlink(p: PlaylistProvider) {
    setBusy(p);
    setError("");
    try {
      setList(await call<AdminConnection[]>(`/connections/${p}`, "DELETE"));
      setConfirm(null);
      flash("연결을 끊었어요");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="block">
      <h2>플레이리스트 계정</h2>
      <p className="muted">결과 화면에서 만드는 플레이리스트가 이 계정에 생겨요</p>
      {error && (
        <p className="error top-gap">
          {error}{" "}
          {list === null && (
            <button className="link" onClick={load}>
              다시 불러오기
            </button>
          )}
        </p>
      )}
      {list === null ? (
        !error && <p className="muted small top-gap">불러오는 중…</p>
      ) : (
        <div className="admin-list top-gap">
          {list.map((c) => (
            <div key={c.provider} className="admin-room">
              <div className="row between wrap">
                <div>
                  <strong>{PROVIDER_LABEL[c.provider]}</strong>
                  <div className="muted small">
                    {!c.configured
                      ? `Cloudflare 비밀값 ${c.secretNames.join(", ")}을 넣으면 연결할 수 있어요.`
                      : c.connected
                        ? `${c.account ?? "연결된 계정"} 계정에 만들어요`
                        : "아직 연결하지 않았어요"}
                  </div>
                </div>
                <div className="row wrap">
                  {c.configured && !c.connected && (
                    <button className="small" disabled={busy !== null} onClick={() => connect(c.provider)}>
                      연결하기
                    </button>
                  )}
                  {c.connected && confirm !== c.provider && (
                    <>
                      <button className="small" disabled={busy !== null} onClick={() => connect(c.provider)}>
                        다시 연결하기
                      </button>
                      <button className="small" disabled={busy !== null} onClick={() => setConfirm(c.provider)}>
                        연결 끊기
                      </button>
                    </>
                  )}
                  {c.connected && confirm === c.provider && (
                    <>
                      <button className="small" onClick={() => setConfirm(null)}>
                        그대로 두기
                      </button>
                      <button className="danger small" disabled={busy !== null} onClick={() => unlink(c.provider)}>
                        연결 끊기
                      </button>
                    </>
                  )}
                </div>
              </div>
              <details className="redirect small">
                <summary>개발자 콘솔에 넣을 주소 보기</summary>
                <div className="row wrap">
                  <code className="redirect-uri">{c.redirectUri}</code>
                  <button
                    className="ghost small"
                    onClick={async () => flash((await copyText(c.redirectUri)) ? "주소를 복사했어요" : "복사하지 못했어요. 직접 골라 복사해 주세요.")}
                  >
                    주소 복사하기
                  </button>
                </div>
              </details>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
