import { useEffect, useRef, useState, useCallback } from "react";
import { api } from "../api.js";

const FIELDS = ["event_name", "ticket_number", "ticket_id", "category", "holder_name"];
const FIELD_LABEL = {
  event_name: "Event name",
  ticket_number: "Ticket number",
  ticket_id: "Ticket ID",
  category: "Category",
  holder_name: "Holder name"
};
const WARN_LABEL = {
  no_qr: "No QR",
  no_identifiers: "No identifiers",
  duplicate_number: "Duplicate №",
  duplicate_id: "Duplicate ID",
  duplicate_payload: "Duplicate QR",
  payload_number_mismatch: "QR № mismatch",
  payload_id_mismatch: "QR ID mismatch"
};

const EMPTY_RULES = {
  defaultEvent: "",
  blockGapPx: 0,
  payloadFormat: "AQURAM|{number}|{id}",
  fieldRules: []
};

export default function RegistryView({ ctx }) {
  const [phase, setPhase] = useState("idle"); // idle | uploading | review
  const [progress, setProgress] = useState(0);
  const [current, setCurrent] = useState(null); // {id, filename, tickets, stats, rules…}
  const [rows, setRows] = useState([]);
  const [rules, setRules] = useState(EMPTY_RULES);
  const [profiles, setProfiles] = useState([]);
  const [uploads, setUploads] = useState([]);
  const [err, setErr] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [showRules, setShowRules] = useState(false);
  const [eventName, setEventName] = useState("");
  const [regResult, setRegResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);

  const loadMeta = useCallback(async () => {
    try {
      const [p, u] = await Promise.all([api.get("/api/profiles"), api.get("/api/uploads")]);
      setProfiles(p.profiles || []);
      setUploads(u.uploads || []);
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  function openExtraction(data) {
    setCurrent(data);
    setRows(
      (data.tickets || []).map((t) => ({
        ...t,
        include: true,
        event_name: t.event_name || data.rules?.defaultEvent || ""
      }))
    );
    setRules({ ...EMPTY_RULES, ...(data.rules || {}) });
    setEventName(
      data.tickets?.find((t) => t.event_name)?.event_name || data.rules?.defaultEvent || ""
    );
    setRegResult(null);
    setErr("");
    setPhase("review");
  }

  async function upload(file) {
    if (!file) return;
    setErr("");
    setRegResult(null);
    setPhase("uploading");
    setProgress(0);
    try {
      const data = await api.uploadPdf("/api/uploads", file, setProgress);
      openExtraction(data);
      loadMeta();
    } catch (e) {
      setErr(e.message);
      setPhase("idle");
    }
  }

  async function openExisting(id) {
    try {
      const data = await api.get(`/api/uploads/${id}`);
      openExtraction(data);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function reExtract(newRules) {
    if (!current) return;
    setBusy(true);
    setErr("");
    try {
      const data = await api.post(`/api/uploads/${current.id}/extract`, { rules: newRules });
      openExtraction({ ...current, ...data });
      loadMeta();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(makeDefault) {
    setBusy(true);
    setErr("");
    try {
      const name = window.prompt("Profile name:", "Festival layout A");
      if (!name) return;
      await api.post("/api/profiles", { name, rules, makeDefault });
      await loadMeta();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function register() {
    setBusy(true);
    setErr("");
    try {
      const include = rows.filter((r) => r.include);
      if (!include.length) {
        setErr("Select at least one ticket to register.");
        return;
      }
      const out = await api.post(`/api/uploads/${current.id}/register`, {
        eventId: ctx.eventId ?? undefined,
        eventName,
        tickets: rows
      });
      setRegResult(out);
      if (out.eventId) ctx.setEventId(out.eventId);
      await ctx.refreshEvents();
      await loadMeta();
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  function updateRow(i, patch) {
    setRows((rs) => rs.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  }

  const selectedCount = rows.filter((r) => r.include).length;
  const s = current?.stats;

  return (
    <div className="stack">
      <div className="pagehead">
        <h2>Ticket Registry</h2>
        <p>
          Upload the official ticket PDF — every page is parsed for ticket numbers, IDs, QR
          contents, categories and names. Review before confirming registration.
        </p>
      </div>

      {err && <div className="err">{err}</div>}

      {regResult && (
        <div className="ok-note">
          <b>
            {regResult.registered} ticket{regResult.registered === 1 ? "" : "s"} registered
          </b>{" "}
          into “{regResult.eventName}” · {regResult.skipped} skipped.
          {regResult.warnings?.length > 0 && (
            <div style={{ marginTop: 8 }}>
              {regResult.warnings.map((w, i) => (
                <span className="tag-warn" key={i}>
                  ⚠ {w}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {phase === "idle" && (
        <>
          <div
            className={`drop ${dragOver ? "over" : ""}`}
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) upload(f);
            }}
          >
            <div className="dz-ico">⇪</div>
            <h3>Drop the official ticket PDF here</h3>
            <div className="muted" style={{ fontSize: 13 }}>
              Multi-page · hundreds of tickets · text + QR codes extracted from every page
            </div>
            <div style={{ marginTop: 16 }}>
              <span className="btn red">Choose PDF file</span>
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="application/pdf,.pdf"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) upload(f);
              }}
            />
          </div>

          <div className="card">
            <div className="card-head">
              <h2>Previous Uploads</h2>
              <span className="muted" style={{ fontSize: 12 }}>
                Re-open any upload to review or re-register its extraction
              </span>
            </div>
            {uploads.length === 0 ? (
              <div className="empty">No PDFs uploaded yet.</div>
            ) : (
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>File</th>
                      <th>Pages</th>
                      <th>Extracted</th>
                      <th>Registered</th>
                      <th>Uploaded</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {uploads.map((u) => (
                      <tr key={u.id}>
                        <td style={{ fontWeight: 600 }}>{u.filename}</td>
                        <td>{u.pageCount}</td>
                        <td>{u.ticketCount}</td>
                        <td>
                          {u.registeredCount > 0 ? (
                            <span className="chip valid">{u.registeredCount} registered</span>
                          ) : (
                            <span className="chip neutral">pending</span>
                          )}
                        </td>
                        <td className="muted">{new Date(u.createdAt).toLocaleString()}</td>
                        <td className="right">
                          <button className="btn ghost sm" onClick={() => openExisting(u.id)}>
                            Review
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {phase === "uploading" && (
        <div className="card">
          <div className="card-body">
            <div className="row between" style={{ marginBottom: 10 }}>
              <b>Uploading and extracting ticket data…</b>
              <span className="muted">{progress}%</span>
            </div>
            <div className="progress">
              <i style={{ width: `${progress}%` }} />
            </div>
            <p className="muted" style={{ fontSize: 12.5, marginTop: 12, marginBottom: 0 }}>
              Each page is rendered and scanned for QR codes, then matched to its text block.
              Large PDFs take a moment.
            </p>
          </div>
        </div>
      )}

      {phase === "review" && current && (
        <>
          <div className="grid cols-3">
            <div className="stat accent-ink">
              <div className="eyebrow">Tickets Extracted</div>
              <div className="num">{s?.total ?? rows.length}</div>
              <div className="sub">
                {current.filename} · {current.pageCount} page{current.pageCount === 1 ? "" : "s"}
              </div>
            </div>
            <div className="stat accent-green">
              <div className="eyebrow">With QR Code</div>
              <div className="num">{s?.withQr ?? "—"}</div>
              <div className="sub">
                {s?.withName ?? 0} named · {s?.withCategory ?? 0} categorised
              </div>
            </div>
            <div className={`stat ${s?.warned ? "accent-yellow" : "accent-ink"}`}>
              <div className="eyebrow">Needs Review</div>
              <div className="num">{s?.warned ?? 0}</div>
              <div className="sub">
                {s?.unmatchedQrs ? `${s.unmatchedQrs} unmatched QR codes` : "auto-detection clean"}
              </div>
            </div>
          </div>

          <div className="card">
            <div className="card-head">
              <h2>
                Review Extracted Tickets — {selectedCount} of {rows.length} selected
              </h2>
              <div className="row">
                <button
                  className="btn ghost sm"
                  onClick={() =>
                    setRows((rs) => rs.map((r) => ({ ...r, include: true })))
                  }
                >
                  Select all
                </button>
                <button
                  className="btn ghost sm"
                  onClick={() =>
                    setRows((rs) => rs.map((r) => ({ ...r, include: false })))
                  }
                >
                  Clear
                </button>
                <button className="btn ghost sm" onClick={() => setShowRules((v) => !v)}>
                  {showRules ? "Hide rules" : "⚙ Extraction rules"}
                </button>
                <button className="btn ghost sm" onClick={() => setPhase("idle")}>
                  ← New upload
                </button>
              </div>
            </div>

            <div className="table-wrap">
              <table className="tbl">
                <thead>
                  <tr>
                    <th style={{ width: 34 }} />
                    <th>Ticket №</th>
                    <th>Ticket ID</th>
                    <th>Category</th>
                    <th>Holder</th>
                    <th>Event</th>
                    <th>QR</th>
                    <th>Warnings</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} style={{ opacity: r.include ? 1 : 0.45 }}>
                      <td>
                        <input
                          type="checkbox"
                          checked={r.include}
                          onChange={(e) => updateRow(i, { include: e.target.checked })}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          style={{ padding: "6px 8px", width: 120 }}
                          value={r.ticket_number}
                          onChange={(e) => updateRow(i, { ticket_number: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="input mono"
                          style={{ padding: "6px 8px", width: 300, fontSize: 12 }}
                          value={r.ticket_id}
                          onChange={(e) => updateRow(i, { ticket_id: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          style={{ padding: "6px 8px", width: 130 }}
                          value={r.category}
                          onChange={(e) => updateRow(i, { category: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          style={{ padding: "6px 8px", width: 140 }}
                          value={r.holder_name}
                          onChange={(e) => updateRow(i, { holder_name: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          style={{ padding: "6px 8px", width: 160 }}
                          value={r.event_name}
                          onChange={(e) => updateRow(i, { event_name: e.target.value })}
                        />
                      </td>
                      <td>
                        {r.qr_payload ? (
                          <span className="chip neutral" title={r.qr_payload}>
                            ✓ {r.qr_payload.slice(0, 14)}…
                          </span>
                        ) : (
                          <span className="chip yellow">missing</span>
                        )}
                      </td>
                      <td>
                        {r.warnings?.length
                          ? r.warnings.map((w) => (
                              <span className="tag-warn" key={w}>
                                {WARN_LABEL[w] || w}
                              </span>
                            ))
                          : <span className="muted">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {showRules && (
            <div className="card">
              <div className="card-head">
                <h2>Extraction Rules — configurable, manual mapping</h2>
                <div className="row">
                  <select
                    className="input"
                    style={{ width: 200 }}
                    value=""
                    onChange={async (e) => {
                      const p = profiles.find((x) => x.id === Number(e.target.value));
                      if (p) {
                        setRules({ ...EMPTY_RULES, ...p.rules });
                      }
                      e.target.value = "";
                    }}
                  >
                    <option value="">Load saved profile…</option>
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                  <button className="btn sm" disabled={busy} onClick={() => saveProfile(true)}>
                    Save as profile
                  </button>
                  <button className="btn red sm" disabled={busy} onClick={() => reExtract(rules)}>
                    ↻ Re-extract with these rules
                  </button>
                </div>
              </div>
              <div className="card-body">
                <div className="grid cols-3">
                  <div className="field">
                    <label>QR payload template</label>
                    <input
                      className="input mono"
                      value={rules.payloadFormat}
                      onChange={(e) => setRules({ ...rules, payloadFormat: e.target.value })}
                      placeholder="AQURAM|{number}|{id}"
                    />
                  </div>
                  <div className="field">
                    <label>Block gap (px, 0 = auto)</label>
                    <input
                      className="input"
                      type="number"
                      min="0"
                      value={rules.blockGapPx}
                      onChange={(e) =>
                        setRules({ ...rules, blockGapPx: Number(e.target.value) || 0 })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>Default event name</label>
                    <input
                      className="input"
                      value={rules.defaultEvent}
                      onChange={(e) => setRules({ ...rules, defaultEvent: e.target.value })}
                    />
                  </div>
                </div>

                <div className="eyebrow" style={{ margin: "6px 0 10px" }}>
                  Field patterns (first matching rule wins — reorder by re-adding)
                </div>

                {rules.fieldRules.map((r, i) => (
                  <div className="row" key={i} style={{ gap: 8, marginBottom: 8 }}>
                    <select
                      className="input"
                      style={{ width: 170 }}
                      value={r.field}
                      onChange={(e) => {
                        const next = [...rules.fieldRules];
                        next[i] = { ...r, field: e.target.value };
                        setRules({ ...rules, fieldRules: next });
                      }}
                    >
                      {FIELDS.map((f) => (
                        <option key={f} value={f}>
                          {FIELD_LABEL[f]}
                        </option>
                      ))}
                    </select>
                    <input
                      className="input mono"
                      style={{ flex: 1, fontSize: 12.5 }}
                      value={r.pattern}
                      onChange={(e) => {
                        const next = [...rules.fieldRules];
                        next[i] = { ...r, pattern: e.target.value };
                        setRules({ ...rules, fieldRules: next });
                      }}
                      placeholder="regex with ONE capture group"
                    />
                    <input
                      className="input"
                      style={{ width: 70 }}
                      value={r.flags || "i"}
                      onChange={(e) => {
                        const next = [...rules.fieldRules];
                        next[i] = { ...r, flags: e.target.value };
                        setRules({ ...rules, fieldRules: next });
                      }}
                    />
                    <button
                      className="btn ghost sm"
                      onClick={() => {
                        const next = rules.fieldRules.filter((_, idx) => idx !== i);
                        setRules({ ...rules, fieldRules: next });
                      }}
                    >
                      ✕
                    </button>
                  </div>
                ))}

                <button
                  className="btn ghost sm"
                  onClick={() =>
                    setRules({
                      ...rules,
                      fieldRules: [
                        ...rules.fieldRules,
                        { field: "ticket_number", pattern: "", flags: "i" }
                      ]
                    })
                  }
                >
                  + Add field rule
                </button>
              </div>
            </div>
          )}

          <div className="card">
            <div className="card-head">
              <h2>Confirm Registration</h2>
            </div>
            <div className="card-body">
              <div className="grid cols-3">
                <div className="field">
                  <label>Event name</label>
                  <input
                    className="input"
                    value={eventName}
                    onChange={(e) => setEventName(e.target.value)}
                    placeholder="e.g. Aurora Festival 2026"
                  />
                </div>
                <div className="field">
                  <label>Register into</label>
                  <select
                    className="input"
                    value={ctx.eventId ?? ""}
                    onChange={(e) => ctx.setEventId(Number(e.target.value) || null)}
                  >
                    <option value="">— create/select by name —</option>
                    {ctx.events.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.name} ({ev.tickets} tickets)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Action</label>
                  <button
                    className="btn red lg"
                    disabled={busy || selectedCount === 0}
                    onClick={register}
                    style={{ marginTop: 2 }}
                  >
                    {busy ? "Registering…" : `Register ${selectedCount} tickets`}
                  </button>
                </div>
              </div>
              <p className="muted" style={{ fontSize: 12.5, marginBottom: 0 }}>
                Tickets are stored in the persistent server database — they survive browser
                refreshes and restarts. Existing event tickets are never overwritten.
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
