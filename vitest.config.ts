import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname),
      // Next.js swaps this out at build time; outside Next it throws on import.
      "server-only": path.resolve(import.meta.dirname, "tests/empty.ts"),
    },
  },
});
