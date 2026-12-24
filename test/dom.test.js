'use strict';
/* Static contracts for the pages and scripts. These catch the class of bug that has no
   runtime error: a missing element, a selector that nothing renders, a stale cache
   version, or a host that is not allowed by the Content Security Policy. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const exists = f => fs.existsSync(path.join(ROOT, f));

const SCRIPTS = ['core.js', 'app.js', 'fx.js', 'ui.js', 'home.js', 'watch.js', 'search.js', 'pages.js', 'main.js'];
const JS_FILES = [...SCRIPTS, 'theme.js', 'sw.js'];
const SOURCES = Object.fromEntries(JS_FILES.map(f => [f, read(f)]));
const INDEX = read('index.html');
const NOTFOUND = read('404.html');

const allJs = () => Object.values(SOURCES).join('\n');

test('every element the scripts look up exists in the markup or is created by a script', () => {
  // ids that exist in the two pages...
  const htmlIds = new Set([...`${INDEX}\n${NOTFOUND}`.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
  // ...plus ids any script writes into the document as a string
  for (const m of allJs().matchAll(/\bid="([A-Za-z][\w-]*)"/g)) htmlIds.add(m[1]);

  const missing = [];
  for (const [file, src] of Object.entries(SOURCES)) {
    for (const m of src.matchAll(/\$\('([^']+)'\)/g)) {
      if (!htmlIds.has(m[1])) missing.push(`${file}: $('${m[1]}')`);
    }
  }
  assert.deepEqual(missing, [], 'these lookups would return null at runtime');
});

test('every data-* attribute a script selects is actually rendered somewhere', () => {
  // Producers: markup in the HTML or in a script template, and `dataset.x =` assignments.
  const produced = new Set();
  for (const m of `${INDEX}\n${NOTFOUND}`.matchAll(/\bdata-([a-z0-9-]+)/g)) produced.add(m[1]);
  for (const src of Object.values(SOURCES)) {
    // `data-add="${id}"` and bare `data-close` are both rendered attributes; a selector
    // such as `[data-close]` is followed by `]` and is therefore not a producer.
    for (const m of src.matchAll(/\bdata-([a-z0-9-]+)(?=[\s>=])/g)) produced.add(m[1]);
    for (const m of src.matchAll(/\.dataset\.([A-Za-z0-9]+)\s*=/g)) {
      produced.add(m[1].replace(/[A-Z]/g, c => '-' + c.toLowerCase()));
    }
  }

  const unused = new Set();
  for (const [file, src] of Object.entries(SOURCES)) {
    for (const m of src.matchAll(/\[data-([a-z0-9-]+)/g)) {
      if (!produced.has(m[1])) unused.add(`${file}: [data-${m[1]}]`);
    }
  }
  // Dead selectors were a real class of bug here (the old YouTube fallback controls);
  // this keeps them from coming back.
  assert.deepEqual([...unused].sort(), [], 'selectors that match nothing');
});

test('every local file referenced by the pages exists', () => {
  const refs = new Set();
  for (const html of [INDEX, NOTFOUND]) {
    for (const m of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) {
      const url = m[1];
      if (/^(?:https?:|data:|mailto:|#)/.test(url)) continue;
      const file = url.split('#')[0].split('?')[0].replace(/^\//, '');
      if (file) refs.add(file);
    }
  }
  const missing = [...refs].filter(f => f && !exists(f));
  assert.deepEqual(missing, [], 'broken local references');
});

test('all cache-busting tokens agree and every script is loaded after core.js', () => {
  const tokens = new Set([...INDEX.matchAll(/\?v=([\w.]+)/g)].map(m => m[1]));
  assert.equal(tokens.size, 1, `index.html mixes cache versions: ${[...tokens].join(', ')}`);

  const allScripts = [...INDEX.matchAll(/<script[^>]+src="([^"?]+)/g)].map(m => m[1]);
  // theme.js is inline in <head> on purpose: it sets the theme before the first paint.
  assert.equal(allScripts[0], 'theme.js');
  assert.ok(!/<script[^>]+src="theme\.js[^"]*"[^>]*defer/.test(INDEX), 'theme.js must not be deferred');
  const order = allScripts.filter(f => f !== 'theme.js');
  assert.equal(order[0], 'core.js', 'core.js must load first: every other script reads TsugiCore');
  assert.equal(order[order.length - 1], 'main.js', 'main.js must load last: it starts the app');
  assert.deepEqual(order, SCRIPTS, 'script list drifted from the documented load order');

  // No script file may be missing from the page.
  const shipped = JS_FILES.filter(f => !['theme.js', 'sw.js'].includes(f));
  assert.deepEqual([...order].sort(), [...shipped].sort());
});

test('the CSP is identical in index.html, 404.html and vercel.json, and covers every host used', () => {
  const extract = html => (html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/) || [])[1];
  const meta = extract(INDEX);
  assert.ok(meta, 'index.html needs a Content-Security-Policy meta tag');
  assert.equal(extract(NOTFOUND), meta, '404.html drifted from index.html');

  const vercel = JSON.parse(read('vercel.json'));
  const header = vercel.headers[0].headers.find(h => h.key === 'Content-Security-Policy').value;
  assert.equal(header, meta, 'vercel.json drifted from index.html');
  assert.ok(!/unsafe-eval/.test(meta), 'unsafe-eval must never be needed');
  assert.ok(!/default-src \*/.test(meta), 'no wildcard default-src');

  const directives = Object.fromEntries(meta.split(';').map(part => {
    const [name, ...values] = part.trim().split(/\s+/);
    return [name, values];
  }));
  const allows = (directive, host) => (directives[directive] || directives['default-src'] || []).includes(host);

  // Every external origin the code can touch, with the directive that must allow it.
  const required = [
    ['connect-src', 'https://graphql.anilist.co'],
    ['connect-src', 'https://ani.pm'],
    ['connect-src', 'https://www.youtube.com'],
    ['script-src', 'https://www.youtube.com'],
    ['script-src', 'https://ani.pm'],
    ['frame-src', 'https://www.youtube.com'],
    ['frame-src', 'https://www.youtube-nocookie.com'],
    ['frame-src', 'https://ani.pm'],
    ['media-src', 'blob:'],
    ['worker-src', 'blob:'],
  ];
  for (const [directive, host] of required) {
    assert.ok(allows(directive, host), `${directive} must allow ${host}`);
  }

  // The hosts really do appear in the code, so the list above cannot silently rot.
  const code = allJs();
  for (const host of ['graphql.anilist.co', 'ani.pm', 'www.youtube.com', 'www.youtube-nocookie.com']) {
    assert.ok(code.includes(host), `the code no longer uses ${host}; update this test and the CSP`);
  }
  assert.ok(!/\bhttp:\/\/[a-z]/i.test(code.replace(/\/\^http:\//g, '')), 'mixed-content http:// URL in the source');
});

test('the scripts avoid browser features outside the documented baseline', () => {
  const code = allJs();
  // See README: "Browser support". Each of these needs a newer engine than the baseline.
  const forbidden = [
    ['Object.hasOwn(', 'use Object.prototype.hasOwnProperty.call'],
    ['structuredClone(', 'not available in older WebViews'],
    ['replaceAll(', 'not available before Safari 13.1 / Chrome 85'],
    ['.at(-', 'Array.prototype.at is not in the baseline'],
  ];
  for (const [needle, why] of forbidden) {
    assert.ok(!code.includes(needle), `${needle} is outside the baseline (${why})`);
  }
  // requestIdleCallback must never be called detached from window.
  assert.ok(!/requestIdleCallback \|\| setTimeout/.test(code), 'call requestIdleCallback as a window method (core.scheduleIdle)');
  assert.ok(!/https?:\\\/\\\/\*/.test(code), 'no wildcard hosts in code');
});

test('the shipped pages have the accessibility scaffolding the app relies on', () => {
  assert.match(INDEX, /<html lang="en"/);
  assert.match(INDEX, /class="skip-link" href="#main-content"/);
  assert.match(INDEX, /<main id="main-content" tabindex="-1">/);
  assert.match(INDEX, /<title>[^<]+<\/title>/);
  assert.match(INDEX, /<meta name="viewport"[^>]+width=device-width/);
  assert.match(INDEX, /<dialog id="detail"/);
  assert.match(INDEX, /<div id="toast" role="status"/);
  // Every nav entry points at a route the router knows.
  const routes = new Set(['', 'browse', 'week', 'latest', 'list', 'history', 'genres', 'about', 'privacy', 'terms', 'settings']);
  for (const m of INDEX.matchAll(/href="#\/([a-z]*)/g)) {
    assert.ok(routes.has(m[1]) || m[1].startsWith('browse?') || m[1] === 'watch' || m[1] === 'anime', `unknown route #/${m[1]}`);
  }
});

test('no source file is empty or accidentally truncated', () => {
  for (const f of [...JS_FILES, 'index.html', 'style.css', 'polish.css', 'cinema.css', '404.html', 'vercel.json']) {
    const src = read(f);
    assert.ok(src.trim().length > 100, `${f} looks empty`);
    assert.ok(!/TK_TODO|<<<<<<<|>>>>>>>/.test(src), `${f} has a merge conflict marker`);
  }
});
