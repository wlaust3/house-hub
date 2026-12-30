import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

// Each build gets its own id, in the page and in dist/version.json (served as /api/version), so an
// open page can tell when the server has a newer one. See src/autoUpdate.ts.
const buildId = Date.now().toString(36);
const versionFile: Plugin = {
  name: "version-file",
  generateBundle() {
    this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ build: buildId }) });
  },
};

export default defineConfig({
  root,
  plugins: [react(), versionFile],
  define: { __BUILD_ID__: JSON.stringify(buildId) },
  build: { outDir: "../dist", emptyOutDir: true },
  server: { proxy: { "/api": "http://localhost:3000" } },
});
