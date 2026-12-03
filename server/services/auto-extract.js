/* ============================================================
   AQURAM — automatic ticket extraction from PDF page data
   Input:  { pages: [{ page, width, height, lines, qrs }] }
           + extraction rules (configurable field patterns,
             payload template, block grouping, default event)
   Output: { tickets: [...], unmatchedQrs: [...], stats: {...} }

   Pipeline per page:
     1. Cluster positioned lines into ticket blocks (vertical
        proximity + horizontal overlap — handles stacked lists
        and side-by-side columns alike).
     2. Apply configurable field regex rules to each block.
     3. Pair each QR code with a block: content match first
        (payload vs extracted fields), geometric nearest as
        fallback.
     4. Flag anomalies (payload/field mismatch, duplicates,
        missing QR, orphan QRs) for admin review.
   ============================================================ */

const DEFAULT_PAYLOAD_FORMAT = "AQURAM|{number}|{id}";

const BASE_FIELDS = [
  "event_name",
  "ticket_number",
  "ticket_id",
  "category",
  "holder_name"
];

/* Map payload-template placeholders to field names. */
const PLACEHOLDER = {
  "{event}": "event_name",
  "{number}": "ticket_number",
  "{id}": "ticket_id",
  "{category}": "category",
  "{name}": "holder_name"
};

/**
 * Parse a QR payload using a template such as "AQURAM|{number}|{id}".
 * Literal template segments must match exactly; placeholders capture
 * their segment. Returns { field: value } or null when the payload
 * does not conform to the template.
 */
export function parsePayload(payload, payloadFormat = DEFAULT_PAYLOAD_FORMAT) {
  if (!payload || !payloadFormat) return null;
  const pSegs = String(payload).split("|");
  const tSegs = String(payloadFormat).split("|");
  if (pSegs.length !== tSegs.length) return null;

  const out = {};
  for (let i = 0; i < tSegs.length; i++) {
    const t = tSegs[i].trim();
    const p = pSegs[i];
    const field = PLACEHOLDER[t];
    if (field) {
      out[field] = p.trim();
    } else if (t.startsWith("{") && t.endsWith("}")) {
      out[t] = p.trim(); // unknown placeholder — keep raw
    } else if (t.toLowerCase() !== p.trim().toLowerCase()) {
      return null; // literal segment mismatch
    }
  }
  return out;
}

