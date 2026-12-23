'use strict';
/* ---------- Search suggestions ---------- */

const HINTS = 6;
let typing = 0, hintRun = 0, hintAt = -1;

function closeHints() {
  clearTimeout(typing);
  hintRun++;
  hintAt = -1;
  $('hints').hidden = true;
  $('q').setAttribute('aria-expanded', 'false');
  $('q').removeAttribute('aria-activedescendant');
}
function openHints(html) {
  hintAt = -1;
  $('hints').innerHTML = html;
  $('hints').hidden = false;
  $('q').setAttribute('aria-expanded', 'true');
}
const seeAll = q => `<a role="option" id="hint-all" class="hint-all" tabindex="-1" href="${esc(browseHash({ tab: 'trending', q }))}">See all results for “${esc(q)}”</a>`;

async function suggest() {
  const q = $('q').value.trim(), run = ++hintRun;
  if (q.length < 2) return closeHints();
  try {
    const { Page } = await gql(`query($q:String){Page(perPage:${HINTS}){media(type:ANIME,isAdult:false,search:$q,sort:SEARCH_MATCH){${CARD}}}}`, { q });
    if (run !== hintRun || document.activeElement !== $('q')) return;
    Page.media.forEach(m => known.set(m.id, m));
    openHints(Page.media.map(m => `<a role="option" id="hint-${m.id}" tabindex="-1" href="#/anime/${m.id}"><img src="${safeUrl(m.coverImage.medium)}" alt=""><span><b>${esc(nameOf(m))}</b><small>${esc(metaLine(m))}</small></span></a>`).join('')
      + (Page.media.length ? seeAll(q) : '<p>No anime matches. Try another spelling.</p>'));
  } catch (err) {
    if (run === hintRun) openHints(`<p>${esc(err.message)}</p>`);
  }
}
function runSearch() {
  const q = $('q').value.trim();
  closeHints();
  if (q === filters.q && view === 'browse') return;
  setFilters({ q }, view === 'browse' && !!filters.q);
}

$('q').addEventListener('input', () => {
  clearTimeout(typing);
  if (!$('q').value.trim()) {
    closeHints();
    if (view === 'browse' && filters.q) runSearch(); // the box was cleared
    return;
  }
  typing = setTimeout(suggest, 350);
});
$('q').addEventListener('keydown', ev => {
  const items = $('hints').hidden ? [] : [...$('hints').querySelectorAll('[role=option]')];
  if (ev.key === 'Escape' && !$('hints').hidden) { ev.preventDefault(); return closeHints(); }
  if (ev.key === 'Enter' && items[hintAt]) { ev.preventDefault(); items[hintAt].click(); return; }
  // Some previews block form submission, so Enter searches directly. Skip it while an input method is composing.
  if (ev.key === 'Enter' && !ev.isComposing) { ev.preventDefault(); return runSearch(); }
  if (!items.length || !['ArrowDown', 'ArrowUp'].includes(ev.key)) return;
  ev.preventDefault();
  // One extra stop puts the cursor back in the box.
  const n = items.length + 1;
  hintAt = (hintAt + 1 + (ev.key === 'ArrowDown' ? 1 : -1) + n) % n - 1;
  items.forEach((el, i) => el.setAttribute('aria-selected', i === hintAt));
  if (items[hintAt]) $('q').setAttribute('aria-activedescendant', items[hintAt].id); else $('q').removeAttribute('aria-activedescendant');
});
$('search').addEventListener('submit', ev => { ev.preventDefault(); runSearch(); });
document.addEventListener('pointerdown', ev => { if (!ev.target.closest('#search')) closeHints(); });
$('search').addEventListener('focusout', ev => { if (!$('search').contains(ev.relatedTarget)) setTimeout(() => { if (!$('search').contains(document.activeElement)) closeHints(); }, 200); });
$('hints').addEventListener('click', ev => { if (ev.target.closest('a')) { closeHints(); $('q').blur(); } });
