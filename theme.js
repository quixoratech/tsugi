// Loaded in <head> so the page never flashes the wrong theme.
try { document.documentElement.dataset.theme = localStorage.getItem('tsugi-theme') === 'light' ? 'light' : 'dark'; } catch { /* storage blocked: dark */ }

// Weak phones and data-saver get the same site without blur, glow and slow pans.
{
  const net = navigator.connection || {};
  if (navigator.deviceMemory <= 4 || navigator.hardwareConcurrency <= 4 || net.saveData || /2g|3g/.test(net.effectiveType || '')) document.documentElement.classList.add('lite');
}
