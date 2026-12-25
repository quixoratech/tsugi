'use strict';
/* ---------- Watching: AniPM primary player + separate official YouTube section ----------

   Player modes
     now.mode = 'anipm'   the embedded AniPM player is the main player
     now.mode = 'youtube' an official YouTube source is playing instead
   The two can be switched in either direction: "Play … here" starts a YouTube source,
   the deck's "Back to AniPM" button (or the error panel's "Retry AniPM") restores the
   embedded player at the same episode.

   Shared helpers come from core.js via the globals declared in app.js. */

const HISTORY = KEYS.history;

let past = readPast(), autoNext = true;
try { autoNext = store.get(KEYS.autonext) !== 'off'; } catch { /* on by default */ }

function readPast() {
  return parsePast(store.get(HISTORY));
}

/* History writes are throttled: playback reports every few seconds and localStorage is
   synchronous, so the value is written at most about once a second and always flushed
   when the tab is hidden or closed. */
let pastTimer = 0, pastPending = false;
function writePast() {
  pastPending = false;
  clearTimeout(pastTimer);
  pastTimer = 0;
  store.put(HISTORY, past); // a blocked or full storage simply keeps history in memory
}
function savePast(immediate = false) {
  pastPending = true;
  if (immediate) return writePast();
  if (pastTimer) return;
  pastTimer = setTimeout(() => { if (pastPending) writePast(); }, 1200);
}
const flushPast = () => { if (pastPending) writePast(); };
addEventListener('pagehide', flushPast);
document.addEventListener('visibilitychange', () => { if (document.hidden) { remember(); flushPast(); } });

function renderContinue() {
  const items = continueItems(past);
  $('cont').hidden = !items.length;
  $('cont-row').innerHTML = items.map(e => {
    const episode = e.provider === 'anipm' ? e.episode : (epNumber(e.name) || e.index + 1);
    const image = e.provider === 'anipm' ? safeUrl(e.cover) : `https://i.ytimg.com/vi/${esc(e.vid)}/mqdefault.jpg`;
    return `<article class="resume"><a href="#/watch/${e.id}/${episode}"><span class="shot"><img src="${image}" width="320" height="180" alt="" loading="lazy"><i style="width:${Math.min(100, e.dur ? e.time / e.dur * 100 : 0)}%"></i></span>
      <b>${esc(e.title)}</b><small>Episode ${episode}</small></a>
      <button class="icon" data-forget="${e.id}" aria-label="Remove ${esc(e.title)} from continue watching">×</button></article>`;
  }).join('');
}

/* ---------- Third-party players ---------- */

/* YouTube's iframe API is loaded only if it is actually needed. Google does not publish
   an integrity hash for it, so this one cannot be pinned; the CSP allowlist and the
   sandboxed iframe are the controls. */
let ytReady;
function loadYT() {
  if (window.YT?.Player) return Promise.resolve();
  if (ytReady) return ytReady;
  ytReady = new Promise((resolve, reject) => {
    let settled = false;
    const previousReady = window.onYouTubeIframeAPIReady;
    const timer = setTimeout(() => finish(new Error('timeout')), 15000);
    const finish = error => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error || !window.YT?.Player) reject(error || new Error('player-api-missing'));
      else resolve();
    };
    window.onYouTubeIframeAPIReady = () => {
      try { previousReady?.(); } catch { /* another callback must not block this player */ }
      finish();
    };
    let script = document.querySelector('script[data-tsugi-youtube-api]');
    if (!script) {
      script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.dataset.tsugiYoutubeApi = '1';
      script.addEventListener('error', () => finish(new Error('load-failed')), { once: true });
      document.head.append(script);
    } else {
      script.addEventListener('error', () => finish(new Error('load-failed')), { once: true });
    }
    if (window.YT?.Player) finish();
  }).catch(() => {
    ytReady = null;
    throw new Error('The YouTube player did not load. Your browser, network or content blocker may be blocking it.');
  });
  return ytReady;
}

const ANIPM_API = 'https://ani.pm/api/partner/v1';
const ANIPM_SDK = 'https://ani.pm/embed/sdk/v1.js';
/* Optional Subresource Integrity for the AniPM SDK. AniPM serves an unversioned
   /v1.js today, so there is no published hash to pin; when a versioned file with a
   published hash exists, paste it here. Never invent a hash. */
const ANIPM_SDK_INTEGRITY = '';
const aniSeriesCache = new Map();
const aniSeriesInflight = new Map();
let aniSDKReady;

function loadAniPM() {
  if (window.AniPM?.Player) return Promise.resolve(window.AniPM);
  if (aniSDKReady) return aniSDKReady;
  aniSDKReady = new Promise((resolve, reject) => {
    let script = document.querySelector('script[data-anipm-sdk]');
    if (!script) {
      script = document.createElement('script');
      script.src = ANIPM_SDK;
      script.async = true;
      script.dataset.anipmSdk = '1';
      if (ANIPM_SDK_INTEGRITY) {
        script.integrity = ANIPM_SDK_INTEGRITY;
        script.crossOrigin = 'anonymous';
      }
      document.head.append(script);
    }
    const timer = setTimeout(() => reject(new Error('AniPM player SDK timed out. Check your connection and retry.')), 15000);
    script.addEventListener('load', () => {
      clearTimeout(timer);
      if (window.AniPM?.Player) resolve(window.AniPM);
      else reject(new Error('AniPM SDK loaded but its Player interface was not found.'));
    }, { once: true });
    script.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Could not load the AniPM player SDK.')); }, { once: true });
    if (window.AniPM?.Player) { clearTimeout(timer); resolve(window.AniPM); }
  }).catch(error => { aniSDKReady = null; throw error; });
  return aniSDKReady;
}

