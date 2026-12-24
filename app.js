'use strict';

const API = 'https://graphql.anilist.co';
const STORE = 'tsugi-list-v1';
const PER_PAGE = 30;
const STATUSES = { watching: 'Watching', planned: 'Plan to watch', completed: 'Completed', paused: 'On hold', dropped: 'Dropped' };
const FORMATS = { TV: 'TV', MOVIE: 'Movie', ONA: 'ONA', OVA: 'OVA', SPECIAL: 'Special', TV_SHORT: 'TV short', MUSIC: 'Music' };
// "Hentai" is left out on purpose: every query below excludes adult titles.
const GENRES = ['Action', 'Adventure', 'Comedy', 'Drama', 'Ecchi', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller'];

const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const safeUrl = u => /^https:\/\//.test(u || '') ? esc(u) : '';
const color = c => /^#[0-9a-f]{6}$/i.test(c || '') ? c : '#d3d8d8';
const nameOf = m => m.title.english || m.title.romaji || m.title.native || 'Untitled';
const titleCase = s => s ? s[0] + s.slice(1).toLowerCase().replace(/_/g, ' ') : '';

/* ---------- API ---------- */

const CARD = 'id title{romaji english native} coverImage{medium large extraLarge color} averageScore episodes duration format status seasonYear externalLinks{site url type notes language isDisabled}';
/* AniList marks its responses "no-cache" and limits requests per minute, so results are reused for
   15 minutes here, including after a reload. Older ones show while newer ones load, or when AniList cannot answer. */
const FRESH = 15 * 60e3;
const cache = new Map();
const inflight = new Map(); // share identical requests instead of hitting AniList twice
try { for (const [k, v] of JSON.parse(localStorage.getItem('tsugi-cache') || '[]')) cache.set(k, v); } catch { /* start empty */ }
function keep(key, data) {
  cache.delete(key);
  cache.set(key, { at: Date.now(), data });
  while (cache.size > 30) cache.delete(cache.keys().next().value);
  // Saved when the phone is idle, so writing never interrupts scrolling.
  clearTimeout(keep.timer);
  keep.timer = setTimeout(() => (window.requestIdleCallback || setTimeout)(saveCache), 1500);
}
function saveCache() {
  try { localStorage.setItem('tsugi-cache', JSON.stringify([...cache].slice(-14))); } catch { /* full or blocked: memory only */ }
}

/* Shows what is saved at once, whatever its age, then calls show again if AniList has something newer. */
async function instant(query, variables, show) {
  const hit = cache.get(query + JSON.stringify(variables));
  if (hit) show(hit.data);
  if (hit && Date.now() - hit.at < FRESH) return;
  const data = await gql(query, variables);
  if (!hit || JSON.stringify(data) !== JSON.stringify(hit.data)) show(data);
}
async function gql(query, variables) {
  const key = query + JSON.stringify(variables), hit = cache.get(key);
  if (hit && Date.now() - hit.at < FRESH) return hit.data;
  // Several sections can ask for the same data at once; let them share one network request.
  if (inflight.has(key)) {
    try { return await inflight.get(key); }
    catch (err) { if (hit) return hit.data; throw err; }
  }
  const pending = request(query, variables, key).finally(() => inflight.delete(key));
  inflight.set(key, pending);
  try { return await pending; }
  catch (err) { if (hit) return hit.data; throw err; }
}
async function request(query, variables, key) {
  let res;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeout = setTimeout(() => controller?.abort(), 14000);
  try {
    res = await fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query, variables }),
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (error) {
    // A 429 can sometimes arrive without CORS headers and look like a network error too.
    throw new Error(error?.name === 'AbortError'
      ? 'AniList took too long to respond. Check your connection and try again.'
      : 'Could not reach AniList. Check your connection, or wait a minute and try again.');
  } finally { clearTimeout(timeout); }
  if (res.status === 429) throw new Error('AniList allows a limited number of requests per minute. Wait a minute, then try again.');
  if (res.status === 404) throw new Error('AniList has no anime with this ID.');
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.data || json.errors) throw new Error('AniList returned an error. Try again in a moment.');
  keep(key, json.data);
  return json.data;
}

