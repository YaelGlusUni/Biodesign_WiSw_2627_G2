/* Web Worker entry point: forwards messages to FC.engine.handle(). */
(function () {
  'use strict';
  self.onmessage = async function (e) {
    const msg = e.data;
    try {
      const out = await self.FC.engine.handle(msg);
      self.postMessage({ rid: msg.rid, ok: true, result: out.result }, out.transfer || []);
    } catch (err) {
      self.postMessage({ rid: msg.rid, ok: false, error: (err && err.message) || String(err) });
    }
  };
})();
