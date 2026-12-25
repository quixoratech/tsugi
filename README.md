# Tsugi · Watch and track anime

Discover anime, play available episodes through AniPM's embedded player, keep official
YouTube alternatives at hand, see what airs next in your timezone, and track your progress.
Plain HTML, CSS and JavaScript. The production CSS bundle is committed, so deployment needs no build step, API key, backend server or account. Run `npm run build:css` after editing the source stylesheets.

## Pages

| Address | Page |
| --- | --- |
| `#/` | Home: spotlight, continue watching, recently viewed, on air next, themed rows |
| `#/browse` | Catalogue with `tab`, `q` (search), `genre`, `format` and `year` |
| `#/anime/{AniList id}` | Details |
| `#/watch/{AniList id}/{episode}` | AniPM embedded player, dynamic episode list, and a separate official YouTube section |
| `#/latest`, `#/week`, `#/genres`, `#/list`, `#/history` | Latest episodes, schedule, genres, your list, watch history |
| `#/about`, `#/privacy`, `#/terms`, `#/settings` | Information and saved preferences |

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
    ui.js             touch feedback, saved preferences, recently viewed, back to top
    home.js           spotlight, air times, weekly schedule, share, theme
    watch.js          AniPM player, YouTube fallback, episode queue, history
    search.js         search box and suggestions
    pages.js          home rows, latest episodes, genres, text pages
    main.js           routing, event delegation, keyboard shortcuts, boot
    sw.js             unregisters the offline helper an earlier version installed
    style.css         base layout and components
    polish.css        the visual polish layer (loaded after style.css)
    cinema.css        glass, motion and interaction layer (loaded last)
    fonts/            Dela Gothic One and Zen Kaku Gothic New + their OFL licence files

## Script load order and global dependencies

The site uses classic `<script>` tags, not modules, so **every script shares one global
scope and the order in `index.html` is a hard contract**:

1. An inline `<script>` in `<head>`, before the first stylesheet — not a file, because a
   request there would delay the CSS. It sets `data-theme`, `data-density`, `data-motion`
   and the `lite` class before the first paint, so the page never flashes the wrong theme.
   `test/dom.test.js` checks it stays inline and stays above the CSS. Because `script-src`
   has no `'unsafe-inline'`, the block is allowed by its own sha256, listed in the CSP meta
   tag and in the same header in `vercel.json`. A test recomputes the hash and fails if it
   is ever stale - a stale hash does not throw, it silently blocks the theme.
2. `core.js` — publishes `window.TsugiCore`. Nothing else runs without it.
3. `app.js` — pulls the helpers out of `TsugiCore` into plain globals, declares the shared
   vocabulary (`$ esc safeUrl nameOf sources services …`), builds the API client and the
   storage wrapper.
4. `fx.js` — reveal, ripple, tilt and the view-transition helper; it also owns the
   `motion` object built from `core.js#createMotion`.
5. `ui.js` — needs `store` (app.js) and `motion`/`calm`/`reveal` (fx.js), and is used by
   the renderers below, so it loads after those two and before the pages.
6. `home.js`, `watch.js`, `search.js`, `pages.js` — features, in that order.
7. `main.js` — last. It wires events, runs `route()`, and removes the `#boot` overlay; if
   you see the boot message, one of the earlier scripts threw.

Rules of thumb:

- A new top-level `const`/`function` name must be unique across all ten files. Two scripts
  declaring the same name is a `SyntaxError` ("Identifier already declared") that takes the
  whole app down.
- A new cross-file helper belongs in `core.js` and must be added to the destructuring block
  at the top of `app.js`. `.eslintrc.cjs` lists every shared global; `npm run lint` reports
  anything missing as undefined.
- `test/dom.test.js` fails if the script order, the cache-busting tokens or the list of
  loaded files drifts from this document.

## Saved data

Everything stays in one browser. Eight `localStorage` keys, all written through
`core.js#createStore` (which never throws when storage is blocked or full):

| Key | Shape | Written by |
| --- | --- | --- |
| `tsugi-list-v1` | JSON array of `{id,title,cover,format,episodes,duration,status,progress,score,updated}` | `saveList()` in app.js |
| `tsugi-watch-v1` | JSON object keyed by AniList id: `{id,title,cover,provider,episode,lang,time,dur,at,seen[],eps{},src,index,vid,name,hide}` | `writePast()` in watch.js |
| `tsugi-cache` | JSON array of `[cacheKey,{at,data}]`, newest first, capped at ~400 kB / 12 entries | `createApi().save()` in core.js |
| `tsugi-theme` | `"dark"` or `"light"` | the inline bootstrap / setTheme() |
| `tsugi-autonext` | `"on"` or `"off"` | setAutoNext() |
| `tsugi-recent-v1` | JSON array of `{id,title,cover,at}`, newest first, max 12 | `noteViewed()` in ui.js |
| `tsugi-motion` | `"full"`, `"calm"` or `"minimal"` | Settings (ui.js) |
| `tsugi-density` | `"comfortable"` or `"compact"` | Settings (ui.js) |

