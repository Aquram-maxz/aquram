/* ============================================================
   AQURAM — configuration
   Loads .env (if present) without any external dependency.
   Secrets live ONLY here, server-side — never in frontend code.
   ============================================================ */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function loadDotEnv(file) {
  try {
    const text = fs.readFileSync(file, "utf8");
    for (const line of text.split(/\r?\n/)) {
      if (!line || line.trim().startsWith("#")) continue;
      const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
      if (!m) continue;
      let value = m[2].trim();
      if (
        (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
        (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
      ) {
        value = value.slice(1, -1);
      }
      if (!(m[1] in process.env)) process.env[m[1]] = value;
    }
  } catch {
    /* no .env file — defaults apply */
  }
}

loadDotEnv(path.join(rootDir, ".env"));

const dataDir = process.env.DATA_DIR || path.join(rootDir, "data");

export const config = {
  rootDir,
  port: Number(process.env.PORT || 4310),
  dataDir,
  dbPath: process.env.DB_PATH || path.join(dataDir, "aquram.db"),
  adminUser: process.env.AQURAM_ADMIN_USER || "admin",
  adminPassword: process.env.AQURAM_ADMIN_PASSWORD || "",
  /* Comma-separated browser origins allowed to call the API
     (e.g. your Netlify site). Same-origin needs no entries. */
  allowedOrigins: (process.env.ALLOWED_ORIGINS || "http://localhost:5173")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  sessionTtlDays: 7,
  maxPdfBytes: 60 * 1024 * 1024,
  maxPdfPages: 500,
  clientDir: path.join(rootDir, "client", "dist")
};
