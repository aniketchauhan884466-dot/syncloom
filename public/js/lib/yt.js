/* Loads the official YouTube IFrame Player API on demand. */
(function () {
  var pending = null;

  function load() {
    if (window.YT && typeof window.YT.Player === 'function') return Promise.resolve(window.YT);
    if (pending) return pending;
    pending = new Promise(function (resolve, reject) {
      var settled = false;
      var finish = function (fn, value) {
        if (settled) return;
        settled = true;
        fn(value);
      };
      var previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () {
        if (typeof previous === 'function') {
          try { previous(); } catch (error) { /* ignore third-party callback errors */ }
        }
        finish(resolve, window.YT);
      };
      var script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = function () {
        finish(reject, new Error('The YouTube IFrame API could not be loaded. A content blocker or network rule may be blocking youtube.com.'));
      };
      document.head.appendChild(script);
      setTimeout(function () {
        if (window.YT && typeof window.YT.Player === 'function') finish(resolve, window.YT);
        else finish(reject, new Error('Timed out waiting for the YouTube IFrame API (15 s).'));
      }, 15000);
    });
    return pending;
  }

  window.SyncLoomYT = { load: load };
})();
