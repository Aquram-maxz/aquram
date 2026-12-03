/* ============================================================
   AQURAM — Express application assembly
   ============================================================ */
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { ensureAdmin } from "./services/auth.js";
import { parseCookies, requireAuth, optionalAuth, cors, tokenFromRequest } from "./middleware.js";
import authRoutes from "./routes/auth.js";
import uploadRoutes from "./routes/uploads.js";
import registryRoutes from "./routes/registry.js";
import scanRoutes from "./routes/scans.js";
import reportRoutes from "./routes/reports.js";

export function createApp(db) {
  ensureAdmin(db);

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);

  app.use(express.json({ limit: "2mb" }));
  app.use(parseCookies);
  /* CORS must answer preflights before any route. */
  app.use(cors);

  /* Health (unauthenticated, used by tests/deploy checks). */
  app.get("/api/health", (req, res) => res.json({ ok: true, name: "AQURAM" }));

  app.use("/api/auth", authRoutes(db));
  app.use("/api", requireAuth(db), optionalAuth(db));
  app.use("/api", uploadRoutes(db));
  app.use("/api", registryRoutes(db));
  app.use("/api", scanRoutes(db));
  app.use("/api", reportRoutes(db));

  /* ---- API error handler (JSON, never leaks internals) ---- */
  app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error("[aquram]", err);
    res.status(status).json({ error: err.message || "Server error" });
  });

  /* ---- static client (built React app) ---- */
  const clientDir = config.clientDir;
  if (fs.existsSync(clientDir)) {
    app.use(express.static(clientDir, { index: "index.html" }));
    app.get(/^(?!\/api\/).*/, (req, res, next) => {
      const file = path.join(clientDir, "index.html");
      if (fs.existsSync(file)) res.sendFile(file);
      else next();
    });
  } else {
    app.get("/", (req, res) =>
      res
        .type("text/plain")
        .send("AQURAM API running. Build the client with `npm run build` to serve the UI.")
    );
  }

  return app;
}
