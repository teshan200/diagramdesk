import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const page = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  // Two real pages, so an unknown address is a 404 and not the landing page.
  appType: "mpa",
  base: process.env.BASE_PATH ?? "/",
  plugins: [react()],
  worker: { format: "es" },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 5000,
    rolldownOptions: { input: [page("index.html"), page("edit/index.html")] },
  },
});