async function fetchAniPMSeries(id) {
  const cached = aniSeriesCache.get(id);
  if (cached && Date.now() - cached.at < 5 * 60e3) return cached.data;
  if (aniSeriesInflight.has(id)) return aniSeriesInflight.get(id);
  const pending = (async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    let timeoutId;
    const timeout = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        controller?.abort();
        reject(new Error('AniPM request timeout'));
      }, 12000);
    });
    let response;
    try {
      response = await Promise.race([fetch(`${ANIPM_API}/series/${encodeURIComponent(id)}?adult=0`, {
        headers: { Accept: 'application/json' },
        ...(controller ? { signal: controller.signal } : {}),
      }), timeout]);
    } catch (error) {
      throw new Error(error.name === 'AbortError' || error.message === 'AniPM request timeout'
        ? 'AniPM episode catalogue timed out. Please retry.'
        : 'Could not reach the AniPM episode catalogue. Check your connection.');
    } finally { clearTimeout(timeoutId); }
    const json = await response.json().catch(() => null);
    if (!response.ok || !json || json.error) {
      const message = json?.error?.message || (response.status === 404 ? 'AniPM does not have this series in its catalogue.' : `AniPM catalogue request failed (${response.status}).`);
      throw new Error(message);
    }
    const data = json.data || json;
    if (data.adult === true) throw new Error('This title is excluded by the site’s age settings.');
    const episodes = Array.isArray(data.episodeList) ? data.episodeList : [];
    const result = { ...data, episodeList: episodes };
    aniSeriesCache.set(id, { at: Date.now(), data: result });
    if (aniSeriesCache.size > 30) aniSeriesCache.delete(aniSeriesCache.keys().next().value);
    return result;
  })().finally(() => aniSeriesInflight.delete(id));
  aniSeriesInflight.set(id, pending);
  return pending;
}

/* ---------- AniPM queue ---------- */

function renderAniQueue() {
  if (!now || now.mode !== 'anipm') return;
  const box = $('queue');
  const eps = now.aniEpisodes || [];
  $('queue-count').textContent = eps.length ? `(${eps.length})` : '';
  if (!eps.length) {
    box.innerHTML = '<p class="meta">AniPM has not returned an available episode list for this title. You can still try an official YouTube channel if one is listed.</p>';
    return;
  }
  box.innerHTML = eps.map((ep, i) => {
    const versions = [ep.available.sub ? 'Sub' : '', ep.available.dub ? 'Dub' : ''].filter(Boolean).join(' / ');
    const available = ep.available.sub || ep.available.dub;
    const extra = ep.runtimeSeconds ? ` · ${Math.round(ep.runtimeSeconds / 60)} min` : '';
    return `<button class="ep anipm-ep${available ? '' : ' unavailable'}" data-ep="${i}" data-n="${ep.number}" ${available ? '' : 'disabled'} aria-label="Episode ${ep.number}${versions ? ', ' + versions : ', unavailable'}">
      <span class="ep-number">${ep.number}</span><span class="ep-copy"><b>${esc(ep.title)}</b><small data-base="${esc(`${versions || 'Unavailable'}${extra}`)}">${versions || 'Unavailable'}${extra}</small></span><i class="bar-ep"></i></button>`;
  }).join('');
  markQueue();
  findEpisode();
}

function syncAniQueue(state = {}) {
  if (!now || now.mode !== 'anipm') return;
  const adapted = adaptAniState(state);
  const n = adapted.episode || now.currentEpisode || now.aniEpisodes?.[now.index]?.number;
  const index = (now.aniEpisodes || []).findIndex(e => e.number === n);
  if (index >= 0) now.index = index;
  now.currentEpisode = n || now.currentEpisode;
  const box = $('queue');
  box.querySelectorAll('.ep').forEach((el, i) => {
    if (i === now.index) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
    const small = el.querySelector('small');
    if (small) small.textContent = `${small.dataset.base || ''}${i === now.index ? ' · Now playing' : ''}`;
  });
  $('playing').hidden = !n;
  $('playing').textContent = n ? `${nameOf(now.m)} · Episode ${n}` : '';
  const current = now.aniEpisodes?.[now.index];
  const langSelect = $('anipm-lang');
  if (current && langSelect) {
    langSelect.querySelector('option[value="sub"]').disabled = !current.available.sub;
    langSelect.querySelector('option[value="dub"]').disabled = !current.available.dub;
    langSelect.value = langForEpisode(current, now.lang);
    now.lang = langSelect.value;
  }
  address();
}

const NOTE = {
  anipm: 'Playback is provided by AniPM’s embedded player. Episode availability depends on AniPM’s catalogue and sources.',
  youtube: 'Playing an official YouTube source below. “Back to AniPM” returns to the embedded player at the same episode.',
};
/* The deck note is the one line that stays on screen, so anything the viewer must not miss
   - a substituted episode, above all - is appended to it and not only shown as a toast. */
