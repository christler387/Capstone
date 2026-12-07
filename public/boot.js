// Start-up safety net: runs before the app. If a browser holds an old copy of the page, the new files
// cannot be found and the app stops loading. This reloads once to get the current version, then shows
// a message with a Try again button if the app still does not start.
(function () {
  var message = document.getElementById('boot-error');
  var reloadKey = 'skyrun-reloaded';

  function reloadOnce() {
    try {
      if (sessionStorage.getItem(reloadKey)) return;
      sessionStorage.setItem(reloadKey, '1');
    } catch (error) {
      // Private browsing may block storage; a reload is still safe.
    }
    location.reload();
  }

  // A file for a screen could not be loaded: the page is out of date.
  window.addEventListener('vite:preloadError', reloadOnce);
  var retry = document.getElementById('boot-retry');
  if (retry) retry.addEventListener('click', function () { location.reload(); });
  setTimeout(function () {
    if (!document.body.hasAttribute('data-app-ready') && message) message.hidden = false;
  }, 10000);
})();
