import { useEffect, useState } from "react";
import { api } from "../api.js";
import CsvButton from "../components/CsvButton.jsx";

const REPORTS = [
  {
    file: "scans.csv",
    title: "Full Scan History",
    desc: "Every scan attempt in sequence — results, reasons, stations, timestamps."
  },
  {
    file: "tickets.csv",
    title: "Registered Tickets",
    desc: "The official database export with scan status and first/last scan times."
  },
  {
    file: "duplicates.csv",
    title: "Rejected Attempts",
    desc: "Duplicates, unregistered and suspicious attempts for fraud review."
  },
  {
    file: "unused.csv",
    title: "Remaining / Unused Tickets",
    desc: "Registered tickets that were never scanned."
  },
  {
    file: "entries.csv",
    title: "Event Entry Report",
    desc: "Approved admissions only — the definitive entry list per event."
  }
];

export default function ReportsView({ ctx }) {
  const [audit, setAudit] = useState([]);

  useEffect(() => {
    api
      .get("/api/audit?limit=60")
      .then((d) => setAudit(d.audit || []))
      .catch(() => setAudit([]));
  }, [ctx.view]);

  return (
    <div className="stack">
      <div className="pagehead">
        <h2>Reports & Exports</h2>
        <p>CSV exports for the selected event — open in Excel, Sheets or any tool.</p>
      </div>

      <div className="grid cols-3">
        {REPORTS.map((r) => (
          <div className="card" key={r.file}>
            <div className="card-body">
              <div className="eyebrow">CSV Export</div>
              <div style={{ fontSize: 16, fontWeight: 700, margin: "8px 0 6px" }}>
                {r.title}
              </div>
              <p className="muted" style={{ fontSize: 12.5, minHeight: 48 }}>
                {r.desc}
              </p>
              <CsvButton path={`/api/reports/${r.file}?eventId=${ctx.eventId ?? ""}`}>
                ⇩ Download {r.file}
              </CsvButton>
            </div>
          </div>
        ))}

        <div className="card">
          <div className="card-body">
            <div className="eyebrow">Jump</div>
            <div style={{ fontSize: 16, fontWeight: 700, margin: "8px 0 6px" }}>
              Review in app
            </div>
            <p className="muted" style={{ fontSize: 12.5, minHeight: 48 }}>
              Inspect duplicate and suspicious attempts live with filters before exporting.
            </p>
            <div className="row" style={{ gap: 8 }}>
              <button className="btn ghost sm" onClick={() => ctx.setView("history")}>
                Scan history
              </button>
              <button className="btn ghost sm" onClick={() => ctx.setView("tickets")}>
                Database
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Audit Trail</h2>
          <span className="muted" style={{ fontSize: 12 }}>
            logins, uploads, registrations and exports
          </span>
        </div>
        <div className="table-wrap">
          {audit.length === 0 ? (
            <div className="empty">No audit entries yet.</div>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Admin</th>
                  <th>Action</th>
                  <th>Detail</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {audit.map((a) => (
                  <tr key={a.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{new Date(a.at).toLocaleString()}</td>
                    <td>{a.admin || "—"}</td>
                    <td>
                      <span className="chip neutral">{a.action}</span>
                    </td>
                    <td className="muted" style={{ fontSize: 12 }}>
                      {a.detail}
                    </td>
                    <td className="muted mono">{a.ip || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