function paintNote(mode) {
  const note = $('player-note');
  if (!note) return;
  note.textContent = [NOTE[mode] || NOTE.anipm, now?.notice].filter(Boolean).join(' ');
}
/* Every mode switch goes through here so the deck always shows the controls that work. */
function setPlayerMode(mode) {
  const back = document.querySelector('.deck [data-anipm-return]');
  if (back) back.hidden = mode !== 'youtube';
  const lang = $('anipm-lang');
  if (lang) lang.hidden = mode !== 'anipm';
  const speed = $('speed');
  if (speed) speed.disabled = false;
  paintNote(mode);
}

async function initAniPM(id, requestedEpisode, run, seriesData) {
  const api = await loadAniPM();
  if (run !== watchRun) return;
  const old = past[id];
  const series = seriesData || await fetchAniPMSeries(id).catch(error => ({ episodeList: [], apiError: error.message }));
  if (run !== watchRun) return;
  now.series = series;
  now.aniEpisodes = normalizeAniEpisodes(series.episodeList);

  /* The requested episode is never silently swapped. When it is missing from AniPM's
     list we start at the first playable episode, say so, and leave the address alone
     until the user actually moves (see `address()`). */
  const requested = Number(requestedEpisode) || Number(old?.episode) || 0;
  const choice = resolveEpisode(now.aniEpisodes, requested);
  const episode = choice.episode;
  if (choice.substituted) {
    toast(`${choice.reason} Starting episode ${episode} instead.`);
    now.addressOk = false;
    now.notice = `${choice.reason} AniPM is playing episode ${episode} instead; the address still asks for episode ${requested}.`;
    paintNote('anipm');
  } else if (requestedEpisode && !choice.available && now.aniEpisodes.length) {
    toast(`AniPM lists no sub or dub source for episode ${episode}. Trying it anyway.`);
  }
  const lang = langForEpisode(now.aniEpisodes.find(e => e.number === episode), old?.lang);
  now.lang = lang;
  now.currentEpisode = episode;
  const at = now.aniEpisodes.findIndex(e => e.number === episode);
  now.index = at >= 0 ? at : 0;

  $('queue').innerHTML = '<p class="meta">Loading available episodes…</p>';
  $('screen').innerHTML = '';
  aniPlayer = new api.Player('#screen', {
    anime: id,
    episode,
    lang,
    autoNext,
    episodes: true,
    adult: false,
    title: nameOf(now.m),
    aspectRatio: '16:9',
    theaterLayout: false,
    rememberSettings: true,
  });
  now.mode = 'anipm';
  setPlayerMode('anipm');
  aniPlayer.on('loaded', () => { if (run === watchRun && now?.mode === 'anipm') $('screen').classList.remove('load'); });
  aniPlayer.on('ready', state => {
    if (run !== watchRun || now?.mode !== 'anipm') return;
    now.lastState = state;
    syncAniQueue(state);
    $('trouble')?.remove();
    remember();
  });
  aniPlayer.on('episodes', items => {
    if (run !== watchRun || now?.mode !== 'anipm') return;
    if (!now.aniEpisodes.length) now.aniEpisodes = normalizeAniEpisodes(Array.isArray(items) ? items : items?.episodes);
    renderAniQueue();
  });
  aniPlayer.on('timeupdate', state => {
    if (run !== watchRun || now?.mode !== 'anipm') return;
    now.lastState = state;
    if (Date.now() - (now.lastSaved || 0) > 5000) remember();
  });
  aniPlayer.on('episodechange', state => {
    if (run !== watchRun || now?.mode !== 'anipm') return;
    now.lastState = state;
    // A real episode change (auto-next, in-player controls) is what the address should show.
    now.addressOk = true;
    syncAniQueue(state);
    remember();
  });
  aniPlayer.on('languagechange', state => {
    if (run !== watchRun || now?.mode !== 'anipm') return;
    now.lastState = state;
    now.lang = adaptAniState(state).lang || now.lang;
    remember();
  });
  aniPlayer.on('ended', () => { if (run === watchRun && now?.mode === 'anipm') remember(); });
  aniPlayer.on('theaterchange', state => { if (run === watchRun) document.body.classList.toggle('watch--wide', !!state.theater); });
  aniPlayer.on('autonextchange', state => { if (run === watchRun && typeof state.autoNext === 'boolean') setAutoNext(state.autoNext, false); });
  aniPlayer.on('autoplayblocked', () => { if (run === watchRun) toast('Tap Play inside the player to start playback.'); });
  aniPlayer.on('error', error => { if (run === watchRun) showAniError(error?.message || 'AniPM could not start this episode.'); });
  renderAniQueue();
  try {
    await aniPlayer.ready();
    if (run !== watchRun) return;
    if (!now.aniEpisodes.length) {
      const playerEpisodes = await aniPlayer.getEpisodes().catch(() => []);
      now.aniEpisodes = normalizeAniEpisodes(playerEpisodes);
      renderAniQueue();
    }
    const state = await aniPlayer.getState().catch(() => ({}));
    now.lastState = state;
    syncAniQueue(state);
  } catch (error) {
    if (run === watchRun) showAniError(error?.message || 'AniPM player could not initialize.');
  }
}

function showAniError(message) {
  $('trouble')?.remove();
  const titleUrl = now?.m?.id ? `https://ani.pm/ani/${now.m.id}` : 'https://ani.pm/';
  $('screen')?.insertAdjacentHTML('beforeend', `<div id="trouble" role="alert">
    <p>${esc(message)}</p>
    <p class="meta">If this is running inside an app preview or restricted WebView, test the published HTTPS site in Chrome. The host must allow cross-origin iframes. This site cannot override a frame-blocking response sent by AniPM.</p>
    <div class="d-links"><button class="btn quiet" data-anipm-return>Retry AniPM</button><a class="btn quiet" href="${safeUrl(titleUrl)}" target="_blank" rel="noopener noreferrer">Open title on AniPM</a></div>
  </div>`);
}

