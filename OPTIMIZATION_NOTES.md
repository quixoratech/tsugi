# Tsugi responsive and performance pass

## Changes

- Added a mobile-first responsive layer for phone, tablet and desktop breakpoints.
- Reworked the phone navigation into five equal-width, fixed bottom destinations with safe-area support.
- Added explicit intrinsic image dimensions to reduce layout movement while images load.
- Uses a smaller first spotlight query, then fetches the rest of the carousel after the first item is painted.
- Uses small colour indicators rather than downloading all poster thumbnails for the mobile carousel.
- Limits the first homepage catalogue rails to eight entries on phones; desktop keeps its existing catalogue depth.
- Applies low-power rendering rules to blur, shadows and decorative motion.
- Consolidates and minifies the production CSS into `app.min.css`; source CSS files remain editable.
- Added a reproducible `npm run build:css` command and declared the browser-test dependency.
- Added responsive regression coverage for ten viewport widths and ten primary routes.
- Geometrically centered the mobile play triangle so Android font baselines cannot shift the icon.
- Made Browse tabs horizontally scrollable, aligned the year filter across the full row, and normalized poster/action geometry.
- Browse uses medium-sized poster artwork, prioritizes only the first visible row, and lazy-loads subsequent posters.
- Browse now renders cached results immediately and refreshes stale results in the background; mobile requests 18 titles per page instead of 30.

## Verification

- `npm run verify`: passed (includes CSS rebuild, JavaScript syntax, ESLint and 67 unit/DOM tests).
- `npm run test:browser`: passed (10 Chromium tests, including the responsive route matrix).
- `git diff --check`: passed.
- `npm audit`: zero vulnerabilities after updating nested parser dependencies.
- Local Lighthouse 12.8.2 lab run on the working copy:
  - Browse mobile: 92/100; FCP 1.4 s; LCP 3.3 s; CLS 0; TBT 0 ms.
  - Browse desktop: 100/100; FCP 0.3 s; LCP 0.7 s; CLS 0; TBT 0 ms.
  - Current live homepage audit (before these latest changes): mobile 100/100, desktop 99/100. These are separate page/measurement runs.

Lighthouse scores are lab measurements and can vary between runs. These local results are not a post-deployment PageSpeed report and do not represent field data from CrUX. The live Vercel deployment is unchanged until the repository changes are deployed.

- Consolidated the home spotlight into one request (five records) instead of two sequential requests for the same trending dataset.
- Added an optional persisted Data Saver setting in Settings; it reduces blur, shadows, filters and animation on any device.
- Added event-driven online/offline feedback without network polling.


## Latest local Lighthouse 12.8.2 lab measurements

Measured after the final hero/data-saver changes on the local production-style static server (not the live Vercel deployment):

| Route | Device | Performance | FCP | LCP | CLS | TBT |
|---|---|---:|---:|---:|---:|---:|
| Home | Mobile | 95 | 1.4 s | 2.9 s | 0.035 | 0 ms |
| Home | Desktop | 97 | 0.3 s | 1.2 s | 0.001 | 0 ms |
| Browse | Mobile | 92 | 1.4 s | 3.3 s | 0 | 0 ms |
| Browse | Desktop | 100 | 0.3 s | 0.7 s | 0.013 | 0 ms |

Mobile LCP remains the main opportunity, particularly on Browse where the catalogue response and first poster are network-dependent. AniList is a third-party API; a static frontend cannot guarantee its response time. The app shows cached results immediately when available. These lab results do not represent real-device field data or the live site until deployed.
