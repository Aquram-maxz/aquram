/* ============================================================
   AQURAM — test fixture generator
   Builds real PDFs containing text tickets + QR codes, plus QR
   PNGs used to test the scanner. Run: npm run fixtures
   ============================================================ */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import QRCode from "qrcode";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "fixtures");
fs.mkdirSync(out, { recursive: true });

const BLACK = rgb(0.07, 0.07, 0.07);
const GREY = rgb(0.55, 0.55, 0.55);
const RED = rgb(0.79, 0.1, 0.12);

export const BASIC_EVENT = "Aurora Festival 2026";
export const COLUMN_EVENT = "Nova Expo 2026";

export const basicTickets = [
  { number: "TKT-1001", id: "8f14e45f-1c2d-4e5a-9b7c-0d1e2f3a4b5c", category: "General Admission", name: "Amara Okafor" },
  { number: "TKT-1002", id: "2b7d1c93-5a4f-4c21-8e6a-77c9d0b1e2f4", category: "VIP", name: "Daniel Reyes" },
  { number: "TKT-1003", id: "c41d82af-9e07-4b3d-a1c5-6f8e2a9b0d11", category: "General Admission", name: "Priya Nair" },
  { number: "TKT-1004", id: "5e6f7a8b-1c2d-4e3f-9a8b-7c6d5e4f3a2b", category: "VIP", name: "Luka Bennett" },
  { number: "TKT-1005", id: "9a8b7c6d-5e4f-3a2b-1c0d-9e8f7a6b5c4d", category: "Staff", name: "Chen Wei" },
  { number: "TKT-1006", id: "1f2e3d4c-5b6a-7980-8192-a3b4c5d6e7f8", category: "General Admission", name: "Sofia Marino" }
];

export const columnTickets = [
  { number: "TKT-2001", id: "aa11bb22-cc33-4d44-8e55-ff6677889900", category: "Exhibitor", name: "Noah Clarke" },
  { number: "TKT-2002", id: "bb22cc33-dd44-4e55-8f66-007788991122", category: "Visitor", name: "Maya Patel" },
  { number: "TKT-2003", id: "cc33dd44-ee55-4f66-8077-118899aabbcc", category: "Visitor", name: "Ivan Petrov" },
  { number: "TKT-2004", id: "dd44ee55-ff66-4077-8188-2299ccddeeff", category: "Press", name: "Elena Costa" },
  { number: "TKT-2005", id: "ee55ff66-0077-4188-8299-33aaddeeff00", category: "Exhibitor", name: "Tomas Vogel" },
  { number: "TKT-2006", id: "ff660077-1188-4299-83aa-44bbccddeeff", category: "Visitor", name: "Aisha Rahman" },
  { number: "TKT-2007", id: "11223344-5566-4788-8999-aabbccddeeff", category: "Visitor", name: "Jonas Berg" },
  { number: "TKT-2008", id: "22334455-6677-4888-89aa-bbccddeeff00", category: "Press", name: "Chloe Dubois" }
];

export function payloadFor(ticket) {
  return `AQURAM|${ticket.number}|${ticket.id}`;
}

async function qrPng(text) {
  return QRCode.toBuffer(text, { type: "png", width: 320, margin: 1, errorCorrectionLevel: "M" });
}

async function drawTicket(page, fonts, ticket, eventName, box) {
  const { bold, regular } = fonts;
  const { x, y, w, h } = box;

  page.drawRectangle({ x, y, width: w, height: h, borderColor: rgb(0.85, 0.85, 0.85), borderWidth: 0.75 });
  page.drawText("AQURAM EVENT TICKET", { x: x + 14, y: y + h - 22, size: 13, font: bold, color: RED });

  const lines = [
    `Event: ${eventName}`,
    `Ticket No: ${ticket.number}`,
    `Ticket ID: ${ticket.id}`,
    `Category: ${ticket.category}`,
    `Name: ${ticket.name}`
  ];
  let ly = y + h - 46;
  for (const line of lines) {
    page.drawText(line, { x: x + 14, y: ly, size: 10.5, font: regular, color: BLACK });
    ly -= 17;
  }

  const qr = await qrPng(payloadFor(ticket));
  const img = await page.doc.embedPng(qr);
  page.drawImage(img, { x: x + w - 106, y: y + 14, width: 92, height: 92 });
}

