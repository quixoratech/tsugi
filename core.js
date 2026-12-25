'use strict';
/* Tsugi core.
   Pure helpers shared by every page script: text/URL safety, episode parsing, YouTube
   link parsing, saved-data validation, browse URL encoding, the AniList request cache
   and the AniPM player-state adapter.

   Loaded FIRST, before the other scripts (see "Script load order" in README.md).
   In the browser it publishes `window.TsugiCore`; under Node (`node --test`) the same
   file is require()-able so the helpers can be tested without a DOM.

   Nothing in here touches the DOM, timers or network at load time. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TsugiCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ---------- Vocabulary ---------- */

  const STATUSES = { watching: 'Watching', planned: 'Plan to watch', completed: 'Completed', paused: 'On hold', dropped: 'Dropped' };
  const FORMATS = { TV: 'TV', MOVIE: 'Movie', ONA: 'ONA', OVA: 'OVA', SPECIAL: 'Special', TV_SHORT: 'TV short', MUSIC: 'Music' };
  // "Hentai" is left out on purpose: every AniList query excludes adult titles.
  const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller'];
  // The browse tabs are declared in app.js; this list only validates a URL.
  const TAB_KEYS = ['trending', 'popular', 'season', 'next', 'added', 'free', 'top'];

  // Every localStorage key Tsugi uses, in one place (README documents the schemas).
  const KEYS = {
    list: 'tsugi-list-v1',
    history: 'tsugi-watch-v1',
    cache: 'tsugi-cache',
    theme: 'tsugi-theme',
    autonext: 'tsugi-autonext',
    recent: 'tsugi-recent-v1',
    motion: 'tsugi-motion',
    density: 'tsugi-density',
    datasaver: 'tsugi-datasaver',
  };

  const LIST_DOC = { app: 'tsugi', version: 1 };

  /* ---------- Viewing preferences ----------

     Two saved choices, both validated on read so a hand-edited or corrupted value can
     never break the first paint: how much motion to show, and how dense the cards are. */

  const MOTION_MODES = ['full', 'calm', 'minimal'];
  const DENSITIES = ['comfortable', 'compact'];
  const parseMotion = v => (MOTION_MODES.includes(v) ? v : 'full');
  const parseDensity = v => (DENSITIES.includes(v) ? v : 'comfortable');

  /* One source of truth for "should this device see motion?". The system setting is a
     ceiling: choosing "full" never overrides prefers-reduced-motion. */
  function createMotion(storage) {
    const media = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
    let mode = 'full';
    try { mode = parseMotion(storage && storage.get(KEYS.motion)); } catch { /* storage blocked */ }
    return {
      get mode() { return mode; },
      get system() { return !!(media && media.matches); },
      get calm() { return (media && media.matches) || mode !== 'full'; },
      get minimal() { return mode === 'minimal'; },
      set(next) { mode = parseMotion(next); return mode; },
    };
  }

  /* ---------- Recently viewed ----------

     Opening a details panel is a weaker signal than watching, so it is kept apart from
     the watch history: a short, bounded list of titles the visitor looked at last. */

  const RECENT_MAX = 12;
  function cleanRecent(e) {
    if (!e || typeof e !== 'object') return null;
    const id = Number(e.id);
    if (!Number.isInteger(id) || id <= 0 || id > 1e9) return null;
    const title = typeof e.title === 'string' ? e.title.trim().slice(0, 200) : '';
    if (!title) return null;
    const cover = typeof e.cover === 'string' && /^https:\/\//.test(e.cover) ? e.cover : '';
    const at = Number(e.at);
    return { id, title, cover, at: Number.isFinite(at) && at > 0 ? at : 0 };
  }
  function parseRecent(raw) {
    try {
      const list = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
      if (!Array.isArray(list)) return [];
      const seen = new Set(), out = [];
      for (const item of list) {
        const clean = cleanRecent(item);
        if (!clean || seen.has(clean.id)) continue;
        seen.add(clean.id);
        out.push(clean);
        if (out.length === RECENT_MAX) break;
      }
      return out;
    } catch { return []; }
  }
  // Newest first, one entry per title, never longer than RECENT_MAX.
  function pushRecent(items, entry) {
    const clean = cleanRecent(entry);
    if (!clean) return parseRecent(items);
    const rest = parseRecent(items).filter(e => e.id !== clean.id);
    return [clean, ...rest].slice(0, RECENT_MAX);
  }

  /* ---------- Text and URL safety ---------- */

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  const safeUrl = u => /^https:\/\//.test(u || '') ? esc(u) : '';
  const color = c => /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#d3d8d8';
  const titleCase = s => s ? s[0] + s.slice(1).toLowerCase().replace(/_/g, ' ') : '';

  function has(obj, key) {
    return !!obj && Object.prototype.hasOwnProperty.call(obj, key);
  }

  // Null-safe: every caller can pass a missing media object without throwing.
  function nameOf(m) {
    const t = (m && m.title) || {};
    return t.english || t.romaji || t.native || 'Untitled';
  }

  /* A CSS url() value built from a remote string. Only a plain https URL is accepted;
     quotes, parentheses, backslashes and whitespace are refused, so a hostile or
     corrupt bannerImage cannot break out of url() (see README: security notes). */
  function safeCssUrl(u) {
    const s = String(u || '');
    return /^https:\/\/[^\s'"()\\`;]+$/.test(s) ? `url("${s}")` : '';
  }

  // AniList descriptions contain HTML. Only the text is kept; nothing is ever executed.
  function plainText(html) {
    const raw = String(html || '').replace(/\r?\n/g, ' ').replace(/<br\s*\/?>/gi, '\n');
    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(raw, 'text/html');
      return (doc.body.textContent || '').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    }
    // Node (tests): drop tags, then decode the five basic entities.
    return raw.replace(/<[^>]*>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  const https = u => String(u || '').replace(/^http:/, 'https:');

  /* ---------- Episodes ---------- */

  // "Episode 12", "EP. 3", "#7", "第5話" -> 12 / 3 / 7 / 5
  function epNumber(t) {
    const n = (t || '').match(/(?:episode|\bep\.?|#|第)\s*0*(\d{1,4})/i);
    return n ? +n[1] : null;
  }

  function normalizeAniEpisodes(items) {
    if (!Array.isArray(items)) return [];
    return items.map(e => ({
      number: Number(e && e.number),
      title: String((e && e.title) || `Episode ${e && e.number}`),
      runtimeSeconds: Number(e && e.runtimeSeconds) || 0,
      available: {
        sub: !!(e && e.available && e.available.sub),
        dub: !!(e && e.available && e.available.dub),
        subHard: !!(e && e.available && e.available.subHard),
        dubHard: !!(e && e.available && e.available.dubHard),
      },
    })).filter(e => Number.isInteger(e.number) && e.number > 0)
      .sort((a, b) => a.number - b.number);
  }

  const playable = ep => !!(ep && ep.available && (ep.available.sub || ep.available.dub));

  /* Decides which episode to open. An explicitly requested episode is NEVER silently
     replaced: when it is missing the caller is told (`substituted` + `reason`) so it can
     say so, and the URL is left alone until something really changes. */
  function resolveEpisode(episodes, requested) {
    const list = Array.isArray(episodes) ? episodes : [];
    const want = Math.max(0, Math.floor(Number(requested) || 0));
    if (want > 0) {
      const exact = list.find(e => e.number === want);
      if (exact) return { episode: want, substituted: false, reason: '', available: playable(exact) };
    }
    const fallback = list.find(playable) || list[0] || null;
    return {
      episode: fallback ? fallback.number : want || 1,
      substituted: want > 0 && !list.some(e => e.number === want),
      reason: want > 0 ? `Episode ${want} is not in AniPM’s list for this title.` : '',
      available: fallback ? playable(fallback) : false,
    };
  }

  // The language/subtitle choice has exactly one implementation so the select and the
  // player can never disagree: prefer the saved choice when the episode supports it.
  function langForEpisode(ep, savedLang) {
    const a = (ep && ep.available) || {};
    const want = savedLang === 'dub' ? 'dub' : 'sub';
    if (a[want]) return want;
    if (a.sub) return 'sub';
    if (a.dub) return 'dub';
    return want;
  }

  /* ---------- AniPM player state ----------
     One adapter for the AniPM SDK. If the SDK renames a field, this is the only place
     that needs to change, and `missing` lets the callers warn instead of silently
     losing watch history. */
  function adaptAniState(state) {
    const s = state && typeof state === 'object' ? state : {};
    const num = (...values) => {
      for (const v of values) { const n = Number(v); if (Number.isFinite(n)) return n; }
      return 0;
    };
    const episode = num(s.episode, s.currentEpisode, s.number);
    const duration = num(s.duration, s.durationSeconds, s.totalTime);
    const time = num(s.currentTime, s.time, s.position);
    const lang = s.lang === 'dub' ? 'dub' : s.lang === 'sub' ? 'sub' : '';
    const playing = s.playing === true || s.paused === false || s.state === 'playing';
    const missing = [];
    if (!episode) missing.push('episode');
    if (!duration) missing.push('duration');
    return { episode, time, duration, lang, playing, missing };
  }

  /* ---------- Official YouTube links ---------- */

  /* Keeps every official YouTube streaming link, including channel links.
     Only direct videos/playlists can be embedded; channel links stay ordinary links. */
  function sources(m) {
    return ((m && m.externalLinks) || [])
      .filter(l => String(l.site || '').toLowerCase() === 'youtube'
        && (!l.type || l.type === 'STREAMING') && !l.isDisabled && l.url)
      .map(l => {
        const url = https(l.url);
        const listId = url.match(/[?&]list=([\w-]+)/)?.[1];
        const video = url.match(/(?:[?&]v=|youtu\.be\/|youtube\.com\/embed\/)([\w-]{11})/)?.[1];
        const embedCapable = !!(listId || video);
        return {
          key: listId || video || url,
          listId, video, embedCapable, url,
          name: [l.notes || 'Official YouTube', l.language].filter(Boolean).join(', '),
        };
      });
  }

  function services(m) {
    return ((m && m.externalLinks) || [])
      .filter(l => l.type === 'STREAMING' && !l.isDisabled && !sources({ externalLinks: [l] }).length);
  }

  /* ---------- Saved data ---------- */

  function cleanEntry(e) {
    if (!e || !Number.isInteger(e.id) || typeof e.title !== 'string' || !has(STATUSES, e.status)) return null;
    const episodes = Number.isInteger(e.episodes) && e.episodes > 0 ? e.episodes : null;
    const progress = Math.max(0, Math.min(Number.isInteger(e.progress) ? e.progress : 0, episodes ?? Infinity));
    const score = Number.isInteger(e.score) && e.score >= 1 && e.score <= 10 ? e.score : 0;
    return {
      id: e.id, title: e.title, cover: String(e.cover || ''), format: String(e.format || ''),
      episodes, duration: Number(e.duration) > 0 ? Number(e.duration) : 24,
      status: e.status, progress, score, updated: Number(e.updated) || 0,
    };
  }

  // Accepts a JSON string (from storage) or a parsed array. Corrupt data yields an empty Map.
  function parseList(raw) {
    try {
      const arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
      if (!Array.isArray(arr)) return new Map();
      return new Map(arr.map(cleanEntry).filter(Boolean).map(e => [e.id, e]));
    } catch { return new Map(); }
  }

  const serializeList = entries => JSON.stringify([...entries]);

  /* Export/import envelope. Versioned, but legacy bare arrays (older exports, including
     files from the pre-version build) are still accepted so nothing in the wild breaks. */
  function listDocument(entries, at = Date.now()) {
    return { ...LIST_DOC, exported: new Date(at).toISOString(), items: [...entries] };
  }

  function parseListDocument(text) {
    const data = typeof text === 'string' ? JSON.parse(text) : text;
    const items = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : null;
    if (!items) throw new Error('Unrecognised list file');
    const good = items.map(cleanEntry).filter(Boolean);
    if (items.length && !good.length) throw new Error('Unrecognised list file');
    return { items: good, legacy: Array.isArray(data) };
  }

  const cleanHistoryEntry = e => {
    if (!e || !Number.isInteger(e.id) || typeof e.title !== 'string') return null;
    return {
      ...e,
      seen: Array.isArray(e.seen) ? e.seen : [],
      eps: e.eps && typeof e.eps === 'object' ? e.eps : {},
      at: Number.isFinite(Number(e.at)) && Number(e.at) > 0 ? Number(e.at) : 0,
      time: Number(e.time) > 0 ? Number(e.time) : 0,
      dur: Number(e.dur) > 0 ? Number(e.dur) : 0,
      episode: Number(e.episode) > 0 ? Number(e.episode) : 0,
      index: Number.isInteger(e.index) && e.index >= 0 ? e.index : 0,
      hide: e.hide === true,
    };
  };

  // History keyed by AniList id; only an id needs to be an integer.
  function parsePast(raw) {
    try {
      const obj = typeof raw === 'string' ? JSON.parse(raw || '{}') : raw;
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
      const out = {};
      for (const e of Object.values(obj)) {
        const clean = cleanHistoryEntry(e);
        if (clean) out[clean.id] = clean;
      }
      return out;
    } catch { return {}; }
  }

  /* Writing history always clears a "removed from Continue watching" flag: resuming a
     title must bring it back, exactly like the YouTube path already did. */
  function historyEntry(old, fields) {
    const base = old && typeof old === 'object' ? old : {};
    const rest = { ...base };
    delete rest.hide;
    return { ...rest, ...fields, hide: false };
  }

  const hasProgress = e => !!(e && (e.vid || e.provider === 'anipm'));

  function continueItems(past, limit = 12) {
    return Object.values(past || {})
      .filter(e => hasProgress(e) && !e.hide)
      .sort((a, b) => (b.at || 0) - (a.at || 0))
      .slice(0, limit);
  }

  function historyItems(past) {
    return Object.values(past || {}).filter(hasProgress).sort((a, b) => (b.at || 0) - (a.at || 0));
  }

  // Cached AniList responses: [[key, {at, data}], ...]
  function parseCache(raw) {
    try {
      const arr = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
      if (!Array.isArray(arr)) return [];
      return arr.filter(pair => Array.isArray(pair) && typeof pair[0] === 'string'
        && pair[1] && typeof pair[1] === 'object' && Number.isFinite(pair[1].at) && pair[1].data);
    } catch { return []; }
  }

  /* ---------- Browse URLs ---------- */

  function browseHash(f = {}) {
    const p = new URLSearchParams();
    if (f.tab && f.tab !== 'trending') p.set('tab', f.tab);
    for (const k of ['q', 'genre', 'format', 'year']) if (f[k]) p.set(k, f[k]);
    const query = String(p); // String(), not .size: works on older browsers too
    return '#/browse' + (query ? '?' + query : '');
  }

  // Validates a browse hash against the same lists the UI offers.
  function parseBrowseFilters(search) {
    const p = new URLSearchParams(String(search || '').replace(/^\?/, ''));
    const tab = p.get('tab') || '';
    const format = p.get('format') || '';
    const year = p.get('year') || '';
    return {
      tab: TAB_KEYS.includes(tab) ? tab : 'trending',
      q: (p.get('q') || '').trim().slice(0, 80),
      genre: GENRES.includes(p.get('genre')) ? p.get('genre') : '',
      format: has(FORMATS, format) ? format : '',
      year: /^(19|20)\d\d$/.test(year) ? year : '',
    };
  }

  /* ---------- Time ---------- */

  function seasonAt(offset, date) {
    const d = date instanceof Date ? date : new Date();
    const n = d.getFullYear() * 4 + Math.floor(d.getMonth() / 3) + (Number(offset) || 0);
    return { season: ['WINTER', 'SPRING', 'SUMMER', 'FALL'][((n % 4) + 4) % 4], year: Math.floor(n / 4) };
  }

  function wait(at, at_ = Date.now()) {
    const s = Math.floor((Number(at) - at_) / 1000);
    if (!Number.isFinite(s) || s <= 0) return 'Aired';
    const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60;
    return h ? `in ${h} h ${m} min` : `in ${m} min ${s % 60} s`;
  }

  function ago(at, at_ = Date.now()) {
    const m = Math.max(1, Math.round((at_ - Number(at)) / 60e3));
    if (!Number.isFinite(m)) return '';
    return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.floor(m / 60)} h ago` : `${Math.floor(m / 1440)} d ago`;
  }

  const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

  /* ---------- Schedule pagination ----------
     AniList caps a Page at 50 rows, so a busy day is never one request. `loadPage` is
     injected (pageNumber, perPage) -> { items, hasNextPage }. The caller is told when
     the list was cut short so it can say so instead of silently losing episodes. */
  async function collectAirings(loadPage, { maxPages = 6, perPage = 50 } = {}) {
    const seen = new Set(), items = [];
    for (let page = 1; page <= maxPages; page++) {
      const data = await loadPage(page, perPage);
      const list = (data && Array.isArray(data.items)) ? data.items : [];
      for (const s of list) {
        if (!s || !s.media) continue;
        const key = `${s.media.id}:${s.episode}:${s.airingAt}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push(s);
      }
      if (!data || !data.hasNextPage) return { items, truncated: false };
    }
    return { items, truncated: true };
  }

  function chunk(list, size) {
    const out = [];
    for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
    return out;
  }

  /* ---------- Timers ---------- */

  /* requestIdleCallback must be invoked as a method of window; a detached call throws
     "Illegal invocation" in some browsers. Falls back to setTimeout. */
  function scheduleIdle(fn, win, timeout = 2000) {
    const w = win || (typeof window !== 'undefined' ? window : null);
    try {
      if (w && typeof w.requestIdleCallback === 'function') { w.requestIdleCallback(fn, { timeout }); return true; }
    } catch { /* fall through to a plain timer */ }
    (w && typeof w.setTimeout === 'function' ? w.setTimeout : setTimeout)(fn, 1);
    return false;
  }

  /* ---------- Storage ---------- */

  function createStore(win) {
    const w = win || (typeof window !== 'undefined' ? window : null);
    let ls = null;
    try { ls = w ? w.localStorage : null; } catch { ls = null; } // blocked in some private modes
    const store = {
      get available() { return !!ls; },
      get(key) {
        try { return ls ? ls.getItem(key) : null; } catch { return null; }
      },
      set(key, value) {
        try { if (!ls) return false; ls.setItem(key, value); return true; } catch { return false; }
      },
      remove(key) {
        try { if (ls) ls.removeItem(key); } catch { /* blocked */ }
      },
      json(key, fallback = null) {
        try { const raw = store.get(key); return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
      },
      put(key, value) { return store.set(key, JSON.stringify(value)); },
    };
    return store;
  }

  /* ---------- AniList API client ----------
     - identical queries share one in-flight request
     - results are reused for `fresh` milliseconds, and a stale copy is shown if AniList fails
     - a slow request times out with a retryable message
     - 429 pauses further calls until Retry-After elapses instead of hammering the API
     - the persisted cache is hydrated lazily and written while the browser is idle  */
  function createApi({
    fetchImpl,
    storage,
    endpoint = 'https://graphql.anilist.co',
    now = () => Date.now(),
    timeout = 14000,
    fresh = 15 * 60e3,
    maxEntries = 12,
    maxBytes = 400000,
    idle = fn => scheduleIdle(fn),
  } = {}) {
    const doFetch = fetchImpl || (typeof fetch === 'function' ? (u, init) => fetch(u, init) : null);
    const cache = new Map();
    const inflight = new Map();
    let hydrated = false, saveTimer = 0, blockedUntil = 0, pending = false;

    const get = key => {
      if (!hydrated) {
        hydrated = true;
        let raw = null;
        try { raw = storage ? storage.get(KEYS.cache) : null; } catch { raw = null; }
        for (const [k, v] of parseCache(raw)) if (!cache.has(k)) cache.set(k, v);
      }
      return cache.get(key);
    };

    function keep(key, data) {
      cache.delete(key);
      cache.set(key, { at: now(), data });
      while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
      pending = true;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => save(), 1500);
    }

    // Newest entries first, stopping at the byte budget, so a big payload can never
    // push the whole cache out of a small phone's 5 MB quota.
    function save() {
      clearTimeout(saveTimer);
      saveTimer = 0;
      if (!pending || !storage) return;
      pending = false;
      const pairs = [];
      let bytes = 0;
      for (const pair of [...cache].reverse()) {
        let size = 0;
        try { size = JSON.stringify(pair).length; } catch { size = 0; }
        if (!size) continue;
        if (bytes + size > maxBytes) break;
        bytes += size;
        pairs.push(pair);
      }
      try { storage.set(KEYS.cache, JSON.stringify(pairs)); } catch { /* quota: memory only */ }
    }

    function flush() {
      if (pending) save();
      else clearTimeout(saveTimer);
    }

    function clear() {
      cache.clear();
      inflight.clear();
      pending = false;
      clearTimeout(saveTimer);
      if (storage) storage.remove(KEYS.cache);
    }

    async function request(query, variables, key) {
      if (!doFetch) throw new Error('AniList could not be reached from this browser.');
      const started = now();
      if (blockedUntil > started) {
        const secs = Math.ceil((blockedUntil - started) / 1000);
        throw new Error(`AniList allows a limited number of requests per minute. Try again in ${secs} s.`);
      }
      let res;
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = setTimeout(() => controller?.abort(), timeout);
      try {
        res = await doFetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ query, variables }),
          ...(controller ? { signal: controller.signal } : {}),
        });
      } catch (error) {
        throw new Error(error && error.name === 'AbortError'
          ? 'AniList took too long to respond. Check your connection and try again.'
          : 'Could not reach AniList. Check your connection, or wait a minute and try again.');
      } finally { clearTimeout(timer); }

      if (res.status === 429) {
        const retryAfter = Number(res.headers?.get?.('Retry-After'));
        blockedUntil = now() + (Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 60e3);
        throw new Error('AniList allows a limited number of requests per minute. Wait a minute, then try again.');
      }
      if (res.status === 404) throw new Error('AniList has no anime with this ID.');

      const json = await res.json().catch(() => null);
      // AniList can return usable data together with partial-field errors; keep the data.
      if (json && json.data) {
        if (json.errors) console.warn('[Tsugi] AniList returned partial data:', json.errors);
        keep(key, json.data);
        return json.data;
      }
      const detail = json && Array.isArray(json.errors) && json.errors[0] && json.errors[0].message;
      throw new Error(detail ? `AniList said: ${detail}` : 'AniList returned an error. Try again in a moment.');
    }

    async function gql(query, variables) {
      const key = query + JSON.stringify(variables || {});
      const hit = get(key);
      if (hit && now() - hit.at < fresh) return hit.data;
      const running = inflight.get(key);
      if (running) {
        try { return await running; }
        catch (err) { if (hit) return hit.data; throw err; }
      }
      const job = request(query, variables, key).finally(() => inflight.delete(key));
      inflight.set(key, job);
      try { return await job; }
      catch (err) { if (hit) return hit.data; throw err; }
    }

    /* Shows what is saved at once, whatever its age, then shows again if AniList has
       something newer. */
    async function instant(query, variables, show) {
      const key = query + JSON.stringify(variables || {});
      const hit = get(key);
      if (hit) show(hit.data);
      if (hit && now() - hit.at < fresh) return;
      const data = await gql(query, variables);
      if (!hit || JSON.stringify(data) !== JSON.stringify(hit.data)) show(data);
    }

    return { gql, instant, flush, clear, get size() { return cache.size; } };
  }

  return {
    STATUSES, FORMATS, GENRES, TAB_KEYS, KEYS, LIST_DOC,
    esc, safeUrl, safeCssUrl, color, titleCase, has, nameOf, plainText, https,
    epNumber, normalizeAniEpisodes, resolveEpisode, langForEpisode, playable, adaptAniState,
    sources, services,
    cleanEntry, parseList, serializeList, listDocument, parseListDocument, parsePast, parseCache,
    MOTION_MODES, DENSITIES, parseMotion, parseDensity, createMotion,
    RECENT_MAX, cleanRecent, parseRecent, pushRecent,
    historyEntry, continueItems, historyItems,
    browseHash, parseBrowseFilters,
    seasonAt, wait, ago, mmss,
    collectAirings, chunk,
    scheduleIdle, createStore, createApi,
  };
});
