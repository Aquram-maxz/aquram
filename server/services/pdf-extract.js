/* ============================================================
   AQURAM — PDF extraction service
   • Text:      PDF.js getTextContent (per page, positioned lines)
   • QR codes:  render page to bitmap (@napi-rs/canvas) + jsQR,
                supporting MULTIPLE QR codes per page by masking
                each found code and scanning again.

   Output pages are normalised to rendered-pixel coordinates so
   text lines and QR codes can be grouped into ticket blocks.
   ============================================================ */
import { createCanvas } from "@napi-rs/canvas";
import jsQR from "jsqr";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");

const pkgDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "node_modules",
  "pdfjs-dist"
);

/* Standard-14 fonts used by many PDFs are not embedded — provide
   the font data so text rasterises correctly. In Node, pdfjs reads
   these with fs.readFile, so a PLAIN path (not file:// URL) is required. */
const STANDARD_FONTS_URL = path.join(pkgDir, "standard_fonts") + "/";
const CMAPS_URL = path.join(pkgDir, "cmaps") + "/";

const MAX_QR_PER_PAGE = 12;

function computeScale(page) {
  const vp = page.getViewport({ scale: 1 });
  const longest = Math.max(vp.width, vp.height);
  const scale = 1500 / longest;
  return Math.min(3, Math.max(1.5, scale));
}

/* White-out a region of the master frame. */
function maskRegion(data, width, minX, maxX, minY, maxY) {
  for (let y = minY; y <= maxY; y++) {
    let idx = (y * width + minX) * 4;
    for (let x = minX; x <= maxX; x++) {
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = 255;
      idx += 4;
    }
  }
}

/**
 * Decode every QR code in a rendered frame.
 *
 * jsQR's locator gets confused when several QR codes share one frame
 * (it pairs finder patterns from different codes), so we scan in two
 * passes: first the full frame (handles pages with a single/large code),
 * then overlapping tiles (handles multiple codes per page). Every code
 * found is masked out so it is never reported twice.
 */
function decodeAllQrCodes(imageData) {
  const { data, width, height } = imageData;
  const found = [];

  /* Try to decode one code from `buf`; coordinates are mapped back to
     the master frame (ox/oy), where the region is then masked. */
  const scan = (buf, w, h, ox, oy) => {
    let code;
    try {
      code = jsQR(buf, w, h, { inversionAttempts: "attemptBoth" });
    } catch {
      return false;
    }
    if (!code || !code.data) return false;

    const loc = code.location;
    const xs = [loc.topLeftCorner, loc.topRightCorner, loc.bottomLeftCorner, loc.bottomRightCorner]
      .map((p) => p.x + ox);
    const ys = [loc.topLeftCorner, loc.topRightCorner, loc.bottomLeftCorner, loc.bottomRightCorner]
      .map((p) => p.y + oy);
    const minX = Math.max(0, Math.floor(Math.min(...xs)) - 6);
    const maxX = Math.min(width - 1, Math.ceil(Math.max(...xs)) + 6);
    const minY = Math.max(0, Math.floor(Math.min(...ys)) - 6);
    const maxY = Math.min(height - 1, Math.ceil(Math.max(...ys)) + 6);

    found.push({
      payload: String(code.data),
      cx: (xs[0] + xs[1] + xs[2] + xs[3]) / 4,
      cy: (ys[0] + ys[1] + ys[2] + ys[3]) / 4,
      size: Math.max(maxX - minX, maxY - minY)
    });

    maskRegion(data, width, minX, maxX, minY, maxY);
    return true;
  };

  /* Pass 1 — full frame (single/large codes). */
  for (let i = 0; i < MAX_QR_PER_PAGE; i++) {
    if (!scan(data, width, height, 0, 0)) break;
  }

  /* Pass 2 — overlapping tiles (multiple codes per page). */
  const TILE = 600;
  const STEP = 300;
  const tileStarts = (extent) => {
    if (extent <= TILE) return [0];
    const starts = [];
    for (let s = 0; s + TILE < extent; s += STEP) starts.push(s);
    starts.push(extent - TILE);
    return starts;
  };

  for (const ty of tileStarts(height)) {
    for (const tx of tileStarts(width)) {
      if (found.length >= MAX_QR_PER_PAGE) return found;
      const tw = Math.min(TILE, width - tx);
      const th = Math.min(TILE, height - ty);

      while (found.length < MAX_QR_PER_PAGE) {
        const buf = new Uint8ClampedArray(tw * th * 4);
        for (let row = 0; row < th; row++) {
          const src = ((ty + row) * width + tx) * 4;
          buf.set(data.subarray(src, src + tw * 4), row * tw * 4);
        }
        /* Skip all-white tiles quickly (empty page margins). */
        let dark = false;
        for (let i = 0; i < buf.length; i += 256) {
          if (buf[i] < 200) { dark = true; break; }
        }
        if (!dark) break;
        if (!scan(buf, tw, th, tx, ty)) break;
      }
    }
  }
  return found;
}

