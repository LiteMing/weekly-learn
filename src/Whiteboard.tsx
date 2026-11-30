import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Maximize, Minimize, RotateCcw, Users } from "lucide-react";
import { Link } from "react-router-dom";
import type { ColumnSummary } from "../shared/columns";
import { api, message, requestId } from "./api";
import { ErrorBox } from "./components";
import { safeLearningPath } from "./whiteboard-context";

type SavedBoard = { room: string; count: number; paths: string[] };
function readBoard(): SavedBoard {
  try {
    const value = JSON.parse(sessionStorage.getItem("wl-whiteboard") || "null");
    if (
      value &&
      /^[\da-f-]{36}$/.test(value.room) &&
      [1, 2, 3].includes(value.count) &&
      Array.isArray(value.paths) &&
      value.paths.length === 3 &&
      value.paths.every(safeLearningPath)
    )
      return value;
  } catch {
    /* A new board still works without browser storage. */
  }
  return {
    room: requestId(),
    count: 2,
    paths: ["/ladder", "/ladder", "/ladder"],
  };
}

export default function Whiteboard() {
  const [saved] = useState(readBoard);
  const [requestedRoom, setRequestedRoom] = useState(saved.room);
  const [room, setRoom] = useState(saved.room);
  const [attempt, setAttempt] = useState(0);
  const [openError, setOpenError] = useState("");
  const [ready, setReady] = useState(false);
  const [count, setCount] = useState(saved.count);
  const [paths, setPaths] = useState(saved.paths);
  const [sources, setSources] = useState(saved.paths);
  const [versions, setVersions] = useState([0, 0, 0]);
  const [resetting, setResetting] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [fullscreen, setFullscreen] = useState(false);
  const [columns, setColumns] = useState<ColumnSummary[]>([]);
  const frames = useRef<(HTMLIFrameElement | null)[]>([]);
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20000);
    setOpenError("");
    api<{ room_token: string }>("/auth/whiteboard", {
      signal: controller.signal,
      method: "POST",
      body: { room_token: requestedRoom, resume: true },
    })
      .then((response) => {
        if (active) {
          setRoom(response.room_token);
          setReady(true);
        }
      })
      .catch((e) => {
        if (!active) return;
        // A new login owns a different session; start a fresh classroom scope.
        if (e.status === 409 || e.status === 410) {
          const defaults = ["/ladder", "/ladder", "/ladder"];
          setPaths(defaults);
          setSources(defaults);
          setRequestedRoom(requestId());
        } else
          setOpenError(controller.signal.aborted ? "连接超时" : message(e));
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [requestedRoom, attempt]);
  useEffect(() => {
    api<{ columns: ColumnSummary[] }>("/columns")
      .then((v) => setColumns(v.columns))
      .catch(() => {});
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(
        "wl-whiteboard",
        JSON.stringify({ room, count, paths }),
      );
    } catch {
      /* Keep the open board usable. */
    }
  }, [room, count, paths]);
  useEffect(() => {
    const receive = (e: MessageEvent) => {
      if (
        e.origin !== location.origin ||
        e.data?.type !== "whiteboard:navigate" ||
        !safeLearningPath(e.data.path)
      )
        return;
      const index = frames.current.findIndex(
        (frame) => frame?.contentWindow === e.source,
      );
      if (index < 0 || e.data.slot !== index + 1) return;
      setPaths((old) =>
        old.map((path, i) => (i === index ? e.data.path : path)),
      );
    };
    const full = () => setFullscreen(Boolean(document.fullscreenElement));
    window.addEventListener("message", receive);
    document.addEventListener("fullscreenchange", full);
    return () => {
      window.removeEventListener("message", receive);
      document.removeEventListener("fullscreenchange", full);
    };
  }, []);
  function changeCount(next: number) {
    setSources((old) => old.map((path, i) => (i >= count ? paths[i] : path)));
    setCount(next);
  }
  function changePath(index: number, path: string) {
    setPaths((old) => old.map((current, i) => (i === index ? path : current)));
    setSources((old) =>
      old.map((current, i) => (i === index ? path : current)),
    );
    setVersions((old) =>
      old.map((value, i) => (i === index ? value + 1 : value)),
    );
  }
  async function reset(index: number) {
    if (resetting !== null) return;
    setResetting(index);
    setError("");
    // Stop outstanding requests before replacing this panel's learning identity.
    const frame = frames.current[index];
    if (frame) frame.src = "about:blank";
    try {
      await api("/auth/whiteboard/reset", {
        method: "POST",
        body: { room_token: room, slot: index + 1 },
      });
      changePath(
        index,
        paths[index].startsWith("/columns/")
          ? paths[index].split("?")[0].split("/").slice(0, 3).join("/") +
              "?continue=1"
          : paths[index].split("?")[0],
      );
    } catch (e) {
      setError(message(e));
      setVersions((old) =>
        old.map((value, i) => (i === index ? value + 1 : value)),
      );
    } finally {
      setResetting(null);
    }
  }
  async function toggleFullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setError("暂时无法全屏，可使用浏览器的全屏按钮。");
    }
  }
  const options = [
    { path: "/ladder", label: "天梯刷题" },
    { path: "/learn/1", label: "本周练习" },
    { path: "/memory", label: "记忆卡片" },
    { path: "/columns", label: "学习专栏" },
    ...columns.map((column) => ({
      path: `/columns/${column.id}`,
      label: column.title,
    })),
  ];
  return (
    <main className="whiteboard-page">
      <header className="whiteboard-toolbar">
        <div className="whiteboard-title">
          <Link to="/" className="whiteboard-back" aria-label="返回演示">
            <ArrowLeft size={22} />
          </Link>
          <h1>
            <Users size={25} />
            多人刷题
          </h1>
        </div>
        <div className="whiteboard-count" role="group" aria-label="同屏人数">
          {[1, 2, 3].map((n) => (
            <button
              key={n}
              aria-pressed={count === n}
              onClick={() => changeCount(n)}
            >
              {n} 人
            </button>
          ))}
        </div>
        <button
          className="whiteboard-fullscreen"
          onClick={() => void toggleFullscreen()}
        >
          {fullscreen ? <Minimize size={21} /> : <Maximize size={21} />}
          {fullscreen ? "退出全屏" : "全屏"}
        </button>
      </header>
      {error && <ErrorBox>{error}</ErrorBox>}
      {openError && (
        <ErrorBox>
          {openError}{" "}
          <button
            className="button secondary"
            onClick={() => setAttempt((n) => n + 1)}
          >
            重新连接
          </button>
        </ErrorBox>
      )}
      <div
        className="whiteboard-grid"
        style={{ gridTemplateColumns: `repeat(${count}, minmax(0,1fr))` }}
      >
        {Array.from({ length: count }, (_, index) => {
          const path = paths[index];
          const selection =
            [...options]
              .reverse()
              .find(
                (item) =>
                  path === item.path ||
                  (item.path !== "/columns" &&
                    path.startsWith(item.path + "/")),
              )?.path ||
            (path.startsWith("/learn") || path === "/writing"
              ? "/learn/1"
              : path.startsWith("/columns")
                ? "/columns"
                : "/ladder");
          return (
            <section
              className={`whiteboard-lane lane-${index + 1}`}
              key={index}
              aria-label={`${index + 1}号学习面板`}
            >
              <div className="whiteboard-lane-toolbar">
                <span className="whiteboard-player">
                  {index + 1}
                  <span>号</span>
                </span>
                <select
                  aria-label={`${index + 1}号学习内容`}
                  value={selection}
                  onChange={(e) =>
                    changePath(
                      index,
                      e.target.value +
                        (e.target.value.startsWith("/columns/")
                          ? "?continue=1"
                          : ""),
                    )
                  }
                >
                  {options.map((item) => (
                    <option key={item.path} value={item.path}>
                      {item.label}
                    </option>
                  ))}
                </select>
                <button
                  className="whiteboard-reset"
                  aria-label={`重新开始${index + 1}号面板`}
                  disabled={!ready || resetting !== null}
                  onClick={() => void reset(index)}
                >
                  <RotateCcw size={21} />
                </button>
              </div>
              {ready ? (
                <iframe
                  ref={(node) => {
                    frames.current[index] = node;
                  }}
                  key={`${room}:${versions[index]}`}
                  title={`${index + 1}号学习页面`}
                  src={`/whiteboard/panel/${index + 1}${sources[index]}#room=${room}`}
                  allow="autoplay; fullscreen"
                />
              ) : (
                <div className="whiteboard-preparing" role="status">
                  {openError ? "等待重新连接" : "正在准备…"}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </main>
  );
}