Compatibility rules:

- Every read goes through a validator (`parseList`, `parsePast`, `parseCache`). Corrupt or
  partial data is dropped entry by entry; it never breaks the boot.
- Unknown fields survive a read/write cycle where it matters (history entries are merged,
  not replaced), so adding a field later does not wipe older data.
- The `-v1` suffixes are the migration hook: changing a shape means writing a new key and
  reading the old one once, then removing it.
- Preferences are validated by `parseMotion` / `parseDensity`, and the recent list by
  `parseRecent` (unknown ids, empty titles and non-https artwork are dropped), so a
  hand-edited value cannot leave the site unreadable.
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

## Interface layer: glass, touch feedback and motion

`cinema.css` and `ui.js` add the visual and interaction system. Nothing in the older files
was removed to make room for it; both are additive layers.

**One press behaviour.** `ui.js` has a single delegated `pointerdown`/`pointerup` listener
that adds `.is-pressed` to whatever was pressed (cards, buttons, tabs, chips, episodes,
nav links, the back-to-top control). CSS drives the sink from one place: the independent
`scale` property, with `:active` and `.is-pressed` sharing the same rule and the same
`--ui-press` value, so a press can never be applied twice. `scale` is used rather than
`transform` because the entrance animations animate `transform`; engines without the
independent `scale` property get an `@supports not (scale: 1)` transform fallback. The
finger-down step is 80 ms and the release 240 ms, which reads as "instant" rather than
"laggy". `test/dom.test.js` fails if a second `:active` scale rule is ever added back.
Ripples are one delegated listener in `fx.js`.

**Tokens.** Everything is driven from custom properties on `:root` in `cinema.css`:
`--ui-glass*`, `--ui-line*`, `--ui-hi`, `--ui-shadow-1…3`, `--ui-press`, `--ui-d1…d4`
(press, colour, surface, entrance) and `--ui-ease` / `--ui-spring`. Change a duration or a
radius in one place and the whole site follows.

**Backdrop blur budget.** `backdrop-filter` is only used on small or few surfaces: the
header, the mobile bottom bar, the dialog and its backdrop, the toast, the back-to-top
button, the quick-play button and the header's floating bits. Posters, rows, rails, player
panels and page intros use translucent gradients and borders instead, which cost nothing to
paint. `lite` mode (low memory or data saver, decided by the inline bootstrap) removes every blur.

**Motion levels.** Settings offers Full motion, Reduced and Minimal. `core.js#createMotion`
is the single source of truth and treats the system's `prefers-reduced-motion` as a
ceiling: choosing "Full" never overrides it. Reduced stops the spotlight slideshow, the
ripples, the poster tilt and every decorative loop but keeps colour and state feedback;
Minimal removes transitions entirely. The old `prefers-reduced-motion` blocks still apply
on top.

**Density.** Comfortable (default) or Compact, saved as `tsugi-density`, applied before the
first paint by the inline bootstrap in `<head>` so there is no layout jump.

**New on the page.**

- *Recently viewed* — the last 12 titles whose details panel was opened, in a rail on the
  home page, kept separate from the watch history. Clear it from the rail or from Settings.
- *Quick actions* — `▶` on any card that has an official source jumps straight to the
  player; `+`/`✓` saves or opens the title. They are real links and buttons, not overlays
  that swallow the card's own click.
- *Back to top* — appears after 600px, above the mobile bottom bar, keyboard reachable.
- *Empty states* — `emptyState()` in `ui.js` renders the shared composition (glyph, title,
  sentence, actions) for the empty list, an empty filter, no search results, no recent
  broadcasts and an empty schedule.
- *Tucked header* — where the header is sticky, it slides away while reading downwards and
  returns on any upward scroll, on hover or on focus.

**Accessibility.** Every pressable is a real `<a>` or `<button>`; `#back-top` and the icon
glyphs are labelled; the density and motion controls are `aria-pressed` buttons in a
labelled group; the dialog keeps its accessible name (`aria-labelledby`, plus a static
`aria-label` for the moment before a title loads); focus rings are always visible; and
`prefers-reduced-motion` is honoured before any of the above.

## Performance notes

- Identical AniList requests share one in-flight request; results are reused for 15 minutes.
- The response cache is hydrated lazily on the first query and written while the browser is
  idle (`requestIdleCallback`, with a `setTimeout` fallback), capped by bytes so it cannot
  fill a small phone's quota. It is flushed when the tab is hidden or closed.
- A `429` pauses requests until `Retry-After` elapses instead of hammering the API; the
  saved answer keeps being served meanwhile.
- Home rails load two at a time, the rest when scrolled near. Rows go three queries per
  request to stay inside AniList's complexity limit.