function returnToAniPM() {
  if (!now?.m) return;
  const id = now.m.id;
  const ep = now.mode === 'anipm'
    ? (now.currentEpisode || now.aniEpisodes?.[now.index]?.number || 1)
    : (epNumber(now.playingTitle) || now.index + 1);
  openWatch(id, ep);
}

let ytPlayer = null, aniPlayer = null, now = null, watchRun = 0, ticker = 0; // now = { m, srcs, mode, index, ... }

function leaveWatch() {
  watchRun++;
  remember();
  clearInterval(ticker);
  try { aniPlayer?.destroy(); } catch { /* already gone */ }
  try { ytPlayer?.destroy(); } catch { /* already gone */ }
  aniPlayer = ytPlayer = now = null;
  detailPaused = false;
  document.body.classList.remove('lights', 'watch--wide');
  $('watch').innerHTML = '';
}

/* Opening the details panel pauses playback; closing it resumes, so the video you were
   watching does not silently stay paused behind the dialog. */
let detailPaused = false;
function pauseForDetail() {
  if (!now) return;
  detailPaused = false;
  try {
    if (now.mode === 'anipm' && aniPlayer?.pause) {
      aniPlayer.pause().catch(() => {});
      detailPaused = 'anipm';
    } else if (now.mode === 'youtube' && ytPlayer?.pauseVideo && ytPlayer.getPlayerState?.() === 1) {
      ytPlayer.pauseVideo();
      detailPaused = 'youtube';
    }
  } catch { /* the player is allowed to refuse; nothing to resume then */ }
}
function resumeAfterDetail() {
  if (!detailPaused) return;
  const mode = detailPaused;
  detailPaused = false;
  try {
    if (mode === 'anipm' && aniPlayer?.play) Promise.resolve(aniPlayer.play()).catch(() => {});
    else if (mode === 'youtube' && ytPlayer?.playVideo) ytPlayer.playVideo();
  } catch { /* stays paused */ }
}

async function openWatch(id, ep = 0) {
  leaveWatch();
  const run = watchRun, box = $('watch');
  box.innerHTML = '<div class="stage"><div class="screen load"></div></div><p class="meta">Loading anime information…</p>';
  try {
    const [{ Media: m }, seriesResult] = await Promise.all([
      gql(`query($id:Int){Media(id:$id,type:ANIME,isAdult:false){${CARD} description(asHtml:false) streamingEpisodes{title thumbnail url site}}}`, { id }),
      fetchAniPMSeries(id).then(data => ({ data })).catch(error => ({ error })),
    ]);
    if (run !== watchRun) return;
    known.set(m.id, m);
    document.title = `${nameOf(m)} · Tsugi`;
    const srcs = sources(m);
    const eps = (m.streamingEpisodes || []).filter(e => String(e.site || '').toLowerCase() === 'youtube').map(e => ({ ...e, n: epNumber(e.title) })).sort((a, b) => (a.n ?? 1e5) - (b.n ?? 1e5));
    const series = seriesResult.data;
    const aniEps = normalizeAniEpisodes(series?.episodeList || []);
    const requested = Number(ep) || past[id]?.episode || 1;
    const apiError = seriesResult.error?.message || '';
    now = {
      m, srcs, mode: 'anipm', aniEpisodes: aniEps, currentEpisode: requested,
      index: Math.max(0, aniEps.findIndex(e => e.number === requested)),
      asked: requested, addressOk: true,
    };
    box.innerHTML = `
      <div class="stage"><div class="glow" id="glow" aria-hidden="true"></div><div class="screen load" id="screen"></div>
        <aside class="queue"><div class="queue-head"><h3>Episodes <span id="queue-count"></span></h3><input id="ep-find" type="search" placeholder="Find episode" aria-label="Find an episode by number or title"><button class="tool" data-tiles aria-pressed="false">Grid</button></div><div id="queue"><p class="meta">Loading AniPM episodes…</p></div></aside></div>
      <div class="deck"><button class="btn quiet" data-move="-1">Previous</button><button class="btn quiet" data-move="1">Next</button><button class="btn quiet" data-anipm-return hidden>Back to AniPM</button><button class="btn quiet" data-wide aria-pressed="false">Theater</button><button class="btn quiet" data-lights aria-pressed="false">Lights off</button>
        <select id="speed" aria-label="Playback speed">${[.5, .75, 1, 1.25, 1.5, 2].map(n => `<option value="${n}"${n === 1 ? ' selected' : ''}>${n}× speed</option>`).join('')}</select>
        <label class="check"><input type="checkbox" id="autonext" ${autoNext ? 'checked' : ''}> Autoplay next</label>
        <select id="anipm-lang" aria-label="Audio and subtitle version"><option value="sub">Sub</option><option value="dub">Dub</option></select></div>
      <div class="player-note" id="player-note">Playback is provided by AniPM’s embedded player. Episode availability depends on AniPM’s catalogue and sources.</div>
      <div class="about"><img src="${safeUrl(m.coverImage.large)}" width="220" height="330" alt=""><div>
        <h2>${esc(nameOf(m))}</h2><p class="meta">${esc(metaLine(m))}</p>
        <p id="playing" class="playing" hidden></p>
        <div class="track" data-for="${m.id}">${trackControls(m.id)}</div>
        <p class="desc">${esc(plainText(m.description))}</p><p class="more-info"><a href="#/anime/${m.id}">Cast, trailer and related anime</a></p></div></div>
      ${(srcs.length || eps.length) ? `<section class="out youtube-only" aria-label="Official YouTube content"><h3>Watch for Free on YouTube</h3><p class="meta">Only official YouTube links are listed here. The main episode player above uses AniPM; these open the official channel’s own player.</p>
        ${srcs.length ? `<div class="services">${srcs.map(source => source.embedCapable
          ? `<div class="youtube-source"><button class="btn quiet" data-source="${esc(source.key)}">Play ${esc(source.name)} here</button><a class="meta" href="${safeUrl(source.url)}" target="_blank" rel="noopener noreferrer">Open on YouTube</a></div>`
          : `<a class="btn quiet" href="${safeUrl(source.url)}" target="_blank" rel="noopener noreferrer">Open ${esc(source.name)} on YouTube</a>`).join('')}</div>` : ''}
        ${eps.length ? `<h4>Official YouTube episodes</h4><div class="eps">${eps.map(e => `<a href="${safeUrl(https(e.url))}" target="_blank" rel="noopener noreferrer"><span class="shot"><img src="${safeUrl(https(e.thumbnail))}" width="320" height="180" alt="" loading="lazy"></span>${esc(e.title)}</a>`).join('')}</div>` : ''}
      </section>` : ''}`;
    // The language select shows one value for the whole session: the same helper the
    // player uses (core.js: langForEpisode) decides it.
    const first = resolveEpisode(aniEps, requested);
    const firstEp = aniEps.find(e => e.number === first.episode);
    const lang = langForEpisode(firstEp, past[id]?.lang);
    $('anipm-lang').value = lang;
    $('anipm-lang').querySelector('option[value="dub"]').disabled = !!firstEp && !firstEp.available.dub;
    $('anipm-lang').querySelector('option[value="sub"]').disabled = !!firstEp && !firstEp.available.sub;
    if (apiError) $('player-note').textContent = `AniPM episode catalogue could not be reached: ${apiError} The player may still return its own episode list. If playback is unavailable, try an official YouTube channel below.`;
    initAniPM(id, requested, run, series || { episodeList: [], apiError }).catch(error => { if (run === watchRun) showAniError(error.message); });
  } catch (err) {
    if (run === watchRun) box.innerHTML = `<div class="msg"><p>${esc(err.message)}</p><button class="btn" data-retry="watch">Try again</button></div>`;
  }
}

