import test from "node:test";
import assert from "node:assert/strict";
import { KeepAlive6310i, type KeepAliveStatus } from "../src/lib/nokia/6310i-keepalive";
import { FbusLink } from "../src/lib/fbus/link";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}
async function flush() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
function setup(probe: () => Promise<unknown | null>, canRun = () => true) {
  const timers = new Map<number, { fn: () => void; ms: number }>();
  const statuses: KeepAliveStatus[] = [];
  let id = 0;
  const controller = new KeepAlive6310i(probe, canRun, (s) => statuses.push(s),
    (fn, ms) => { const n = ++id; timers.set(n, { fn, ms }); return n as unknown as ReturnType<typeof setTimeout>; },
    (timer) => { timers.delete(timer as unknown as number); });
  function fire(ms: number) {
    const entry = [...timers.entries()][0];
    assert.ok(entry, "expected a scheduled timer");
    assert.equal(entry[1].ms, ms);
    timers.delete(entry[0]);
    entry[1].fn();
  }
  return { controller, timers, statuses, fire };
}

test("default timers use the browser global as receiver", async () => {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  const timers = new Map<number, () => void>();
  const statuses: KeepAliveStatus[] = [];
  let id = 0, requests = 0, cancellations = 0;
  try {
    // Model Web IDL timers that reject an illegal receiver, as Chromium does.
    globalThis.setTimeout = function (this: unknown, fn: () => void) {
      if (this !== globalThis) throw new TypeError("Illegal invocation");
      timers.set(++id, fn);
      return id;
    } as any;
    globalThis.clearTimeout = function (this: unknown, timer: number) {
      if (this !== globalThis) throw new TypeError("Illegal invocation");
      cancellations++;
      timers.delete(timer);
    } as any;
    const controller = new KeepAlive6310i(async () => { requests++; return {}; }, () => true, (s) => statuses.push(s));
    controller.start();
    assert.equal(statuses.at(-1)?.state, "running");
    const first = timers.entries().next().value!;
    timers.delete(first[0]);
    first[1]();
    await flush();
    assert.equal(requests, 1);
    assert.equal(timers.size, 1);
    assert.equal(await controller.runForeground(async () => "read"), "read");
    assert.equal(cancellations, 1);
    assert.equal(timers.size, 1);
    await controller.stop();
    assert.equal(cancellations, 2);
    assert.equal(timers.size, 0);
    assert.equal(statuses.at(-1)?.state, "off");
  } finally {
    globalThis.setTimeout = originalSetTimeout;
    globalThis.clearTimeout = originalClearTimeout;
  }
});

test("timer scheduling failure stops keep-alive without breaking a foreground operation", async () => {
  const statuses: KeepAliveStatus[] = [];
  let scheduled = 0, requests = 0;
  const controller = new KeepAlive6310i(async () => { requests++; return {}; }, () => true,
    (s) => statuses.push(s), () => {
      if (++scheduled > 1) throw new TypeError("Illegal invocation");
      return 1 as unknown as ReturnType<typeof setTimeout>;
    }, () => {});
  controller.start();
  assert.equal(await controller.runForeground(async () => "success"), "success");
  assert.equal(statuses.at(-1)?.state, "failed");
  assert.match(statuses.at(-1)?.message ?? "", /schedule.*timer/i);
  assert.equal(requests, 0);
  await controller.stop();
  assert.equal(statuses.at(-1)?.state, "off");
});

test("timer cancellation failure invalidates stale callbacks even after restart", async () => {
  const statuses: KeepAliveStatus[] = [];
  const callbacks: Array<() => void> = [];
  const cancelled: number[] = [];
  let requests = 0, cancellations = 0;
  const controller = new KeepAlive6310i(async () => { requests++; return {}; }, () => true,
    (s) => statuses.push(s), (fn) => {
      callbacks.push(fn);
      return callbacks.length as unknown as ReturnType<typeof setTimeout>;
    }, (timer) => {
      if (++cancellations === 1) throw new TypeError("Illegal invocation");
      cancelled.push(timer as unknown as number);
    });
  controller.start();
  assert.equal(await controller.runForeground(async () => "success"), "success");
  assert.equal(statuses.at(-1)?.state, "failed");
  controller.start();
  callbacks[0](); // An old uncancelled timer must not clear the new timer.
  await flush();
  assert.equal(requests, 0);
  await controller.stop();
  assert.deepEqual(cancelled, [2]);
  callbacks[1]();
  await flush();
  assert.equal(requests, 0);
});

test("no automatic traffic; explicit start probes once and waits a second after reply", async () => {
  let calls = 0;
  const s = setup(async () => { calls++; return {}; });
  assert.equal(s.timers.size, 0);
  assert.equal(calls, 0);
  s.controller.start();
  s.controller.start(); // A rapid double click must not create a second timer.
  assert.equal(s.timers.size, 1);
  s.fire(0);
  await flush();
  assert.equal(calls, 1);
  assert.equal(s.statuses.at(-1)?.state, "running");
  s.fire(1000);
  await flush();
  assert.equal(calls, 2);
  await s.controller.stop();
  assert.equal(s.timers.size, 0);
  assert.equal(s.statuses.at(-1)?.state, "off");
});

