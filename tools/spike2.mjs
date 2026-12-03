/* Spike2: render basic page 1, save PNG, inspect render errors. */
import fs from "node:fs";
const { extractPdfPages } = await import(
  "file:///C:/Users/umwal/OneDrive/Desktop/scanner%20page/server/services/pdf-extract.js"
);
const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
const { createCanvas } = await import("@napi-rs/canvas");

const buf = fs.readFileSync("C:/Users/umwal/OneDrive/Desktop/scanner page/fixtures/tickets-basic.pdf");
const data = new Uint8Array(buf);
const pdf = await getDocument({ data, isEvalSupported: false, useSystemFonts: false }).promise;
const page = await pdf.getPage(1);
const scale = 1.78;
const viewport = page.getViewport({ scale });
const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
const ctx = canvas.getContext("2d");
ctx.fillStyle = "#fff";
ctx.fillRect(0, 0, canvas.width, canvas.height);
try {
  await page.render({ canvasContext: ctx, canvas, viewport }).promise;
  console.log("render OK", canvas.width, canvas.height);
} catch (e) {
  console.log("render FAILED:", e && e.message);
}
fs.writeFileSync("C:/Users/umwal/AppData/Local/Temp/opencode/page1.png", canvas.toBuffer("image/png"));

const jsQR = (await import("jsqr")).default;
const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
const code = jsQR(frame.data, frame.width, frame.height, { inversionAttempts: "attemptBoth" });
console.log("jsQR direct:", code ? code.data.slice(0, 60) : "no code");

/* sample some pixels where QR should be (x ~780-950, y varies) */
const px = (x, y) => {
  const i = (y * canvas.width + x) * 4;
  return [frame.data[i], frame.data[i + 1], frame.data[i + 2]];
};
console.log("pixels at (860,1000):", px(860, 1000), "(860,800):", px(860, 800), "(860,400):", px(860, 400));
await pdf.destroy();
