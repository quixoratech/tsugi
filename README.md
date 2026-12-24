# Tsugi · Watch and track anime

Discover anime, play available episodes through AniPM’s embedded player, retain official YouTube alternatives, see what airs next in your timezone, and track your progress.
Plain HTML, CSS and JavaScript. No build step, no API key, no server.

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

AniList supplies catalogue metadata and artwork. The watch page requests the selected title's episode list from AniPM (`https://ani.pm/api/partner/v1/series/{id}?adult=0`) and uses the official AniPM JavaScript SDK (`https://ani.pm/embed/sdk/v1.js`) to embed its player. Official YouTube links are kept separate from AniPM playback: direct video/playlist links can be opened in the YouTube player, while channel links open on YouTube. Tsugi does not host, copy, download, proxy, or re-stream video.

AniPM episode availability depends on its catalogue and independent playback sources; not every anime or episode is guaranteed to be available. Adult titles are excluded (`adult=0` and `adult:false`). Review [AniPM's developer documentation](https://ani.nz/developers) and [terms](https://ani.pm/terms). Its service is for personal, non-commercial viewing; do not redistribute its streams or links.

## Limits

- AniPM provides its own player settings for available quality, subtitles, audio version, playback speed, volume and fullscreen. The retained YouTube fallback uses YouTube's own controls.
- Sub and dub appear as separate channels in the channel menu, when AniList lists both.
- AniList limits requests per minute. Results are reused for 15 minutes; older ones show while newer ones load, or if AniList refuses.
- An episode is marked watched near its end only when the video title contains its number.
- List and history stay in one browser. There are no accounts and no sync.

## Files

- `app.js`: AniList requests and cache, saved list, browse grid, details
- `home.js`: spotlight, air times, weekly schedule, sharing, theme
- `pages.js`: home rows, latest episodes, genres, text pages
- `search.js`: search box and suggestions
- `watch.js`: AniPM SDK integration, dynamic episode list, existing official YouTube fallback, and watch history
- `fx.js`: animations (off when the device asks for reduced motion)
- `main.js`: routing and events
- `sw.js`: removes the offline helper an earlier version installed
- `fonts/`: Dela Gothic One and Zen Kaku Gothic New, SIL Open Font License
- `theme.js`: chooses the light mode for weak phones, and applies the saved theme before the page draws

The Content Security Policy in `index.html` allows the AniList API, AniPM SDK/API/player frame, and the existing YouTube integrations. Keep it updated if you add another outside service.


## Performance and accessibility

- Identical AniList requests share one in-flight request; slow catalogue calls time out with a retryable message.
- Home rails load in stages, poster artwork is lazy-loaded, and the active spotlight image is prioritized.
- AniPM series requests are cached and de-duplicated while they are in flight.
- Schedule countdowns pause outside relevant views and refresh less frequently to reduce idle work.
- Older WebViews without `IntersectionObserver` still load all rails and episode lists; they simply skip scroll-triggered effects.
- Low-memory/data-saver devices keep subtle transitions and disable decorative high-cost motion. The site respects `prefers-reduced-motion`.
- The footer, page headers, catalogue cards, schedule rows, saved-list rows, genres, details and watch controls use the same lightweight motion language.

The site is still dependent on AniList, AniPM and YouTube network availability. A third-party player or episode can be unavailable independently of the website itself.

## Run locally

    python3 -m http.server 8000

Then open http://localhost:8000. Opening `index.html` as a file is not supported for playback; serve or deploy the folder over HTTP(S) so the APIs and embedded players can load.

## Publish on GitHub Pages

In the repository, open **Settings > Pages**, choose **Deploy from a branch**, select `main` and `/ (root)`, and save. Vercel and Netlify also work: upload the folder as a static site with no build command.

Data: [AniList GraphQL API](https://docs.anilist.co/), which limits requests per minute.
