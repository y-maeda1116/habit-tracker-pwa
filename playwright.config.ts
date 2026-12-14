import { defineConfig } from "@playwright/test";

const PORT = 4175;

export default defineConfig({
  testDir: "./e2e",
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}/habit-tracker-pwa/`,
    locale: "ja-JP",
    timezoneId: "Asia/Tokyo",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  // Service Worker を確かめるため、ビルドしたものを配信する
  webServer: {
    command: `npm run build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/habit-tracker-pwa/`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
