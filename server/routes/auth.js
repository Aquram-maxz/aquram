/* ============================================================
   AQURAM — authentication routes
   ============================================================ */
import { Router } from "express";
import {
  verifyPassword,
  createSession,
  destroySession,
  getSessionAdmin,
  audit
} from "../services/auth.js";
import { setSessionCookie, clearSessionCookie, tokenFromRequest } from "../middleware.js";

export default function authRoutes(db) {
  const router = Router();

  router.post("/login", (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: "Username and password are required" });
    }
    const row = db
      .prepare("SELECT id, username, password_hash FROM admins WHERE username = ?")
      .get(String(username));
    if (!row || !verifyPassword(String(password), row.password_hash)) {
      audit(db, "login_failed", `username=${username}`, null, req.ip);
      return res.status(401).json({ error: "Invalid username or password" });
    }
    const session = createSession(db, Number(row.id));
    setSessionCookie(res, session.token, session.expiresAt);
    audit(db, "login", `username=${row.username}`, Number(row.id), req.ip);
    /* token: used by the client as a Bearer header when the
       frontend is hosted on a different origin (e.g. Netlify). */
    res.json({ ok: true, admin: { username: row.username }, token: session.token });
  });

  router.post("/logout", (req, res) => {
    destroySession(db, tokenFromRequest(req));
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  router.get("/me", (req, res) => {
    const admin = getSessionAdmin(db, tokenFromRequest(req));
    if (!admin) return res.status(401).json({ error: "Not authenticated" });
    res.json({ admin: { username: admin.username } });
  });

  return router;
}
