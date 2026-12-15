import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// One build, two entry pages. Both Python servers expose the bundle at /assets,
// so an absolute base works from any route (/app, /console, /):
//   * saas_api.py  -> /app  +  /assets   (delivery workbench, index.html)
//   * dashboard.py -> /     +  /assets   (auto-reply console, console.html)
export default defineConfig({
  plugins: [react()],
  base: "/",
  build: {
    outDir: "dist",
    emptyOutDir: true,
    assetsDir: "assets",
    sourcemap: false,
    rollupOptions: {
      input: {
        saas: "index.html",
        console: "console.html",
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:8787",
    },
  },
});
