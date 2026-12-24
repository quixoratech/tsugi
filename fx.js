'use strict';
/* ---------- Motion. Everything here is skipped when the device asks for reduced motion. ---------- */

/* The motion level is decided in one place (core.js:createMotion): the system's
   prefers-reduced-motion is a ceiling, and Settings can ask for less. `calm` keeps the
   shape every caller already expects - a thing with a live `.matches`. */
const motion = TsugiCore.createMotion(store);
const calm = { get matches() { return motion.calm; } };

/* `lite` is decided once, by the inline bootstrap in <head>, before the page paints: low-memory and
   data-saver devices keep the visual polish but skip expensive decorative effects. */

// Older Android WebViews may not implement IntersectionObserver. Fall back to immediate visibility.
const makeObserver = (callback, options) => 'IntersectionObserver' in window
  ? new IntersectionObserver(callback, options)
  : { observe(target) { callback([{ target, isIntersecting: true }]); }, unobserve() {}, disconnect() {} };

const seenBy = makeObserver(entries => {
  entries.filter(e => e.isIntersecting).forEach((e, i) => {
    e.target.style.transitionDelay = `${Math.min(i, 12) * 45}ms`;
    e.target.classList.remove('pre');
    seenBy.unobserve(e.target);
    setTimeout(() => { e.target.style.transitionDelay = ''; }, 1200);
  });
}, { rootMargin: '0px 0px -40px' });
const REVEAL_ITEMS = '.card:not([data-seen]):not(.skel), .slot:not([data-seen]), .row:not([data-seen]), .past:not([data-seen]), .resume:not([data-seen]), .genre:not([data-seen]), .rail-head:not([data-seen]), .about:not([data-seen]), .out:not([data-seen])';
function reveal(root) {
  if (calm.matches || !root?.querySelectorAll) return;
  const items = [...(root.matches?.(REVEAL_ITEMS) ? [root] : []), ...root.querySelectorAll(REVEAL_ITEMS)];
  items.forEach(el => {
    el.dataset.seen = '';
    el.classList.add('pre');
    seenBy.observe(el);
  });
}

/* Rows deal their posters out once, when they first scroll into view. */
const rowsBy = makeObserver(entries => entries.filter(e => e.isIntersecting).forEach(({ target }) => {
  rowsBy.unobserve(target);
  target.classList.add('enter');
  [...target.querySelectorAll('.card:not(.skel)')].slice(0, 8).forEach((c, i) => { c.style.setProperty('--i', i); c.classList.add('deal'); });
}), { rootMargin: '0px 0px -60px' });
const dealRows = root => { if (!calm.matches && !document.documentElement.classList.contains('lite')) root.querySelectorAll('section').forEach(s => rowsBy.observe(s)); };

/* Posters that were not ready yet fade in when they arrive. */
document.addEventListener('load', ev => ev.target.classList?.remove('wait'), true);
document.addEventListener('error', ev => ev.target.classList?.remove('wait'), true);
if ('MutationObserver' in window) new MutationObserver(list => {
  if (calm.matches) return;
  for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) {
    n.querySelectorAll?.('.card .cover img').forEach(i => { if (!i.complete) i.classList.add('wait'); });
    reveal(n);
  }
}).observe(document.querySelector('main'), { childList: true, subtree: true });

/* A ripple spreads from where a control is pressed. One delegated listener, and the
   element clips it, so no layout work is done per press. */
document.addEventListener('pointerdown', ev => {
  if (calm.matches || motion.minimal) return;
  const b = ev.target.closest?.('.btn, .tool, .icon, .add, .tabs button, .top nav a, .genre, .ep, .seg button, #back-top');
  if (!b || b.disabled) return;
  const r = b.getBoundingClientRect(), i = document.createElement('i');
  i.className = 'ripple';
  i.style.left = `${ev.clientX - r.left}px`;
  i.style.top = `${ev.clientY - r.top}px`;
  b.append(i);
  setTimeout(() => i.remove(), 600);
}, { passive: true });

/* If the first scrolls drop too many frames, switch to light mode for the rest of the visit. */
let frames = 0, slow = 0, last = 0, watching = false;
addEventListener('scroll', () => {
  if (watching || frames > 90 || document.documentElement.classList.contains('lite')) return;
  watching = true;
  last = performance.now();
  const until = last + 500;
  requestAnimationFrame(function step(t) {
    frames++;
    if (t - last > 34) slow++;
    last = t;
    if (t < until) return requestAnimationFrame(step);
    watching = false;
    if (frames > 40 && slow / frames > .2) document.documentElement.classList.add('lite');
  });
}, { passive: true });

