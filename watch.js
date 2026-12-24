'use strict';
/* ---------- Watching: AniPM primary player + separate official YouTube section ---------- */

const HISTORY = 'tsugi-watch-v1';
const https = u => String(u || '').replace(/^http:/, 'https:');

function sources(m) {
  // Keep every official YouTube streaming link, including channel links.
  // Only direct videos/playlists can be embedded; channel links remain ordinary links.
  return (m.externalLinks || [])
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
        name: [l.notes || 'Official YouTube', l.language].filter(Boolean).join(', ')
      };
    });
}
const services = m => (m.externalLinks || []).filter(l => l.type === 'STREAMING' && !l.isDisabled && !sources({ externalLinks: [l] }).length);
const epNumber = t => { const n = (t || '').match(/(?:episode|\bep\.?|#|第)\s*0*(\d{1,4})/i); return n ? +n[1] : null; };

let past = readPast(), autoNext = true;
try { autoNext = localStorage.getItem('tsugi-autonext') !== 'off'; } catch { /* on by default */ }
function readPast() {
  try {
    const o = JSON.parse(localStorage.getItem(HISTORY) || '{}'), out = {};
    for (const e of Object.values(o)) if (Number.isInteger(e?.id) && typeof e.title === 'string') out[e.id] = { ...e, seen: Array.isArray(e.seen) ? e.seen : [], eps: e.eps && typeof e.eps === 'object' ? e.eps : {} };
    return out;
  } catch { return {}; }
}
function savePast() { try { localStorage.setItem(HISTORY, JSON.stringify(past)); } catch { /* history just is not kept */ } }

function renderContinue() {
  const items = Object.values(past).filter(e => (e.vid || e.provider === 'anipm') && !e.hide).sort((a, b) => b.at - a.at).slice(0, 12);
  $('cont').hidden = !items.length;
  $('cont-row').innerHTML = items.map(e => {
    const episode = e.provider === 'anipm' ? e.episode : (epNumber(e.name) || e.index + 1);
    const image = e.provider === 'anipm' ? safeUrl(e.cover) : `https://i.ytimg.com/vi/${esc(e.vid)}/mqdefault.jpg`;
    return `<article class="resume"><a href="#/watch/${e.id}/${episode}"><span class="shot"><img src="${image}" alt="" loading="lazy"><i style="width:${Math.min(100, e.dur ? e.time / e.dur * 100 : 0)}%"></i></span>
      <b>${esc(e.title)}</b><small>Episode ${episode}</small></a>
      <button class="icon" data-forget="${e.id}" aria-label="Remove ${esc(e.title)} from continue watching">×</button></article>`;
  }).join('');
}

/* YouTube's player script is only loaded if the AniPM player is unavailable and an official YouTube source exists. */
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
      try { previousReady?.(); } catch { /* do not let another callback block this player */ }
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
      document.head.append(script);
    }
    const timer = setTimeout(() => reject(new Error('AniPM player SDK timed out. Check your connection and retry.')), 15000);
    script.addEventListener('load', () => { clearTimeout(timer); window.AniPM?.Player ? resolve(window.AniPM) : reject(new Error('AniPM SDK loaded but its Player interface was not found.')); }, { once: true });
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
        ...(controller ? { signal: controller.signal } : {})
      }), timeout]);
    } catch (error) {
      throw new Error(error.name === 'AbortError' || error.message === 'AniPM request timeout' ? 'AniPM episode catalogue timed out. Please retry.' : 'Could not reach the AniPM episode catalogue. Check your connection.');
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

function normalizeAniEpisodes(items) {
  if (!Array.isArray(items)) return [];
  return items.map(e => ({
    number: Number(e.number),
    title: String(e.title || `Episode ${e.number}`),
    runtimeSeconds: Number(e.runtimeSeconds) || 0,
    available: {
      sub: !!e.available?.sub,
      dub: !!e.available?.dub,
      subHard: !!e.available?.subHard,
      dubHard: !!e.available?.dubHard,
    }
  })).filter(e => Number.isInteger(e.number) && e.number > 0)
    .sort((a, b) => a.number - b.number);
}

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
    return `<button class="ep anipm-ep${available ? '' : ' unavailable'}" data-ep="${i}" data-n="${ep.number}" ${available ? '' : 'disabled'} aria-label="Episode ${ep.number}${versions ? ', ' + versions : ', unavailable'}">
      <span class="ep-number">${ep.number}</span><span class="ep-copy"><b>${esc(ep.title)}</b><small data-base="${esc(`${versions || 'Unavailable'}${ep.runtimeSeconds ? ` · ${Math.round(ep.runtimeSeconds / 60)} min` : ''}`)}">${versions || 'Unavailable'}${ep.runtimeSeconds ? ` · ${Math.round(ep.runtimeSeconds / 60)} min` : ''}</small></span><i class="bar-ep"></i></button>`;
  }).join('');
  markQueue();
  findEpisode();
}

