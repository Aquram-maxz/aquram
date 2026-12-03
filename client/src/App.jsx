import { useEffect, useState, useCallback, Fragment } from "react";
import { api, setToken } from "./api.js";
import Login from "./views/Login.jsx";
import Dashboard from "./views/Dashboard.jsx";
import RegistryView from "./views/RegistryView.jsx";
import TicketsView from "./views/TicketsView.jsx";
import ScannerView from "./views/ScannerView.jsx";
import HistoryView from "./views/HistoryView.jsx";
import ReportsView from "./views/ReportsView.jsx";

const NAV = [
  { id: "dashboard", label: "Dashboard", ico: "▦", group: "Overview" },
  { id: "scanner", label: "QR Scanner", ico: "⌾", group: "Verify" },
  { id: "history", label: "Scan History", ico: "≡", group: "Verify" },
  { id: "registry", label: "Ticket Registry", ico: "⇪", group: "Registry" },
  { id: "tickets", label: "Ticket Database", ico: "▤", group: "Registry" },
  { id: "reports", label: "Reports", ico: "⇪", group: "Registry" }
];

const VIEWS = {
  dashboard: Dashboard,
  registry: RegistryView,
  tickets: TicketsView,
  scanner: ScannerView,
  history: HistoryView,
  reports: ReportsView
};

export default function App() {
  const [admin, setAdmin] = useState(undefined); // undefined = loading
  const [view, setView] = useState("dashboard");
  const [events, setEvents] = useState([]);
  const [eventId, setEventId] = useState(() => {
    const v = Number(localStorage.getItem("aquram_event") || 0);
    return Number.isFinite(v) && v > 0 ? v : null;
  });
  const [station, setStation] = useState(
    () => localStorage.getItem("aquram_station") || ""
  );

  const refreshEvents = useCallback(async () => {
    try {
      const data = await api.get("/api/events");
      setEvents(data.events || []);
      return data.events || [];
    } catch {
      return [];
    }
  }, []);

  /* ---- boot: who am I? ---- */
  useEffect(() => {
    api
      .get("/api/auth/me")
      .then((d) => setAdmin(d && d.admin ? d.admin : null))
      .catch(() => setAdmin(null));
    refreshEvents();
  }, [refreshEvents]);

  /* remember selected event */
  useEffect(() => {
    if (eventId) localStorage.setItem("aquram_event", String(eventId));
  }, [eventId]);
  useEffect(() => {
    localStorage.setItem("aquram_station", station);
  }, [station]);

  /* pick an event by default */
  useEffect(() => {
    if (!eventId && events.length) setEventId(events[0].id);
  }, [events, eventId]);

  if (admin === undefined) {
    return (
      <div className="login-wrap">
        <div className="word" style={{ color: "#666", letterSpacing: "0.3em" }}>
          AQURAM
        </div>
      </div>
    );
  }

  if (admin === null) {
    return <Login onLogin={(a) => { setAdmin(a); refreshEvents(); }} />;
  }

  const ctx = {
    admin,
    events,
    eventId,
    setEventId,
    refreshEvents,
    view,
    setView,
    station,
    setStation
  };

  const View = VIEWS[view] || Dashboard;
  const activeEvent = events.find((e) => e.id === eventId) || null;

  let lastGroup = null;

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="word">
            AQURA<em>M</em>
          </div>
          <div className="tag">Scan. Verify. Protect.</div>
        </div>

        <nav className="nav">
          {NAV.map((item) => {
            const header =
              item.group !== lastGroup ? (
                <div className="nav-label" key={`g-${item.group}`}>
                  {item.group}
                </div>
              ) : null;
            lastGroup = item.group;
            return (
              <Fragment key={item.id}>
                {header}
                <button
                  className={view === item.id ? "active" : ""}
                  onClick={() => setView(item.id)}
                >
                  <span className="ico">{item.ico}</span>
                  {item.label}
                </button>
              </Fragment>
            );
          })}
        </nav>

        <div className="side-foot">
          <div>
            Signed in as <b>{admin.username}</b>
          </div>
          <button
            className="btn ghost sm"
            style={{ borderColor: "#333", color: "#bbb" }}
            onClick={async () => {
              try {
                await api.post("/api/auth/logout");
              } finally {
                setToken("");
                setAdmin(null);
              }
            }}
          >
            Sign out
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <h1>{NAV.find((n) => n.id === view)?.label}</h1>
            <div className="sub">
              {activeEvent ? activeEvent.name : "No event selected — register tickets first"}
            </div>
          </div>
          <div className="right">
            <select
              className="input"
              style={{ width: 220 }}
              value={eventId ?? ""}
              onChange={(e) => setEventId(Number(e.target.value) || null)}
            >
              {events.length === 0 && <option value="">No events yet</option>}
              {events.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </select>
          </div>
        </header>

        <div className="content">
          <View ctx={ctx} />
        </div>
      </main>
    </div>
  );
}
