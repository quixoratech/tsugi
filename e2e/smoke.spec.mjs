import { test, expect } from '@playwright/test';

/* Browser smoke tests for the player and the routing. Optional: see playwright.config.mjs.
   Everything external is stubbed, including a small fake AniPM SDK. */

const ANIME = {
  id: 21,
  title: { romaji: 'One Piece', english: 'One Piece', native: 'ワンピース' },
  coverImage: { medium: 'https://s4.anilist.co/cover.jpg', large: 'https://s4.anilist.co/cover.jpg', extraLarge: 'https://s4.anilist.co/cover.jpg', color: '#e4a15d' },
  bannerImage: 'https://s4.anilist.co/banner.jpg',
  averageScore: 88, episodes: 12, duration: 24, format: 'TV', status: 'RELEASING', seasonYear: 2026,
  externalLinks: [],
  description: 'A pirate crew searches for treasure.',
  genres: ['Action'], synonyms: [], season: 'FALL', source: 'MANGA', siteUrl: 'https://anilist.co/anime/21',
  studios: { nodes: [{ name: 'Toei Animation' }] }, nextAiringEpisode: null, trailer: null,
  streamingEpisodes: [], relations: { edges: [] }, characters: { edges: [] }, recommendations: { nodes: [] },
};

function gqlBody(query, variables) {
  if (query.includes('airingSchedules')) return { data: { Page: { pageInfo: { hasNextPage: false }, airingSchedules: [] } } };
  if (query.includes('characters(perPage')) return { data: { Media: ANIME } };
  if (query.includes('Media(id:$id')) return { data: { Media: ANIME } };
  if (query.includes('free:Page') || query.includes('trending:Page')) return { data: { free: { media: [ANIME] }, trending: { media: [ANIME] } } };
  if (query.includes('Page(')) return { data: { Page: { pageInfo: { hasNextPage: false }, media: [ANIME] } } };
  return { data: {} };
}

// A tiny stand-in for the AniPM SDK: records calls so the spec can assert on them.
const FAKE_SDK = () => {
  window.__ani = { created: 0, loads: [], langs: [], plays: 0, pauses: 0, theater: [] };
  class Player {
    constructor(sel, opts) {
      window.__ani.created++;
      this.opts = opts;
      this.state = { episode: opts.episode, currentTime: 0, duration: 1440, lang: opts.lang };
      this.handlers = {};
      setTimeout(() => { this.fire('ready', this.state); this.fire('loaded'); }, 0);
    }
    on(name, fn) { (this.handlers[name] ||= []).push(fn); }
    fire(name, arg) { (this.handlers[name] || []).forEach(fn => fn(arg)); }
    ready() { return Promise.resolve(); }
    getState() { return Promise.resolve(this.state); }
    getEpisodes() { return Promise.resolve([]); }
    loadEpisode(n, { lang }) {
      window.__ani.loads.push({ n, lang });
      this.state = { ...this.state, episode: n };
      this.fire('episodechange', this.state);
      return Promise.resolve(this.state);
    }
    setLanguage(lang) { window.__ani.langs.push(lang); this.state = { ...this.state, lang }; return Promise.resolve(this.state); }
    setAutoNext() { return Promise.resolve(); }
    setPlaybackRate(rate) { return Promise.resolve(rate); }
    setTheater(on) { window.__ani.theater.push(on); this.fire('theaterchange', { theater: on }); return Promise.resolve(on); }
    play() { window.__ani.plays++; return Promise.resolve(); }
    pause() { window.__ani.pauses++; return Promise.resolve(); }
    destroy() {}
  }
  window.AniPM = { Player };
};

async function installStubs(page) {
  await page.addInitScript(FAKE_SDK);
  await page.route('https://graphql.anilist.co/**', async route => {
    const body = JSON.parse(route.request().postData() || '{}');
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(gqlBody(body.query || '', body.variables || {})) });
  });
  await page.route('https://ani.pm/api/partner/v1/**', route => route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify({ data: { id: 21, adult: false, episodeList: [
      { number: 1, title: 'Romance Dawn', available: { sub: true, dub: true } },
      { number: 2, title: 'Enter Zoro', available: { sub: true } },
      { number: 3, title: 'Unavailable episode', available: {} },
    ] } }),
  }));
  await page.route('https://ani.pm/embed/sdk/v1.js', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
  await page.route('https://www.youtube.com/**', route => route.fulfill({ status: 200, contentType: 'text/javascript', body: '' }));
}

test.beforeEach(async ({ page }) => {
  await installStubs(page);
  page.on('pageerror', err => console.log('[pageerror]', err.message));
});

test('home page renders the hero and rows from stubbed AniList data', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#hero .hero-text h2')).toHaveText('One Piece');
  await expect(page.locator('#rows-home .card').first()).toBeVisible();
  await expect(page.locator('#boot')).toHaveCount(0);
  const triangle = await page.locator('.card').first().evaluate(el => {
    const quick = document.createElement('a'); quick.className = 'quick'; quick.innerHTML = '<span>▶</span>'; el.append(quick);
    const css = getComputedStyle(quick.querySelector('span'));
    return { width: css.width, height: css.height, borderLeftWidth: css.borderLeftWidth, borderLeftStyle: css.borderLeftStyle };
  });
  expect(triangle).toMatchObject({ width: '10px', height: '14px', borderLeftWidth: '10px', borderLeftStyle: 'solid' });
});

