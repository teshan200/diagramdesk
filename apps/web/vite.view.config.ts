import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/** The drawing shown inside a chat. It has to be one file, because chats block loading others. */
export default defineConfig({
  root: here("."),
  publicDir: false,
  build: {
    target: "es2022",
    outDir: here("../server/dist"),
    emptyOutDir: false,
    chunkSizeWarningLimit: 1000,
    lib: { entry: here("src/chat-view.ts"), formats: ["es"], fileName: () => "view.js" },
  },
});
