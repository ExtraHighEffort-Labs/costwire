// Runs before anything is drawn, so the page never flashes in the wrong colors.
(() => {
  const root = document.documentElement;
  // The demo can live next to the real dashboard, under /demo.
  const demo = /^\/demo(\/|$)/.test(location.pathname);
  root.dataset.base = demo ? '/demo' : '';
  if (demo) root.dataset.leave = '/';
  try {
    const wanted = localStorage.getItem('costwire:theme');
    if (wanted === 'light' || wanted === 'dark') document.querySelector('meta[name="color-scheme"]').content = wanted;
  } catch {
    // Storage is switched off: follow the system.
  }
})();
