import { defineConfig } from '@playwright/test';

/* OPTIONAL browser smoke tests. They are NOT part of `npm test` and were not executed in
   the environment where this pass was written (no browser engine available there).

   To run them:
     npm i -D @playwright/test && npx playwright install chromium
     npm run serve            # in another terminal, serves the folder on :8000
     npm run test:browser

   Every network call to AniList, AniPM and YouTube is stubbed in the spec, so the suite
   works offline and never touches the real services. */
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
