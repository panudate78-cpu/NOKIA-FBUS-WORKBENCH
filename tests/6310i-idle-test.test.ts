import test from "node:test";
import assert from "node:assert/strict";
import { run6310iIdleTest } from "../src/lib/nokia/6310i-idle-test";

const instantWait = async () => {};

test("test performs seven sequential reads with six 10-second intervals", async () => {
  const controller = new AbortController();
  const waits: number[] = [];
  const progress: number[] = [];
  let reads = 0;
  let inFlight = false;
  const result = await run6310iIdleTest(async () => {
    assert.equal(inFlight, false);
    inFlight = true;
    await Promise.resolve();
    inFlight = false;
    reads++;
    return { status: "empty" };
  }, controller.signal, (n) => progress.push(n), async (ms) => { waits.push(ms); });
  assert.deepEqual(result, { status: "complete", replies: 7 });
  assert.equal(reads, 7);
  assert.deepEqual(waits, Array(6).fill(10_000));
  assert.deepEqual(progress, [1, 2, 3, 4, 5, 6, 7]);
});

test("short test performs sixteen sequential reads with fifteen one-second pauses", async () => {
  const waits: number[] = [];
  const progress: number[] = [];
  let reads = 0;
  let inFlight = false;
  const result = await run6310iIdleTest(async () => {
    assert.equal(inFlight, false);
    inFlight = true;
    await Promise.resolve();
    inFlight = false;
    reads++;
    return {};
  }, new AbortController().signal, (n) => progress.push(n), async (ms) => { waits.push(ms); }, "fast");
  assert.deepEqual(result, { status: "complete", replies: 16 });
  assert.equal(reads, 16);
  assert.deepEqual(waits, Array(15).fill(1000));
  assert.deepEqual(progress, Array.from({ length: 16 }, (_, i) => i + 1));
});

test("short test stops on a missing response and does not retry", async () => {
  let reads = 0, waits = 0;
  const result = await run6310iIdleTest(async () => ++reads === 4 ? null : {},
    new AbortController().signal, () => {}, async () => { waits++; }, "fast");
  assert.deepEqual(result, { status: "no-reply", replies: 3 });
  assert.equal(reads, 4);
  assert.equal(waits, 3);
});

test("short test stops on cancellation between reads", async () => {
  const controller = new AbortController();
  let reads = 0;
  const result = await run6310iIdleTest(async () => { reads++; return {}; }, controller.signal,
    () => {}, async () => { controller.abort(); }, "fast");
  assert.deepEqual(result, { status: "stopped", replies: 1 });
  assert.equal(reads, 1);
});

test("unknown test modes fail before sending any requests", async () => {
  let reads = 0;
  await assert.rejects(run6310iIdleTest(async () => { reads++; return {}; },
    new AbortController().signal, () => {}, instantWait, "invalid" as any), /unknown connection-test mode/i);
  assert.equal(reads, 0);
});

test("test stops at first missing response without retries or another wait", async () => {
  let reads = 0, waits = 0;
  const result = await run6310iIdleTest(async () => ++reads === 2 ? null : {},
    new AbortController().signal, () => {}, async () => { waits++; });
  assert.deepEqual(result, { status: "no-reply", replies: 1 });
  assert.equal(reads, 2);
  assert.equal(waits, 1);
});

test("abort while waiting or before start prevents new reads", async () => {
  const controller = new AbortController();
  let reads = 0;
  const result = await run6310iIdleTest(async () => { reads++; return {}; }, controller.signal,
    () => {}, async () => { controller.abort(); });
  assert.deepEqual(result, { status: "stopped", replies: 1 });
  assert.equal(reads, 1);
  assert.deepEqual(await run6310iIdleTest(async () => { reads++; return {}; }, controller.signal),
    { status: "stopped", replies: 0 });
  assert.equal(reads, 1);
});

test("abort during an in-flight request prevents further reads even if it fails", async () => {
  const controller = new AbortController();
  let reads = 0;
  const result = await run6310iIdleTest(async () => {
    reads++;
    controller.abort();
    throw new Error("port closed");
  }, controller.signal, () => {}, instantWait);
  assert.deepEqual(result, { status: "stopped", replies: 0 });
  assert.equal(reads, 1);
});

test("invalid replies and transport errors stop the test", async () => {
  let reads = 0;
  await assert.rejects(run6310iIdleTest(async () => { reads++; throw new Error("invalid reply"); },
    new AbortController().signal, () => {}, instantWait), /invalid reply/);
  assert.equal(reads, 1);
});
