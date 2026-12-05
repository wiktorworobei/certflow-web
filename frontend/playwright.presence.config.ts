import { defineConfig } from '@playwright/test';

// Run after npm run build and npm run build:desktop. No server or credentials required.
export default defineConfig({
  testDir: './e2e',
  testMatch: 'desktop-presence.spec.ts',
  outputDir: './test-results/desktop-presence',
  reporter: 'list',
  timeout: 45_000,
  workers: 1,
  use: {
    channel: process.env.PLAYWRIGHT_CHANNEL,
    viewport: { width: 1440, height: 900 },
    serviceWorkers: 'block',
    screenshot: 'only-on-failure',
  },
});
