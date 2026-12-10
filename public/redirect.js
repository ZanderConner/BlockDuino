// GitHub Pages has no single-page-app routing: unknown paths get 404.html,
// which loads this script to send the browser back to the app shell. The
// ?query (e.g. ?mode=advanced) and #fragment are kept.
(function () {
  var script = document.currentScript;
  var base = script ? new URL('.', script.src).pathname : '/';
  location.replace(base + location.search + location.hash);
})();
