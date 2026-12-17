/* Bounded read-only experiment; never retries or recovers automatically. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NokiaIdleTest = api;
})(globalThis, function () {
  'use strict';

  const GAPS_MS = Object.freeze([0, 1000, 3000, 5000]);

  function waitFor(ms, signal) {
    return new Promise((resolve) => {
      if (signal.aborted) return resolve(false);
      let timer;
      const finish = (completed) => {
        globalThis.clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        resolve(completed);
      };
      const abort = () => finish(false);
      signal.addEventListener('abort', abort, { once: true });
      timer = globalThis.setTimeout(() => finish(true), ms);
    });
  }

  // `read` must be the NPL-1-gated logo-response probe. The gap clock
  // starts after the previous read completes; no requests overlap.
  async function run({ read, signal, onEvent = () => {}, wait = waitFor, now = () => performance.now() }) {
    let previousReply = null;
    let passed = 0;
    for (let i = 0; i < GAPS_MS.length; i++) {
      const targetMs = GAPS_MS[i];
      if (signal.aborted) return { status: 'stopped', passed };
      if (targetMs) {
        onEvent({ type: 'waiting', index: i + 1, targetMs });
        if (!await wait(targetMs, signal) || signal.aborted) return { status: 'stopped', passed };
      }
      const actualMs = previousReply === null ? null : Math.max(0, Math.round(now() - previousReply));
      onEvent({ type: 'reading', index: i + 1, targetMs, actualMs });
      try {
        const result = await read();
        if (!result || !['empty', 'present', 'unrecognised'].includes(result.status)) throw new Error('Unrecognised probe result.');
        previousReply = now();
        passed++;
        onEvent({ type: 'passed', index: i + 1, targetMs, actualMs, logoStatus: result.status, diagnostic: result.status === 'unrecognised' ? result.diagnostic : undefined });
      } catch (error) {
        onEvent({ type: 'failed', index: i + 1, targetMs, actualMs, message: error?.message || 'Read failed.' });
        return { status: 'failed', passed };
      }
      if (signal.aborted) return { status: 'stopped', passed };
    }
    return { status: 'completed', passed };
  }

  return { GAPS_MS, waitFor, run };
});
