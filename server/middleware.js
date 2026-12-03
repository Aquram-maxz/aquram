/* ============================================================
   AQURAM — HTTP middleware: auth tokens + CORS
   Auth works two ways so the app runs both together (dev /
   single host) and split (Netlify UI + API elsewhere):
     • Authorization: Bearer <token>   ← used when split-hosted
     • aquram_session cookie           ← same-origin fallback
   ============================================================ */
import { getSessionAdmin } from "./services/auth.js";
import { config } from "./config.js";

export function parseCookies(req, res, next) {
  const header = req.headers.cookie;
  const jar = {};
  if (header) {
    for (const part of header.split(";")) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) {
        try {
          jar[k] = decodeURIComponent(v);
        } catch {
          jar[k] = v;
        }
      }
    }
  }
  req.cookies = jar;
  next();
}

/** Session token from the Authorization header, falling back to cookie. */
export function tokenFromRequest(req) {
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) {
    const t = auth.slice(7).trim();
    if (t) return t;
  }
  return req.cookies?.aquram_session || null;
}

export function optionalAuth(db) {
  return (req, res, next) => {
    req.admin = getSessionAdmin(db, tokenFromRequest(req)) || null;
    next();
  };
}

/** Every /api route behind this requires a valid admin session. */
export function requireAuth(db) {
  return (req, res, next) => {
    const admin = getSessionAdmin(db, tokenFromRequest(req));
    if (!admin) {
      return res.status(401).json({ error: "Authentication required" });
    }
    req.admin = admin;
    next();
  };
}

export function setSessionCookie(res, token, expiresAt) {
  const maxAge = Math.max(0, Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000));
  res.setHeader(
    "Set-Cookie",
    `aquram_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`
  );
}

export function clearSessionCookie(res) {
  res.setHeader("Set-Cookie", "aquram_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
}

/* ---- CORS: allow exactly the origins in ALLOWED_ORIGINS ---- */
export function cors(req, res, next) {
  const origin = req.headers.origin;
  const allowed = config.allowedOrigins;
  if (origin && (allowed.includes("*") || allowed.includes(origin))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Credentials", "true");
    res.setHeader("Access-Control-Allow-Headers", "content-type, authorization, x-filename");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,DELETE,OPTIONS");
    res.setHeader("Access-Control-Max-Age", "600");
  }
  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }
  next();
}
