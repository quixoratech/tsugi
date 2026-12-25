'use strict';
/* Integration smoke test: boots index.html and every script against a DOM shim.

   This is NOT a browser test. It runs the real files in a Node VM with linkedom as the
   DOM, stubbed storage and a fake AniList / AniPM API, which catches wiring mistakes that
   unit tests cannot see: a missing global, a script that throws on boot, a handler that no
   longer renders, a <dialog> fallback that cannot be closed, and so on.

   linkedom is an optional dev dependency. When it is not installed this file skips itself,
   so `npm test` still works with zero dependencies. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

let linkedom = null;
try { linkedom = require('linkedom'); } catch { /* optional */ }

const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

const ANIME = {
  id: 21,
  title: { romaji: 'One Piece', english: 'One Piece', native: 'ワンピース' },
  coverImage: { medium: 'https://s4.anilist.co/c.jpg', large: 'https://s4.anilist.co/c.jpg', extraLarge: 'https://s4.anilist.co/c.jpg', color: '#e4a15d' },
  bannerImage: 'https://s4.anilist.co/b.jpg',
  averageScore: 88, episodes: 12, duration: 24, format: 'TV', status: 'RELEASING', seasonYear: 2026,
  externalLinks: [{ site: 'YouTube', url: 'https://www.youtube.com/playlist?list=PL123456789', type: 'STREAMING' }],
  description: 'A pirate crew.', genres: ['Action'], synonyms: [], season: 'FALL', source: 'MANGA',
  siteUrl: 'https://anilist.co/anime/21', studios: { nodes: [{ name: 'Toei' }] },
  nextAiringEpisode: { episode: 5, airingAt: Math.floor(Date.now() / 1000) + 3600 },
  relations: { edges: [] }, characters: { edges: [] }, recommendations: { nodes: [] },
};