test('browse keeps its filters in the address and restores them', async ({ page }) => {
  await page.goto('/#/browse?genre=Action&year=2026');
  await expect(page.locator('#genre')).toHaveValue('Action');
  await expect(page.locator('#year')).toHaveValue('2026');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#tabs')).toHaveCSS('min-width', '0px');
  await expect(page.locator('#genre')).toHaveCSS('min-width', '0px');
  await page.locator('#tabs button', { hasText: 'Top rated' }).click();
  await expect.poll(() => page.url()).toContain('tab=top');
  await page.reload();
  await expect(page.locator('#genre')).toHaveValue('Action');
});

test('settings Data Saver persists and updates the rendering profile', async ({ page }) => {
  await page.goto('/#/settings');
  const toggle = page.locator('[data-datasaver]');
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('html')).toHaveClass(/data-saver/);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/data-saver/);
});

test('watch page lists AniPM episodes and opens a playable one', async ({ page }) => {
  await page.goto('/#/watch/21/1');
  await expect(page.locator('#queue .anipm-ep')).toHaveCount(3);
  await expect(page).toHaveURL(/#\/watch\/21\/1$/);
  await page.locator('#queue .anipm-ep').nth(1).click();
  await expect.poll(() => page.evaluate(() => window.__ani.loads.at(-1))).toMatchObject({ n: 2 });
  await expect(page).toHaveURL(/#\/watch\/21\/2$/);
});

test('an unavailable episode says so instead of changing the request', async ({ page }) => {
  await page.goto('/#/watch/21/3');
  const unavailable = page.locator('#queue .anipm-ep').nth(2);
  await expect(unavailable).toHaveClass(/unavailable/);
  await expect(unavailable).toBeDisabled();
  await expect(unavailable).toHaveAttribute('aria-label', /unavailable/);
  // Unavailable episodes are deliberately disabled, and the shared URL is preserved.
  await expect(page).toHaveURL(/#\/watch\/21\/3$/);
});

test('an episode AniPM does not list is announced, and the shared URL is preserved', async ({ page }) => {
  await page.goto('/#/watch/21/99');
  await expect(page.locator('#toast')).toContainText('Episode 99');
  await expect(page.locator('#player-note')).toContainText('episode 99');
  await expect(page).toHaveURL(/#\/watch\/21\/99$/);
});

test('sub/dub choice drives the player and the queue', async ({ page }) => {
  await page.goto('/#/watch/21/1');
  await page.locator('#anipm-lang').selectOption('dub');
  await expect.poll(() => page.evaluate(() => window.__ani.langs.at(-1))).toBe('dub');
  // episode 2 only has subtitles, so the select must not offer dub there
  await page.locator('#queue .anipm-ep').nth(1).click();
  await expect(page.locator('#anipm-lang option[value=dub]')).toBeDisabled();
});

test('opening the details panel pauses, closing it resumes', async ({ page }) => {
  await page.goto('/#/watch/21/1');
  const before = await page.evaluate(() => window.__ani.created);
  await page.locator('.about a[href^="#/anime/"]').click();
  await expect(page.locator('#detail')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__ani.pauses)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('#detail')).not.toBeVisible();
  await expect.poll(() => page.evaluate(() => window.__ani.plays)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__ani.created)).toBe(before);
});

test('the watchlist survives a reload and can be emptied', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#rows-home .card .add').first()).toBeVisible();
  await page.locator('#rows-home .card .add').first().click();
  await expect(page.locator('#list-count')).toHaveText('(1)');
  await page.reload();
  await expect(page.locator('#list-count')).toHaveText('(1)');
  await page.goto('/#/list');
  await expect(page.locator('#rows .row')).toHaveCount(1);
  await page.locator('#rows .r-del').click();
  await expect(page.locator('#rows .empty h3')).toHaveText('Your list is empty');
});

test('no resource is refused by the Content Security Policy', async ({ page }) => {
  const violations = [];
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', e => {
      (window.__csp ||= []).push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  await page.goto('/');
  await page.goto('/#/watch/21/1');
  await page.waitForTimeout(800);
  violations.push(...await page.evaluate(() => window.__csp || []));
  expect(violations.filter(v => !v.includes('i.ytimg.com'))).toEqual([]);
});


test('responsive layout has no page-level horizontal overflow across all main routes', async ({ page }) => {
  test.setTimeout(60_000);
  const routes = ['#/', '#/browse', '#/week', '#/latest', '#/history', '#/list', '#/genres', '#/settings', '#/watch/21/1', '#/anime/21'];
  for (const width of [360, 375, 390, 430, 768, 920, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of routes) {
      await page.goto(`/${route}`);
      const layout = await page.evaluate(() => ({
        viewport: window.innerWidth,
        document: document.documentElement.scrollWidth,
        body: document.body.scrollWidth,
        offenders: [...document.body.querySelectorAll('*')].map(el => ({ tag: el.tagName, id: el.id, cls: typeof el.className === 'string' ? el.className.slice(0, 60) : '', left: Math.round(el.getBoundingClientRect().left), right: Math.round(el.getBoundingClientRect().right), width: Math.round(el.getBoundingClientRect().width) })).filter(x => x.right > innerWidth + 1 || x.left < -1).slice(0, 12),
      }));
      expect(layout.document, `document overflow at ${width}px on ${route}: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(width);
      expect(layout.body, `body overflow at ${width}px on ${route}: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(width);
      if (width <= 680) {
        const nav = await page.locator('.top nav').evaluate(el => ({ left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right }));
        expect(nav.left).toBeGreaterThanOrEqual(0);
        expect(nav.right).toBeLessThanOrEqual(width + 1);
      }
    }
  }
});
