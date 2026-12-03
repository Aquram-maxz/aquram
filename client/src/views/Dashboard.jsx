import { useEffect, useState } from "react";
import { api } from "../api.js";

const RESULT_LABEL = {
  valid: "Valid",
  duplicate: "Duplicate",
  unregistered: "Unregistered",
  suspicious: "Suspicious"
};

export function formatWhen(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (
    d.toLocaleDateString(undefined, { day: "2-digit", month: "short", year: "numeric" }) +
    " · " +
    d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
  );
}

export default function Dashboard({ ctx }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState("");

  const load = async () => {
    try {
      const q = ctx.eventId ? `?eventId=${ctx.eventId}` : "";
      setData(await api.get("/api/dashboard" + q));
      setErr("");
    } catch (e) {
      setErr(e.message);
    }
  };

  useEffect(() => {
    load();
    const t = setInterval(load, 6000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx.eventId]);

  const s = data?.scans;

  return (
    <div className="stack">
      <div className="pagehead">
        <h2>Event Control Room</h2>
        <p>Live verification statistics for the selected event.</p>
      </div>

      {err && <div className="err">{err}</div>}

      <div className="grid cols-3">
        <div className="stat accent-ink">
          <div className="eyebrow">Registered Tickets</div>
          <div className="num">{data ? data.registeredTickets : "—"}</div>
          <div className="sub">Officially issued in the database</div>
        </div>
        <div className="stat accent-red">
          <div className="eyebrow">Total Scans</div>
          <div className="num">{data ? s.total : "—"}</div>
          <div className="sub">Every attempt recorded, in sequence</div>
        </div>
        <div className="stat accent-green">
          <div className="eyebrow">Valid Entries</div>
          <div className="num">{data ? s.valid : "—"}</div>
          <div className="sub">Approved first-time admissions</div>
        </div>
        <div className="stat accent-red">
          <div className="eyebrow">Duplicate Attempts</div>
          <div className="num">{data ? s.duplicate : "—"}</div>
          <div className="sub">Already-scanned tickets re-presented</div>
        </div>
        <div className="stat accent-yellow">
          <div className="eyebrow">Suspicious Tickets</div>
          <div className="num">{data ? s.suspicious : "—"}</div>
          <div className="sub">Altered or conflicting information</div>
        </div>
        <div className="stat accent-orange">
          <div className="eyebrow">Unregistered</div>
          <div className="num">{data ? s.unregistered : "—"}</div>
          <div className="sub">QR not found in the registry</div>
        </div>
      </div>

      <div className="grid cols-2">
        <div className="card">
          <div className="card-head">
            <h2>Remaining / Unused Tickets</h2>
          </div>
          <div className="card-body">
            <div className="row between">
              <div>
                <div className="num" style={{ fontSize: 40, fontWeight: 800 }}>
                  {data ? data.unusedTickets : "—"}
                </div>
                <div className="muted" style={{ fontSize: 12.5 }}>
                  registered but never scanned · {data ? data.usedTickets : "—"} used so far
                </div>
              </div>
              <div style={{ textAlign: "right" }}>
                <button className="btn ghost sm" onClick={() => ctx.setView("tickets")}>
                  Open database
                </button>
              </div>
            </div>
            <div className="progress" style={{ marginTop: 16 }}>
              <i
                style={{
                  width: `${
                    data && data.registeredTickets
                      ? Math.round((data.usedTickets / data.registeredTickets) * 100)
                      : 0
                  }%`
                }}
              />
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <h2>Latest Scan Attempts</h2>
            <button className="btn ghost sm" onClick={() => ctx.setView("history")}>
              Full history
            </button>
          </div>
          <div className="card-body" style={{ padding: 0 }}>
            {!data || data.recentScans.length === 0 ? (
              <div className="empty">
                <div className="big">⌾</div>
                No scans yet — open the QR Scanner to begin.
              </div>
            ) : (
              <table className="tbl">
                <tbody>
                  {data.recentScans.map((r) => (
                    <tr key={r.scanNumber + r.scannedAt}>
                      <td className="mono">{r.scanNumber}</td>
                      <td>{r.ticket_number || "—"}</td>
                      <td>
                        <span className={`chip ${r.result}`}>{RESULT_LABEL[r.result]}</span>
                      </td>
                      <td className="right muted" style={{ whiteSpace: "nowrap" }}>
                        {formatWhen(r.scannedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <h2>Quick Actions</h2>
        </div>
        <div className="card-body row wrap">
          <button className="btn red" onClick={() => ctx.setView("scanner")}>
            ▸ Open QR Scanner
          </button>
          <button className="btn" onClick={() => ctx.setView("registry")}>
            Upload ticket PDF
          </button>
          <button className="btn ghost" onClick={() => ctx.setView("reports")}>
            Export reports
          </button>
        </div>
      </div>
    </div>
  );
}
