import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/* AQURAM client — served by Vite in dev, by Express after `npm run build`. */
export default defineConfig({
  root: "client",
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:4310"
    }
  },
  build: {
    outDir: "dist",
    emptyOutDir: true
  }
});
