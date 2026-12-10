/* Tiny test runner. Open tests/tests.html in a browser (works from file://).
 * Results are shown on the page and stored in window.__testResults. */
(function () {
  'use strict';
  const tests = [];
  let currentSuite = '';

  self.suite = (name) => { currentSuite = name; };
  self.test = (name, fn) => tests.push({ suite: currentSuite, name, fn });

  function fmt(v) {
    try { return JSON.stringify(v); } catch (e) { return String(v); }
  }

  self.assert = {
    ok(v, msg) { if (!v) throw new Error(msg || 'expected truthy, got ' + fmt(v)); },
    equal(a, b, msg) {
      if (a !== b) throw new Error((msg ? msg + ': ' : '') + 'expected ' + fmt(b) + ', got ' + fmt(a));
    },
    close(a, b, tol, msg) {
      tol = tol === undefined ? 1e-9 : tol;
      const d = Math.abs(a - b);
      if (!(d <= tol * Math.max(1, Math.abs(b)))) {
        throw new Error((msg ? msg + ': ' : '') + 'expected ' + b + ' ± ' + tol + ', got ' + a);
      }
    },
    arrayClose(a, b, tol, msg) {
      if (a.length !== b.length) throw new Error((msg ? msg + ': ' : '') + 'length ' + a.length + ' != ' + b.length);
      for (let i = 0; i < a.length; i++) self.assert.close(a[i], b[i], tol, (msg || '') + '[' + i + ']');
    },
    throws(fn, pattern, msg) {
      let threw = false;
      try { fn(); } catch (e) {
        threw = true;
        if (pattern && !pattern.test(e.message)) {
          throw new Error((msg ? msg + ': ' : '') + 'error message "' + e.message + '" does not match ' + pattern);
        }
      }
      if (!threw) throw new Error((msg ? msg + ': ' : '') + 'expected an error');
    },
    match(s, pattern, msg) {
      if (!pattern.test(s)) throw new Error((msg ? msg + ': ' : '') + fmt(s) + ' does not match ' + pattern);
    },
  };

  self.runTests = async function () {
    const out = document.getElementById('results');
    const failures = [];
    let passed = 0;
    let lastSuite = null;
    const t0 = performance.now();
    for (const t of tests) {
      if (t.suite !== lastSuite) {
        const h = document.createElement('h2');
        h.textContent = t.suite;
        out.appendChild(h);
        lastSuite = t.suite;
      }
      const row = document.createElement('div');
      try {
        await t.fn();
        passed++;
        row.className = 'pass';
        row.textContent = '✓ ' + t.name;
      } catch (e) {
        failures.push({ suite: t.suite, name: t.name, error: e.message });
        row.className = 'fail';
        row.textContent = '✗ ' + t.name + ' — ' + e.message;
      }
      out.appendChild(row);
    }
    const ms = Math.round(performance.now() - t0);
    const summary = document.getElementById('summary');
    summary.textContent = passed + ' passed, ' + failures.length + ' failed (' + ms + ' ms)';
    summary.className = failures.length ? 'fail' : 'pass';
    self.__testResults = { passed, failed: failures.length, failures, ms };
  };
})();
