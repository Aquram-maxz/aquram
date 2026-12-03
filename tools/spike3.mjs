/* Spike3: isolate why jsQR fails on the rendered page. */
import fs from "node:fs";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import jsQR from "jsqr";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

const root = "C:/Users/umwal/OneDrive/Desktop/scanner page";
const tryDecode = (label, data, w, h) => {
  for (const mode of ["attemptBoth", "dontInvert"]) {
    let code = null;
    try { code = jsQR(data, w, h, { inversionAttempts: mode }); } catch (e) { console.log(label, mode, "THREW", e.message); continue; }
    console.log(label, mode, "->", code ? `FOUND: ${code.data.slice(0, 50)}` : "no code");
  }
};

/* 1. The saved page PNG (full frame) */
const img = await loadImage("C:/Users/umwal/AppData/Local/Temp/opencode/page1.png");
const c1 = createCanvas(img.width, img.height);
const x1 = c1.getContext("2d");
x1.drawImage(img, 0, 0);
const full = x1.getImageData(0, 0, img.width, img.height);
console.log(`full frame ${img.width}x${img.height}, data is ${full.data.constructor.name}`);
tryDecode("full-frame", full.data, full.width, full.height);

/* 2. Crop QR regions (computed from fixture coords, scale 1.78) */
const boxes = [
  { name: "QR1", x: 439, y: 554, w: 92, h: 92 },
  { name: "QR2", x: 439, y: 334, w: 92, h: 92 },
  { name: "QR3", x: 439, y: 114, w: 92, h: 92 }
];
const scale = 1.78, pageH = 1499, margin = 30;
for (const b of boxes) {
  const vx = Math.floor(b.x * scale) - margin;
  const vy = Math.floor(pageH - (b.y + b.h) * scale) - margin;
  const vw = Math.ceil(b.w * scale) + margin * 2;
  const vh = Math.ceil(b.h * scale) + margin * 2;
  const crop = x1.getImageData(vx, vy, vw, vh);
  tryDecode(`${b.name} crop(${vw}x${vh})`, crop.data, crop.width, crop.height);
}

/* 3. Baseline: freshly render the conflict PDF (single QR) and decode */
const buf = fs.readFileSync(`${root}/fixtures/tickets-conflict.pdf`);
const pdf = await getDocument({ data: new Uint8Array(buf), isEvalSupported: false, useSystemFonts: false }).promise;
const page = await pdf.getPage(1);
const vp = page.getViewport({ scale: 1.78 });
const cc = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
const cx = cc.getContext("2d");
cx.fillStyle = "#fff"; cx.fillRect(0, 0, cc.width, cc.height);
await page.render({ canvasContext: cx, canvas: cc, viewport: vp }).promise;
const cf = cx.getImageData(0, 0, cc.width, cc.height);
tryDecode("conflict-full", cf.data, cf.width, cf.height);
try { await pdf.destroy(); } catch { /* v6: no destroy */ }