/* Playback rate is applied through one helper: the SDK may return a promise, a value or
   throw, and none of that should ever surface as an uncaught error. */
function setRate(target, value) {
  const rate = Number(value);
  if (!target || !rate || !target.setPlaybackRate) return;
  try { Promise.resolve(target.setPlaybackRate(rate)).catch(() => {}); } catch { /* ignored */ }
}

async function startPlayer(src, ep = 0) {
  if (!src) return toast('No official YouTube source is available for this anime.');
  if (!src.embedCapable) {
    window.open(src.url, '_blank', 'noopener,noreferrer');
    return;
  }
  remember();
  try { aniPlayer?.destroy(); } catch { /* already gone */ }
  aniPlayer = null;
  detailPaused = false;
  clearInterval(ticker);
  try { ytPlayer?.destroy(); } catch { /* already gone */ }
  ytPlayer = null;
  const run = watchRun, old = past[now.m.id], resume = old?.src === src.key ? old : null;
  Object.assign(now, { mode: 'youtube', src, ids: [], index: ep ? ep - 1 : resume?.index || 0, asked: ep, live: false, hold: false, nearEnd: false, seek: 0, addressOk: true });
  const mine = now;
  setPlayerMode('youtube');
  $('trouble')?.remove();
  $('watch').querySelector('.stage').classList.toggle('solo', !src.listId);
  $('playing').hidden = true;
  $('queue-count').textContent = '';
  $('queue').innerHTML = '<p class="meta">Loading episodes…</p>';
  $('ep-find').value = '';
  $('screen').innerHTML = '<div id="yt"></div>';
  try { await loadYT(); } catch (err) { if (run === watchRun && now?.src === src) trouble(err.message); return; }
  if (run !== watchRun || now?.src !== src) return; // left, or changed channel, while loading
  const start = resume && resume.index === now.index && resume.time < resume.dur * .95 ? Math.floor(resume.time) : 0;
  const vars = { rel: 0, playsinline: 1, start, ...(src.listId ? { listType: 'playlist', list: src.listId, index: now.index } : {}) };
  const p = ytPlayer = new YT.Player('yt', {
    width: '100%', height: '100%', playerVars: vars, ...(src.listId ? {} : { videoId: src.video }),
    events: {
      onReady: () => {
        if (p !== ytPlayer) return;
        setRate(p, $('speed').value);
        readQueue();
        clearInterval(ticker);
        ticker = setInterval(tick, 1000);
      },
      onStateChange: e => {
        if (p !== ytPlayer) return;
        const i = p.getPlaylistIndex?.();
        if (!autoNext && mine.nearEnd && i === mine.index + 1) { mine.hold = true; mine.nearEnd = false; }
        if (e.data === 1) {
          mine.live = true;
          $('trouble')?.remove();
          setRate(p, $('speed').value);
          if (mine.hold) { mine.hold = false; p.pauseVideo(); }
          if (mine.seek) { p.seekTo(mine.seek, true); mine.seek = 0; }
        }
        readQueue();
        if (e.data === 2 || e.data === 0) remember();
      },
      // 100, 101 and 150: removed, or not allowed here (country, age or members only).
      onError: () => { if (p === ytPlayer) trouble(now.ids.length > 1 && now.live
        ? 'This episode can’t play here. It may be members-only, age-restricted or blocked in your country.'
        : 'This channel can’t play here. It may not cover your country, or the video may be age-restricted.'); },
    },
  });
}

