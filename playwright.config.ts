import { defineConfig } from "@playwright/test";

// Needs the local Supabase stack (npm run db:start). Uses your installed Chrome.
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  use: { baseURL: "http://localhost:3100", channel: "chrome", viewport: { width: 390, height: 844 } },
  webServer: {
    command: "npm run build && npx next start -p 3100",
    url: "http://localhost:3100/login",
    timeout: 180_000,
    env: { SMTP_FAKE: "1", APP_URL: "http://localhost:3100", CRON_SECRET: "e2e-only-secret-that-is-long-enough" },
  },
});
