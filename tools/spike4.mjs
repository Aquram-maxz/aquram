/* Spike4: full pipeline PDF -> pages -> tickets for all fixtures. */
import fs from "node:fs";
const base = "file:///C:/Users/umwal/OneDrive/Desktop/scanner%20page";
const { extractPdfPages } = await import(`${base}/server/services/pdf-extract.js`);
const { extractTickets, parsePayload } = await import(`${base}/server/services/auto-extract.js`);
const { openDatabase, DEFAULT_PROFILE } = await import(`${base}/server/db.js`);

const db = openDatabase(":memory:");
const rules = DEFAULT_PROFILE;
console.log("rules loaded, fieldRules:", rules.fieldRules.length, "payloadFormat:", rules.payloadFormat);

for (const name of ["tickets-basic.pdf", "tickets-columns.pdf", "tickets-noqr.pdf", "tickets-conflict.pdf"]) {
  const buf = fs.readFileSync(`C:/Users/umwal/OneDrive/Desktop/scanner page/fixtures/${name}`);
  const t0 = Date.now();
  const pages = await extractPdfPages(buf);
  const { tickets, unmatchedQrs, stats } = extractTickets(pages, rules);
  console.log(`\n=== ${name} (${Date.now() - t0}ms) === stats: ${JSON.stringify(stats)}`);
  for (const t of tickets) {
    console.log(
      ` [${t.row}] p${t.page} #${t.ticket_number} id=${(t.ticket_id || "").slice(0, 12)}… ` +
        `cat=${t.category || "-"} name=${t.holder_name || "-"} evt=${t.event_name || "-"}` +
        ` qr=${t.qr_payload ? "yes" : "NO"} warn=${t.warnings.join(",") || "-"}`
    );
  }
  for (const u of unmatchedQrs) console.log(`  UNMATCHED QR p${u.page}: ${u.payload.slice(0, 60)}`);
}
