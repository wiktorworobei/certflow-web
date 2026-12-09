import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir: './e2e', testMatch: ['fgis.spec.ts', 'fgis-api.spec.ts', 'fgis-login.spec.ts', 'declaration-stages.spec.ts'], outputDir: './test-results/fgis', workers: 1, reporter: 'list', timeout: 45000,
  use: { ...devices['Desktop Chrome'], channel: process.env.PLAYWRIGHT_CHANNEL, baseURL: 'http://127.0.0.1:5176', viewport: { width: 1440, height: 1050 }, screenshot: 'only-on-failure' },
  webServer: { command: 'npm run dev -- --port 5176', url: 'http://127.0.0.1:5176', reuseExistingServer: false },
});
