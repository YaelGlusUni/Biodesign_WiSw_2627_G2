/* Talks to the analysis engine.
 *
 * Starts a Web Worker from the inlined source (<script id="worker-src">) and
 * checks it answers. If that fails (old browser, strict local-file settings,
 * or the unbuilt test page), the same engine code runs on the page instead:
 * slower for big data sets, but everything still works.
 *
 *   await FC.engineClient.call('parse', { sampleId, buffer }, [buffer])
 *   FC.engineClient.mode  -> 'worker' | 'page'
 */
(function (FC) {
  'use strict';

  const client = { mode: 'starting', call };
  let worker = null;
  let seq = 0;
  const pending = new Map();

  function rejectAll(message) {
    for (const p of pending.values()) p.reject(new Error(message));
    pending.clear();
  }

  function startWorker() {
    const el = typeof document !== 'undefined' && document.getElementById('worker-src');
    const code = el && el.textContent.trim();
    if (!code || typeof Worker === 'undefined' || typeof Blob === 'undefined') return Promise.resolve(false);
    return new Promise((resolve) => {
      let settled = false;
      const done = (ok) => { if (!settled) { settled = true; resolve(ok); } };
      try {
        const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        worker = new Worker(url);
        worker.onmessage = (e) => {
          const m = e.data;
          const p = pending.get(m.rid);
          if (!p) return;
          pending.delete(m.rid);
          if (m.ok) p.resolve(m.result);
          else p.reject(new Error(m.error));
        };
        worker.onerror = (e) => {
          if (!settled) { done(false); return; }
          rejectAll('The background analysis engine stopped (' + (e.message || 'unknown error') +
            '). Possibly not enough memory; please reload the page.');
        };
        const rid = ++seq;
        pending.set(rid, { resolve: () => done(true), reject: () => done(false) });
        worker.postMessage({ rid, type: 'ping' });
        setTimeout(() => { if (!settled) { pending.delete(rid); done(false); } }, 4000);
      } catch (e) {
        done(false);
      }
    });
  }

  const ready = startWorker().then((ok) => {
    if (!ok && worker) { try { worker.terminate(); } catch (e) { /* ignore */ } worker = null; }
    client.mode = ok ? 'worker' : 'page';
    if (!ok && !FC.engine) throw new Error('No analysis engine available.');
    return client.mode;
  });
  client.ready = ready;

  async function call(type, payload, transfer) {
    await ready;
    const msg = Object.assign({ type }, payload || {});
    if (worker) {
      return new Promise((resolve, reject) => {
        const rid = ++seq;
        msg.rid = rid;
        pending.set(rid, { resolve, reject });
        worker.postMessage(msg, transfer || []);
      });
    }
    const out = await FC.engine.handle(msg);
    return out.result;
  }

  FC.engineClient = client;
})(self.FC);