function seasonAt(offset) {
  const now = new Date();
  const n = now.getFullYear() * 4 + Math.floor(now.getMonth() / 3) + offset;
  return { season: ['WINTER', 'SPRING', 'SUMMER', 'FALL'][n % 4], year: Math.floor(n / 4) };
}
const nowSeason = seasonAt(0), nextSeason = seasonAt(1);
const TABS = {
  trending: { label: 'Trending', vars: { sort: ['TRENDING_DESC'] } },
  popular: { label: 'Popular', vars: { sort: ['POPULARITY_DESC'] } },
  season: { label: `${titleCase(nowSeason.season)} ${nowSeason.year}`, vars: { sort: ['POPULARITY_DESC'], season: nowSeason.season, year: nowSeason.year } },
  next: { label: `${titleCase(nextSeason.season)} ${nextSeason.year}`, vars: { sort: ['POPULARITY_DESC'], season: nextSeason.season, year: nextSeason.year } },
  added: { label: 'Newly added', vars: { sort: ['ID_DESC'] } },
  free: { label: 'Watch for Free on YouTube', vars: { sort: ['POPULARITY_DESC'], licensed: [13] } }, // 13 is YouTube on AniList
  top: { label: 'Top rated', vars: { sort: ['SCORE_DESC'] } },
};

/* ---------- Saved list ---------- */

function cleanEntry(e) {
  if (!e || !Number.isInteger(e.id) || typeof e.title !== 'string' || !Object.hasOwn(STATUSES, e.status)) return null;
  const episodes = Number.isInteger(e.episodes) && e.episodes > 0 ? e.episodes : null;
  const progress = Math.max(0, Math.min(Number.isInteger(e.progress) ? e.progress : 0, episodes ?? Infinity));
  const score = Number.isInteger(e.score) && e.score >= 1 && e.score <= 10 ? e.score : 0;
  return { id: e.id, title: e.title, cover: String(e.cover || ''), format: String(e.format || ''), episodes, duration: Number(e.duration) > 0 ? Number(e.duration) : 24, status: e.status, progress, score, updated: Number(e.updated) || 0 };
}
function readList() {
  try {
    const arr = JSON.parse(localStorage.getItem(STORE) || '[]');
    return new Map(arr.map(cleanEntry).filter(Boolean).map(e => [e.id, e]));
  } catch { return new Map(); }
}
let list = readList();
const preview = new Map(); // title and cover only, for the loading state
const known = new Map(); // anime seen this session, so any card can be added

function saveList() {
  try { localStorage.setItem(STORE, JSON.stringify([...list.values()])); }
  catch { toast('This browser is blocking storage, so changes will be lost on reload.'); }
  refreshMarks();
}
function addToList(id, status = 'planned') {
  const m = known.get(id);
  if (!m) return;
  list.set(id, { id, title: nameOf(m), cover: m.coverImage.large, format: m.format || '', episodes: m.episodes || null, duration: m.duration || 24, status: 'planned', progress: 0, score: 0, updated: Date.now() });
  update(id, { status });
}
function update(id, change) {
  const e = list.get(id);
  if (!e) return;
  const was = e.status;
  Object.assign(e, change, { updated: Date.now() });
  if (change.status === 'completed' && e.episodes) e.progress = e.episodes;
  if ('progress' in change) {
    e.progress = Math.max(0, Math.min(e.progress, e.episodes ?? Infinity));
    if (e.episodes && e.progress === e.episodes) e.status = 'completed';
    else if (e.progress > 0 && (e.status === 'planned' || e.status === 'completed')) e.status = 'watching';
  }
  saveList();
  if (e.status === 'completed' && was !== 'completed') celebrate(e.title);
}
function remove(id) {
  const e = list.get(id);
  if (!e) return;
  list.delete(id);
  saveList();
  toast(`Removed ${e.title}`, () => { list.set(id, e); saveList(); });
}

