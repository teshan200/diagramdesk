import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const page = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** Shared sheets live at /s/<id> and open in the editor page. */
const sharedSheets: Plugin = {
  name: "shared-sheets",
  configureServer(server) {
    server.middlewares.use((request, _response, next) => {
      if (/^\/s\/[^/?]+/.test(request.url ?? "")) request.url = "/edit/index.html";
      next();
    });
  },
};

export default defineConfig({
  // Real pages, so an unknown address is a 404 and not the landing page.
  appType: "mpa",
  base: process.env.BASE_PATH ?? "/",
  plugins: [react(), sharedSheets],
  worker: { format: "es" },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 5000,
    rolldownOptions: { input: [page("index.html"), page("edit/index.html"), page("account/index.html"), page("allow/index.html"), page("connect/index.html")] },
  },
});
