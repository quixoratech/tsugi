'use strict';
/* Unit tests for core.js — run with `npm test` (node --test). No dependencies. */
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

test('esc escapes the five HTML metacharacters', () => {
  assert.equal(core.esc('<b>&"\'</b>'), '&#60;b&#62;&#38;&#34;&#39;&#60;/b&#62;');
  assert.equal(core.esc(null), '');
  assert.equal(core.esc(undefined), '');
  assert.equal(core.esc(0), '0');
});

test('safeUrl only allows https', () => {
  assert.equal(core.safeUrl('https://s4.anilist.co/x.jpg'), 'https://s4.anilist.co/x.jpg');
  assert.equal(core.safeUrl('javascript:alert(1)'), '');
  assert.equal(core.safeUrl('http://example.com'), '');
  assert.equal(core.safeUrl('data:text/html,<script>'), '');
  assert.equal(core.safeUrl(null), '');
  assert.equal(core.safeUrl('https://x/"><script>'), 'https://x/&#34;&#62;&#60;script&#62;');
});

test('safeCssUrl refuses anything that could break out of url()', () => {
  assert.equal(core.safeCssUrl('https://s4.anilist.co/a/b/c.jpg'), 'url("https://s4.anilist.co/a/b/c.jpg")');
  assert.equal(core.safeCssUrl("https://x/');background:url(https://evil/t"), '');
  assert.equal(core.safeCssUrl('https://x/a b.jpg'), '');
  assert.equal(core.safeCssUrl('https://x/a\\b.jpg'), '');
  assert.equal(core.safeCssUrl('javascript:alert(1)'), '');
  assert.equal(core.safeCssUrl(''), '');
  assert.equal(core.safeCssUrl(null), '');
});

test('color falls back for anything that is not a 6 digit hex value', () => {
  assert.equal(core.color('#a1b2c3'), '#a1b2c3');
  assert.equal(core.color('red'), '#d3d8d8');
  assert.equal(core.color('#fff'), '#d3d8d8');
  assert.equal(core.color(undefined), '#d3d8d8');
});

test('nameOf is null safe and prefers english', () => {
  assert.equal(core.nameOf({ title: { romaji: 'Shingeki', english: 'Attack on Titan', native: '進撃' } }), 'Attack on Titan');
  assert.equal(core.nameOf({ title: { romaji: 'Shingeki' } }), 'Shingeki');
  assert.equal(core.nameOf({ title: { native: '進撃' } }), '進撃');
  assert.equal(core.nameOf({}), 'Untitled');
  assert.equal(core.nameOf(undefined), 'Untitled');
  assert.equal(core.nameOf(null), 'Untitled');
});

test('plainText keeps line breaks and drops markup', () => {
  assert.equal(core.plainText('<p>One</p><br><p>Two &amp; three</p>'), 'One\nTwo & three');
  assert.equal(core.plainText(''), '');
  assert.equal(core.plainText(null), '');
});

test('epNumber reads the usual episode spellings', () => {
  assert.equal(core.epNumber('Episode 12'), 12);
  assert.equal(core.epNumber('EP. 3'), 3);
  assert.equal(core.epNumber('Episode 007'), 7);
  assert.equal(core.epNumber('#7'), 7);
  assert.equal(core.epNumber('第5話'), 5);
  assert.equal(core.epNumber('Trailer'), null);
  assert.equal(core.epNumber(''), null);
  assert.equal(core.epNumber(undefined), null);
});

test('normalizeAniEpisodes coerces, filters and sorts', () => {
  const out = core.normalizeAniEpisodes([
    { number: '3', title: 'C', available: { dub: true } },
    { number: 1, available: { sub: true } },
    { number: 0 },
    { number: -2 },
    { number: 2 },
    { number: 'x' },
    null,
  ]);
  assert.deepEqual(out.map(e => e.number), [1, 2, 3]);
  assert.equal(out[2].title, 'C');
  assert.equal(out[2].available.dub, true);
  assert.equal(out[0].title, 'Episode 1');
  assert.deepEqual(core.normalizeAniEpisodes('nope'), []);
});

