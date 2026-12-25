import { defineConfig } from '@playwright/test';

/* Browser smoke tests use mocked AniList, AniPM and YouTube responses. They are kept
   separate from `npm test` because they require a real Chromium browser.

   To run them:
     npx playwright install chromium
     npm run serve            # in another terminal, serves the folder on :8000
     npm run test:browser
*/
export default defineConfig({
  testDir: '.',
  timeout: 30_000,
  fullyParallel: false,
  reporter: [['list']],
  use: {
    baseURL: process.env.TSUGI_URL || 'http://127.0.0.1:8000',
    viewport: { width: 1280, height: 860 },
    trace: 'retain-on-failure',
  },
});
