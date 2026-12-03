import { useEffect, useRef, useState, useCallback } from "react";
import { Html5Qrcode } from "html5-qrcode";
import { api } from "../api.js";

const RESULT_META = {
  valid: { ico: "✓", title: "Ticket Verified", sub: "Access Approved" },
  duplicate: { ico: "✖", title: "Duplicate Ticket", sub: "Already Scanned" },
  unregistered: { ico: "✕", title: "Ticket Not Registered", sub: "Access Not Approved" },
  suspicious: { ico: "!", title: "Verification Warning", sub: "Manual Inspection Required" }
};

/* ---- audio feedback (no assets required) ---- */
function beep(kind) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const tone = (freq, at, dur, type = "sine", gain = 0.16) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      g.gain.value = gain;
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(ctx.currentTime + at);
      osc.stop(ctx.currentTime + at + dur);
    };
    if (kind === "valid") {
      tone(880, 0, 0.09);
      tone(1318, 0.1, 0.14);
    } else if (kind === "duplicate") {
      tone(520, 0, 0.1);
      tone(392, 0.12, 0.16);
    } else if (kind === "suspicious") {
      tone(700, 0, 0.07, "square", 0.09);
      tone(700, 0.14, 0.07, "square", 0.09);
      tone(700, 0.28, 0.07, "square", 0.09);
    } else {
      tone(300, 0, 0.2, "sawtooth", 0.08);
    }
    setTimeout(() => ctx.close().catch(() => {}), 1200);
  } catch {
    /* audio not available — silent */
  }
}

function vibrate(kind) {
  try {
    if (!navigator.vibrate) return;
    if (kind === "valid") navigator.vibrate([40, 60, 40]);
    else navigator.vibrate([120, 60, 120]);
  } catch {
    /* ignore */
  }
}

