import { useCallback, useEffect, useState } from "react";
import type { HostView } from "../../shared/types";
import { api, ApiError, copyText, hostLink, inviteLink, tokens } from "../api";
import { Link, navigate } from "../router";

// 호스트 화면: 초대 링크 공유, 제출 현황, 마감과 대진 만들기

function nextPow2(n: number) {
  let p = 1;
  while (p < n) p *= 2;
  return p;
}

export default function Host({ code }: { code: string }) {
  // 호스트 링크(#k=토큰)로 들어오면 이 기기에 저장한다
  const [hasToken, setHasToken] = useState(() => {
    const m = location.hash.match(/k=([A-Za-z0-9_-]+)/);
    if (m) {
      tokens.setHost(code, m[1]);
      history.replaceState(null, "", location.pathname);
    }
    return !!tokens.host(code);
  });
  const [view, setView] = useState<HostView | null>(null);
  const [error, setError] = useState("");
  const [size, setSize] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState("");

  const load = useCallback(async () => {
    try {
      const v = await api<HostView>(`/rooms/${code}/host`, { host: code });
      setView(v);
      setError("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) setHasToken(false);
      setError((err as Error).message);
    }
  }, [code]);

  useEffect(() => {
    if (!hasToken) return;
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [hasToken, load]);

  if (!hasToken) {
    return (
      <main className="page narrow">
        <h1>호스트 화면</h1>
        <p>이 방의 호스트 화면은 방을 만든 기기에서만 열려요.</p>
        <p className="muted">다른 기기에서 진행하려면, 방을 만든 기기의 호스트 화면에서 '호스트 링크 복사'를 눌러 받은 링크로 열어 주세요.</p>
        <p>
          <Link href={`/r/${code}`}>참가자로 곡 내러 가기</Link>
        </p>
      </main>
    );
  }
  if (!view) return <main className="page narrow muted">{error || "불러오는 중…"}</main>;

  const { room, participants } = view;
  const limit = size ?? room.maxSize;
  const n = room.entryCount;
  const kept = Math.min(n, limit);
  const bracket = nextPow2(kept);
  const byes = bracket - kept;
  const dropped = Math.max(0, n - limit);

  async function copy(what: "invite" | "host") {
    await copyText(what === "invite" ? inviteLink(code) : hostLink(code));
    setCopied(what);
    setTimeout(() => setCopied(""), 2000);
  }

  async function close() {
    if (!confirm(`제출을 마감하고 대진표를 만들까요? 마감하면 참가자가 곡을 더 낼 수 없어요.`)) return;
    setBusy(true);
    try {
      await api(`/rooms/${code}/close`, { body: { size: limit }, host: code });
      await load();
    } catch (err) {
      alert((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function reopen() {
    if (!confirm("대진표를 지우고 다시 제출을 받을까요?")) return;
    try {
      await api(`/rooms/${code}/reopen`, { body: {}, host: code });
      await load();
    } catch (err) {
      alert((err as Error).message);
    }
  }

  return (
    <main className="page">
      <header className="room-head">
        <div className="muted small">호스트 화면</div>
        <h1>{room.title}</h1>
      </header>

      <div className="grid-2">
        <section className="card">
          <h2>초대</h2>
          <div className="big-code">{room.code}</div>
          <p className="muted small break">{inviteLink(code)}</p>
          <div className="row">
            <button className="primary" onClick={() => copy("invite")}>
              {copied === "invite" ? "복사했어요" : "초대 링크 복사"}
            </button>
            <Link className="button" href={`/r/${code}`}>
              나도 곡 내기
            </Link>
          </div>
          <p className="hint">
            단톡방에 초대 링크를 올려 주세요. 1인당 {room.perPerson}곡, 곡당 {room.clipSeconds ? `${room.clipSeconds}초` : "끝까지"} 들어요.
          </p>
        </section>

        <section className="card">
          <h2>
            제출 현황 · {participants.length}명 {n}곡
          </h2>
          {participants.length === 0 ? (
            <p className="muted">아직 들어온 사람이 없어요.</p>
          ) : (
            <ul className="people">
              {participants.map((p) => (
                <li key={p.nickname}>
                  <span>{p.nickname}</span>
                  <span className={p.count >= room.perPerson ? "ok" : "muted"}>
                    {p.count}/{room.perPerson}곡
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="hint">곡은 끝날 때까지 호스트에게도 누가 냈는지 안 보여요.</p>
        </section>
      </div>

      {room.status === "collecting" && (
        <section className="card">
          <h2>마감하고 시작하기</h2>
          <div className="row">
            <label className="inline">
              최대
              <select value={limit} onChange={(e) => setSize(Number(e.target.value))}>
                <option value={8}>8강</option>
                <option value={16}>16강</option>
                <option value={32}>32강</option>
              </select>
            </label>
          </div>
          {n >= 2 ? (
            <p>
              {bracket}강 대진표를 만들어요.
              {byes > 0 && ` ${byes}곡은 부전승으로 다음 라운드에 올라가요.`}
              {dropped > 0 && ` 곡이 많아서 ${dropped}곡은 무작위로 빠져요(사람마다 최소 1곡은 남겨요).`} 대결은 모두 {kept - 1}판, 약{" "}
              {Math.round((kept - 1) * 1.5)}분 걸려요.
            </p>
          ) : (
            <p className="muted">곡이 2곡 이상 모이면 시작할 수 있어요.</p>
          )}
          <button className="primary" disabled={busy || n < 2} onClick={close}>
            제출 마감하고 대진표 만들기
          </button>
        </section>
      )}

      {room.status === "playing" && (
        <section className="card">
          <h2>진행</h2>
          <p>노트북이나 TV에 진행 화면을 띄우고 같이 들어요.</p>
          <div className="row">
            <button className="primary" onClick={() => navigate(`/h/${code}/play`)}>
              진행 화면 열기
            </button>
            {view.canReopen && <button onClick={reopen}>대진 지우고 제출 다시 받기</button>}
          </div>
        </section>
      )}

      {room.status === "finished" && (
        <section className="card">
          <h2>끝났어요 🎉</h2>
          <div className="row">
            <Link className="button primary" href={`/r/${code}/result`}>
              결과 보기
            </Link>
            <Link className="button" href={`/h/${code}/play`}>
              진행 화면 (되돌리기)
            </Link>
          </div>
        </section>
      )}

      <section className="card subtle">
        <h2>다른 기기에서 진행하기</h2>
        <p className="muted small">
          호스트 링크를 열면 그 기기도 호스트가 돼요. 마감·진행·되돌리기를 할 수 있으니 단톡방에는 올리지 마세요.
        </p>
        <button onClick={() => copy("host")}>{copied === "host" ? "복사했어요" : "호스트 링크 복사"}</button>
      </section>
    </main>
  );
}