test('resolveEpisode never silently replaces an explicitly requested episode', () => {
  const eps = core.normalizeAniEpisodes([
    { number: 1, available: { sub: true } },
    { number: 2, available: { sub: true, dub: true } },
    { number: 3 },
  ]);
  // requested episode exists
  assert.deepEqual(core.resolveEpisode(eps, 2), { episode: 2, substituted: false, reason: '', available: true });
  // requested episode exists but no source is available: still requested, flagged
  assert.equal(core.resolveEpisode(eps, 3).episode, 3);
  assert.equal(core.resolveEpisode(eps, 3).available, false);
  // requested episode missing: substitute, but say so
  const missing = core.resolveEpisode(eps, 12);
  assert.equal(missing.substituted, true);
  assert.equal(missing.episode, 1);
  assert.match(missing.reason, /Episode 12/);
  // no request at all: start at the first playable episode, quietly
  const none = core.resolveEpisode(eps, 0);
  assert.equal(none.episode, 1);
  assert.equal(none.substituted, false);
  // empty catalogue keeps the request
  assert.equal(core.resolveEpisode([], 7).episode, 7);
});

test('langForEpisode is the single source of truth for sub/dub', () => {
  const both = { available: { sub: true, dub: true } };
  const subOnly = { available: { sub: true } };
  const dubOnly = { available: { dub: true } };
  assert.equal(core.langForEpisode(both, 'dub'), 'dub');
  assert.equal(core.langForEpisode(both, 'sub'), 'sub');
  assert.equal(core.langForEpisode(subOnly, 'dub'), 'sub');
  assert.equal(core.langForEpisode(dubOnly, 'sub'), 'dub');
  assert.equal(core.langForEpisode(null, 'dub'), 'dub');
  assert.equal(core.langForEpisode({}, undefined), 'sub');
});

test('adaptAniState maps the AniPM player state and reports missing fields', () => {
  const full = core.adaptAniState({ episode: 4, currentTime: 12.5, duration: 1440, lang: 'dub', playing: true });
  assert.deepEqual(full, { episode: 4, time: 12.5, duration: 1440, lang: 'dub', playing: true, missing: [] });

  // alternative field names the SDK may use
  const alt = core.adaptAniState({ currentEpisode: 2, position: 5, totalTime: 60, paused: false });
  assert.equal(alt.episode, 2);
  assert.equal(alt.time, 5);
  assert.equal(alt.duration, 60);
  assert.equal(alt.playing, true);

  const empty = core.adaptAniState({});
  assert.deepEqual(empty.missing, ['episode', 'duration']);
  assert.deepEqual(core.adaptAniState(null).missing, ['episode', 'duration']);
  assert.equal(core.adaptAniState({ lang: 'nope' }).lang, '');
});

