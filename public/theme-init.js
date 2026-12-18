// Runs before the app. Reads the saved theme choice (system, light or dark) and applies it.
(function () {
  var pref = 'system';
  try { pref = localStorage.getItem('rbr_theme') || 'system'; } catch (e) {}
  var dark = pref === 'dark' || (pref === 'system' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
})();