/** Group PDF text items into visual lines (viewport coordinates). */
function groupIntoLines(items, viewport, scale) {
  const raw = [];
  for (const item of items) {
    if (!item.str || !item.str.trim()) continue;
    const tr = item.transform || [1, 0, 0, 1, 0, 0];
    const [vx, vy] = viewport.convertToViewportPoint(tr[4], tr[5]);
    const size = Math.abs(tr[3] || item.height || 10) * scale;
    raw.push({ text: item.str, x: vx, y: vy, size });
  }
  raw.sort((a, b) => (a.y - b.y) || (a.x - b.x));

  const lines = [];
  for (const item of raw) {
    /* Join an item only when it continues the same visual line:
       same vertical band, starts at/right of the line start, and
       follows closely — a large horizontal gap is a new column. */
    const line = lines.find((l) => {
      if (Math.abs(l.y - item.y) > Math.max(4, l.size * 0.7)) return false;
      if (item.x < l.x - 8) return false;
      const gap = item.x - l.right;
      return gap <= Math.max(28, l.size * 3);
    });
    if (line) {
      const gap = item.x - line.right;
      if (gap > 2 && !/\s$/.test(line.text) && !/^\s/.test(item.text)) line.text += " ";
      line.text += item.text;
      line.x = Math.min(line.x, item.x);
      line.y = (line.y * line.count + item.y) / (line.count + 1);
      line.count += 1;
      line.right = Math.max(line.right, item.x + measure(item));
      line.size = Math.max(line.size, item.size);
    } else {
      lines.push({
        text: item.text,
        x: item.x,
        y: item.y,
        size: item.size,
        right: item.x + measure(item),
        count: 1
      });
    }
  }
  return lines.map((l) => ({ text: l.text.trim(), x: l.x, y: l.y, size: l.size, right: l.right }));
}

function measure(item) {
  /* Approximate rendered width; good enough for line grouping. */
  return item.text.length * item.size * 0.55;
}

/**
 * Extract positioned text lines and QR codes from every page.
 * @param {Buffer|Uint8Array} pdfBytes
 * @param {{maxPages?: number}} [options]
 * @returns {Promise<{pageCount:number, pages:Array<{page:number, width:number, height:number, lines:Array, qrs:Array}>}>}
 */
export async function extractPdfPages(pdfBytes, options = {}) {
  /* pdfjs rejects Node Buffers — pass a plain Uint8Array copy. */
  const data = new Uint8Array(pdfBytes);

  const loadingTask = getDocument({
    data,
    standardFontDataUrl: STANDARD_FONTS_URL,
    cMapUrl: CMAPS_URL,
    isEvalSupported: false,
    useSystemFonts: false
  });

  const pdf = await loadingTask.promise;
  try {
    const pages = [];
    const pageCount = pdf.numPages;
    if (options.maxPages && pageCount > options.maxPages) {
      throw Object.assign(
        new Error(`PDF has ${pageCount} pages — the limit is ${options.maxPages}`),
        { status: 400 }
      );
    }

    for (let n = 1; n <= pageCount; n++) {
      const page = await pdf.getPage(n);
      const scale = computeScale(page);
      const viewport = page.getViewport({ scale });

      /* ---- text ---- */
      const textContent = await page.getTextContent();
      const lines = groupIntoLines(textContent.items || [], viewport, scale);

      /* ---- QR codes ---- */
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({ canvasContext: ctx, canvas, viewport }).promise;

      let qrs = [];
      try {
        const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
        qrs = decodeAllQrCodes(frame);
      } catch (err) {
        /* A page that cannot be rasterised still yields its text. */
        qrs = [];
      }

      pages.push({
        page: n,
        width: viewport.width,
        height: viewport.height,
        lines,
        qrs
      });
      page.cleanup();
    }

    return { pageCount, pages };
  } finally {
    try { await loadingTask.destroy(); } catch { /* already closed */ }
  }
}