function median(values) {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/* ---------------- block clustering ---------------- */

function estimateRight(line) {
  if (typeof line.right === "number") return line.right;
  return line.x + line.text.length * line.size * 0.55;
}

/**
 * Group lines of one page into ticket blocks.
 * A line joins a block when it is vertically close to it AND
 * horizontally overlapping (so parallel columns stay separate).
 */
export function clusterIntoBlocks(lines, options = {}) {
  const sorted = [...lines].sort((a, b) => a.y - b.y || a.x - b.x);
  const autoGap = Math.max(56, median(sorted.map((l) => l.size)) * 3);
  const gap = Number.isFinite(options.blockGapPx) && options.blockGapPx > 0
    ? options.blockGapPx
    : autoGap;

  const blocks = [];
  for (const line of sorted) {
    const right = estimateRight(line);
    const tol = Math.max(8, line.size * 0.8);

    let target = null;
    let bestDist = Infinity;
    for (const b of blocks) {
      /* Vertical distance from the line to the block's extent. */
      const dist =
        line.y < b.top ? b.top - line.y : line.y > b.bottom ? line.y - b.bottom : 0;
      if (dist > gap) continue;
      const overlaps = line.x <= b.maxX + tol && right >= b.minX - tol;
      if (!overlaps) continue;
      if (dist < bestDist) {
        bestDist = dist;
        target = b;
      }
    }

    if (target) {
      target.lines.push(line);
      target.top = Math.min(target.top, line.y);
      target.bottom = Math.max(target.bottom, line.y);
      target.minX = Math.min(target.minX, line.x);
      target.maxX = Math.max(target.maxX, right);
    } else {
      blocks.push({
        lines: [line],
        top: line.y,
        bottom: line.y,
        minX: line.x,
        maxX: right
      });
    }
  }
  return blocks.map((b) => ({
    ...b,
    cx: (b.minX + b.maxX) / 2,
    cy: (b.top + b.bottom) / 2
  }));
}

/* ---------------- field rules ---------------- */

function applyFieldRules(blockText, fieldRules) {
  const fields = {};
  const set = new Set();
  for (const field of BASE_FIELDS) fields[field] = "";

  for (const rule of fieldRules || []) {
    if (!rule || !rule.pattern || set.has(rule.field)) continue;
    let re;
    try {
      re = new RegExp(rule.pattern, rule.flags || "i");
    } catch {
      continue; // invalid user pattern — skip, never crash
    }
    const m = re.exec(blockText);
    if (m) {
      const value = (m[1] !== undefined ? m[1] : m[0]).trim();
      if (value) {
        fields[rule.field] = value;
        set.add(rule.field);
      }
    }
  }
  return fields;
}

/* ---------------- QR ↔ block pairing ---------------- */

function payloadMatchesBlock(payload, fields, payloadFormat) {
  const parsed = parsePayload(payload, payloadFormat);
  if (parsed) {
    const n = fields.ticket_number;
    const id = fields.ticket_id;
    if (n && parsed.ticket_number && parsed.ticket_number === n) return true;
    if (id && parsed.ticket_id && parsed.ticket_id === id) return true;
    if (!n && !id) return false; // block has nothing to match against
    return false;
  }
  /* Free-form fallback: token-bounded containment. */
  const hay = `|${payload}|`;
  const n = fields.ticket_number;
  const id = fields.ticket_id;
  if (id && id.length >= 6 && hay.includes(`|${id}|`)) return true;
  if (n && n.length >= 4 && hay.includes(`|${n}|`)) return true;
  return false;
}

/* ---------------- main entry ---------------- */

/**
 * @param {{pages:Array}} extraction  result of extractPdfPages()
 * @param {object} rules  extraction profile:
 *   fieldRules[], blockGapPx, defaultEvent, payloadFormat
 */
export function extractTickets(extraction, rules = {}) {
  const fieldRules = rules.fieldRules || [];
  const payloadFormat = rules.payloadFormat || DEFAULT_PAYLOAD_FORMAT;
  const defaultEvent = rules.defaultEvent || "";
  const blockGapPx = Number.isFinite(rules.blockGapPx) ? rules.blockGapPx : null;

  const tickets = [];
  const unmatchedQrs = [];

  for (const page of extraction.pages || []) {
    const blocks = clusterIntoBlocks(page.lines || [], { blockGapPx });

    const rows = [];
    for (const block of blocks) {
      const text = block.lines.map((l) => l.text).join("\n");
      const fields = applyFieldRules(text, fieldRules);
      if (defaultEvent && !fields.event_name) fields.event_name = defaultEvent;

      const hasContent =
        fields.ticket_number || fields.ticket_id || fields.category || fields.holder_name;
      if (!hasContent) continue; // page header / decorative block

      rows.push({ block, fields, warnings: [], qr: null });
    }

    /* Pair QRs: content match first, then geometry. */
    const qrs = [...(page.qrs || [])];
    const usedQr = new Set();

    for (const row of rows) {
      const hit = qrs.find(
        (q) => !usedQr.has(q) && payloadMatchesBlock(q.payload, row.fields, payloadFormat)
      );
      if (hit) {
        usedQr.add(hit);
        row.qr = hit;
      }
    }

    for (const row of rows) {
      if (row.qr) continue;
      let best = null;
      let bestCost = Infinity;
      for (const q of qrs) {
        if (usedQr.has(q)) continue;
        const dx = (q.cx - row.block.cx) / page.width;
        const dy = (q.cy - row.block.cy) / page.height;
        const cost = dx * dx + dy * dy;
        if (cost < bestCost) {
          bestCost = cost;
          best = q;
        }
      }
      /* Geometry fallback only when it is reasonably close. */
      if (best && bestCost < 0.09) {
        usedQr.add(best);
        row.qr = best;
      }
    }

    /* QR-only rows: image-based PDFs where text extraction found
       nothing but the payload conforms to the configured template. */
    for (const q of qrs) {
      if (usedQr.has(q)) continue;
      const parsed = parsePayload(q.payload, payloadFormat);
      if (parsed && (parsed.ticket_number || parsed.ticket_id)) {
        const f = {
          event_name: "",
          ticket_number: "",
          ticket_id: "",
          category: "",
          holder_name: "",
          ...parsed
        };
        rows.push({ block: null, fields: f, warnings: [], qr: q });
        usedQr.add(q);
      }
    }

    for (const q of qrs) {
      if (!usedQr.has(q)) {
        unmatchedQrs.push({ page: page.page, payload: q.payload, cx: q.cx, cy: q.cy });
      }
    }

    /* Build ticket rows. */
    for (const row of rows) {
      const f = row.fields;
      const payload = row.qr ? row.qr.payload : "";
      const ticket = {
        page: page.page,
        event_name: f.event_name,
        ticket_number: f.ticket_number,
        ticket_id: f.ticket_id,
        qr_payload: payload,
        category: f.category,
        holder_name: f.holder_name,
        warnings: []
      };

      if (!payload) ticket.warnings.push("no_qr");

      if (payload) {
        const parsed = parsePayload(payload, payloadFormat);
        if (parsed) {
          if (
            parsed.ticket_number &&
            ticket.ticket_number &&
            parsed.ticket_number !== ticket.ticket_number
          ) {
            ticket.warnings.push("payload_number_mismatch");
          }
          if (parsed.ticket_id && ticket.ticket_id && parsed.ticket_id !== ticket.ticket_id) {
            ticket.warnings.push("payload_id_mismatch");
          }
          /* Fill gaps from a conforming payload. */
          if (!ticket.ticket_number && parsed.ticket_number) {
            ticket.ticket_number = parsed.ticket_number;
          }
          if (!ticket.ticket_id && parsed.ticket_id) ticket.ticket_id = parsed.ticket_id;
          if (!ticket.event_name && parsed.event_name) ticket.event_name = parsed.event_name;
          if (!ticket.category && parsed.category) ticket.category = parsed.category;
          if (!ticket.holder_name && parsed.holder_name) ticket.holder_name = parsed.holder_name;
        }
      }

      if (!ticket.ticket_number && !ticket.ticket_id) {
        ticket.warnings.push("no_identifiers");
      }

      tickets.push(ticket);
    }
  }

  /* Duplicates within this upload (e.g. re-issued tickets). */
  const countBy = (key) => {
    const m = new Map();
    for (const t of tickets) {
      const v = t[key];
      if (!v) continue;
      m.set(v, (m.get(v) || 0) + 1);
    }
    return m;
  };
  const numCounts = countBy("ticket_number");
  const idCounts = countBy("ticket_id");
  const payloadCounts = countBy("qr_payload");
  for (const t of tickets) {
    if (t.ticket_number && numCounts.get(t.ticket_number) > 1) t.warnings.push("duplicate_number");
    if (t.ticket_id && idCounts.get(t.ticket_id) > 1) t.warnings.push("duplicate_id");
    if (t.qr_payload && payloadCounts.get(t.qr_payload) > 1) t.warnings.push("duplicate_payload");
  }

  tickets.forEach((t, i) => {
    t.row = i + 1;
    t.warnings = [...new Set(t.warnings)];
  });

  const stats = {
    total: tickets.length,
    withQr: tickets.filter((t) => t.qr_payload).length,
    withNumber: tickets.filter((t) => t.ticket_number).length,
    withId: tickets.filter((t) => t.ticket_id).length,
    withName: tickets.filter((t) => t.holder_name).length,
    withCategory: tickets.filter((t) => t.category).length,
    warned: tickets.filter((t) => t.warnings.length).length,
    unmatchedQrs: unmatchedQrs.length
  };

  return { tickets, unmatchedQrs, stats };
}