test("the scheduled probe uses only the guarded logo request without retries or re-wake", async () => {
  const link = new FbusLink();
  link.options.family = "6310i";
  link.identity.model = "NPL-1";
  let requests = 0;
  (link as any).request = async (type: number, body: number[], options: any) => {
    requests++;
    assert.equal(type, 0x0a);
    assert.deepEqual(body, [0, 1, 0, 0x23, 0, 0, 0x55, 0x55, 0x55]);
    assert.equal(options.expectType, 0x0a);
    assert.equal(options.expectSub, 0x24);
    assert.equal(options.retries, 0);
    assert.equal(options.noRewake, true);
    const reply = new Uint8Array(18);
    reply.set([1, 0x5c, 0, 0x24]);
    return { body: reply };
  };
  const s = setup(() => link.read6310iOperatorLogo());
  s.controller.start();
  s.fire(0);
  await flush();
  assert.equal(requests, 1);
  assert.equal(s.statuses.at(-1)?.state, "running");
  await s.controller.stop();
});

test("foreground work waits for in-flight probe and pauses new probes until it finishes", async () => {
  const probe = deferred<unknown>();
  const work = deferred<string>();
  const s = setup(() => probe.promise);
  s.controller.start();
  s.fire(0);
  await flush();
  let foregroundStarted = false;
  const foreground = s.controller.runForeground(async () => { foregroundStarted = true; return work.promise; });
  await flush();
  assert.equal(foregroundStarted, false);
  assert.equal(s.timers.size, 0);
  assert.equal(s.statuses.at(-1)?.state, "paused");
  probe.resolve({});
  await flush();
  assert.equal(foregroundStarted, true);
  assert.equal(s.timers.size, 0);
  work.resolve("done");
  assert.equal(await foreground, "done");
  assert.equal(s.statuses.at(-1)?.state, "running");
  s.fire(0);
  await flush();
  await s.controller.stop();
});

test("foreground operations serialize, including when a previous one fails", async () => {
  const first = deferred<void>();
  const order: string[] = [];
  const s = setup(async () => ({}));
  s.controller.start();
  const a = s.controller.runForeground(async () => { order.push("first"); await first.promise; throw new Error("bad"); });
  const b = s.controller.runForeground(async () => { order.push("second"); });
  await flush();
  assert.deepEqual(order, ["first"]);
  assert.equal(s.timers.size, 0);
  first.resolve();
  await assert.rejects(a, /bad/);
  await b;
  assert.deepEqual(order, ["first", "second"]);
  assert.equal(s.timers.size, 1);
  await s.controller.stop();
});

test("stop during an in-flight request waits and never restarts traffic", async () => {
  const probe = deferred<unknown>();
  const s = setup(() => probe.promise);
  s.controller.start();
  s.fire(0);
  await flush();
  let stopped = false;
  const stopping = s.controller.stop().then(() => { stopped = true; });
  assert.equal(s.statuses.at(-1)?.state, "stopping");
  assert.throws(() => s.controller.start(), /busy/i);
  await flush();
  assert.equal(stopped, false);
  probe.resolve({});
  await stopping;
  assert.equal(s.timers.size, 0);
  assert.equal(s.statuses.at(-1)?.state, "off");
});

test("stop or foreground work before a scheduled probe begins prevents that probe", async () => {
  let calls = 0;
  const s = setup(async () => { calls++; return {}; });
  s.controller.start();
  s.fire(0);
  await s.controller.stop();
  assert.equal(calls, 0);
  assert.equal(s.timers.size, 0);

  s.controller.start();
  s.fire(0);
  const foreground = s.controller.runForeground(async () => "done");
  assert.equal(await foreground, "done");
  assert.equal(calls, 0);
  s.fire(0);
  await flush();
  assert.equal(calls, 1);
  await s.controller.stop();
});

test("missing and invalid replies stop the experiment without retries", async () => {
  for (const probe of [async () => null, async () => { throw new Error("invalid"); }]) {
    let calls = 0;
    const s = setup(async () => { calls++; return probe(); });
    s.controller.start();
    s.fire(0);
    await flush();
    assert.equal(calls, 1);
    assert.equal(s.timers.size, 0);
    assert.equal(s.statuses.at(-1)?.state, "failed");
  }
});

test("guard checks identity and connection at start and again before each probe", async () => {
  let ready = false, calls = 0;
  const s = setup(async () => { calls++; return {}; }, () => ready);
  assert.throws(() => s.controller.start(), /identify/i);
  ready = true;
  s.controller.start();
  s.fire(0);
  await flush();
  assert.equal(calls, 1);
  ready = false;
  s.fire(1000);
  await flush();
  assert.equal(calls, 1);
  assert.equal(s.statuses.at(-1)?.state, "failed");
  assert.equal(s.timers.size, 0);
});

test("stopping while paused or disposing prevents a later automatic resume", async () => {
  const work = deferred<void>();
  const s = setup(async () => ({}));
  s.controller.start();
  const running = s.controller.runForeground(() => work.promise);
  await flush();
  await s.controller.stop();
  work.resolve();
  await running;
  assert.equal(s.timers.size, 0);
  s.controller.start();
  s.controller.dispose();
  assert.equal(s.timers.size, 0);
});
