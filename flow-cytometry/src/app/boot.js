/* Start the app once every step has registered its view. */
(function (FC) {
  'use strict';
  FC.app.engine.ready.then((mode) => {
    const el = document.getElementById('engine-mode');
    if (el) {
      el.textContent = mode === 'worker'
        ? 'analysis runs in a background worker'
        : 'analysis runs on the page (background worker unavailable; large data sets may be slower)';
    }
  });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', FC.app.render);
  else FC.app.render();
})(self.FC);
