// Loaded in <head> so the page never flashes the wrong theme, density or motion level.
try { document.documentElement.dataset.theme = localStorage.getItem('tsugi-theme') === 'light' ? 'light' : 'dark'; } catch { /* storage blocked: dark */ }

// Saved viewing preferences (see Settings). Read here, not in ui.js, so the first paint
// already uses the right card density and honours the chosen motion level.
try {
  const root = document.documentElement;
  root.dataset.density = localStorage.getItem('tsugi-density') === 'compact' ? 'compact' : 'comfortable';
  const motion = localStorage.getItem('tsugi-motion');
  root.dataset.motion = motion === 'calm' || motion === 'minimal' ? motion : 'full';
} catch { /* storage blocked: the defaults are fine */ }

// Weak phones and data-saver get the same site without blur, glow and slow pans.
{
  const net = navigator.connection || {};
  if (navigator.deviceMemory <= 4 || navigator.hardwareConcurrency <= 4 || net.saveData || /2g|3g/.test(net.effectiveType || '')) document.documentElement.classList.add('lite');
}
