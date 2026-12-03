import { api } from "../api.js";

/**
 * CSV export button — fetches with the auth token and triggers a
 * real download (works even when the API is on another origin).
 */
export default function CsvButton({ path, filename, className = "btn ghost sm", children }) {
  return (
    <button
      className={className}
      onClick={async () => {
        try {
          await api.download(path, filename);
        } catch (e) {
          window.alert(e.message);
        }
      }}
    >
      {children}
    </button>
  );
}