function syncAniQueue(state = {}) {
  if (!now || now.mode !== 'anipm') return;
  const n = Number(state.episode) || now.currentEpisode || now.aniEpisodes?.[now.index]?.number;
  const index = (now.aniEpisodes || []).findIndex(e => e.number === n);
  if (index >= 0) now.index = index;
  now.currentEpisode = n || now.currentEpisode;
  const box = $('queue');
  box.querySelectorAll('.ep').forEach((el, i) => {
    if (i === now.index) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
    el.querySelector('small').textContent = `${el.querySelector('small').dataset.base || ''}${i === now.index ? ' · Now playing' : ''}`;
  });
  $('playing').hidden = !n;
  $('playing').textContent = n ? `${nameOf(now.m)} · Episode ${n}` : '';
  const current = now.aniEpisodes?.[now.index];
  const langSelect = $('anipm-lang');
  if (current && langSelect) {
    langSelect.querySelector('option[value="sub"]').disabled = !current.available.sub;
    langSelect.querySelector('option[value="dub"]').disabled = !current.available.dub;
    if (!current.available[langSelect.value]) langSelect.value = current.available.sub ? 'sub' : 'dub';
  }
  address();
}

async function initAniPM(id, requestedEpisode, run, seriesData) {
  const api = await loadAniPM();
  if (run !== watchRun) return;
  const old = past[id];
  const series = seriesData || await fetchAniPMSeries(id).catch(error => ({ episodeList: [], apiError: error.message }));
  if (run !== watchRun) return;
  now.series = series;
  now.aniEpisodes = normalizeAniEpisodes(series.episodeList);
  const initial = requestedEpisode || old?.episode || 1;
  const wanted = now.aniEpisodes.find(e => e.number === initial) || now.aniEpisodes.find(e => e.available.sub || e.available.dub);
  const episode = wanted?.number || initial;
  const lang = wanted?.available.sub ? 'sub' : wanted?.available.dub ? 'dub' : 'sub';
  now.lang = lang;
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
  aniPlayer.on('loaded', () => { if (run === watchRun && now?.mode === 'anipm') $('screen').classList.remove('load'); });
  aniPlayer.on('ready', state => { if (run === watchRun && now?.mode === 'anipm') { now.lastState = state; syncAniQueue(state); $('trouble')?.remove(); remember(); } });
  aniPlayer.on('episodes', items => {
    if (run !== watchRun || now?.mode !== 'anipm') return;
    if (!now.aniEpisodes.length) now.aniEpisodes = normalizeAniEpisodes(Array.isArray(items) ? items : items?.episodes);
    renderAniQueue();
  });
  aniPlayer.on('timeupdate', state => { if (run === watchRun && now?.mode === 'anipm') { now.lastState = state; if (Date.now() - (now.lastSaved || 0) > 5000) remember(); } });
  aniPlayer.on('episodechange', state => { if (run === watchRun && now?.mode === 'anipm') { now.lastState = state; syncAniQueue(state); remember(); } });
  aniPlayer.on('languagechange', state => { if (run === watchRun && now?.mode === 'anipm') { now.lastState = state; now.lang = state.lang || now.lang; remember(); } });
  aniPlayer.on('ended', () => { if (run === watchRun && now?.mode === 'anipm') remember(); });
  aniPlayer.on('theaterchange', state => { if (run === watchRun) { document.body.classList.toggle('watch--wide', !!state.theater); } });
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
  const id = now.m.id, ep = now.mode === 'anipm' ? (now.currentEpisode || now.aniEpisodes?.[now.index]?.number || 1) : (now.index + 1);
  openWatch(id, ep);
}

let ytPlayer = null, aniPlayer = null, now = null, watchRun = 0, ticker = 0; // now = { m, src, ids, index }