function answer(query) {
  if (query.includes('airingSchedules')) {
    return { Page: { pageInfo: { hasNextPage: false }, airingSchedules: [
      { episode: 4, airingAt: Math.floor(Date.now() / 1000) + 7200, media: { ...ANIME, isAdult: false } },
    ] } };
  }
  if (query.includes('Media(id:$id')) return { Media: ANIME };
  if (query.includes('Page(')) {
    const aliases = [...query.matchAll(/(\w+)\s*:\s*Page\(/g)].map(m => m[1]);
    const page = { pageInfo: { hasNextPage: false }, media: [ANIME] };
    if (!aliases.length) return { Page: page };
    return Object.fromEntries(aliases.map(a => [a, page]));
  }
  return {};
}

test('the app boots and its main flows work without a browser engine', { skip: !linkedom && 'linkedom is not installed' }, async (t) => {
  const { window, document } = linkedom.parseHTML(read('index.html'));
  const noop = () => {};

  /* ---------- shims for the parts of a browser linkedom does not implement ---------- */
  let focused = null;
  const elProto = Object.getPrototypeOf(document.body);
  elProto.focus = function () { focused = this; };
  elProto.blur = function () { if (focused === this) focused = null; };
  elProto.scrollTo = elProto.scrollTo || noop;
  elProto.scrollIntoView = elProto.scrollIntoView || noop;
  Object.defineProperty(document, 'activeElement', { configurable: true, get: () => focused || document.body });

  // <select>.value is a getter in linkedom; give it a setter.
  let selectProto = Object.getPrototypeOf(document.createElement('select'));
  while (selectProto && !Object.getOwnPropertyDescriptor(selectProto, 'value')) selectProto = Object.getPrototypeOf(selectProto);
  if (selectProto) {
    const desc = Object.getOwnPropertyDescriptor(selectProto, 'value') || {};
    Object.defineProperty(selectProto, 'value', {
      configurable: true,
      get() { return this.__v !== undefined ? this.__v : (desc.get ? desc.get.call(this) : ''); },
      set(v) { this.__v = String(v); },
    });
  }

  let idleBudget = 300;
  let rafBudget = 3000;
  const store = new Map();
  const winListeners = [];
  const target = {
    addEventListener(type, fn) { winListeners.push({ type, fn }); },
    removeEventListener() {},
    dispatch(type) { winListeners.filter(l => l.type === type).forEach(l => l.fn({ type })); },
  };
  const fire = (el, type) => el.dispatchEvent(new window.Event(type, { bubbles: true }));
  const location = {
    href: 'http://localhost:8000/', hash: '', search: '',
    assign(v) { this.setHash(v); },
    setHash(v) {
      const s = String(v), i = s.indexOf('#');
      this.href = 'http://localhost:8000/' + (i >= 0 ? s.slice(i) : '');
      this.hash = i >= 0 ? s.slice(i) : '';
      winListeners.filter(l => l.type === 'hashchange').forEach(l => l.fn({ type: 'hashchange' }));
    },
  };

  const sandbox = {
    document, location,
    navigator: { userAgent: 'dom-shim', language: 'en', languages: ['en'], connection: {} },
    history: {
      replaceState(_s, _t, url) { const s = String(url); location.hash = s.includes('#') ? s.slice(s.indexOf('#')) : ''; },
      pushState() {},
    },
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: k => store.delete(k),
    },
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop, addListener: noop }),
    // Budgeted loops: the app is allowed to schedule work, but a permanent
    // requestAnimationFrame/idle chain must not keep the test process alive.
    requestIdleCallback: fn => (idleBudget-- > 0 ? setTimeout(fn, 0) : 0),
    requestAnimationFrame: fn => (rafBudget-- > 0 ? setTimeout(() => fn(Date.now()), 0) : 0),
    cancelAnimationFrame: noop,
    scrollTo: noop,
    scrollBy: noop,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    fetch: async (url, init) => {
      if (String(url).includes('graphql.anilist.co')) {
        const { query } = JSON.parse(init.body);
        return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ data: answer(query) }) };
      }
      if (String(url).includes('ani.pm/api')) {
        return { status: 200, ok: true, headers: { get: () => null }, json: async () => ({ data: { id: 21, episodeList: [
          { number: 1, title: 'Romance Dawn', available: { sub: true, dub: true } },
          { number: 2, title: 'Enter Zoro', available: { sub: true } },
          { number: 3, title: 'Not licensed yet', available: { sub: false, dub: false } },
        ] } }) };
      }
      throw new Error('no network in this test: ' + url);
    },
    console, setTimeout, clearTimeout,
    setInterval: () => 0, clearInterval: noop,
    URL, URLSearchParams, Date, Math, JSON, Promise, Map, Set, Number, String, Object, Array,
    Error, RegExp, Intl, Boolean, isNaN, parseInt, parseFloat, performance: { now: () => Date.now() },
    innerWidth: 1280, innerHeight: 860, devicePixelRatio: 1,
    addEventListener: target.addEventListener, removeEventListener: target.removeEventListener,
    CSS: { escape: s => String(s).replace(/["\\]/g, '\\$&') },
    Event: window.Event,
    MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } },
    IntersectionObserver: class { constructor(cb) { this.cb = cb; } observe() {} unobserve() {} disconnect() {} },
    open: noop,
    AniPM: {
      Player: class FakePlayer {
        constructor(sel, opts) {
          this.state = { episode: opts.episode, currentTime: 0, duration: 1440, lang: opts.lang };
          this.handlers = {};
          ctl.created++;
          setTimeout(() => { this.fire('ready', this.state); this.fire('loaded'); }, 0);
        }
        on(n, fn) { (this.handlers[n] = this.handlers[n] || []).push(fn); return this; }
        fire(n, a) { (this.handlers[n] || []).forEach(fn => fn(a)); }
        ready() { return Promise.resolve(); }
        getState() { return Promise.resolve(this.state); }
        getEpisodes() { return Promise.resolve([]); }
        loadEpisode(n, o) {
          ctl.loads.push({ n, lang: o && o.lang });
          this.state = { ...this.state, episode: n };
          this.fire('episodechange', this.state);
          return Promise.resolve(this.state);
        }
        setLanguage(l) { ctl.langs.push(l); this.state = { ...this.state, lang: l }; return Promise.resolve(this.state); }
        setAutoNext() { return Promise.resolve(); }
        setPlaybackRate(r) { return Promise.resolve(r); }
        setTheater(on) { this.fire('theaterchange', { theater: on }); return Promise.resolve(on); }
        play() { ctl.plays++; return Promise.resolve(); }
        pause() { ctl.pauses++; return Promise.resolve(); }
        destroy() {}
      },
    },
  };
  const ctl = { created: 0, loads: [], langs: [], plays: 0, pauses: 0 };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  if (typeof document.addEventListener !== 'function') document.addEventListener = target.addEventListener;

  const ctx = vm.createContext(sandbox);
  await t.test('every script parses and boots in load order', () => {
    // The inline bootstrap in <head> runs before the deferred bundle, exactly as on the page.
    const inline = read('index.html').match(/<script>([\s\S]*?)<\/script>/);
    assert.ok(inline, 'index.html has an inline bootstrap script');
    assert.doesNotThrow(() => vm.runInContext(inline[1], ctx, { filename: 'index.html#inline' }), 'the inline bootstrap threw');
    for (const file of ['core.js', 'app.js', 'fx.js', 'ui.js', 'home.js', 'watch.js', 'search.js', 'pages.js', 'main.js']) {
      assert.doesNotThrow(() => vm.runInContext(read(file), ctx, { filename: file }), `${file} threw on boot`);
    }
    assert.equal(typeof sandbox.TsugiCore, 'object', 'core.js must expose TsugiCore');
  });

  const wait = ms => new Promise(r => setTimeout(r, ms));
  const $ = id => document.getElementById(id);
  const hash = h => { location.setHash(h); };

  await wait(600);
  await t.test('home renders hero, rows and the airing strip', () => {
    assert.equal($('boot'), null, 'boot overlay should be removed');
    assert.match($('hero').textContent, /One Piece/);
    assert.ok(document.querySelectorAll('#rows-home .card:not(.skel)').length > 0, 'rows should hold real cards');
    assert.equal(document.querySelectorAll('#air-list li').length, 1, 'next episode should be listed');
    assert.equal($('cont').hidden, true, 'continue watching stays hidden while empty');
    assert.ok(document.querySelectorAll('#genre option').length > 15, 'genre filter should be filled');
    assert.ok(document.querySelectorAll('#year option').length > 20, 'year filter should be filled');
    assert.ok(document.querySelectorAll('#rows-home .card [data-add]').length > 0, 'cards keep their add button');
  });

  await t.test('browse responds to a shared link', async () => {
    hash('#/browse?genre=Action&year=2026');
    await wait(200);
    assert.equal($('browse').hidden, false);
    assert.equal($('home').hidden, true);
    assert.equal($('year').__v, '2026', 'year filter should come from the URL');
    assert.equal(document.querySelectorAll('#tabs button[aria-pressed=true]').length, 1);
    assert.ok(document.querySelectorAll('#grid .card').length > 0);
    assert.match(document.title, /Browse/);
  });

  await t.test('details open, escape the CSS-injection path, and close again', async () => {
    hash('#/anime/21');
    await wait(250);
    assert.match($('detail').innerHTML, /One Piece/);
    assert.ok(document.querySelector('#detail [data-close]'));
    const style = document.querySelector('#detail .banner')?.getAttribute('style') || '';
    if (style) assert.ok(/url\("https:\/\/[^\s"'()]+"\)/.test(style), `banner must use a validated url(): ${style}`);
    assert.equal($('detail').hasAttribute('open'), true, 'dialog should be open');
    hash('#/');
    await wait(100);
    assert.equal($('detail').hasAttribute('open'), false, 'dialog must close again, with or without showModal()');
  });

  await t.test('watch page drives the AniPM player and its queue', async () => {
    hash('#/watch/21/1');
    await wait(400);
    assert.equal($('watch').hidden, false);
    assert.ok(document.querySelector('.deck [data-anipm-return]'), 'return button exists');
    assert.equal(document.querySelector('.deck [data-anipm-return]').hidden, true, 'hidden while AniPM plays');
    assert.equal($('anipm-lang').hidden, false);
    assert.ok(document.querySelector('.out.youtube-only'), 'the YouTube fallback is always offered');
    assert.ok(document.querySelector('[data-source]'), 'playback source buttons exist');
    assert.equal(ctl.created, 1, 'the AniPM player should be created once');
    assert.match($('playing').textContent, /Episode 1/);
    assert.equal(document.querySelectorAll('#queue .anipm-ep').length, 3, 'queue follows the catalogue');
    assert.equal(document.querySelectorAll('#queue .anipm-ep.unavailable[disabled]').length, 1);
  });

  await t.test('a missing episode is announced, never swapped silently', async () => {
    hash('#/watch/21/99');
    await wait(400);
    assert.match($('toast').textContent, /episode 99/i);
    assert.match($('player-note').textContent, /episode 99/);
    assert.equal(location.hash, '#/watch/21/99', 'the address keeps the requested episode');
    assert.match($('playing').textContent, /Episode 1/, 'playback starts at the first real episode');
  });

  await t.test('sub/dub and prev/next talk to the player and update the address', async () => {
    const lang = $('anipm-lang');
    lang.__v = 'dub';
    lang.dispatchEvent(new window.Event('change', { bubbles: true }));
    await wait(150);
    assert.deepEqual(ctl.langs, ['dub'], 'language change reaches setLanguage');
    document.querySelectorAll('#queue .anipm-ep')[1].dispatchEvent(new window.Event('click', { bubbles: true }));
    await wait(200);
    assert.deepEqual(ctl.loads.slice(-1), [{ n: 2, lang: 'sub' }], 'episode 2 is sub-only, so it loads as sub');
    assert.equal($('anipm-lang').querySelector('option[value="dub"]').disabled, true, 'dub is greyed out where it is missing');
    assert.equal(location.hash, '#/watch/21/2', 'an explicit move lets the address follow');
    assert.doesNotMatch($('player-note').textContent, /episode 99/, 'the substitution notice is spent');
  });

  await t.test('adding to the list persists and renders the list view', async () => {
    hash('#/browse');
    await wait(250);
    const add = document.querySelector('#grid .card [data-add]');
    assert.ok(add, 'grid cards offer an add button');
    add.dispatchEvent(new window.Event('click', { bubbles: true }));
    await wait(80);
    assert.equal($('list-count').textContent, '(1)');
    assert.match(store.get('tsugi-list-v1') || '', /One Piece/);
    hash('#/list');
    await wait(200);
    assert.ok(document.querySelectorAll('#rows .row').length > 0, 'list rows render');
    assert.ok(document.querySelectorAll('#stats dl dd').length > 0, 'list stats render');
  });


  await t.test('recently viewed, quick play and the back-to-top control', async () => {
    hash('#/');
    await wait(260);
    assert.equal($('recent').hidden, false, 'the recent rail appears once a title has been opened');
    assert.ok(document.querySelectorAll('#recent-row .card').length >= 1);
    assert.match(store.get('tsugi-recent-v1') || '', /One Piece/);

    const quick = document.querySelector('#rows-home .card .quick');
    assert.ok(quick, 'watchable cards offer a quick play action');
    assert.equal(quick.getAttribute('href'), '#/watch/21');

    const top = $('back-top');
    assert.ok(top, 'the back-to-top control is created');
    assert.equal(top.hasAttribute('data-on'), false, 'hidden until the page has been scrolled');
    sandbox.scrollY = 900;
    target.dispatch('scroll');
    await wait(60);
    assert.equal(top.hasAttribute('data-on'), true, 'visible after scrolling down');
    assert.equal(document.querySelector('.top').classList.contains('tucked'), true, 'the header tucks away while reading');
    sandbox.scrollY = 0;
    target.dispatch('scroll');
    await wait(60);
    assert.equal(top.hasAttribute('data-on'), false);
    assert.equal(document.querySelector('.top').classList.contains('tucked'), false, 'and comes back at the top');
  });

  await t.test('touch feedback marks the pressed surface and releases it', async () => {
    const card = document.querySelector('#rows-home .card');
    fire(card, 'pointerdown');
    assert.equal(card.classList.contains('is-pressed'), true, 'a pressed card sinks');
    fire(card, 'pointerup');
    assert.equal(card.classList.contains('is-pressed'), false, 'and rises again on release');
  });

  await t.test('settings page saves the animation and density choices', async () => {
    hash('#/settings');
    await wait(140);
    assert.match($('text').textContent, /Settings/);
    assert.equal(document.querySelector('[data-motion-set="full"]').getAttribute('aria-pressed'), 'true', 'the saved motion level is shown');
    assert.equal(document.querySelector('[data-density-set="comfortable"]').getAttribute('aria-pressed'), 'true');

    fire(document.querySelector('[data-density-set="compact"]'), 'click');
    await wait(60);
    assert.equal(document.documentElement.dataset.density, 'compact');
    assert.equal(store.get('tsugi-density'), 'compact', 'the choice is remembered');

    fire(document.querySelector('[data-motion-set="calm"]'), 'click');
    await wait(60);
    assert.equal(document.documentElement.dataset.motion, 'calm');
    assert.equal(store.get('tsugi-motion'), 'calm');
    assert.equal(document.querySelector('[data-motion-set="calm"]').getAttribute('aria-pressed'), 'true');

    fire(document.querySelector('[data-datasaver]'), 'click');
    await wait(60);
    assert.equal(document.documentElement.classList.contains('data-saver'), true);
    assert.equal(store.get('tsugi-datasaver'), '1', 'data saver is remembered');

    // Clearing recently viewed empties the rail and the saved list.
    fire(document.querySelector('[data-recent-clear]'), 'click');
    await wait(80);
    assert.deepEqual(JSON.parse(store.get('tsugi-recent-v1')), []);
  });

  await t.test('an emptied list explains itself instead of showing a blank page', async () => {
    hash('#/list');
    await wait(200);
    const del = document.querySelector('#rows [data-del]');
    assert.ok(del, 'the saved title is still listed');
    fire(del, 'click');
    await wait(400);
    const empty = document.querySelector('#rows .empty');
    assert.ok(empty, 'an empty list gets an explained state');
    assert.match(empty.textContent, /Your list is empty/);
    assert.ok(empty.querySelector('a[href="#/browse"]'), 'and a way out of it');
  });

  await t.test('search suggests titles, then the text pages and schedule render', async () => {
    hash('#/');
    await wait(120);
    const q = $('q');
    q.focus();
    q.value = 'one';
    q.dispatchEvent(new window.Event('input', { bubbles: true }));
    await wait(800);
    assert.equal($('hints').hidden, false, 'suggestions should open');
    assert.ok(document.querySelectorAll('#hints [role=option]').length > 0);
    assert.ok(document.querySelector('#hints .hint-all'), 'the "see all results" row is present');

    hash('#/privacy');
    await wait(120);
    assert.match($('text').textContent, /Privacy/);

    hash('#/week');
    await wait(300);
    assert.equal(document.querySelectorAll('#days button').length, 7, 'seven day tabs');
    assert.ok(document.querySelectorAll('#day-list .slot').length > 0, 'schedule slots render');
  });
});