function trouble(text) {
  $('trouble')?.remove();
  const others = now.srcs.filter(s => s !== now.src && s.embedCapable);
  $('screen').insertAdjacentHTML('beforeend', `<div id="trouble" role="alert"><p>${esc(text)}</p><div class="d-links">
    ${others.map(s => `<button class="btn" data-source="${esc(s.key)}">Try ${esc(s.name)}</button>`).join('')}
    ${now.ids.length > now.index + 1 ? '<button class="btn quiet" data-move="1">Next episode</button>' : ''}
    <button class="btn quiet" data-anipm-return>Back to AniPM</button>
    <a class="btn quiet" href="${esc(now.src.url)}" target="_blank" rel="noopener">Open on YouTube</a></div></div>`);
  if (!now.ids.length) $('watch').querySelector('.stage').classList.add('solo');
}

const names = new Map(); // video id -> title
const loadVideoTitle = async target => {
  const id = target.dataset.vid;
  try {
    if (!names.has(id)) {
      const res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
      names.set(id, (await res.json()).title);
    }
    const label = target.querySelector('b');
    if (label) label.textContent = names.get(id);
    findEpisode();
  } catch { /* keeps its number */ }
};
const titlesFor = 'IntersectionObserver' in window
  ? new IntersectionObserver(entries => entries.filter(e => e.isIntersecting).forEach(({ target }) => {
    titlesFor.unobserve(target);
    loadVideoTitle(target);
  }))
  : { observe() {}, unobserve() {} };

function readQueue() {
  if (now?.mode !== 'youtube') return;
  const ids = ytPlayer?.getPlaylist?.() || [];
  if (ids.length && ids.join() !== now.ids.join()) {
    now.ids = ids;
    $('queue-count').textContent = `(${ids.length})`;
    $('queue').innerHTML = ids.map((v, i) => `<button class="ep${i < 10 && !calm.matches ? ' deal" style="--i:' + i : ''}" data-ep="${i}" data-vid="${esc(v)}" data-n="${i + 1}"><span class="shot"><img src="https://i.ytimg.com/vi/${esc(v)}/mqdefault.jpg" width="320" height="180" alt="" loading="lazy"><em aria-hidden="true"><i></i><i></i><i></i></em></span><span><b>${esc(names.get(v) || `Video ${i + 1}`)}</b><small></small></span><i class="bar-ep"></i></button>`).join('');
    $('queue').querySelectorAll('.ep').forEach(el => titlesFor.observe(el));
    now.marked = -1;
    if (now.asked > ids.length) toast(`This playlist has ${ids.length} videos, so there is no number ${now.asked}.`);
    now.asked = 0;
  }
  const i = ytPlayer?.getPlaylistIndex?.();
  if (ids.length && i >= 0) now.index = i;
  if (ids.length) address();
  markQueue();
}
/* Keeps the address on the current episode, so it can be shared or reloaded, without
   adding history steps. While an episode was substituted (`addressOk === false`) the
   address is left exactly as the visitor asked for it. */
function address() {
  if (!now || now.addressOk === false) return;
  const episode = now.mode === 'anipm' ? (now.currentEpisode || now.aniEpisodes?.[now.index]?.number || now.index + 1) : now.index + 1;
  const hash = `#/watch/${now.m.id}/${episode}`;
  // Pausing for the details panel also lands here, when the address already belongs to the panel.
  if (location.hash === hash || !location.hash.startsWith(`#/watch/${now.m.id}`)) return;
  history.replaceState(null, '', hash);
  rendered = lastView = hash;
}
function markQueue() {
  if (!now) return;
  const box = $('queue');
  if (now.mode === 'anipm') {
    box.querySelectorAll('.ep').forEach((el, i) => {
      if (i === now.index) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
      const ep = now.aniEpisodes[i];
      const seen = (past[now.m.id]?.seen || []).includes(ep?.number);
      el.classList.toggle('seen', seen);
      const small = el.querySelector('small');
      if (small) small.textContent = `${small.dataset.base || ''}${i === now.index ? ' · Now playing' : seen ? ' · Watched' : ''}`;
    });
    const active = box.querySelector(`[data-ep="${now.index}"]`);
    if (active && now.marked !== now.index) {
      now.marked = now.index;
      box.scrollTo({ top: active.offsetTop - box.offsetTop - 60, behavior: calm.matches ? 'auto' : 'smooth' });
    }
    const glow = $('glow');
    if (glow) glow.style.backgroundImage = '';
    return;
  }
  const seen = past[now.m.id]?.seen || [];
  box.querySelectorAll('.ep').forEach((el, i) => {
    if (i === now.index) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
    const part = past[now.m.id]?.eps[el.dataset.vid];
    el.classList.toggle('seen', seen.includes(el.dataset.vid));
    const bar = el.querySelector('.bar-ep');
    if (bar) bar.style.width = part ? `${Math.min(120, part[0] / part[1] * 120)}px` : '0';
    const small = el.querySelector('small');
    if (small) small.textContent = i === now.index ? 'Now playing' : seen.includes(el.dataset.vid) ? 'Watched' : '';
  });
  const el = box.children[now.index];
  if (now.marked !== now.index && el?.dataset.vid) {
    now.marked = now.index;
    box.scrollTo({ top: el.offsetTop - box.offsetTop - 60, behavior: calm.matches ? 'auto' : 'smooth' });
  }
  const vid = now.ids[now.index] || now.src.video;
  const glow = $('glow');
  if (glow) glow.style.backgroundImage = vid ? `url(https://i.ytimg.com/vi/${encodeURIComponent(vid)}/mqdefault.jpg)` : '';
  const t = ytPlayer?.getVideoData?.().title;
  $('playing').hidden = !t;
  $('playing').textContent = t || '';
}