function leaveWatch() {
  watchRun++;
  remember();
  clearInterval(ticker);
  try { aniPlayer?.destroy(); } catch { /* already gone */ }
  try { ytPlayer?.destroy(); } catch { /* already gone */ }
  aniPlayer = ytPlayer = now = null;
  document.body.classList.remove('lights', 'watch--wide');
  $('watch').innerHTML = '';
}

async function openWatch(id, ep = 0) {
  leaveWatch();
  const run = watchRun, box = $('watch');
  box.innerHTML = '<div class="stage"><div class="screen load"></div></div><p class="meta">Loading anime information…</p>';
  try {
    const [{ Media: m }, seriesResult] = await Promise.all([
      gql(`query($id:Int){Media(id:$id,type:ANIME,isAdult:false){${CARD} description(asHtml:false) streamingEpisodes{title thumbnail url site}}}`, { id }),
      fetchAniPMSeries(id).then(data => ({ data })).catch(error => ({ error }))
    ]);
    if (run !== watchRun) return;
    known.set(m.id, m);
    document.title = `${nameOf(m)} · Tsugi`;
    const srcs = sources(m), also = services(m);
    const eps = (m.streamingEpisodes || []).filter(e => String(e.site || '').toLowerCase() === 'youtube').map(e => ({ ...e, n: epNumber(e.title) })).sort((a, b) => (a.n ?? 1e5) - (b.n ?? 1e5));
    const series = seriesResult.data;
    const aniEps = normalizeAniEpisodes(series?.episodeList || []);
    const requested = ep || past[id]?.episode || 1;
    const apiError = seriesResult.error?.message || '';
    now = { m, srcs, mode: 'anipm', aniEpisodes: aniEps, currentEpisode: requested, index: Math.max(0, aniEps.findIndex(e => e.number === requested)), asked: requested };
    box.innerHTML = `
      <div class="stage"><div class="glow" id="glow" aria-hidden="true"></div><div class="screen load" id="screen"></div>
        <aside class="queue"><div class="queue-head"><h3>Episodes <span id="queue-count"></span></h3><input id="ep-find" type="search" placeholder="Find episode" aria-label="Find an episode by number or title"><button class="tool" data-tiles aria-pressed="false">Grid</button></div><div id="queue"><p class="meta">Loading AniPM episodes…</p></div></aside></div>
      <div class="deck"><button class="btn quiet" data-move="-1">Previous</button><button class="btn quiet" data-move="1">Next</button><button class="btn quiet" data-wide aria-pressed="false">Theater</button><button class="btn quiet" data-lights aria-pressed="false">Lights off</button>
        <select id="speed" aria-label="Playback speed">${[.5, .75, 1, 1.25, 1.5, 2].map(n => `<option value="${n}"${n === 1 ? ' selected' : ''}>${n}× speed</option>`).join('')}</select>
        <label class="check"><input type="checkbox" id="autonext" ${autoNext ? 'checked' : ''}> Autoplay next</label>
        <select id="anipm-lang" aria-label="Audio and subtitle version"><option value="sub">Sub</option><option value="dub">Dub</option></select></div>
      <div class="player-note" id="player-note">Playback is provided by AniPM’s embedded player. Episode availability depends on AniPM’s catalogue and sources.</div>
      <div class="about"><img src="${safeUrl(m.coverImage.large)}" alt=""><div>
        <h2>${esc(nameOf(m))}</h2><p class="meta">${esc(metaLine(m))}</p>
        <p id="playing" class="playing" hidden></p>
        <div class="track" data-for="${m.id}">${trackControls(m.id)}</div>
        <p class="desc">${esc(plainText(m.description))}</p><p class="more-info"><a href="#/anime/${m.id}">Cast, trailer and related anime</a></p></div></div>
      ${(srcs.length || eps.length) ? `<section class="out youtube-only" aria-label="Official YouTube content"><h3>Watch for Free on YouTube</h3><p class="meta">Only official YouTube links are listed here. The main episode player above uses AniPM.</p>
        ${srcs.length ? `<div class="services">${srcs.map(source => source.embedCapable
          ? `<div class="youtube-source"><button class="btn quiet" data-source="${esc(source.key)}">Play ${esc(source.name)} here</button><a class="meta" href="${safeUrl(source.url)}" target="_blank" rel="noopener noreferrer">Open on YouTube</a></div>`
          : `<a class="btn quiet" href="${safeUrl(source.url)}" target="_blank" rel="noopener noreferrer">Open ${esc(source.name)} on YouTube</a>`).join('')}</div>` : ''}
        ${eps.length ? `<h4>Official YouTube episodes</h4><div class="eps">${eps.map(e => `<a href="${safeUrl(https(e.url))}" target="_blank" rel="noopener noreferrer"><span class="shot"><img src="${safeUrl(https(e.thumbnail))}" alt="" loading="lazy"></span>${esc(e.title)}</a>`).join('')}</div>` : ''}
      </section>` : ''}`;
    const savedLang = past[id]?.lang;
    const firstEp = aniEps.find(e => e.number === requested) || aniEps.find(e => e.available.sub || e.available.dub);
    const lang = (savedLang === 'dub' && firstEp?.available.dub) || (!firstEp?.available.sub && firstEp?.available.dub) ? 'dub' : 'sub';
    $('anipm-lang').value = lang;
    $('anipm-lang').querySelector('option[value="dub"]').disabled = !!firstEp && !firstEp.available.dub;
    $('anipm-lang').querySelector('option[value="sub"]').disabled = !!firstEp && !firstEp.available.sub;
    if (apiError) $('player-note').textContent = `AniPM episode catalogue could not be reached: ${apiError} The player may still return its own episode list. If playback is unavailable, try an official YouTube channel below.`;
    initAniPM(id, requested, run, series || { episodeList: [], apiError }).catch(error => { if (run === watchRun) showAniError(error.message); });
  } catch (err) {
    if (run === watchRun) box.innerHTML = `<div class="msg"><p>${esc(err.message)}</p><button class="btn" data-retry="watch">Try again</button></div>`;
  }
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
  clearInterval(ticker);
  try { ytPlayer?.destroy(); } catch { /* already gone */ }
  ytPlayer = null;
  const run = watchRun, old = past[now.m.id], resume = old?.src === src.key ? old : null;
  Object.assign(now, { mode: 'youtube', src, ids: [], index: ep ? ep - 1 : resume?.index || 0, asked: ep, live: false, hold: false, nearEnd: false, seek: 0 });
  const mine = now;
  document.querySelectorAll('[data-youtube-fallback]').forEach(button => { button.hidden = true; });
  document.querySelectorAll('.deck [data-anipm-return]').forEach(button => { button.hidden = false; });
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
      onReady: () => { if (p === ytPlayer) { readQueue(); ticker = setInterval(tick, 1000); } },
      onStateChange: e => {
        if (p !== ytPlayer) return;
        const i = p.getPlaylistIndex?.();
        if (!autoNext && mine.nearEnd && i === mine.index + 1) { mine.hold = true; mine.nearEnd = false; }
        if (e.data === 1) {
          mine.live = true;
          $('trouble')?.remove();
          p.setPlaybackRate?.(+$('speed').value);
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
    ${others.map(s => `<button class="btn" data-source="${s.key}">Try ${esc(s.name)}</button>`).join('')}
    ${now.ids.length > now.index + 1 ? '<button class="btn quiet" data-move="1">Next episode</button>' : ''}
    <a class="btn quiet" href="${esc(now.src.url)}" target="_blank" rel="noopener">Open on YouTube</a></div></div>`);
  if (!now.ids.length) $('watch').querySelector('.stage').classList.add('solo');
}

const names = new Map(); // video id -> title
const loadVideoTitle = async target => {
  const id = target.dataset.vid;
  try {
    if (!names.has(id)) names.set(id, (await (await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`)).json()).title);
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
    $('queue').innerHTML = ids.map((v, i) => `<button class="ep${i < 10 && !calm.matches ? ' deal" style="--i:' + i : ''}" data-ep="${i}" data-vid="${esc(v)}" data-n="${i + 1}"><span class="shot"><img src="https://i.ytimg.com/vi/${esc(v)}/mqdefault.jpg" alt="" loading="lazy"><em aria-hidden="true"><i></i><i></i><i></i></em></span><span><b>${esc(names.get(v) || `Video ${i + 1}`)}</b><small></small></span><i class="bar-ep"></i></button>`).join('');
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
/* Keeps the address on the current episode, so it can be shared or reloaded, without adding history steps. */
function address() {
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
    const current = now.aniEpisodes?.[now.index]?.number;
    box.querySelectorAll('.ep').forEach((el, i) => {
      if (i === now.index) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
      const ep = now.aniEpisodes[i];
      el.classList.toggle('seen', (past[now.m.id]?.seen || []).includes(ep?.number));
      const small = el.querySelector('small');
      if (small && !small.dataset.base) small.dataset.base = small.textContent;
      if (small) small.textContent = `${small.dataset.base || ''}${i === now.index ? ' · Now playing' : (past[now.m.id]?.seen || []).includes(ep?.number) ? ' · Watched' : ''}`;
    });
    const active = box.querySelector(`[data-ep="${now.index}"]`);
    if (active && now.marked !== now.index) {
      now.marked = now.index;
      box.scrollTo({ top: active.offsetTop - box.offsetTop - 60, behavior: calm.matches ? 'auto' : 'smooth' });
    }
    $('glow').style.backgroundImage = '';
    return;
  }
  const seen = past[now.m.id]?.seen || [];
  box.querySelectorAll('.ep').forEach((el, i) => {
    if (i === now.index) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
    const part = past[now.m.id]?.eps[el.dataset.vid];
    el.classList.toggle('seen', seen.includes(el.dataset.vid));
    el.querySelector('.bar-ep').style.width = part ? `${Math.min(120, part[0] / part[1] * 120)}px` : '0';
    el.querySelector('small').textContent = i === now.index ? 'Now playing' : seen.includes(el.dataset.vid) ? 'Watched' : '';
  });
  const el = box.children[now.index];
  if (now.marked !== now.index && el?.dataset.vid) {
    now.marked = now.index;
    box.scrollTo({ top: el.offsetTop - box.offsetTop - 60, behavior: calm.matches ? 'auto' : 'smooth' });
  }
  const vid = now.ids[now.index] || now.src.video;
  $('glow').style.backgroundImage = vid ? `url(https://i.ytimg.com/vi/${encodeURIComponent(vid)}/mqdefault.jpg)` : '';
  const t = ytPlayer?.getVideoData?.().title;
  $('playing').hidden = !t;
  $('playing').textContent = t || '';
}
function remember() {
  if (!now) return;
  if (now.mode === 'anipm' && aniPlayer) {
    const state = now.lastState || aniPlayer.state || {};
    const episode = Number(state.episode) || now.currentEpisode || now.aniEpisodes?.[now.index]?.number;
    const duration = Number(state.duration) || 0, time = Number(state.currentTime) || 0;
    if (!episode) return;
    const old = past[now.m.id] || {};
    const seen = Array.isArray(old.seen) ? old.seen.slice() : [];
    if (duration > 0 && time >= duration * .88 && !seen.includes(episode)) seen.push(episode);
    past[now.m.id] = {
      ...old, id: now.m.id, title: nameOf(now.m), cover: now.m.coverImage?.large || '',
      provider: 'anipm', episode, lang: state.lang || now.lang || 'sub',
      time, dur: duration, at: Date.now(), seen,
      eps: { ...(old.eps || {}), [episode]: [Math.round(time), Math.round(duration)] }
    };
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
  past[now.m.id] = { id: now.m.id, title: nameOf(now), src: now.src.key, index: now.index, vid: d.video_id, name: d.title || '', time, dur, at: Date.now(), seen: old?.seen || [], eps: { ...old?.eps, [d.video_id]: [Math.round(time), Math.round(dur)] } };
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
  if (now?.mode === 'anipm') {
    if (++ticks % 5 === 0) remember();
    return;
  }
  if (now && ytPlayer?.getPlayerState?.() === 1) now.nearEnd = ytPlayer.getDuration() > 0 && ytPlayer.getCurrentTime() > ytPlayer.getDuration() - 4;
  if (ytPlayer?.getPlayerState?.() === 1 && ++ticks % 5 === 0) remember();
}

function playAt(i) {
  if (!now || i < 0) return;
  remember();
  $('trouble')?.remove();
  if (now.mode === 'anipm') {
    const ep = now.aniEpisodes?.[i];
    if (!ep || (!ep.available.sub && !ep.available.dub)) return toast('This episode is not available in AniPM.');
    const lang = $('anipm-lang')?.value === 'dub' && ep.available.dub ? 'dub' : ep.available.sub ? 'sub' : 'dub';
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
  if (!ytPlayer?.playVideoAt || i >= now.ids.length) return;
  now.index = i;
  now.nearEnd = now.hold = false;
  const part = past[now.m.id]?.eps[now.ids[i]];
  now.seek = part && part[0] < part[1] * .95 ? part[0] : 0;
  ytPlayer.playVideoAt(i);
  markQueue();
}
/* Matches the number YouTube's title gives, the position in the list, or words in the title. */
function findEpisode() {
  const q = $('ep-find')?.value.trim().toLowerCase();
  if (q === undefined) return;
  document.querySelectorAll('.ep').forEach((el, i) => {
    const t = el.querySelector('b')?.textContent || '';
    const n = Number(el.dataset.n) || epNumber(t) || i + 1;
    el.hidden = !!q && !(/^\d+$/.test(q) ? n === +q : t.toLowerCase().includes(q));
  });
  const none = q && !document.querySelector('.ep:not([hidden])');
  $('queue').classList.toggle('none', !!none);
}
function setAutoNext(on, notifyPlayer = true) { autoNext = on; try { localStorage.setItem('tsugi-autonext', on ? 'on' : 'off'); } catch { /* lasts until reload */ } if (notifyPlayer && aniPlayer) aniPlayer.setAutoNext(on).catch(() => {}); }
function wide() {
  if (aniPlayer && now?.mode === 'anipm') {
    const on = !document.body.classList.contains('watch--wide');
    aniPlayer.setTheater(on).catch(error => toast(error.message || 'Theater mode is unavailable.'));
    document.querySelector('[data-wide]')?.setAttribute('aria-pressed', on);
    return;
  }
  const on = $('watch').querySelector('.stage')?.classList.toggle('theater') || false;
  document.querySelector('[data-wide]')?.setAttribute('aria-pressed', on);
}
function clearHistory() {
  const old = past;
  const show = () => { savePast(); renderContinue(); if (view === 'history') renderHistory(); };
  past = {}; show();
  toast('Watch history cleared', () => { past = old; show(); });
}
function dropHistory(id) {
  const e = past[id];
  delete past[id];
  savePast(); renderHistory();
  toast(`Removed ${e.title}`, () => { past[id] = e; savePast(); if (view === 'history') renderHistory(); });
}
function renderHistory() {
  const items = Object.values(past).filter(e => e.vid || e.provider === 'anipm').sort((a, b) => b.at - a.at);
  const mins = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  $('clear-history').hidden = !items.length;
  $('history-list').innerHTML = items.map(e => {
    const isAni = e.provider === 'anipm', episode = isAni ? e.episode : (epNumber(e.name) || e.index + 1);
    const image = isAni ? safeUrl(e.cover) : `https://i.ytimg.com/vi/${esc(e.vid)}/mqdefault.jpg`;
    const watched = (e.seen || []).includes(isAni ? episode : e.vid);
    return `<article class="past"><a href="#/watch/${e.id}/${episode}"><span class="shot"><img src="${image}" alt="" loading="lazy"><i style="width:${Math.min(100, e.dur ? e.time / e.dur * 100 : 0)}%"></i></span></a>
      <div><a class="name" href="#/watch/${e.id}/${episode}">${esc(e.title)}</a><p class="meta">Episode ${episode}, ${watched ? 'finished' : `stopped at ${mins(e.time || 0)} of ${mins(e.dur || 0)}`}</p>
      <p class="meta">${new Date(e.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}${e.seen?.length ? `, ${e.seen.length} watched in total` : ''}</p></div>
      <button class="icon" data-drop="${e.id}" aria-label="Remove ${esc(e.title)} from history">×</button></article>`;
  }).join('') || '<div class="msg"><p>Nothing here yet. Episodes you play on this site are listed here.</p><a class="btn" href="#/browse?tab=free">Browse anime</a></div>';
}
document.addEventListener('change', ev => {
  if (ev.target.id === 'anipm-lang' && aniPlayer && now?.mode === 'anipm') {
    const lang = ev.target.value;
    aniPlayer.setLanguage(lang).then(state => { now.lang = state.lang || lang; remember(); })
      .catch(error => toast(error?.message || 'That version is unavailable for this episode.'));
  }
});

function lights() {
  const off = document.body.classList.toggle('lights'), b = document.querySelector('[data-lights]');
  if (b) { b.textContent = off ? 'Lights on' : 'Lights off'; b.setAttribute('aria-pressed', off); }
}
