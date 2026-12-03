import { useEffect, useState, useCallback } from "react";
import { api } from "../api.js";
import CsvButton from "../components/CsvButton.jsx";
import { formatWhen } from "./Dashboard.jsx";

const FILTERS = [
  { id: "", label: "All scans", cls: "" },
  { id: "valid", label: "Valid", cls: "v" },
  { id: "duplicate", label: "Duplicate", cls: "d" },
  { id: "unregistered", label: "Unregistered", cls: "u" },
  { id: "suspicious", label: "Suspicious", cls: "s" }
];

const RESULT_LABEL = {
  valid: "Valid",
  duplicate: "Duplicate",
  unregistered: "Unregistered",
  suspicious: "Suspicious"
};

export default function HistoryView({ ctx }) {
  const [scans, setScans] = useState([]);
  const [totals, setTotals] = useState(null);
  const [filter, setFilter] = useState("");
  const [auto, setAuto] = useState(true);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (ctx.eventId) params.set("eventId", ctx.eventId);
      if (filter) params.set("result", filter);
      params.set("limit", "250");
      const d = await api.get("/api/scans?" + params.toString());
      setScans(d.scans || []);
      setTotals(d.totals || null);
      setErr("");
    } catch (e) {
      setErr(e.message);
    }
  }, [ctx.eventId, filter]);

  useEffect(() => {
    load();
    if (!auto) return undefined;
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load, auto]);

  const t = totals || { total: 0, valid: 0, duplicate: 0, unregistered: 0, suspicious: 0 };

  return (
    <div className="stack">
      <div className="pagehead row between">
        <div>
          <h2>Scan History</h2>
          <p>Every scan attempt gets a sequential number — newest first.</p>
        </div>
        <div className="row">
          <label className="row" style={{ gap: 6, fontSize: 12.5, cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={auto}
              onChange={(e) => setAuto(e.target.checked)}
            />
            Auto-refresh
          </label>
          <button className="btn ghost sm" onClick={load}>
            ↻ Refresh
          </button>
        </div>
      </div>

      <div className="grid cols-3">
        <div className="stat accent-ink">
          <div className="eyebrow">Total Scans</div>
          <div className="num">{t.total}</div>
        </div>
        <div className="stat accent-green">
          <div className="eyebrow">Valid Tickets</div>
          <div className="num">{t.valid}</div>
        </div>
        <div className="stat accent-red">
          <div className="eyebrow">Duplicate Attempts</div>
          <div className="num">{t.duplicate}</div>
        </div>
        <div className="stat accent-orange">
          <div className="eyebrow">Unregistered Tickets</div>
          <div className="num">{t.unregistered}</div>
        </div>
        <div className="stat accent-yellow">
          <div className="eyebrow">Suspicious Tickets</div>
          <div className="num">{t.suspicious}</div>
        </div>
        <div className="stat">
          <div className="eyebrow">Event</div>
          <div style={{ fontSize: 17, fontWeight: 700, marginTop: 10 }}>
            {ctx.events.find((e) => e.id === ctx.eventId)?.name || "—"}
          </div>
          <div className="sub">selected for this history</div>
        </div>
      </div>

      <div className="filters">
        {FILTERS.map((f) => (
          <button
            key={f.id || "all"}
            className={`pill ${filter === f.id ? `on ${f.cls}` : ""}`}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
            <span style={{ opacity: 0.75, marginLeft: 6 }}>
              {f.id ? t[f.id] : t.total}
            </span>
          </button>
        ))}
      </div>

      {err && <div className="err">{err}</div>}

      <div className="card">
        <div className="table-wrap">
          {scans.length === 0 ? (
            <div className="empty">
              <div className="big">≡</div>
              No scans recorded{filter ? ` for “${filter}”` : ""} yet.
            </div>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Scan №</th>
                  <th>Date</th>
                  <th>Time</th>
                  <th>Ticket №</th>
                  <th>Ticket ID</th>
                  <th>Result</th>
                  <th>Reason</th>
                  <th>Station</th>
                </tr>
              </thead>
              <tbody>
                {scans.map((s) => {
                  const d = new Date(s.scannedAt);
                  return (
                    <tr key={`${s.eventId}-${s.seq}`}>
                      <td className="mono" style={{ fontWeight: 700 }}>
                        {s.scanNumber}
                      </td>
                      <td style={{ whiteSpace: "nowrap" }}>
                        {d.toLocaleDateString(undefined, {
                          day: "2-digit",
                          month: "short",
                          year: "numeric"
                        })}
                      </td>
                      <td className="mono" style={{ whiteSpace: "nowrap" }}>
                        {d.toLocaleTimeString(undefined, {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit"
                        })}
                      </td>
                      <td style={{ fontWeight: 600 }}>{s.ticket_number || "—"}</td>
                      <td className="mono muted">{s.ticket_id || "—"}</td>
                      <td>
                        <span className={`chip ${s.result}`}>{RESULT_LABEL[s.result]}</span>
                      </td>
                      <td className="muted" style={{ fontSize: 12 }}>
                        {s.reason.replaceAll("_", " ")}
                      </td>
                      <td className="muted">{s.station || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="row wrap">
        <CsvButton path={`/api/reports/scans.csv?eventId=${ctx.eventId ?? ""}`}>
          ⇩ Export full history (CSV)
        </CsvButton>
        <CsvButton path={`/api/reports/duplicates.csv?eventId=${ctx.eventId ?? ""}`}>
          ⇩ Export rejected attempts (CSV)
        </CsvButton>
      </div>
    </div>
  );
}