function remember() {
  if (!now) return;
  if (now.mode === 'anipm' && aniPlayer) {
    const state = adaptAniState(now.lastState || aniPlayer.state || {});
    const episode = state.episode || now.currentEpisode || now.aniEpisodes?.[now.index]?.number;
    const duration = state.duration, time = state.time;
    if (!episode) return;
    const old = past[now.m.id] || {};
    const seen = Array.isArray(old.seen) ? old.seen.slice() : [];
    if (duration > 0 && time >= duration * .88 && !seen.includes(episode)) seen.push(episode);
    // historyEntry clears a "removed from Continue watching" flag: resuming brings it back.
    past[now.m.id] = historyEntry(old, {
      id: now.m.id, title: nameOf(now.m), cover: now.m.coverImage?.large || '',
      provider: 'anipm', episode, lang: state.lang || now.lang || 'sub',
      time, dur: duration, at: Date.now(), seen,
      eps: { ...(old.eps || {}), [episode]: [Math.round(time), Math.round(duration)] },
    });
    if (duration > 0 && time >= duration * .88 && episode > (list.get(now.m.id)?.progress || 0)) {
      if (!list.has(now.m.id)) addToList(now.m.id, 'watching');
      update(now.m.id, { progress: episode });
    }
    now.lastSaved = Date.now();
    savePast();
    return;
  }
  if (now.mode !== 'youtube' || !now.live || !ytPlayer?.getCurrentTime) return;
  const d = ytPlayer.getVideoData?.() || {}, dur = ytPlayer.getDuration() || 0, time = ytPlayer.getCurrentTime() || 0;
  if (!d.video_id || !dur) return;
  const old = past[now.m.id];
  now.playingTitle = d.title || '';
  past[now.m.id] = historyEntry(old, {
    id: now.m.id, title: nameOf(now.m), src: now.src.key, index: now.index, vid: d.video_id,
    name: d.title || '', time, dur, at: Date.now(),
    seen: old?.seen || [], eps: { ...old?.eps, [d.video_id]: [Math.round(time), Math.round(dur)] },
  });
  if (time > dur * .88 && !past[now.m.id].seen.includes(d.video_id)) {
    past[now.m.id].seen.push(d.video_id);
    markQueue();
    const film = now.m.episodes === 1, ep = film ? 1 : epNumber(d.title);
    if (ep && !(now.m.episodes && ep > now.m.episodes) && ep > (list.get(now.m.id)?.progress || 0)) {
      if (!list.has(now.m.id)) addToList(now.m.id, 'watching');
      toast(film ? 'Marked as watched' : `Episode ${ep} marked as watched`);
      update(now.m.id, { progress: ep });
    }
  }
  savePast();
}
let ticks = 0;
function tick() {
  if (!now || document.hidden) return;
  if (now.mode === 'anipm') {
    if (++ticks % 5 === 0) remember();
    return;
  }
  if (ytPlayer?.getPlayerState?.() === 1) {
    const dur = ytPlayer.getDuration(), time = ytPlayer.getCurrentTime();
    now.nearEnd = dur > 0 && time > dur - 4;
    if (++ticks % 5 === 0) remember();
  }
}

