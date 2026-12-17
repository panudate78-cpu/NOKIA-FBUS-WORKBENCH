/* Bounded, explicitly started read-only experiments; no background keep-alive. */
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

  // At most four logo reads and one wake-only preamble plus one re-identify.
  // Recovery occurs only after a true no-matching-reply timeout, not other errors.
  async function runRecovery({ read, wake, identify, isTimeout, signal, onEvent = () => {}, wait = waitFor, now = () => performance.now() }) {
    const stopped = () => ({ status: 'stopped' });
    async function attempt(stage, actualMs = null) {
      onEvent({ type: 'reading', stage, actualMs });
      if (signal.aborted) return 'stopped';
      try {
        const logo = await read();
        if (!logo || !['empty', 'present', 'unrecognised'].includes(logo.status)) throw new Error('Unrecognised probe result.');
        const repliedAt = now();
        onEvent({ type: 'reply', stage, actualMs, logoStatus: logo.status, diagnostic: logo.status === 'unrecognised' ? logo.diagnostic : undefined });
        return { repliedAt };
      } catch (error) {
        if (!isTimeout(error)) throw error;
        onEvent({ type: 'timeout', stage, actualMs, message: error.message });
        return 'timeout';
      }
    }

    if (signal.aborted) return stopped();
    const baseline = await attempt('baseline');
    if (signal.aborted || baseline === 'stopped') return stopped();
    if (baseline === 'timeout') return { status: 'no_baseline' };
    onEvent({ type: 'waiting', targetMs: 5000 });
    if (signal.aborted || !await wait(5000, signal) || signal.aborted) return stopped();
    const gap = Math.max(0, Math.round(now() - baseline.repliedAt));
    const idle = await attempt('idle', gap);
    if (signal.aborted || idle === 'stopped') return stopped();
    if (idle !== 'timeout') return { status: 'replied_after_idle' };

    onEvent({ type: 'waking' });
    if (signal.aborted) return stopped();
    await wake();
    if (signal.aborted) return stopped();
    const awakened = await attempt('wake');
    if (signal.aborted || awakened === 'stopped') return stopped();
    if (awakened !== 'timeout') return { status: 'replied_after_wake' };

    onEvent({ type: 'identifying' });
    if (signal.aborted) return stopped();
    await identify();
    if (signal.aborted) return stopped();
    const reidentified = await attempt('reidentify');
    if (signal.aborted || reidentified === 'stopped') return stopped();
    return { status: reidentified === 'timeout' ? 'no_recovery_reply' : 'replied_after_reidentify' };
  }

  return { GAPS_MS, waitFor, run, runRecovery };
});