let toastTimer, undo = null;
function toast(text, onUndo = null) {
  // A modal dialog hides everything outside it, so the toast moves inside while one is open.
  (detail.open ? detail : document.body).append($('toast'));
  undo = onUndo;
  $('toast').innerHTML = `<span>${esc(text)}</span>${onUndo ? '<button data-undo>Undo</button>' : ''}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').textContent = ''; undo = null; }, onUndo ? 6000 : 3500);
}

/* ---------- Shared markup ---------- */

const options = (obj, selected) => Object.entries(obj).map(([k, v]) => `<option value="${k}"${String(selected) === k ? ' selected' : ''}>${v}</option>`).join('');
const statusSelect = e => `<select data-status="${e.id}" aria-label="Status for ${esc(e.title)}">${options(STATUSES, e.status)}</select>`;
const scoreSelect = e => `<select data-score="${e.id}" aria-label="Your score for ${esc(e.title)}"><option value="0">Score</option>${Array.from({ length: 10 }, (_, i) => 10 - i).map(n => `<option value="${n}"${e.score === n ? ' selected' : ''}>${n}/10</option>`).join('')}</select>`;
const progress = e => `<div class="prog">
  <button class="icon" data-step="-1" data-id="${e.id}" aria-label="One episode less" ${e.progress === 0 ? 'disabled' : ''}>−</button>
  <span>${e.progress} / ${e.episodes ?? '?'}</span>
  <button class="icon" data-step="1" data-id="${e.id}" aria-label="One episode more" ${e.progress === e.episodes ? 'disabled' : ''}>+</button></div>`;

function metaLine(m) {
  const bits = [FORMATS[m.format], m.seasonYear, m.episodes > 1 && `${m.episodes} eps`, m.averageScore && `${m.averageScore}%`];
  return bits.filter(Boolean).join(', ');
}
function card(m) {
  known.set(m.id, m);
  return `<article class="card"><a href="#/anime/${m.id}">
    <div class="cover" style="--c:${color(m.coverImage.color)}"><img src="${safeUrl(m.coverImage.large)}" alt="" loading="lazy" decoding="async">${sources(m).length ? '<span class="plays">▶ Full episodes</span>' : ''}</div>
    <h3>${esc(nameOf(m))}</h3><p class="meta">${esc(metaLine(m))}</p></a>
    <button class="add" data-add="${m.id}"></button></article>`;
}
function refreshMarks() {
  $('list-count').textContent = list.size ? `(${list.size})` : '';
  document.querySelectorAll('[data-add]').forEach(b => {
    const id = +b.dataset.add, e = list.get(id);
    b.classList.toggle('on', !!e);
    b.textContent = e ? '✓' : '+';
    b.setAttribute('aria-label', e ? `On your list: ${STATUSES[e.status]}. Open details` : `Add ${nameOf(known.get(id))} to your list`);
  });
  if (view === 'list') renderList();
  document.querySelectorAll('.track[data-for]').forEach(box => keepFocus(box, () => { box.innerHTML = trackControls(+box.dataset.for); }));
}
/* Re-rendering replaces the control that was just used; put focus back on its new copy. */
function keepFocus(root, render) {
  const a = document.activeElement;
  let sel = '';
  if (root.contains(a)) for (const [k, v] of Object.entries(a.dataset)) sel += `[data-${k}="${v}"]`;
  render();
  if (sel) root.querySelector(sel)?.focus();
}

/* ---------- Browse ---------- */

let view = '', rendered = null, lastView = '#/', page = 1, runId = 0;
let filters = { tab: 'trending', q: '', genre: '', format: '', year: '' };

function browseHash(f) {
  const p = new URLSearchParams();
  if (f.tab !== 'trending') p.set('tab', f.tab);
  for (const k of ['q', 'genre', 'format', 'year']) if (f[k]) p.set(k, f[k]);
  return '#/browse' + (p.size ? '?' + p : '');
}
function setFilters(change, replace) {
  const hash = browseHash({ ...filters, ...change });
  if (replace) { history.replaceState(null, '', hash); route(); }
  else location.hash = hash;
}

async function loadGrid(append) {
  const run = ++runId, grid = $('grid'), msg = $('grid-msg'), more = $('more');
  page = append ? page + 1 : 1;
  msg.innerHTML = '';
  more.disabled = true;
  more.textContent = 'Loading…';
  if (!append) {
    more.hidden = true;
    grid.innerHTML = '<div class="card skel"><div class="cover"></div></div>'.repeat(12);
  }
  // Search looks through everything, so the tab's season and sort do not apply to it.
  const vars = { page, perPage: PER_PAGE, ...(filters.q ? { q: filters.q, sort: ['SEARCH_MATCH'] } : TABS[filters.tab].vars) };
  if (filters.genre) vars.genre = filters.genre;
  if (filters.format) vars.format = filters.format;
  if (filters.year && !vars.year) vars.year = +filters.year;
  try {
    const { Page } = await gql(`query($page:Int,$perPage:Int,$q:String,$sort:[MediaSort],$season:MediaSeason,$year:Int,$genre:String,$format:MediaFormat,$licensed:[Int]){
      Page(page:$page,perPage:$perPage){pageInfo{hasNextPage} media(type:ANIME,isAdult:false,search:$q,sort:$sort,season:$season,seasonYear:$year,genre:$genre,format:$format,licensedById_in:$licensed){${CARD}}}}`, vars);
    if (run !== runId) return;
    if (!append) grid.innerHTML = '';
    // Rankings can shift between pages, which would repeat a title.
    const seen = new Set([...grid.querySelectorAll('[data-add]')].map(b => +b.dataset.add));
    grid.insertAdjacentHTML('beforeend', Page.media.filter(m => !seen.has(m.id) && (filters.q || filters.tab !== 'free' || sources(m).length)).map(card).join(''));
    reveal(grid);
    more.hidden = !Page.pageInfo.hasNextPage;
    if (!grid.children.length) msg.innerHTML = '<div class="msg"><p>No anime matches this. Try a different spelling or fewer filters.</p><button class="btn" data-clear>Clear search and filters</button></div>';
    refreshMarks();
  } catch (err) {
    if (run !== runId) return;
    if (append) page--; else grid.innerHTML = '';
    more.hidden = true;
    msg.innerHTML = `<div class="msg"><p>${esc(err.message)}</p><button class="btn" data-retry="${append ? 'more' : 'grid'}">Try again</button></div>`;
  }
  more.disabled = false;
  more.textContent = 'Load more';
}

function renderBrowse() {
  $('tabs').innerHTML = Object.entries(TABS).map(([k, t]) => `<button data-tab="${k}" aria-pressed="${!filters.q && k === filters.tab}">${t.label}</button>`).join('');
  $('genre').value = filters.genre;
  $('format').value = filters.format;
  $('year').value = filters.year;
  // The two season tabs already fix the year.
  $('year').hidden = !filters.q && !!TABS[filters.tab].vars.year;
  $('free-note').hidden = !!filters.q || filters.tab !== 'free';
  pill($('tabs'));
  if (document.activeElement !== $('q')) $('q').value = filters.q;
  $('result-title').hidden = !filters.q;
  $('result-title').textContent = `Results for “${filters.q}”`;
  loadGrid();
}

/* ---------- My list ---------- */

let listTab = 'all';
function renderList() {
  const all = [...list.values()].sort((a, b) => b.updated - a.updated);
  const count = k => k === 'all' ? all.length : all.filter(e => e.status === k).length;
  keepFocus($('list-tabs'), () => {
    $('list-tabs').innerHTML = Object.entries({ all: 'All', ...STATUSES }).map(([k, v]) => `<button data-listtab="${k}" aria-pressed="${k === listTab}">${v} ${count(k)}</button>`).join('');
  });
  pill($('list-tabs'));
  renderStats(all);
  const rows = all.filter(e => listTab === 'all' || e.status === listTab);
  keepFocus($('rows'), () => {
    $('rows').innerHTML = rows.map(e => `<article class="row">
      <a href="#/anime/${e.id}" tabindex="-1" aria-hidden="true"><img src="${safeUrl(e.cover)}" alt="" loading="lazy"></a>
      <div><a class="name" href="#/anime/${e.id}">${esc(e.title)}</a><p class="meta">${esc(FORMATS[e.format] || '')}</p></div>
      ${progress(e)}<div class="r-status">${statusSelect(e)}</div><div class="r-score">${scoreSelect(e)}</div>
      <button class="icon r-del" data-del="${e.id}" aria-label="Remove ${esc(e.title)}">×</button></article>`).join('')
      || (all.length ? `<div class="msg"><p>Nothing under “${STATUSES[listTab]}” yet.</p></div>`
        : '<div class="msg"><p>Your list is empty. Press + on any anime to save it here, then count episodes as you watch.</p><a class="btn" href="#/browse">Browse anime</a></div>');
  });
}

let shown = {};
function renderStats(all) {
  $('stats').hidden = $('pick').hidden = !all.length;
  if (!all.length) return;
  const eps = all.reduce((n, e) => n + e.progress, 0);
  const mins = all.reduce((n, e) => n + e.progress * e.duration, 0);
  const scored = all.filter(e => e.score);
  const now = { Anime: all.length, Episodes: eps, Hours: Math.round(mins / 60), 'Average score': scored.length ? +(scored.reduce((n, e) => n + e.score, 0) / scored.length).toFixed(1) : 0 };
  if (!scored.length) delete now['Average score'];
  $('stats').innerHTML = `<dl>${Object.keys(now).map(k => `<div><dt>${k}</dt><dd data-stat="${k}">${now[k] || '0'}</dd></div>`).join('')}</dl>
    <div class="bar" aria-hidden="true">${Object.keys(STATUSES).map(k => `<i class="s-${k}" style="flex-grow:${all.filter(e => e.status === k).length}"></i>`).join('')}</div>`;
  $('stats').querySelectorAll('[data-stat]').forEach(el => countUp(el, shown[el.dataset.stat] || 0, now[el.dataset.stat]));
  shown = now;
}

function exportList() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify([...list.values()], null, 2)], { type: 'application/json' }));
  a.download = 'anime-list.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function importList(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data)) throw 0;
    const good = data.map(cleanEntry).filter(Boolean);
    if (data.length && !good.length) throw 0;
    good.forEach(e => list.set(e.id, e));
    saveList();
    toast(`Imported ${good.length} anime`);
  } catch { toast('That file is not a list exported from Tsugi.'); }
}

/* ---------- Details ---------- */

const detail = $('detail');
let detailMedia = null, detailRun = 0;

function trackControls(id) {
  const e = list.get(id);
  if (!e) return `<button class="btn" data-detail-add="planned" data-id="${id}">Plan to watch</button><button class="btn quiet" data-detail-add="watching" data-id="${id}">Watching</button><button class="btn quiet" data-detail-add="completed" data-id="${id}">Completed</button>`;
  return `${statusSelect(e)}${progress(e)}${scoreSelect(e)}<button class="btn quiet" data-del="${id}">Remove</button>`;
}
// AniList descriptions contain HTML. Only the text is kept; a parsed document never runs scripts.
function plainText(html) {
  const doc = new DOMParser().parseFromString((html || '').replace(/\r?\n/g, ' ').replace(/<br\s*\/?>/gi, '\n'), 'text/html');
  return doc.body.textContent.replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
const CLOSE = '<button class="icon close" data-close aria-label="Close">×</button>';

async function openDetail(id) {
  const run = ++detailRun;
  detailMedia = null;
  const seen = known.get(id) || preview.get(id);
  detail.innerHTML = seen ? `${CLOSE}<div class="banner" style="--c:${color(seen.coverImage.color)}"></div><div class="d-body"><div><img class="d-cover" src="${safeUrl(seen.coverImage.large)}" alt=""></div>
    <div class="d-main"><h2 id="d-title">${esc(nameOf(seen))}</h2><p class="native">Loading…</p></div></div>`
    : `${CLOSE}<div class="banner"></div><div class="msg"><p id="d-title">Loading…</p></div>`;
  if (!detail.open) detail.showModal();
  detail.scrollTop = 0;
  try {
    const { Media: m } = await gql(`query($id:Int){Media(id:$id,type:ANIME,isAdult:false){${CARD} bannerImage description(asHtml:false) season source genres synonyms siteUrl
      studios(isMain:true){nodes{name}} nextAiringEpisode{episode airingAt} trailer{id site} streamingEpisodes{url}
      relations{edges{relationType node{id type isAdult title{romaji english native} coverImage{large}}}}
      characters(perPage:8,sort:[ROLE,RELEVANCE]){edges{role node{name{full} image{medium}} voiceActors(language:JAPANESE){name{full}}}}
      recommendations(perPage:8,sort:RATING_DESC){nodes{mediaRecommendation{id type isAdult title{romaji english native} coverImage{large}}}}}}`, { id });
    if (run !== detailRun || !detail.open) return;
    detailMedia = m;
    known.set(m.id, m);
    const next = m.nextAiringEpisode;
    const facts = {
      'Next episode': next && `Episode ${next.episode}, ${new Date(next.airingAt * 1000).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}`,
      'Average score': m.averageScore && `${m.averageScore}%`,
      Watch: sources(m).length ? `Plays here from ${sources(m)[0].name}` : services(m).length ? `On ${services(m)[0].site}${services(m).length > 1 ? ` and ${services(m).length - 1} more` : ''}` : 'No official stream listed',
      Format: FORMATS[m.format],
      Episodes: m.episodes,
      Length: m.duration && `${m.duration} min`,
      Status: titleCase(m.status),
      Season: m.season ? `${titleCase(m.season)} ${m.seasonYear || ''}` : m.seasonYear,
      Studio: m.studios.nodes.map(s => s.name).join(', '),
      Source: titleCase(m.source),
      'Also called': [...new Set([m.title.romaji, ...m.synonyms])].filter(t => t && t !== nameOf(m)).slice(0, 3).join(' / '),
    };
    const recs = m.recommendations.nodes.map(n => n.mediaRecommendation).filter(r => r && r.type === 'ANIME' && !r.isAdult).slice(0, 5);
    const video = m.trailer?.site === 'youtube' && /^[\w-]+$/.test(m.trailer.id) ? m.trailer.id : '';
    const related = m.relations.edges.filter(e => e.node.type === 'ANIME' && !e.node.isAdult && ['PREQUEL', 'SEQUEL', 'PARENT', 'SIDE_STORY', 'SPIN_OFF', 'ALTERNATIVE'].includes(e.relationType)).slice(0, 10);
    const canWatch = sources(m).length || services(m).length || m.streamingEpisodes.length;
    const mini = (r, label) => `<a href="#/anime/${r.id}"><img src="${safeUrl(r.coverImage.large)}" alt="" loading="lazy">${label ? `<small>${label}</small>` : ''}${esc(nameOf(r))}</a>`;
    related.concat(recs.map(node => ({ node }))).forEach(e => { if (!known.has(e.node.id)) preview.set(e.node.id, e.node); });
    const banner = safeUrl(m.bannerImage);
    detail.innerHTML = `${CLOSE}<div class="banner" style="--c:${color(m.coverImage.color)};${banner ? `background-image:url('${banner}')` : ''}"></div>
      <div class="d-body"><div><img class="d-cover" src="${safeUrl(m.coverImage.large)}" alt="">
        <dl class="facts">${Object.entries(facts).filter(f => f[1]).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl></div>
      <div class="d-main"><h2 id="d-title">${esc(nameOf(m))}</h2><p class="native" lang="ja">${esc(m.title.native)}</p>
        <div class="d-links">${canWatch ? `<a class="btn go" href="#/watch/${m.id}">▶ ${sources(m).length ? 'Watch now' : 'Where to watch'}</a>` : ''}${video ? `<button class="btn quiet" data-trailer="${video}">Play trailer</button>` : ''}<button class="btn quiet" data-share="${m.id}">Share</button></div>
        <div class="track" data-for="${m.id}">${trackControls(m.id)}</div>
        <p class="desc">${esc(plainText(m.description) || 'No description yet.')}</p>
        <p class="chips">${m.genres.map(g => `<a href="#/browse?genre=${encodeURIComponent(g)}">${esc(g)}</a>`).join('')}</p>
        ${m.characters.edges.length ? `<h3>Characters and voices</h3><ul class="cast">${m.characters.edges.map(e => `<li><img src="${safeUrl(e.node.image.medium)}" alt="" loading="lazy"><span><b>${esc(e.node.name.full)}</b><small>${esc(e.voiceActors[0]?.name.full || titleCase(e.role))}</small></span></li>`).join('')}</ul>` : ''}
        ${related.length ? `<h3>Same story</h3><div class="recs">${related.map(e => mini(e.node, titleCase(e.relationType))).join('')}</div>` : ''}
        ${recs.length ? `<h3>If you like this</h3><div class="recs">${recs.map(r => mini(r)).join('')}</div>` : ''}
        <p class="more-info"><a href="${safeUrl(m.siteUrl)}" target="_blank" rel="noopener">More on AniList</a></p>
      </div></div>`;
    detail.querySelector('[data-close]').focus();
  } catch (err) {
    if (run !== detailRun) return;
    detail.innerHTML = `${CLOSE}<div class="banner"></div><div class="msg"><p id="d-title">${esc(err.message)}</p><button class="btn" data-retry="detail">Try again</button></div>`;
  }
}
const closeDetail = () => { if (location.hash === lastView) route(); else location.hash = lastView; };