export default function ScannerView({ ctx }) {
  const [mode, setMode] = useState("idle"); // idle | starting | live | error
  const [camError, setCamError] = useState("");
  const [result, setResult] = useState(null);
  const [cameras, setCameras] = useState([]);
  const [camIndex, setCamIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [manual, setManual] = useState("");

  const scannerRef = useRef(null);
  const busyRef = useRef(false);
  const resultRef = useRef(null);
  const lastRef = useRef({ payload: "", at: 0 });

  resultRef.current = result;

  const ensureScanner = () => {
    if (!scannerRef.current) {
      scannerRef.current = new Html5Qrcode("qr-reader", {
        verbose: false,
        formatsToSupport: undefined
      });
    }
    return scannerRef.current;
  };

  const stopCamera = useCallback(async () => {
    const s = scannerRef.current;
    if (!s) return;
    try {
      if (s.isScanning) await s.stop();
    } catch {
      /* already stopped */
    }
    setMode((m) => (m === "live" || m === "starting" ? "idle" : m));
  }, []);

  /* ---- verification call ---- */
  const verify = useCallback(
    async (payload) => {
      if (!payload) return;
      if (busyRef.current || resultRef.current) return;
      busyRef.current = true;
      setBusy(true);
      try {
        await stopCamera(); // auto-stop camera after a successful read
        const out = await api.post("/api/scans", {
          payload,
          eventId: ctx.eventId ?? undefined,
          station: ctx.station || undefined
        });
        setResult(out);
        beep(out.result);
        vibrate(out.result);
      } catch (e) {
        setCamError(e.message);
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [ctx.eventId, ctx.station, stopCamera]
  );

  const onScanSuccess = useCallback(
    (text) => {
      if (busyRef.current || resultRef.current) return;
      const now = Date.now();
      if (text === lastRef.current.payload && now - lastRef.current.at < 3000) return;
      lastRef.current = { payload: text, at: now };
      verify(text);
    },
    [verify]
  );

  const startCamera = useCallback(
    async (deviceIndex = 0) => {
      setCamError("");
      setMode("starting");
      try {
        const s = ensureScanner();
        if (s.isScanning) await s.stop();

        const cams = await Html5Qrcode.getCameras();
        if (cams.length) setCameras(cams);

        const constraints = cams.length
          ? cams[Math.min(deviceIndex, cams.length - 1)].id
          : { facingMode: "environment" };

        await s.start(
          constraints,
          { fps: 12, qrbox: { width: 230, height: 230 } },
          onScanSuccess,
          () => {} // per-frame decode misses are expected — ignore
        );
        setCamIndex(Math.min(deviceIndex, Math.max(0, cams.length - 1)));
        setMode("live");
      } catch (e) {
        setMode("error");
        setCamError(
          e?.message || "Camera unavailable — grant permission or upload a QR image instead."
        );
      }
    },
    [onScanSuccess]
  );

  /* stop camera when leaving the view */
  useEffect(() => {
    return () => {
      const s = scannerRef.current;
      if (s && s.isScanning) s.stop().catch(() => {});
    };
  }, []);

  /* ---- QR image upload ---- */
  async function onImageChosen(file) {
    if (!file) return;
    setCamError("");
    try {
      await stopCamera();
      const s = ensureScanner();
      const payload = await s.scanFile(file, false);
      await verify(String(payload));
    } catch {
      setCamError("No QR code could be read from that image — try a sharper photo.");
    }
  }

  async function switchCamera() {
    if (!cameras.length) {
      await startCamera(0);
      return;
    }
    const next = (camIndex + 1) % cameras.length;
    await startCamera(next);
  }

  function scanAnother() {
    setResult(null);
    if (mode === "live") startCamera(camIndex);
  }

  const meta = result ? RESULT_META[result.result] : null;
  const t = result?.ticket;

  return (
    <div className="stack">
      <div className="pagehead row between wrap">
        <div>
          <h2>QR Scanner</h2>
          <p>Camera or image upload · verified against the official registry on the server.</p>
        </div>
        <div className="row">
          <input
            className="input"
            style={{ width: 170 }}
            placeholder="Station name"
            value={ctx.station}
            onChange={(e) => ctx.setStation(e.target.value)}
          />
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: "minmax(0, 1fr) minmax(0, 420px)" }}>
        {/* ---------------- left: camera + controls ---------------- */}
        <div className="stack">
          <div className="scan-stage">
            <div id="qr-reader" />
            {mode === "live" && <div className="scan-line" />}
            {mode === "live" && <div className="scan-hint">Point the camera at the ticket QR code</div>}
            {mode !== "live" && !result && (
              <div style={{ color: "#888", textAlign: "center", padding: 30 }}>
                <div style={{ fontSize: 40, marginBottom: 8 }}>⌾</div>
                {mode === "starting" ? "Starting camera…" : "Camera is off"}
              </div>
            )}
          </div>

          {camError && <div className="err">{camError}</div>}

          <div className="card">
            <div className="card-body">
              <div className="row wrap" style={{ gap: 10 }}>
                {mode !== "live" ? (
                  <button className="btn red lg" onClick={() => startCamera(camIndex)} disabled={busy}>
                    ⦿ Start camera
                  </button>
                ) : (
                  <>
                    <button className="btn ghost lg" onClick={() => stopCamera()} disabled={busy}>
                      ■ Stop camera
                    </button>
                    <button
                      className="btn ghost lg"
                      onClick={switchCamera}
                      disabled={busy}
                      title="Switch between front and rear cameras"
                    >
                      ⇄ {cameras.length > 1 ? `Camera ${camIndex + 1}/${cameras.length}` : "Switch camera"}
                    </button>
                  </>
                )}

                <label className="btn ghost lg" style={{ cursor: "pointer" }}>
                  ⇧ Upload QR image
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = "";
                      if (f) onImageChosen(f);
                    }}
                  />
                </label>

                {result && (
                  <button className="btn red lg" onClick={scanAnother}>
                    ◎ Scan another ticket
                  </button>
                )}
              </div>

              <hr className="hr" />

              <div className="eyebrow" style={{ marginBottom: 8 }}>
                Manual payload (fallback)
              </div>
              <div className="row" style={{ gap: 8 }}>
                <input
                  className="input"
                  placeholder="AQURAM|TKT-0000|…"
                  value={manual}
                  onChange={(e) => setManual(e.target.value)}
                />
                <button
                  className="btn"
                  disabled={!manual.trim() || busy}
                  onClick={() => {
                    const p = manual.trim();
                    setManual("");
                    verify(p);
                  }}
                >
                  Verify
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* ---------------- right: verification card ---------------- */}
        <div>
          {!result ? (
            <div className="card">
              <div className="card-head">
                <h2>Verification Card</h2>
              </div>
              <div className="card-body empty">
                <div className="big">⛨</div>
                Scan a QR code to verify a ticket.
                <div className="muted" style={{ fontSize: 12, marginTop: 10 }}>
                  Results: <span className="chip valid">Valid</span>{" "}
                  <span className="chip duplicate">Duplicate</span>{" "}
                  <span className="chip unregistered">Unregistered</span>{" "}
                  <span className="chip suspicious">Suspicious</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="result-card">
              <div className={`result-banner ${result.result}`}>
                <div className="ico">{meta.ico}</div>
                <div className="big">{meta.title}</div>
                <div className="mid">{meta.sub}</div>
                <div style={{ marginTop: 12, fontSize: 12.5, letterSpacing: "0.14em", opacity: 0.92 }}>
                  {result.scanNumber}
                </div>
              </div>
              <div className="result-body">
                <div className="kv">
                  <div className="k">Ticket №</div>
                  <div className="v">{t?.ticket_number || "—"}</div>

                  <div className="k">Ticket ID</div>
                  <div className="v mono">{t?.ticket_id || "—"}</div>

                  <div className="k">Event</div>
                  <div className="v">{result.eventName || t?.event_name || "—"}</div>

                  <div className="k">Category</div>
                  <div className="v">{t?.category || "—"}</div>

                  <div className="k">Holder</div>
                  <div className="v">{t?.holder_name || "—"}</div>

                  <div className="k">Status</div>
                  <div className="v">
                    <span className={`chip ${result.result}`}>{RESULT_META[result.result].title}</span>
                  </div>

                  {(result.result === "duplicate" || t?.first_scan_at) && (
                    <>
                      <div className="k">First entry</div>
                      <div className="v">
                        {t?.first_scan_at
                          ? new Date(t.first_scan_at).toLocaleString()
                          : "—"}
                      </div>
                    </>
                  )}

                  {result.previousScan && (
                    <>
                      <div className="k">Previous scan</div>
                      <div className="v">
                        {new Date(result.previousScan.scanned_at).toLocaleString()} ·{" "}
                        <span className="mono">
                          SCAN {String(result.previousScan.seq).padStart(4, "0")}
                        </span>
                        {result.previousScan.station ? ` · ${result.previousScan.station}` : ""}
                      </div>
                    </>
                  )}

                  <div className="k">Scanned at</div>
                  <div className="v">{new Date(result.scannedAt).toLocaleString()}</div>
                </div>

                <p
                  className="muted"
                  style={{ fontSize: 12, marginTop: 14, marginBottom: 0, textAlign: "center" }}
                >
                  {result.message}
                </p>

                <button
                  className="btn red"
                  style={{ width: "100%", marginTop: 14 }}
                  onClick={scanAnother}
                >
                  ◎ Scan another ticket
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
