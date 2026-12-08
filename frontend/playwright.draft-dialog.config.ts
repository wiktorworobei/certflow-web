import { defineConfig } from '@playwright/test';
import fgis from './playwright.fgis.config';

const baseURL = 'http://127.0.0.1:5198';

export default defineConfig({
  ...fgis,
  testMatch: 'fgis-draft-dialog.spec.ts',
  outputDir: './test-results/draft-dialog',
  timeout: 75_000,
  use: { ...fgis.use, baseURL, serviceWorkers: 'block' },
  webServer: {
    command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5198',
    url: baseURL,
    env: { VITE_API_BASE_URL: '/api' },
    reuseExistingServer: false,
  },
});
