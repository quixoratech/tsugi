# Tsugi · Watch and track anime

Discover anime, play available episodes through AniPM's embedded player, keep official
YouTube alternatives at hand, see what airs next in your timezone, and track your progress.
Plain HTML, CSS and JavaScript. No build step, no API key, no server, no accounts.

## Pages

| Address | Page |
| --- | --- |
| `#/` | Home: spotlight, continue watching, on air next, themed rows |
| `#/browse` | Catalogue with `tab`, `q` (search), `genre`, `format` and `year` |
| `#/anime/{AniList id}` | Details |
| `#/watch/{AniList id}/{episode}` | AniPM embedded player, dynamic episode list, and a separate official YouTube section |
| `#/latest`, `#/week`, `#/genres`, `#/list`, `#/history` | Latest episodes, schedule, genres, your list, watch history |
| `#/about`, `#/privacy`, `#/terms` | Information |

## Where the videos come from

AniList supplies catalogue metadata and artwork. The watch page requests the selected
title's episode list from AniPM (`https://ani.pm/api/partner/v1/series/{id}?adult=0`) and
uses the official AniPM JavaScript SDK (`https://ani.pm/embed/sdk/v1.js`) to embed its
player. Official YouTube links are kept separate from AniPM playback: direct
video/playlist links can be opened in the YouTube player, while channel links open on
YouTube. Tsugi does not host, copy, download, proxy, or re-stream video.