async function buildBasicPdf() {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fonts = { regular, bold };

  for (let p = 0; p < 2; p++) {
    const page = doc.addPage([595.28, 841.89]);
    page.drawText(`AQURAM — Admission List (page ${p + 1} of 2)`, {
      x: 50, y: 806, size: 11, font: bold, color: GREY
    });
    const pageTickets = basicTickets.slice(p * 3, p * 3 + 3);
    const ys = [540, 320, 100]; // three stacked blocks
    for (let i = 0; i < pageTickets.length; i++) {
      await drawTicket(page, fonts, pageTickets[i], BASIC_EVENT, { x: 50, y: ys[i], w: 495, h: 200 });
    }
  }
  fs.writeFileSync(path.join(out, "tickets-basic.pdf"), await doc.save());
}

async function buildColumnsPdf() {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fonts = { regular, bold };

  for (let p = 0; p < 2; p++) {
    const page = doc.addPage([841.89, 595.28]); // landscape
    page.drawText("NOVA EXPO 2026 — BADGE ISSUES", { x: 40, y: 560, size: 12, font: bold, color: GREY });
    const pageTickets = columnTickets.slice(p * 4, p * 4 + 4);
    const cells = [
      { x: 40, y: 300 }, { x: 430, y: 300 },
      { x: 40, y: 60 }, { x: 430, y: 60 }
    ];
    for (let i = 0; i < pageTickets.length; i++) {
      await drawTicket(page, fonts, pageTickets[i], COLUMN_EVENT, { ...cells[i], w: 370, h: 220 });
    }
  }
  fs.writeFileSync(path.join(out, "tickets-columns.pdf"), await doc.save());
}

async function buildNoQrPdf() {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595.28, 841.89]);
  page.drawText("AQURAM EVENT TICKET (printed — code missing)", { x: 50, y: 760, size: 13, font: bold, color: RED });
  const lines = [
    `Event: ${BASIC_EVENT}`,
    "Ticket No: TKT-3001",
    "Ticket ID: 77e8d9c0-1a2b-4c3d-8e4f-5a6b7c8d9e0f",
    "Category: Guest",
    "Name: Walk-in Guest"
  ];
  let y = 730;
  for (const line of lines) {
    page.drawText(line, { x: 50, y, size: 11, font: regular, color: BLACK });
    y -= 20;
  }
  fs.writeFileSync(path.join(out, "tickets-noqr.pdf"), await doc.save());
}

/* A second upload that re-issues TKT-1001 — used to create a
   conflicting registration, which must surface as SUSPICIOUS. */
async function buildConflictPdf() {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([595.28, 841.89]);
  const fonts = { regular, bold };
  await drawTicket(page, fonts, basicTickets[0], BASIC_EVENT, { x: 50, y: 560, w: 495, h: 200 });
  page.drawText("REISSUE COPY — same ticket issued twice", { x: 50, y: 790, size: 12, font: bold, color: GREY });
  fs.writeFileSync(path.join(out, "tickets-conflict.pdf"), await doc.save());
}

async function buildQrPngs() {
  const t1 = basicTickets[0];
  await QRCode.toFile(path.join(out, "qr-valid.png"), payloadFor(t1), { type: "png", width: 400, margin: 1 });
  await QRCode.toFile(path.join(out, "qr-altered.png"), `${payloadFor(t1)}|TAMPERED`, { type: "png", width: 400, margin: 1 });
  await QRCode.toFile(
    path.join(out, "qr-unknown.png"),
    "AQURAM|TKT-9999|00000000-0000-4000-8000-000000000000",
    { type: "png", width: 400, margin: 1 }
  );
}

async function buildPlainPng() {
  const { createCanvas } = await import("@napi-rs/canvas");
  const canvas = createCanvas(420, 420);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#F5F5F5";
  ctx.fillRect(0, 0, 420, 420);
  ctx.fillStyle = "#C91920";
  ctx.font = "bold 28px sans-serif";
  ctx.fillText("no QR here", 120, 220);
  fs.writeFileSync(path.join(out, "plain-noqr.png"), canvas.toBuffer("image/png"));
}

async function main() {
  await buildBasicPdf();
  await buildColumnsPdf();
  await buildNoQrPdf();
  await buildConflictPdf();
  await buildQrPngs();
  await buildPlainPng();
  console.log("Fixtures written to", out);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
