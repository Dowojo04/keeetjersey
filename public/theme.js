// Light and dark mode. Follows the device setting until the shopper picks one.
(function () {
  var KEY = 'kj_theme';
  var root = document.documentElement;
  var saved;
  try { saved = localStorage.getItem(KEY); } catch (e) { /* storage off */ }
  if (saved === 'dark' || saved === 'light') root.dataset.theme = saved;
  var media = window.matchMedia('(prefers-color-scheme: dark)');
  function current() { return root.dataset.theme || (media.matches ? 'dark' : 'light'); }
  function label() {
    var dark = current() === 'dark';
    document.querySelectorAll('[data-theme-toggle]').forEach(function (b) {
      b.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
      b.title = dark ? 'Light mode' : 'Dark mode';
    });
  }
  document.addEventListener('DOMContentLoaded', function () {
    label();
    document.querySelectorAll('[data-theme-toggle]').forEach(function (b) {
      b.addEventListener('click', function () {
        var next = current() === 'dark' ? 'light' : 'dark';
        root.dataset.theme = next;
        try { localStorage.setItem(KEY, next); } catch (e) { /* storage off */ }
        label();
      });
    });
  });
  media.addEventListener && media.addEventListener('change', label);
})();