AniPM episode availability depends on its catalogue and independent playback sources; not
every anime or episode is guaranteed to be available. Adult titles are excluded
(`adult=0` and `adult:false`). Review [AniPM's developer documentation](https://ani.nz/developers)
and [terms](https://ani.pm/terms). Its service is for personal, non-commercial viewing; do
not redistribute its streams or links.

## Run locally

    python3 -m http.server 8000     # or: npm start

Then open <http://localhost:8000>. Opening `index.html` as a file is not supported for
playback; serve or deploy the folder over HTTP(S) so the APIs and embedded players can load.

## Project layout

    index.html        the single page; every view is a <section> toggled by main.js
    404.html          static not-found page (GitHub Pages and Vercel serve it automatically)
    core.js           pure helpers: escaping, episode parsing, storage validation,
                      browse URLs, the AniList client, the AniPM state adapter
    app.js            AniList requests, saved list, browse grid, details panel
    fx.js             motion and reveal effects (skipped for reduced motion / lite mode)
    home.js           spotlight, air times, weekly schedule, share, theme
    watch.js          AniPM player, YouTube fallback, episode queue, history
    search.js         search box and suggestions
    pages.js          home rows, latest episodes, genres, text pages
    main.js           routing, event delegation, keyboard shortcuts, boot
    theme.js          applies the saved theme and lite mode before the first paint
    sw.js             unregisters the offline helper an earlier version installed
    style.css         base layout and components
    polish.css        the visual polish layer (loaded after style.css)
    fonts/            Dela Gothic One and Zen Kaku Gothic New + their OFL licence files

## Script load order and global dependencies

The site uses classic `<script>` tags, not modules, so **every script shares one global
scope and the order in `index.html` is a hard contract**:

1. `theme.js` — inline in `<head>`, deliberately *not* deferred. It sets `data-theme` and
   the `lite` class before the first paint, so the page never flashes the wrong theme.
2. `core.js` — publishes `window.TsugiCore`. Nothing else runs without it.
3. `app.js` — pulls the helpers out of `TsugiCore` into plain globals, declares the shared
   vocabulary (`$ esc safeUrl nameOf sources services …`), builds the API client and the
   storage wrapper.
4. `fx.js`, `home.js`, `watch.js`, `search.js`, `pages.js` — features, in that order.
5. `main.js` — last. It wires events, runs `route()`, and removes the `#boot` overlay; if
   you see the boot message, one of the earlier scripts threw.

Rules of thumb:

- A new top-level `const`/`function` name must be unique across all nine files. Two scripts
  declaring the same name is a `SyntaxError` ("Identifier already declared") that takes the
  whole app down.
- A new cross-file helper belongs in `core.js` and must be added to the destructuring block
  at the top of `app.js`. `.eslintrc.cjs` lists every shared global; `npm run lint` reports
  anything missing as undefined.
- `test/dom.test.js` fails if the script order, the cache-busting tokens or the list of
  loaded files drifts from this document.

## Saved data

Everything stays in one browser. Five `localStorage` keys, all written through
`core.js#createStore` (which never throws when storage is blocked or full):

| Key | Shape | Written by |
| --- | --- | --- |
| `tsugi-list-v1` | JSON array of `{id,title,cover,format,episodes,duration,status,progress,score,updated}` | `saveList()` in app.js |
| `tsugi-watch-v1` | JSON object keyed by AniList id: `{id,title,cover,provider,episode,lang,time,dur,at,seen[],eps{},src,index,vid,name,hide}` | `writePast()` in watch.js |
| `tsugi-cache` | JSON array of `[cacheKey,{at,data}]`, newest first, capped at ~400 kB / 12 entries | `createApi().save()` in core.js |
| `tsugi-theme` | `"dark"` or `"light"` | theme.js / setTheme() |
| `tsugi-autonext` | `"on"` or `"off"` | setAutoNext() |

Compatibility rules:

- Every read goes through a validator (`parseList`, `parsePast`, `parseCache`). Corrupt or
  partial data is dropped entry by entry; it never breaks the boot.
- Unknown fields survive a read/write cycle where it matters (history entries are merged,
  not replaced), so adding a field later does not wipe older data.
- The `-v1` suffixes are the migration hook: changing a shape means writing a new key and
  reading the old one once, then removing it.
- `hide: true` on a history entry means "removed from Continue watching". Playing the title
  again clears it (`core.js#historyEntry`).

### List export/import

`Export` writes `{"app":"tsugi","version":1,"exported":"…","items":[…]}`. `Import` accepts
that document **and** the bare array written by earlier versions, and reports how many rows
were added. Do not change the array shape without bumping `version`.

## Content Security Policy and external hosts

The policy lives in three places and must stay identical:

- `<meta http-equiv="Content-Security-Policy">` in `index.html` and `404.html`
- the `Content-Security-Policy` header in `vercel.json` (which is what browsers actually
  enforce when the site is served by Vercel; the meta tag is the fallback for GitHub Pages)

`test/dom.test.js` compares all three and fails on any difference.

| Directive | Allows | Why |
| --- | --- | --- |
| `default-src` | `'self'` | nothing else by default |
| `script-src` | `'self' https://www.youtube.com https://ani.pm` | AniPM SDK, YouTube iframe API |
| `style-src` | `'self' 'unsafe-inline'` | inline `style` attributes are used for poster tint and progress bars |
| `img-src` | `'self' data: https:` | AniList artwork is served from rotating CDN hosts; images are passive |
| `font-src` | `'self'` | fonts are self-hosted |
| `connect-src` | `'self' https://graphql.anilist.co https://ani.pm https://www.youtube.com https://www.youtube-nocookie.com` | AniList queries, AniPM catalogue, YouTube oEmbed |
| `frame-src` | `https://www.youtube.com https://www.youtube-nocookie.com https://ani.pm` | embedded player, trailers |
| `media-src` | `'self' blob: data: https://ani.pm` | anything the embedded player renders in this document |
| `worker-src` | `'self' blob:` | defensive: players often move decoding to a worker |
| `object-src` / `base-uri` | `'none'` | no plugins, no base-tag tricks |
| `form-action` | `'self'` | the search box never posts anywhere |

When you add a third-party service:

1. Add its origin to the **narrowest** directive that works (`frame-src` for an embed,
   `connect-src` for an API, never `default-src`).
2. Add the same origin to all three copies of the policy (meta ×2, `vercel.json`).
3. Update the `required` list in `test/dom.test.js` so the next person inherits the reason.
4. Do not add `unsafe-eval`, wildcard hosts or `*`.

`frame-ancestors` is deliberately not set, so the site can still be embedded in previews
and dashboards. Add it if you never want that.

### Security notes

- No remote string is ever pasted into a `style` attribute. Banner artwork goes through
  `core.js#safeCssUrl`, which accepts only a plain `https://` URL and refuses quotes,
  parentheses and backslashes, so an injected CSS `url()` is impossible (an earlier build
  built `style="background-image:url('…')"` from AniList data).
- All HTML is escaped with `core.js#esc`; AniList descriptions are reduced to text with
  `plainText`.
- Third-party scripts: the AniPM SDK and YouTube's iframe API are loaded from their own
  origins. Google publishes no integrity hash for `iframe_api`, and AniPM serves an
  unversioned `/v1.js`, so **no SRI hash is pinned — do not invent one**. `watch.js` has an
  `ANIPM_SDK_INTEGRITY` constant: when AniPM publishes a versioned file with a hash, paste
  it there and it is applied automatically (with `crossorigin`).
- `sw.js` exists only to remove the service worker an older version installed. It is not
  registered anywhere.

## Browser support

Baseline: **Chrome 111+, Safari 16.4+, Firefox 113+ (2023 or newer)**. The app is designed
for recent Android phones and works on older engines with cosmetic degradation.

| Feature | Used for | Behaviour below the baseline |
| --- | --- | --- |
| `dialog.showModal()` (Safari 15.4+) | the details panel | falls back to a fixed panel with the same open/close behaviour |
| `IntersectionObserver` | staged rails, reveal effects, video titles | all rows load immediately, effects are skipped |
| `document.startViewTransition` | poster morph | no transition, navigation still works |
| `color-mix()` (Safari 16.2+) | borders and tints in `polish.css` | those borders/backgrounds are dropped; layout is unaffected |
| `:has()` (Safari 15.4+) | body scroll lock under the dialog | the page behind can still scroll |
| `text-wrap: pretty` | body copy | ignored |
| `prefers-reduced-motion` | all animation | honoured everywhere (CSS and JS) |
| `navigator.deviceMemory` / `saveData` | `lite` mode | treated as capable |

Deliberately avoided so older WebViews keep working: `Object.hasOwn`, `structuredClone`,
`String.prototype.replaceAll`, `Array.prototype.at`, and calling `requestIdleCallback`
detached from `window` (see `core.js#scheduleIdle`). `test/dom.test.js` enforces this list.

## Performance notes

- Identical AniList requests share one in-flight request; results are reused for 15 minutes.
- The response cache is hydrated lazily on the first query and written while the browser is
  idle (`requestIdleCallback`, with a `setTimeout` fallback), capped by bytes so it cannot
  fill a small phone's quota. It is flushed when the tab is hidden or closed.
- A `429` pauses requests until `Retry-After` elapses instead of hammering the API; the
  saved answer keeps being served meanwhile.
- Home rails load two at a time, the rest when scrolled near. Rows go three queries per
  request to stay inside AniList's complexity limit.
- The schedule walks every AniList page for its window and says so when a day is longer
  than it could fetch, instead of silently cutting at 50 rows.
- History writes are throttled (~1/second) and history/cache writes happen off the hot path.
- Playback countdowns pause when the tab is hidden; the player ticker does nothing while the
  page is in the background.
- Poster art is lazy-loaded; the spotlight image is prioritised; `lite` mode drops blur,
  glow and the poster tilt on low-memory or data-saver devices.

## Testing

    npm test          # node --test: 48 unit/contract tests + a 10-test boot suite
    npm run lint      # ESLint
    npm run syntax    # node --check on every script
    npm run verify    # all three

Nothing is installed to run the site itself; `eslint` and `linkedom` are dev-only. If
`linkedom` is missing, the boot suite skips itself and everything else still runs.

What is covered:

| Suite | Covers |
| --- | --- |
| `test/core.test.js` | escaping, `nameOf` null-safety, `safeCssUrl`, episode parsing/normalisation, episode resolution (never silently changed), sub/dub choice, AniPM state adapter, YouTube link parsing, saved-list and history validation, export/import (new and legacy), Continue Watching dismissal, browse URL round-trip, seasons, times, schedule pagination, idle scheduling |
| `test/api.test.js` | caching, freshness, in-flight de-duplication, timeouts, 429 back-off, 404/API errors, partial data, stale-cache fallback, persisted cache budget, corrupt/blocked storage, `clear()` |
| `test/dom.test.js` | every `$('id')` exists, every `data-*` selector is produced, local file references, cache-busting tokens and script order, CSP parity and host coverage, avoided-API list, accessibility scaffolding |
| `test/boot.dom.test.js` | boots `index.html` plus every script against a DOM shim and walks the real flows: home rows, a shared browse link, details open/close (including the no-`showModal` fallback), the AniPM deck and queue, a missing episode being announced instead of swapped, sub/dub and prev/next, adding to the list, search suggestions, text pages and the weekly schedule |

The boot suite is an integration test, **not** a browser test: `linkedom` is a DOM
implementation, so layout, paint, media playback and real network responses are simulated.
It exists because it catches wiring faults unit tests cannot - it found two in this pass
(an undismissable details panel in engines without `<dialog>`, and the "episode N was not
available" notice being overwritten by the next mode switch).

Optional browser smoke tests live in `e2e/` and are **not** part of `npm test`. They need a
real browser and were not executed in the environment where this pass was written:

    npm i -D @playwright/test && npx playwright install chromium
    npm start                       # in another terminal
    npm run test:browser

## Publishing

**GitHub Pages:** Settings → Pages → Deploy from a branch → `main` → `/ (root)`. The
`.nojekyll` file keeps the folder served as-is.

**Vercel:** import the repository; it is a static site with no build command. `vercel.json`
adds the security headers and caching:

| Path | Cache |
| --- | --- |
| `index.html`, `404.html` | `max-age=0, must-revalidate` |
| `*.js`, `*.css` | `max-age=86400, must-revalidate` (safe because of `?v=`) |
| `fonts/*`, `favicon.svg` | `max-age=31536000, immutable` |
| `sw.js` | `no-cache` |

Netlify works too (translate the headers into `_headers`).

**Cache busting:** every asset reference carries the same `?v=` token
(`?v=20261224c` today). **Bump it in `index.html` (and `404.html`) in the same commit as any
CSS or JS change**, or returning visitors keep the old file. `test/dom.test.js` fails if the
tokens disagree with each other; it cannot know whether you bumped them, so this one is on you.

**Sitemap:** the site is a single URL (`/#/…` is a fragment, not a route), so `robots.txt`
allows everything and there is nothing meaningful to list. If you later move to real routes,
add `sitemap.xml` with the production domain.

## Known limitations

- AniPM availability decides whether playback works; the site cannot override a host that
  refuses to be framed. The error panel explains that and offers the title on AniPM.
- Episode numbers reported by AniPM can differ from AniList's. An explicitly requested
  episode is never swapped silently: the site says which episode it is starting instead and
  leaves the address alone until you move.
- History, the list and the theme live in one browser. Use Export/Import to move them.
- AniList limits requests per minute and its results are only as accurate as its data.
- Trailer playback loads `youtube-nocookie.com`, which may still set cookies in some regions.

## Licence

The application code is © 2026 Tsugi. No licence has been granted for reuse yet — the
maintainer should add a `LICENSE` file to choose one.

The two typefaces in `fonts/` are third-party works under the **SIL Open Font License 1.1**,
vendored from the [Google Fonts repository](https://github.com/google/fonts):

- Dela Gothic One — © 2020 The Dela Gothic Project Authors — `fonts/OFL-DelaGothicOne.txt`
- Zen Kaku Gothic New — © 2022 The Zen Kaku Gothic Project Authors — `fonts/OFL-ZenKakuGothicNew.txt`

Both font files in this repository are Latin/Latin-Extended subsets, which is why Japanese
titles fall back to the device's own Japanese font.

Data: [AniList GraphQL API](https://docs.anilist.co/), which limits requests per minute.
