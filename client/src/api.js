/* ============================================================
   AQURAM — API client
   • API base URL: empty by default (same-origin / dev proxy);
     set VITE_API_BASE at build time when the UI is hosted
     separately from the backend (e.g. Netlify + own API host).
   • Auth: Bearer session token in localStorage — works across
     origins. No database secrets ever reach the browser.
   ============================================================ */

const API_BASE = String(import.meta.env.VITE_API_BASE || "").replace(/\/+$/, "");
const TOKEN_KEY = "aquram_token";

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* storage unavailable — session simply won't persist */
  }
}

function url(path) {
  return API_BASE + path;
}

function authHeaders(extra = {}) {
  const t = getToken();
  return t ? { ...extra, authorization: `Bearer ${t}` } : extra;
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function handle(res) {
  if (res.status === 401) setToken(""); // session expired
  const ct = res.headers.get("content-type") || "";
  /* An HTML answer means the API isn't there (missing VITE_API_BASE,
     or the host served the SPA fallback). Fail loudly, never hang. */
  if (ct.includes("html")) {
    throw new ApiError(
      0,
      "API not reachable — set VITE_API_BASE to your backend URL and redeploy"
    );
  }
  let body = null;
  if (ct.includes("json")) {
    body = await res.json().catch(() => null);
  } else {
    body = await res.text().catch(() => "");
  }
  if (!res.ok) {
    throw new ApiError(res.status, (body && body.error) || `Request failed (${res.status})`);
  }
  return body;
}

export const api = {
  get(path) {
    return fetch(url(path), { headers: authHeaders() }).then(handle);
  },
  post(path, body) {
    return fetch(url(path), {
      method: "POST",
      headers: authHeaders({ "content-type": "application/json" }),
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(handle);
  },
  put(path, body) {
    return fetch(url(path), {
      method: "PUT",
      headers: authHeaders({ "content-type": "application/json" }),
      body: body === undefined ? undefined : JSON.stringify(body)
    }).then(handle);
  },
  del(path) {
    return fetch(url(path), { method: "DELETE", headers: authHeaders() }).then(handle);
  },

  /* Raw PDF upload with progress via XHR. */
  uploadPdf(path, file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", url(path));
      xhr.setRequestHeader("content-type", "application/pdf");
      xhr.setRequestHeader("x-filename", file.name || "tickets.pdf");
      const t = getToken();
      if (t) xhr.setRequestHeader("authorization", `Bearer ${t}`);
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onProgress) onProgress(Math.round((e.loaded / e.total) * 100));
      };
      xhr.onload = () => {
        let body = null;
        try {
          body = JSON.parse(xhr.responseText);
        } catch {
          body = null;
        }
        if (xhr.status >= 200 && xhr.status < 300) resolve(body);
        else reject(new ApiError(xhr.status, (body && body.error) || `Upload failed (${xhr.status})`));
      };
      xhr.onerror = () => reject(new ApiError(0, "Network error during upload"));
      xhr.send(file);
    });
  },

  /* Authenticated CSV download (works cross-origin — window.open
     could not carry the Authorization header). */
  async download(path, filename) {
    const res = await fetch(url(path), { headers: authHeaders() });
    if (!res.ok) throw new ApiError(res.status, `Download failed (${res.status})`);
    const blob = await res.blob();
    let name = filename;
    if (!name) {
      const disp = res.headers.get("content-disposition") || "";
      const m = /filename="?([^";]+)"?/i.exec(disp);
      name = m ? m[1] : "aquram-export.csv";
    }
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 4000);
  }
};

export { ApiError };
