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

## Verification

- `npm run verify`: passed (includes CSS rebuild, JavaScript syntax, ESLint and 67 unit/DOM tests).
- `npm run test:browser`: passed (10 Chromium tests, including the responsive route matrix).
- `git diff --check`: passed.
- `npm audit`: zero vulnerabilities after updating nested parser dependencies.
- Local Lighthouse 12.8.2 lab run on the working copy:
  - Mobile Performance: 96/100; FCP 1.4 s; LCP 2.7 s; CLS 0.035; TBT 0 ms.
  - Desktop Performance: 99/100; FCP 0.3 s; LCP 1.0 s; CLS 0.001; TBT 0 ms.

Lighthouse scores are lab measurements and can vary between runs. These local results are not a post-deployment PageSpeed report and do not represent field data from CrUX. The live Vercel deployment is unchanged until the repository changes are deployed.
