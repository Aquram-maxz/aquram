import { useEffect, useState, useCallback } from "react";
import { api } from "../api.js";
import CsvButton from "../components/CsvButton.jsx";

export default function TicketsView({ ctx }) {
  const [rows, setRows] = useState([]);
  const [counts, setCounts] = useState(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [err, setErr] = useState("");
  const [detail, setDetail] = useState(null);

  const load = useCallback(async () => {
    try {
      const p = new URLSearchParams();
      if (ctx.eventId) p.set("eventId", ctx.eventId);
      if (q) p.set("q", q);
      if (status) p.set("status", status);
      const d = await api.get("/api/tickets?" + p.toString());
      setRows(d.tickets || []);
      setCounts(d.counts);
      setErr("");
    } catch (e) {
      setErr(e.message);
    }
  }, [ctx.eventId, q, status]);

  useEffect(() => {
    const t = setTimeout(load, 220); // debounce typing
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="stack">
      <div className="pagehead row between wrap">
        <div>
          <h2>Official Ticket Database</h2>
          <p>
            Persistent registry of every issued ticket — searchable by number, ID, name,
            category or QR payload.
          </p>
        </div>
        <div className="row wrap">
          <CsvButton path={`/api/reports/tickets.csv?eventId=${ctx.eventId ?? ""}`}>
            ⇩ Export tickets
          </CsvButton>
          <CsvButton path={`/api/reports/unused.csv?eventId=${ctx.eventId ?? ""}`}>
            ⇩ Export unused
          </CsvButton>
        </div>
      </div>

      <div className="row wrap" style={{ gap: 10 }}>
        <input
          className="input"
          style={{ maxWidth: 340 }}
          placeholder="Search ticket №, ID, holder, category, payload…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="seg">
          <button className={status === "" ? "on" : ""} onClick={() => setStatus("")}>
            All
          </button>
          <button
            className={status === "unscanned" ? "on" : ""}
            onClick={() => setStatus("unscanned")}
          >
            Unscanned
          </button>
          <button
            className={status === "scanned" ? "on" : ""}
            onClick={() => setStatus("scanned")}
          >
            Scanned
          </button>
        </div>
        {counts && (
          <span className="muted" style={{ fontSize: 13 }}>
            {counts.total} found · {counts.scanned} scanned · {counts.unscanned} unused
          </span>
        )}
      </div>

      {err && <div className="err">{err}</div>}

      <div className="card">
        <div className="table-wrap">
          {rows.length === 0 ? (
            <div className="empty">
              <div className="big">▤</div>
              No tickets found — register a PDF in the Ticket Registry first.
            </div>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Ticket №</th>
                  <th>Ticket ID</th>
                  <th>Category</th>
                  <th>Holder</th>
                  <th>Status</th>
                  <th>First scan</th>
                  <th>Last scan</th>
                  <th>Registered</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr
                    key={t.id}
                    className="clickable"
                    onClick={async () => {
                      try {
                        setDetail(await api.get("/api/tickets/" + t.id));
                      } catch {
                        /* ignore */
                      }
                    }}
                  >
                    <td style={{ fontWeight: 700 }}>{t.ticket_number || "—"}</td>
                    <td className="mono muted">{t.ticket_id || "—"}</td>
                    <td>{t.category || "—"}</td>
                    <td>{t.holder_name || "—"}</td>
                    <td>
                      {t.scan_status === "scanned" ? (
                        <span className="chip valid">Scanned</span>
                      ) : (
                        <span className="chip neutral">Unscanned</span>
                      )}
                    </td>
                    <td className="muted" style={{ whiteSpace: "nowrap" }}>
                      {t.first_scan_at ? new Date(t.first_scan_at).toLocaleString() : "—"}
                    </td>
                    <td className="muted" style={{ whiteSpace: "nowrap" }}>
                      {t.last_scan_at ? new Date(t.last_scan_at).toLocaleString() : "—"}
                    </td>
                    <td className="muted" style={{ whiteSpace: "nowrap" }}>
                      {new Date(t.registered_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {detail && (
        <div className="card">
          <div className="card-head">
            <h2>
              Ticket detail — {detail.ticket.ticket_number || detail.ticket.ticket_id}
            </h2>
            <button className="btn ghost sm" onClick={() => setDetail(null)}>
              ✕ Close
            </button>
          </div>
          <div className="card-body">
            <div className="kv" style={{ gridTemplateColumns: "150px 1fr" }}>
              <div className="k">QR payload</div>
              <div className="v mono">{detail.ticket.qr_payload || "—"}</div>
              <div className="k">Event</div>
              <div className="v">{detail.ticket.eventName}</div>
              <div className="k">Scan attempts</div>
              <div className="v">
                {detail.scans.length === 0
                  ? "Never scanned"
                  : detail.scans
                      .map(
                        (s) =>
                          `SCAN ${String(s.seq).padStart(4, "0")} · ${s.result} · ${new Date(
                            s.scannedAt
                          ).toLocaleString()}${s.station ? " · " + s.station : ""}`
                      )
                      .join("  |  ")}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