/* The dark marker slides from the previous tab to the pressed one. */
const pillAt = new Map();
function pill(box) {
  const on = box.querySelector('[aria-pressed=true]');
  if (!on || !on.offsetWidth) return pillAt.delete(box.id);
  const now = { left: on.offsetLeft, width: on.offsetWidth }, was = pillAt.get(box.id);
  pillAt.set(box.id, now);
  if (on.offsetLeft < box.scrollLeft || on.offsetLeft + on.offsetWidth > box.scrollLeft + box.clientWidth) box.scrollLeft = on.offsetLeft - 20;
  const mark = document.createElement('i');
  mark.className = 'pill';
  mark.style.cssText = `left:${now.left}px;width:${now.width}px`;
  box.append(mark);
  if (was && was.left !== now.left && !calm.matches) {
    mark.animate([{ left: `${was.left}px`, width: `${was.width}px` }, { left: `${now.left}px`, width: `${now.width}px` }], { duration: 380, easing: 'cubic-bezier(.3,1.3,.5,1)' });
  }
}

function countUp(el, from, to) {
  if (calm.matches || from === to) return;
  const start = performance.now(), whole = Number.isInteger(to);
  const tick = t => {
    const k = Math.min(1, (t - start) / 700), v = from + (to - from) * (1 - (1 - k) ** 3);
    el.textContent = k === 1 ? to : whole ? Math.round(v) : v.toFixed(1);
    if (k < 1 && el.isConnected) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* Posters lean toward the pointer. */
if (window.matchMedia?.('(hover: hover) and (pointer: fine)').matches && !document.documentElement.classList.contains('lite')) {
  document.addEventListener('pointermove', ev => {
    const c = !calm.matches && ev.target.closest?.('.card .cover');
    if (!c) return;
    const r = c.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height;
    c.style.setProperty('--ry', `${(x - .5) * 16}deg`);
    c.style.setProperty('--rx', `${(.5 - y) * 12}deg`);
    c.style.setProperty('--gx', `${x * 100}%`);
    c.style.setProperty('--gy', `${y * 100}%`);
  }, { passive: true });
}

function celebrate(title) {
  toast(`Finished ${title}!`);
  if (calm.matches) return;
  const box = document.createElement('div');
  box.className = 'confetti';
  (dialogOpen() ? detail : document.body).append(box);
  const colors = ['#ff5a44', '#ffd23f', '#7c94ff', '#f4f5fb', '#3fd0a4'];
  const pieces = document.documentElement.classList.contains('lite') ? 28 : 70;
  for (let i = 0; i < pieces; i++) {
    const p = document.createElement('i');
    const a = Math.random() * Math.PI * 2, d = 120 + Math.random() * 380;
    p.style.background = colors[i % colors.length];
    box.append(p);
    p.animate([
      { transform: 'translate(0,0) rotate(0)', opacity: 1 },
      { transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d - 160}px) rotate(${Math.random() * 540}deg)`, opacity: 1, offset: .45 },
      { transform: `translate(${Math.cos(a) * d * 1.2}px,${innerHeight * .7}px) rotate(${Math.random() * 1200}deg)`, opacity: 0 },
    ], { duration: 1500 + Math.random() * 900, easing: 'cubic-bezier(.15,.7,.4,1)', fill: 'forwards' });
  }
  setTimeout(() => box.remove(), 2600);
}

/* Runs a page change; the poster you pressed grows into the details panel, and shrinks back on closing. */
let pressed = null;
document.addEventListener('click', ev => {
  const a = ev.target.closest('a[href^="#/anime/"]');
  pressed = a ? a.querySelector('.cover, img') : null;
}, true);
function morph(change) {
  if (!document.startViewTransition || calm.matches || document.hidden) return change();
  const opening = location.hash.startsWith('#/anime/');
  const oldId = dialogOpen() && detailMedia?.id;
  const from = opening ? pressed : detail.querySelector('.d-cover');
  if (from?.isConnected) from.style.viewTransitionName = 'poster';
  let to;
  const t = document.startViewTransition(() => {
    if (from) from.style.viewTransitionName = '';
    change();
    to = opening ? detail.querySelector('.d-cover') : oldId && document.querySelector(`main section:not([hidden]) .card a[href="#/anime/${oldId}"] .cover`);
    if (from && to) to.style.viewTransitionName = 'poster';
  });
  t.ready.catch(() => {});
  t.finished.catch(() => {}).then(() => { if (to) to.style.viewTransitionName = ''; });
  pressed = null;
}
