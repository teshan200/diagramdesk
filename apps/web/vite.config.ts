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

/**
 * Accounts, sharing and the connector need the server. A copy without one keeps
 * the parts of a page marked "without server" and drops those marked "with server".
 */
const hasServer = process.env.VITE_SHARING !== "off";
const serverParts: Plugin = {
  name: "server-parts",
  transformIndexHtml: {
    order: "pre",
    handler: (html) =>
      html.replace(/[ \t]*<!-- (with|without) server -->\r?\n([\s\S]*?)[ \t]*<!-- end -->\r?\n/g, (_, kind, part) =>
        (kind === "with") === hasServer ? part : "",
      ),
  },
};

export default defineConfig({
  // Real pages, so an unknown address is a 404 and not the landing page.
  appType: "mpa",
  base: process.env.BASE_PATH ?? "/",
  plugins: [react(), sharedSheets, serverParts],
  worker: { format: "es" },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 5000,
    rolldownOptions: { input: ["index.html", "edit/index.html", "about/index.html", "account/index.html", "admin/index.html", "allow/index.html", "connect/index.html", "privacy/index.html", "terms/index.html"].map(page) },
  },
});
