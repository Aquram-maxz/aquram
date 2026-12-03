/* ============================================================
   Unit tests — extraction pipeline (no PDF rendering needed)
   ============================================================ */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parsePayload,
  clusterIntoBlocks,
  extractTickets
} from "../server/services/auto-extract.js";

const FMT = "AQURAM|{number}|{id}";

test("parsePayload matches the template and captures fields", () => {
  const p = parsePayload("AQURAM|TKT-1001|abc-123", FMT);
  assert.deepEqual(p, { ticket_number: "TKT-1001", ticket_id: "abc-123" });
});

test("parsePayload rejects wrong literals and segment counts", () => {
  assert.equal(parsePayload("OTHER|TKT-1|id", FMT), null);
  assert.equal(parsePayload("AQURAM|TKT-1|id|extra", FMT), null);
  assert.equal(parsePayload("", FMT), null);
});

function line(text, x, y, size = 18) {
  return { text, x, y, size, right: x + text.length * size * 0.55 };
}

test("clusterIntoBlocks keeps stacked tickets separate", () => {
  const lines = [
    line("Ticket No: TKT-1", 60, 200),
    line("Name: Alice", 60, 231),
    line("Ticket No: TKT-2", 60, 600),
    line("Name: Bob", 60, 631)
  ];
  const blocks = clusterIntoBlocks(lines);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].lines.length, 2);
  assert.match(blocks[1].lines[0].text, /TKT-2/);
});

test("clusterIntoBlocks keeps side-by-side columns separate", () => {
  const lines = [
    line("Ticket No: TKT-1", 60, 200),
    line("Ticket No: TKT-2", 700, 200),
    line("Name: Alice", 60, 231),
    line("Name: Bob", 700, 231)
  ];
  const blocks = clusterIntoBlocks(lines);
  assert.equal(blocks.length, 2);
  const left = blocks.find((b) => b.minX < 400);
  const right = blocks.find((b) => b.minX > 400);
  assert.match(left.lines.map((l) => l.text).join(" "), /TKT-1/);
  assert.match(right.lines.map((l) => l.text).join(" "), /TKT-2/);
});

function pageOf(lines, qrs = []) {
  return { page: 1, width: 1000, height: 1500, lines, qrs };
}

const RULES = {
  payloadFormat: FMT,
  fieldRules: [
    { field: "event_name", pattern: "event:\\s*(.+)", flags: "i" },
    { field: "ticket_number", pattern: "ticket no:\\s*([\\w/-]+)", flags: "i" },
    { field: "ticket_id", pattern: "ticket id:\\s*([\\w-]{6,})", flags: "i" },
    { field: "category", pattern: "category:\\s*(.+)", flags: "i" },
    { field: "holder_name", pattern: "name:\\s*(.+)", flags: "i" }
  ]
};

function blockLines(number, id, x = 60, y = 200) {
  return [
    line("Event: Aurora Festival", x, y),
    line(`Ticket No: ${number}`, x, y + 31),
    line(`Ticket ID: ${id}`, x, y + 62),
    line("Category: VIP", x, y + 93),
    line("Name: Test Person", x, y + 124)
  ];
}

test("extractTickets pairs QR to block by payload content", () => {
  const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const pages = {
    pages: [
      pageOf(
        blockLines("TKT-1001", id),
        [{ payload: `AQURAM|TKT-1001|${id}`, cx: 800, cy: 260, size: 100 }]
      )
    ]
  };
  const { tickets, stats } = extractTickets(pages, RULES);
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].qr_payload, `AQURAM|TKT-1001|${id}`);
  assert.equal(stats.warned, 0);
  assert.deepEqual(tickets[0].warnings, []);
});

test("extractTickets flags missing QR and fills fields from payload", () => {
  const pages = { pages: [pageOf(blockLines("TKT-3001", "777e8d9c-0000-4000-8000-00000000000f"))] };
  const { tickets } = extractTickets(pages, RULES);
  assert.equal(tickets[0].qr_payload, "");
  assert.ok(tickets[0].warnings.includes("no_qr"));
});

test("extractTickets detects payload/field mismatch as suspicious anomaly", () => {
  const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const pages = {
    pages: [
      pageOf(
        blockLines("TKT-1001", id),
        /* QR claims a DIFFERENT number than the printed text */
        [{ payload: "AQURAM|TKT-9999|another-id-value-123456", cx: 460, cy: 260, size: 100 }]
      )
    ]
  };
  const { tickets } = extractTickets(pages, RULES);
  assert.ok(tickets[0].warnings.includes("payload_number_mismatch"), JSON.stringify(tickets[0]));
});

test("extractTickets flags duplicates within one upload", () => {
  const id = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const pages = {
    pages: [
      pageOf([
        ...blockLines("TKT-1001", id, 60, 200),
        ...blockLines("TKT-1001", id, 60, 700)
      ])
    ]
  };
  const { tickets } = extractTickets(pages, RULES);
  assert.equal(tickets.length, 2);
  assert.ok(tickets.every((t) => t.warnings.includes("duplicate_number")));
  assert.ok(tickets.every((t) => t.warnings.includes("duplicate_id")));
});

test("extractTickets creates QR-only tickets when text extraction finds nothing", () => {
  const pages = {
    pages: [
      pageOf([], [{ payload: "AQURAM|TKT-5000|ffffffff-0000-4000-8000-000000000001", cx: 500, cy: 500, size: 200 }])
    ]
  };
  const { tickets } = extractTickets(pages, RULES);
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].ticket_number, "TKT-5000");
  assert.ok(tickets[0].qr_payload);
});
