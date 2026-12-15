import { useCallback, useEffect, useState } from "react";
import type { AdminRoom, AdminRoomDetail, RoomStatus } from "../../shared/types";
import { api, ApiError, copyText } from "../api";
import { Link } from "../router";

// 관리자 화면: 방 정리, 호스트 링크 다시 발급, 곡·참가자 빼기.
// 비밀번호는 이 탭에만 기억하고(탭을 닫으면 다시 물어봄), 모든 요청마다 서버가 확인한다.

const STATUS: Record<RoomStatus, string> = {
  collecting: "곡 모으는 중",
  revealed: "곡 공개",
  playing: "토너먼트 중",
  finished: "끝남",
};
const KEY = "mt:admin";

function fmtDate(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function Admin() {
  const [password, setPassword] = useState(() => sessionStorage.getItem(KEY) ?? "");
  const [ok, setOk] = useState(false);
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
    try {
      await api("/admin/check", { admin: password, body: {} });
      sessionStorage.setItem(KEY, password);
      setOk(true);
    } catch (err) {
      setError((err as Error).message);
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
          <button className="primary" disabled={!password}>
            들어가기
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
        <p className="muted small">숨긴 방은 방 목록에서만 빠지고, 링크로는 계속 들어갈 수 있어요. 지운 방은 되살릴 수 없어요.</p>
      </header>

      <section className="card">
        <div className="row between wrap">
          <h2>전체 방 {rooms?.length ?? ""}</h2>
          <input className="admin-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="방 이름, 코드, 만든 사람으로 찾기" />
        </div>
        {error && <p className="error top-gap">{error}</p>}
        {rooms === null ? (
          <p className="muted small top-gap">불러오는 중…</p>
        ) : shown.length === 0 ? (
          <p className="muted small top-gap">방이 없어요.</p>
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
            <span className={`status status-${room.status}`}>{STATUS[room.status]}</span>
          </div>
        </div>
        <div className="row wrap admin-actions">
          <button onClick={onToggle} aria-expanded={open}>
            {open ? "접기" : "곡·참가자"}
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                await call(`/rooms/${room.code}`, "PATCH", { hidden: !room.hidden });
                await reload();
                flash(room.hidden ? "방 목록에 다시 보여요" : "방 목록에서 숨겼어요");
              })
            }
          >
            {room.hidden ? "다시 보이기" : "숨기기"}
          </button>
          <button
            disabled={busy}
            onClick={() =>
              run(async () => {
                const res = await call<{ code: string; hostToken: string }>(`/rooms/${room.code}/host-link`, "POST", {});
                const url = `${location.origin}/h/${res.code}#k=${res.hostToken}`;
                setLink(url);
                flash((await copyText(url)) ? "새 호스트 링크를 복사했어요" : "새 호스트 링크를 만들었어요");
              })
            }
          >
            호스트 링크 새로 받기
          </button>
          <button className="danger" disabled={busy} onClick={() => setConfirming((v) => !v)}>
            지우기
          </button>
        </div>
      </div>

      {link && (
        <div className="admin-note">
          <p className="small">새 호스트 링크예요. 예전 호스트 링크는 이제 통하지 않아요. 방을 만든 사람의 기기에서는 그대로 호스트예요.</p>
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
              그만두기
            </button>
            <button className="danger" disabled={busy || confirmCode.trim().toUpperCase() !== room.code}>
              영구 삭제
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

  useEffect(() => {
    call<AdminRoomDetail>(`/rooms/${code}`).then(setDetail, (err) => setError((err as Error).message));
  }, [code, call]);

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

  if (error) return <p className="error admin-detail">{error}</p>;
  if (!detail) return <p className="muted small admin-detail">불러오는 중…</p>;

  return (
    <div className="admin-detail">
      {!detail.canEdit && <p className="hint">토너먼트가 시작된 방이라 곡이나 참가자를 뺄 수 없어요.</p>}
      <h4>참가자 {detail.participants.length}명</h4>
      <ul className="admin-items">
        {detail.participants.map((p) => (
          <li key={p.id}>
            <span className="grow">
              <strong>{p.nickname}</strong> <span className="muted">{p.realName ?? ""} · 곡 {p.entryCount}개</span>
            </span>
            {detail.canEdit && (
              <button className="ghost" disabled={busy} onClick={() => remove(`/rooms/${code}/participants/${p.id}`, `'${p.nickname}' 님과 낸 곡을 뺐어요`)}>
                빼기
              </button>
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
              <button className="ghost" disabled={busy} onClick={() => remove(`/rooms/${code}/entries/${e.id}`, "곡을 뺐어요")}>
                빼기
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
