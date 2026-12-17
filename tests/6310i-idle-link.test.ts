import test from "node:test";
import assert from "node:assert/strict";
import { FbusLink } from "../src/lib/fbus/link";
import { run6310iIdleTest } from "../src/lib/nokia/6310i-idle-test";

test("the bounded connection test uses only guarded read-only logo requests", async () => {
  const link = new FbusLink();
  link.options.family = "6310i";
  link.identity.model = "NPL-1";
  let count = 0;
  (link as any).request = async (type: number, body: number[], options: any) => {
    count++;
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
  const outcome = await run6310iIdleTest(() => link.read6310iOperatorLogo(),
    new AbortController().signal, () => {}, async () => {});
  assert.deepEqual(outcome, { status: "complete", replies: 7 });
  assert.equal(count, 7);

  count = 0;
  const shortOutcome = await run6310iIdleTest(() => link.read6310iOperatorLogo(),
    new AbortController().signal, () => {}, async () => {}, "fast");
  assert.deepEqual(shortOutcome, { status: "complete", replies: 16 });
  assert.equal(count, 16);
});
