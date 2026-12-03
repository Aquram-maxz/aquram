/* ============================================================
   AQURAM — server entry point
   ============================================================ */
import { config } from "./config.js";
import { openDatabase } from "./db.js";
import { createApp } from "./app.js";

const db = openDatabase(config.dbPath);
const app = createApp(db);

const server = app.listen(config.port, () => {
  console.log(`AQURAM — Scan. Verify. Protect.`);
  console.log(`  API + app: http://localhost:${config.port}`);
  console.log(`  Database:  ${config.dbPath}`);
});

function shutdown() {
  console.log("\nAQURAM shutting down…");
  server.close(() => {
    try {
      db.close();
    } catch {
      /* already closed */
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