- The schedule page walks every AniList page for its window and says so when a day is
  longer than it could fetch, instead of silently cutting at 50 rows. The home strip is a
  preview, so it stops after two pages (100 episodes) instead of making up to six
  sequential requests before it can draw anything.
- Airing and latest-episode queries ask only for the fields those lists render, and the
  spotlight asks for five titles instead of ten, which roughly halves both responses.
- Hovering or focusing **Load more** fetches the next page into the client cache, so the
  press resolves from memory. It is one request the visitor was about to make anyway, and
  it is skipped while one is already in flight.
- The pre-paint theme bootstrap is inline in the page rather than a second request, so the
  stylesheets are discovered and applied without waiting for it.
- `vercel.json` marks every `?v=`-versioned `.js`/`.css` as `immutable` for a year, so a
  returning visitor re-validates nothing. **Bump the `?v=` token in both HTML files
  whenever a stylesheet or script changes** - the token is the cache key.
- History writes are throttled (~1/second) and history/cache writes happen off the hot path.
- Playback countdowns pause when the tab is hidden; the player ticker does nothing while the
  page is in the background.
- Poster art is lazy-loaded and fades in; a poster that fails to load leaves a styled
  placeholder instead of a hole, so nothing reflows.
- The spotlight image is prioritised; `lite` mode drops blur, glow and the poster tilt on
  low-memory or data-saver devices.
- The interaction layer adds three document-level listeners in total (pointerdown,
  pointerup/pointercancel, a delegated click) plus one rAF-throttled scroll listener. Cards,
  rails and grids can be re-rendered freely without attaching anything to them.
- No animation loops run on their own: the press feedback clears on `pointerup` (or after
  1.2s), the scroll work is capped at one frame, and the spotlight timer stops when the tab
  is hidden, the panel is open or the visitor asked for less motion.

## Testing

    npm test          # 67 unit, contract and DOM-shim tests
    npm run lint      # ESLint
    npm run syntax    # node --check on every script
    npm run verify    # rebuild CSS, then syntax, lint and all 67 unit/DOM tests
    npm run test:browser  # 10 real Chromium browser tests

Nothing is installed to run the site itself; `eslint`, `linkedom`, `clean-css-cli` and
`@playwright/test` are dev-only. If `linkedom` is missing, the DOM-shim boot suite skips itself.

What is covered:

| Suite | Covers |
| --- | --- |
| `test/core.test.js` | escaping, `nameOf` null-safety, `safeCssUrl`, episode parsing/normalisation, episode resolution (never silently changed), sub/dub choice, AniPM state adapter, YouTube link parsing, saved-list and history validation, export/import (new and legacy), Continue Watching dismissal, browse URL round-trip, seasons, times, schedule pagination, idle scheduling, motion/density validation, the system motion ceiling, recently-viewed de-duplication and cap |
| `test/api.test.js` | caching, freshness, in-flight de-duplication, timeouts, 429 back-off, 404/API errors, partial data, stale-cache fallback, persisted cache budget, corrupt/blocked storage, `clear()` |
| `test/dom.test.js` | every `$('id')` exists, every `data-*` selector is produced, local file references, cache-busting tokens and script order, the inline bootstrap staying inline and above the CSS, press feedback having one mechanism, CSP parity and host coverage, avoided-API list, accessibility scaffolding |
| `test/boot.dom.test.js` | boots `index.html` plus every script against a DOM shim and walks the real flows: home rows, a shared browse link, details open/close (including the no-`showModal` fallback), the AniPM deck and queue, a missing episode being announced instead of swapped, sub/dub and prev/next, adding to the list, search suggestions, text pages, the weekly schedule, recently viewed, quick play, the back-to-top control and the tucked header, press feedback, and the Settings page saving the animation and density choices |

The boot suite is an integration test, **not** a browser test: `linkedom` is a DOM
implementation, so layout, paint, media playback and real network responses are simulated.
It exists because it catches wiring faults unit tests cannot - it found three in the repair
pass (an undismissable details panel in engines without `<dialog>`, the "episode N was not
available" notice being overwritten by the next mode switch, and the fallback dialog state
being read from a property that does not exist without `<dialog>` support). What it cannot
check is how any of this *looks*: layout, paint and real touch gestures need a browser.

Browser smoke tests live in `e2e/` and are **not** part of `npm test`. They use mocked AniList,
AniPM and YouTube responses. Install Chromium once, start the static server in another
terminal, then run them:

    npx playwright install chromium
    npm start
    npm run test:browser

The responsive regression checks ten viewport widths (360–1920px) across ten primary routes.

## Publishing

**GitHub Pages:** Settings → Pages → Deploy from a branch → `main` → `/ (root)`. The
`.nojekyll` file keeps the folder served as-is.

**Vercel:** import the repository; it is a static site with no build command because `app.min.css` is committed. Rebuild it with `npm run build:css` after changing `style.css`, `polish.css`, `cinema.css` or `responsive.css`. `vercel.json`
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
