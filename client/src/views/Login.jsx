import { useState } from "react";
import { api, setToken } from "../api.js";

export default function Login({ onLogin }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const d = await api.post("/api/auth/login", { username, password });
      if (d.token) setToken(d.token);
      onLogin(d.admin);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <form className="login-box" onSubmit={submit}>
        <div className="word">
          AQURA<em>M</em>
        </div>
        <div className="tag">Scan. Verify. Protect.</div>

        {error && <div className="err">{error}</div>}

        <div className="field">
          <label>Username</label>
          <input
            className="input"
            autoFocus
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="admin"
          />
        </div>
        <div className="field">
          <label>Password</label>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
          />
        </div>

        <button className="btn red lg" style={{ width: "100%", marginTop: 6 }} disabled={busy}>
          {busy ? "Signing in…" : "Sign in to Dashboard"}
        </button>

        <p className="muted" style={{ fontSize: 12, marginTop: 18, marginBottom: 0 }}>
          Administrative access to the official ticket registry, scanner and reports.
        </p>
      </form>
    </div>
  );
}
