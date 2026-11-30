import { useEffect, useState, type FormEvent } from "react";
import { BookOpen, KeyRound, UserRound } from "lucide-react";
import { useLocation, useNavigate } from "react-router-dom";
import { api, message } from "./api";
import { ErrorBox } from "./components";

export default function Login({ onLogin }: { onLogin: () => Promise<void> }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [id, setId] = useState("");
  const [pin, setPin] = useState("");
  const [term, setTerm] = useState<{ subject: string; grade: string } | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const returnTo =
    location.pathname === "/columns" ||
    location.pathname.startsWith("/columns/") ||
    location.pathname === "/teacher" ||
    location.pathname.startsWith("/teacher/")
      ? location.pathname + location.search
      : "/";
  useEffect(() => {
    api<{
      local_demo: boolean;
      term: { subject: string; grade: string } | null;
    }>("/config")
      .then((c) => {
        setTerm(c.term);
      })
      .catch(() => {});
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/auth/login", {
        method: "POST",
        body: { role: "student", id, pin },
      });
      await onLogin();
      navigate(returnTo);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function enterDemo() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await api("/auth/demo", { method: "POST" });
      await onLogin();
      navigate(returnTo);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="entry-page">
      <div className="entry-heading">
        <span className="entry-kicker">
          <BookOpen size={14} />{" "}
          {term ? `${term.grade}${term.subject} · 周度自检` : "周度自检"}
        </span>
        <h1>今天，学会一点。</h1>
        <p>用学号和口令，开始本周学习。</p>
      </div>
      <section className="entry-card">
        <form onSubmit={submit}>
          <label htmlFor="student-id">学号</label>
          <div className="entry-field">
            <UserRound size={18} />
            <input
              id="student-id"
              name="username"
              autoComplete="username"
              inputMode="numeric"
              pattern="[0-9]{2,6}"
              maxLength={6}
              required
              placeholder="老师给你的学号"
              value={id}
              onChange={(e) => setId(e.target.value.replace(/\D/g, ""))}
            />
          </div>
          <label htmlFor="student-pin">学习口令</label>
          <div className="entry-field">
            <KeyRound size={18} />
            <input
              id="student-pin"
              name="password"
              type="password"
              autoComplete="current-password"
              inputMode="numeric"
              pattern="[0-9]{4,8}"
              maxLength={8}
              required
              placeholder="老师给你的数字口令"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            />
          </div>
          {error && <ErrorBox>{error}</ErrorBox>}
          <button
            className="button primary full entry-submit"
            type="submit"
            disabled={busy}
          >
            <BookOpen size={19} />
            进入本周学习
          </button>
          {busy && (
            <p className="entry-busy" role="status">
              正在进入…
            </p>
          )}
        </form>
        <div className="entry-demo">
          <button
            type="button"
            disabled={busy}
            onClick={() => void enterDemo()}
          >
            体验演示
          </button>
        </div>
      </section>
    </main>
  );
}