test('sources parses the official YouTube link shapes', () => {
  const media = {
    externalLinks: [
      { site: 'YouTube', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', type: 'STREAMING' },
      { site: 'youtube', url: 'https://youtu.be/abcdefghijk', type: 'STREAMING', notes: 'Muse Asia' },
      { site: 'YouTube', url: 'https://www.youtube.com/playlist?list=PL1234567890' },
      { site: 'YouTube', url: 'https://www.youtube.com/embed/zzzzzzzzzzz' },
      { site: 'YouTube', url: 'https://www.youtube.com/@somechannel', notes: 'Channel' },
      { site: 'YouTube', url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', isDisabled: true },
      { site: 'Crunchyroll', url: 'https://crunchyroll.com/x' },
      { site: 'YouTube', url: 'http://www.youtube.com/watch?v=bbbbbbbbbbb' },
    ],
  };
  const out = core.sources(media);
  // 6 survive: watch, youtu.be, playlist, embed, channel, and the http link (upgraded).
  // The disabled link and the Crunchyroll link are dropped.
  assert.equal(out.length, 6);
  assert.equal(out[0].video, 'dQw4w9WgXcQ');
  assert.equal(out[0].embedCapable, true);
  assert.equal(out[1].video, 'abcdefghijk');
  assert.equal(out[1].name, 'Muse Asia');
  assert.equal(out[2].listId, 'PL1234567890');
  assert.equal(out[2].key, 'PL1234567890');
  assert.equal(out[3].video, 'zzzzzzzzzzz');
  assert.equal(out[3].embedCapable, true);
  // a channel link is kept but cannot be embedded
  assert.equal(out[4].embedCapable, false);
  // http is upgraded to https
  assert.equal(out[5].url, 'https://www.youtube.com/watch?v=bbbbbbbbbbb');
  assert.deepEqual(core.sources(null), []);
  assert.deepEqual(core.sources({}), []);
});

test('services lists streaming links that are not YouTube', () => {
  const out = core.services({
    externalLinks: [
      { site: 'Crunchyroll', url: 'https://crunchyroll.com/a', type: 'STREAMING' },
      { site: 'Netflix', url: 'https://netflix.com/b', type: 'STREAMING', isDisabled: true },
      { site: 'YouTube', url: 'https://youtu.be/abcdefghijk', type: 'STREAMING' },
      { site: 'Official Site', url: 'https://x', type: 'OTHER' },
    ],
  });
  assert.deepEqual(out.map(s => s.site), ['Crunchyroll']);
});

test('cleanEntry validates and clamps saved list rows', () => {
  const good = core.cleanEntry({ id: 1, title: 'X', status: 'watching', episodes: 12, progress: 99, score: 11, duration: 0 });
  assert.equal(good.progress, 12);
  assert.equal(good.score, 0);
  assert.equal(good.duration, 24);
  assert.equal(core.cleanEntry({ id: 1, title: 'X', status: 'nope' }), null);
  assert.equal(core.cleanEntry({ id: '1', title: 'X', status: 'watching' }), null);
  assert.equal(core.cleanEntry({ id: 1, status: 'watching' }), null);
  assert.equal(core.cleanEntry(null), null);
  const noEpisodes = core.cleanEntry({ id: 2, title: 'Y', status: 'planned', progress: 5 });
  assert.equal(noEpisodes.episodes, null);
  assert.equal(noEpisodes.progress, 5);
});

test('parseList survives corrupt and hostile storage', () => {
  assert.equal(core.parseList('not json').size, 0);
  assert.equal(core.parseList('{"a":1}').size, 0);
  assert.equal(core.parseList(null).size, 0);
  assert.equal(core.parseList('').size, 0);
  assert.equal(core.parseList('[null,3,"x"]').size, 0);
  const ok = core.parseList(JSON.stringify([{ id: 1, title: 'A', status: 'planned' }, { id: 2, title: 'B', status: 'bogus' }]));
  assert.deepEqual([...ok.keys()], [1]);
});

test('export and import round trip, including legacy bare arrays', () => {
  const entries = [
    { id: 1, title: 'A', status: 'watching', episodes: 12, progress: 3, score: 8 },
    { id: 2, title: 'B', status: 'planned', episodes: null, progress: 0, score: 0 },
  ].map(core.cleanEntry);
  const text = JSON.stringify(core.listDocument(entries, 1700000000000), null, 2);
  const doc = JSON.parse(text);
  assert.equal(doc.app, 'tsugi');
  assert.equal(doc.version, 1);
  assert.equal(doc.items.length, 2);

  const back = core.parseListDocument(text);
  assert.equal(back.legacy, false);
  assert.equal(back.items.length, 2);
  assert.equal(back.items[0].progress, 3);

  // An old export (a bare array) still imports.
  const legacy = core.parseListDocument(JSON.stringify(entries));
  assert.equal(legacy.legacy, true);
  assert.equal(legacy.items.length, 2);

  // A junk file is rejected.
  assert.throws(() => core.parseListDocument('{"nope":true}'));
  assert.throws(() => core.parseListDocument('not json'));
  assert.throws(() => core.parseListDocument(JSON.stringify([{ id: 'x' }])));
  // An empty export is valid.
  assert.equal(core.parseListDocument('[]').items.length, 0);
});

test('parsePast cleans history and never throws', () => {
  assert.deepEqual(core.parsePast('junk'), {});
  assert.deepEqual(core.parsePast('[]'), {});
  assert.deepEqual(core.parsePast(null), {});
  const past = core.parsePast(JSON.stringify({
    '5': { id: 5, title: 'A', provider: 'anipm', episode: 3, at: 10, seen: [1, 2], eps: { 1: [1, 2] } },
    bad: { id: 'nope', title: 'B' },
    '6': { id: 6, title: 'C', at: 'soon' },
  }));
  assert.deepEqual(Object.keys(past).sort(), ['5', '6']);
  assert.deepEqual(past[5].seen, [1, 2]);
  assert.equal(past[6].at, 0);
  assert.deepEqual(past[6].seen, []);
});

test('dismissing Continue Watching is undone by watching again', () => {
  const old = { id: 9, title: 'A', provider: 'anipm', episode: 2, at: 1, hide: true, seen: [1] };
  const merged = core.historyEntry(old, { episode: 3, at: 2 });
  assert.equal(merged.hide, false);
  assert.equal(merged.episode, 3);
  assert.deepEqual(merged.seen, [1], 'other history fields survive');

  const past = {
    1: { id: 1, title: 'Shown', provider: 'anipm', episode: 1, at: 30 },
    2: { id: 2, title: 'Hidden', provider: 'anipm', episode: 1, at: 40, hide: true },
    3: { id: 3, title: 'Older', vid: 'abcdefghijk', at: 10 },
    4: { id: 4, title: 'Never played', at: 50 },
  };
  assert.deepEqual(core.continueItems(past).map(e => e.id), [1, 3]);
  assert.deepEqual(core.continueItems(past, 1).map(e => e.id), [1]);
  assert.deepEqual(core.historyItems(past).map(e => e.id), [2, 1, 3]);
});

test('browseHash and parseBrowseFilters round trip', () => {
  assert.equal(core.browseHash({ tab: 'trending' }), '#/browse');
  assert.equal(core.browseHash({ tab: 'popular' }), '#/browse?tab=popular');
  assert.equal(core.browseHash({ tab: 'trending', q: 'a b' }), '#/browse?q=a+b');
  const f = { tab: 'free', q: 'onepiece', genre: 'Action', format: 'TV', year: '2024' };
  assert.deepEqual(core.parseBrowseFilters(core.browseHash(f).split('?')[1]), f);
});

test('parseBrowseFilters rejects values the UI never offers', () => {
  assert.deepEqual(core.parseBrowseFilters(''), { tab: 'trending', q: '', genre: '', format: '', year: '' });
  assert.deepEqual(core.parseBrowseFilters('?tab=nope&genre=Hentai&format=XXX&year=1200'),
    { tab: 'trending', q: '', genre: '', format: '', year: '' });
  assert.equal(core.parseBrowseFilters('?year=2024').year, '2024');
  assert.equal(core.parseBrowseFilters('?format=TV_SHORT').format, 'TV_SHORT');
  assert.equal(core.parseBrowseFilters('?q=' + 'x'.repeat(200)).q.length, 80);
});

test('seasonAt rolls over at the year boundary', () => {
  // October-December is FALL; the next season rolls into the new year.
  assert.deepEqual(core.seasonAt(0, new Date('2026-12-24T00:00:00Z')), { season: 'FALL', year: 2026 });
  assert.deepEqual(core.seasonAt(1, new Date('2026-12-24T00:00:00Z')), { season: 'WINTER', year: 2027 });
  assert.deepEqual(core.seasonAt(0, new Date('2026-01-05T00:00:00Z')), { season: 'WINTER', year: 2026 });
  assert.deepEqual(core.seasonAt(-1, new Date('2026-01-05T00:00:00Z')), { season: 'FALL', year: 2025 });
  assert.deepEqual(core.seasonAt(0, new Date('2026-04-01T00:00:00Z')), { season: 'SPRING', year: 2026 });
});

test('wait and ago render friendly times', () => {
  const t = 1_700_000_000_000;
  assert.equal(core.wait(t + 90_000, t), 'in 1 min 30 s');
  assert.equal(core.wait(t + 3 * 3600_000 + 60_000, t), 'in 3 h 1 min');
  assert.equal(core.wait(t, t), 'Aired');
  assert.equal(core.wait(t + 5000, t), 'in 0 min 5 s');
  assert.equal(core.ago(t - 5 * 60_000, t), '5 min ago');
  assert.equal(core.ago(t - 3 * 3600_000, t), '3 h ago');
  assert.equal(core.ago(t - 3 * 86400_000, t), '3 d ago');
  assert.equal(core.mmss(75), '1:15');
  assert.equal(core.mmss(9), '0:09');
});

test('collectAirings paginates, de-duplicates and reports truncation', async () => {
  const page = items => ({ items, hasNextPage: false });
  const rows = n => [{ media: { id: n }, episode: 1, airingAt: n }];

  const single = await core.collectAirings(async () => page(rows(1)));
  assert.equal(single.items.length, 1);
  assert.equal(single.truncated, false);

  const seenPages = [];
  const multi = await core.collectAirings(async p => {
    seenPages.push(p);
    return { items: [...rows(p * 10), ...rows(p * 10 + 1)], hasNextPage: p < 3 };
  });
  assert.deepEqual(seenPages, [1, 2, 3]);
  assert.equal(multi.items.length, 6);
  assert.equal(multi.truncated, false);

  // repeats across pages are dropped
  const dupes = await core.collectAirings(async p => ({ items: rows(1), hasNextPage: p < 2 }));
  assert.equal(dupes.items.length, 1);

  // a permanently "has next page" API stops at maxPages and says so
  const endless = await core.collectAirings(async p => ({ items: rows(p), hasNextPage: true }), { maxPages: 4 });
  assert.equal(endless.items.length, 4);
  assert.equal(endless.truncated, true);

  // malformed page data is survivable
  const broken = await core.collectAirings(async () => ({}));
  assert.equal(broken.items.length, 0);
  assert.equal(broken.truncated, false);

  assert.deepEqual(core.chunk([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

test('scheduleIdle calls requestIdleCallback as a window method', () => {
  const calls = [];
  const win = {
    requestIdleCallback(fn, opts) {
      calls.push({ self: this, opts });
      fn();
      return 1;
    },
    setTimeout,
  };
  let ran = 0;
  assert.equal(core.scheduleIdle(() => ran++, win, 1234), true);
  assert.equal(ran, 1);
  assert.equal(calls[0].self, win, 'must not be called detached from window');
  assert.deepEqual(calls[0].opts, { timeout: 1234 });

  // browsers without requestIdleCallback still get the work done
  const plain = { setTimeout: fn => { fn(); return 2; } };
  let ran2 = 0;
  assert.equal(core.scheduleIdle(() => ran2++, plain), false);
  assert.equal(ran2, 1);

  // a throwing implementation must not lose the write either
  const angry = { requestIdleCallback() { throw new TypeError('Illegal invocation'); }, setTimeout: fn => { fn(); } };
  let ran3 = 0;
  assert.equal(core.scheduleIdle(() => ran3++, angry), false);
  assert.equal(ran3, 1);
});

test('motion and density preferences are validated, never trusted', () => {
  // Anything unrecognised falls back to the default, so a corrupted value cannot
  // leave the site in an unreadable state.
  assert.equal(core.parseMotion('full'), 'full');
  assert.equal(core.parseMotion('calm'), 'calm');
  assert.equal(core.parseMotion('minimal'), 'minimal');
  assert.equal(core.parseMotion('ludicrous'), 'full');
  assert.equal(core.parseMotion(null), 'full');
  assert.equal(core.parseDensity('compact'), 'compact');
  assert.equal(core.parseDensity('comfortable'), 'comfortable');
  assert.equal(core.parseDensity('tiny'), 'comfortable');
  assert.deepEqual(core.MOTION_MODES, ['full', 'calm', 'minimal']);
  assert.deepEqual(core.DENSITIES, ['comfortable', 'compact']);
});

test('createMotion keeps the system setting as a ceiling and survives blocked storage', () => {
  const store = v => ({ get: () => v });
  const reading = m => ({ get mode() { return m; }, get system() { return false; }, get calm() { return m !== 'full'; }, get minimal() { return m === 'minimal'; } });
  assert.equal(core.createMotion(store('calm')).calm, true);
  assert.equal(core.createMotion(store('full')).calm, false);
  assert.equal(core.createMotion(store('minimal')).minimal, true);

  // Storage that throws (private modes) must not break the first paint.
  const angry = { get() { throw new Error('blocked'); } };
  const motion = core.createMotion(angry);
  assert.equal(motion.mode, 'full');
  assert.equal(motion.calm, false, 'no system query in Node, so full motion is the default');
  assert.equal(motion.set('calm'), 'calm');
  assert.equal(motion.mode, 'calm');
  assert.equal(motion.set('nonsense'), 'full');

  // A matching system query makes "full" calm anyway.
  const original = globalThis.matchMedia;
  globalThis.matchMedia = () => ({ matches: true });
  const systems = core.createMotion(store('full'));
  assert.equal(systems.calm, true);
  assert.equal(systems.system, true);
  assert.equal(systems.minimal, false, 'the system asks for less motion, not for none');
  globalThis.matchMedia = original;
  void reading;
});

test('recently viewed stays short, unique and free of junk', () => {
  const good = [{ id: 1, title: 'One Piece', cover: 'https://s4.anilist.co/a.jpg', at: 10 }];
  assert.deepEqual(core.parseRecent(JSON.stringify(good)), good);
  // Duplicates collapse to the first (newest) copy.
  assert.deepEqual(core.parseRecent([good[0], good[0]]), good);
  // Junk entries are dropped, not repaired into something odd.
  for (const junk of [[{ id: 'x', title: 'A' }], [{ id: 2 }], [{ id: 2, title: '   ' }], [null], ['x'], [1, 2]]) {
    assert.deepEqual(core.parseRecent(junk), []);
  }
  assert.deepEqual(core.parseRecent('not json'), []);
  assert.deepEqual(core.parseRecent(null), []);
  // Non-https artwork is not kept: it could never be shown anyway.
  assert.equal(core.parseRecent([{ id: 3, title: 'B', cover: 'http://x/y.jpg' }])[0].cover, '');
  // Newest first, one entry per id, capped.
  let items = [];
  for (let i = 1; i <= core.RECENT_MAX + 5; i++) items = core.pushRecent(items, { id: i, title: `T${i}`, cover: '', at: i });
  assert.equal(items.length, core.RECENT_MAX);
  assert.equal(items[0].id, core.RECENT_MAX + 5);
  items = core.pushRecent(items, { id: 3, title: 'T3 again', cover: '', at: 99 });
  assert.equal(items[0].id, 3, 're-opening a title moves it to the front');
  assert.equal(items.filter(e => e.id === 3).length, 1);
  assert.deepEqual(core.pushRecent([], { id: 0, title: 'no id' }), []);
});