function playAt(i) {
  if (!now) return;
  $('trouble')?.remove();
  if (now.mode === 'anipm') {
    if (i < 0) return toast('This is the first episode.');
    if (i >= (now.aniEpisodes || []).length) return toast('This is the last episode AniPM lists for this title.');
    const ep = now.aniEpisodes[i];
    if (!ep || (!ep.available.sub && !ep.available.dub)) return toast('This episode is not available in AniPM.');
    remember();
    const lang = langForEpisode(ep, $('anipm-lang')?.value);
    now.addressOk = true;
    // The viewer picked an episode themselves, so the old substitution notice is spent
    // and the address may follow again.
    if (now.notice) { now.notice = ''; paintNote(now.mode); }
    now.index = i;
    now.currentEpisode = ep.number;
    now.lang = lang;
    const language = $('anipm-lang');
    if (language) {
      language.querySelector('option[value="sub"]').disabled = !ep.available.sub;
      language.querySelector('option[value="dub"]').disabled = !ep.available.dub;
      language.value = lang;
    }
    aniPlayer?.loadEpisode(ep.number, { lang }).then(syncAniQueue).catch(error => showAniError(error?.message || 'Could not load this episode.'));
    markQueue();
    address();
    return;
  }
  if (!ytPlayer?.playVideoAt) return;
  if (i < 0) return toast('This is the first video in the playlist.');
  if (i >= now.ids.length) return toast('This is the last video in the playlist.');
  remember();
  now.addressOk = true;
  now.index = i;
  now.nearEnd = now.hold = false;
  const part = past[now.m.id]?.eps[now.ids[i]];
  now.seek = part && part[0] < part[1] * .95 ? part[0] : 0;
  ytPlayer.playVideoAt(i);
  markQueue();
}
/* Matches the number YouTube's title gives, the position in the list, or words in the title. */
function findEpisode() {
  const input = $('ep-find');
  if (!input) return;
  const q = input.value.trim().toLowerCase();
  document.querySelectorAll('.ep').forEach((el, i) => {
    const t = el.querySelector('b')?.textContent || '';
    const n = Number(el.dataset.n) || epNumber(t) || i + 1;
    el.hidden = !!q && !(/^\d+$/.test(q) ? n === +q : t.toLowerCase().includes(q));
  });
  const none = q && !document.querySelector('.ep:not([hidden])');
  $('queue').classList.toggle('none', !!none);
}
function setAutoNext(on, notifyPlayer = true) {
  autoNext = on;
  store.set(KEYS.autonext, on ? 'on' : 'off');
  if (notifyPlayer && aniPlayer?.setAutoNext) {
    try { Promise.resolve(aniPlayer.setAutoNext(on)).catch(() => {}); } catch { /* ignored */ }
  }
}
function wide() {
  if (aniPlayer && now?.mode === 'anipm') {
    const on = !document.body.classList.contains('watch--wide');
    try {
      Promise.resolve(aniPlayer.setTheater(on)).catch(error => toast(error?.message || 'Theater mode is unavailable.'));
    } catch (error) { toast(error?.message || 'Theater mode is unavailable.'); }
    document.querySelector('[data-wide]')?.setAttribute('aria-pressed', on);
    return;
  }
  const on = $('watch').querySelector('.stage')?.classList.toggle('theater') || false;
  document.querySelector('[data-wide]')?.setAttribute('aria-pressed', on);
}
function clearHistory() {
  const old = past;
  const show = () => { savePast(true); renderContinue(); if (view === 'history') renderHistory(); };
  past = {}; show();
  toast('Watch history cleared', () => { past = old; show(); });
}
function dropHistory(id) {
  const e = past[id];
  if (!e) return;
  const row = document.querySelector(`.past [data-drop="${id}"]`)?.closest('.past');
  if (row?.classList.contains('leaving')) return;
  const finish = () => {
    delete past[id];
    savePast(true);
    renderHistory();
    toast(`Removed ${e.title}`, () => { past[id] = e; savePast(true); if (view === 'history') renderHistory(); });
  };
  if (!row) return finish();
  row.classList.add('leaving');
  setTimeout(finish, calm.matches ? 0 : 200);
}
function renderHistory() {
  const items = historyItems(past);
  $('clear-history').hidden = !items.length;
  $('history-list').innerHTML = items.map(e => {
    const isAni = e.provider === 'anipm', episode = isAni ? (e.episode || 1) : (epNumber(e.name) || e.index + 1);
    const image = isAni ? safeUrl(e.cover) : `https://i.ytimg.com/vi/${esc(e.vid)}/mqdefault.jpg`;
    const watched = (e.seen || []).includes(isAni ? episode : e.vid);
    const when = e.at ? new Date(e.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Unknown date';
    return `<article class="past"><a href="#/watch/${e.id}/${episode}"><span class="shot"><img src="${image}" width="320" height="180" alt="" loading="lazy"><i style="width:${Math.min(100, e.dur ? e.time / e.dur * 100 : 0)}%"></i></span></a>
      <div><a class="name" href="#/watch/${e.id}/${episode}">${esc(e.title)}</a><p class="meta">Episode ${episode}, ${watched ? 'finished' : `stopped at ${mmss(e.time || 0)} of ${mmss(e.dur || 0)}`}</p>
      <p class="meta">${when}${e.seen?.length ? `, ${e.seen.length} watched in total` : ''}</p></div>
      <button class="icon" data-drop="${e.id}" aria-label="Remove ${esc(e.title)} from history">×</button></article>`;
  }).join('') || emptyState({
    glyph: '▶',
    title: 'Nothing here yet',
    text: 'Episodes you play on this site are listed here, so you can pick them up again later.',
    actions: [{ label: 'Watch for free on YouTube', href: '#/browse?tab=free' }, { label: 'Browse anime', href: '#/browse' }],
  });
}

function lights() {
  const off = document.body.classList.toggle('lights'), b = document.querySelector('[data-lights]');
  if (b) { b.textContent = off ? 'Lights on' : 'Lights off'; b.setAttribute('aria-pressed', off); }
}

/* Subtitle/audio switch. One handler, one state value (`now.lang`), shared with the
   queue and with history. */
document.addEventListener('change', ev => {
  if (ev.target.id !== 'anipm-lang' || !aniPlayer || now?.mode !== 'anipm') return;
  const lang = ev.target.value;
  try {
    Promise.resolve(aniPlayer.setLanguage(lang))
      .then(state => {
        if (now?.mode !== 'anipm') return;
        now.lang = adaptAniState(state).lang || lang;
        remember();
      })
      .catch(error => toast(error?.message || 'That version is unavailable for this episode.'));
  } catch (error) {
    toast(error?.message || 'That version is unavailable for this episode.');
  }
});
