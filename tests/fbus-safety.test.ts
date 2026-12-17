import test from "node:test";
import assert from "node:assert/strict";
import { FbusLink } from "../src/lib/fbus/link";
import type { FbusFrame } from "../src/lib/fbus/protocol";

function frame(overrides: Partial<FbusFrame>): FbusFrame {
  return { raw: new Uint8Array(), frameId: 0x1e, dest: 0x0c, src: 0,
    msgType: 0, length: 0, body: new Uint8Array(), data: new Uint8Array(),
    framesToGo: 1, seq: 0, checksumOk: true, isAck: false,
    classification: "phone", sub: 0, cmd: 0, ...overrides };
}

// Feed the dispatcher like the serial receive loop, without a physical phone.
function fakeTransfer(link: FbusLink, ackMode: "both" | "last-twice") {
  const internal = link as any;
  let count = 0;
  internal.writeRaw = async (_bytes: Uint8Array, _kind: string, label: string) => {
    const sequence = Number.parseInt(label.match(/seq 0x([\da-f]+)/i)![1], 16) & 7;
    count++;
    const ack = frame({ msgType: 0x7f, isAck: true, data: Uint8Array.of(0x0a, 0x80 | sequence) });
    if (ackMode === "both" || count === 2) internal.dispatch(ack);
    if (ackMode === "last-twice" && count === 2) internal.dispatch(ack);
    if (count === 2) internal.dispatch(frame({ msgType: 0x0a, sub: 0x001e }));
  };
}

test("a network-status broadcast and duplicate ACK cannot confirm a partial logo transfer", async () => {
  const link = new FbusLink();
  fakeTransfer(link, "last-twice");
  const result = await link.request(0x0a, new Uint8Array(121), {
    expectType: 0x0a, acceptAckOnly: true, burst: true, retries: 0, timeoutMs: 4500,
  });
  assert.equal(result, null);
});

test("operator logo frames acknowledged is reported as unverified, not written", async () => {
  const link = new FbusLink();
  fakeTransfer(link, "both");
  const result = await link.uploadOperatorLogo({ bits: "0".repeat(78 * 21), width: 78, height: 21, networkCode: "234 10" });
  assert.equal(result.ok, false);
  assert.match(result.message, /not verified/i);
});

test("6310i uses only version identification and does not auto-run service or IMEI probes", async () => {
  const link = new FbusLink();
  link.options.family = "6310i";
  const internal = link as any;
  const calls: string[] = [];
  internal.sendWakeup = async () => {};
  internal.versionStrategies = () => [
    { key: "unsafe", label: "other route", run: async () => { calls.push("unsafe"); return null; } },
    { key: "d1_d2", label: "version", run: async () => { calls.push("version"); return { model: "NPL-1", softwareVersion: "5.10", raw: [] }; } },
  ];
  internal.readImei = async () => { calls.push("IMEI"); throw new Error("unexpected IMEI probe"); };
  internal.enableFunctionClasses = async () => { calls.push("service"); };
  const result = await link.wake();
  assert.equal(result.ok, true);
  assert.deepEqual(calls, ["version"]);
});

test("detecting NPL-1 switches from a legacy profile before further automatic commands", async () => {
  const link = new FbusLink();
  const internal = link as any;
  internal.sendWakeup = async () => {};
  internal.versionStrategies = () => [{ key: "d1_d2", label: "version", run: async () => ({ model: "NPL-1", raw: [] }) }];
  internal.readImei = async () => { throw new Error("unexpected legacy IMEI probe"); };
  internal.enableFunctionClasses = async () => { throw new Error("unexpected legacy commands"); };
  await link.wake();
  assert.equal(link.options.family, "6310i");
});

test("6310i IMEI request accepts a bounded numeric reply and rejects error frames", async () => {
  const link = new FbusLink();
  link.options.family = "6310i";
  const internal = link as any;
  let body = Uint8Array.from([0, 1, 0, 1, 0, 0, 0, 0, 0, 16, ...Buffer.from("123456789012345\0")]);
  internal.request = async (type: number, payload: number[], options: any) => {
    assert.equal(type, 0x1b);
    assert.deepEqual(payload, [0, 1, 0, 0, 0x41]);
    assert.equal(options.expectSub, 1);
    return frame({ body });
  };
  assert.equal((await link.readImei(true)).imei, "123456789012345");
  body = Uint8Array.of(1, 0x2f, 0, 0xf0);
  assert.equal((await link.readImei(true)).imei, undefined);
});

test("the 6310i profile rejects legacy logo uploads", async () => {
  const link = new FbusLink();
  link.options.family = "6310i";
  await assert.rejects(link.uploadOperatorLogo({ bits: "", width: 78, height: 21, networkCode: "234 10" }), /not yet supported/i);
});
