import test from "node:test";
import assert from "node:assert/strict";
import { FbusLink } from "../src/lib/fbus/link";
import { parseNk6510Logo } from "../src/lib/nokia/nk6510-logo";
import type { FbusFrame } from "../src/lib/fbus/protocol";

// Synthetic fixture with the nk6510 reply layout. This is not a handset capture.
function logoReply(): Uint8Array {
  const body = new Uint8Array(26 + 234);
  body.set([0x01, 0x5c, 0x00, 0x24]);
  body.set([0x32, 0xf4, 0x01], 12); // 234 10
  body[20] = 78;
  body[21] = 21;
  body[25] = 234;
  body[26] = 0x81; // x=0, y=0 and y=7
  body[26 + 78 + 1] = 0x01; // x=1, y=8
  return body;
}

function phoneFrame(overrides: Partial<FbusFrame>): FbusFrame {
  return { raw: new Uint8Array(), frameId: 0x1e, dest: 0x0c, src: 0,
    msgType: 0x0a, length: 0, body: new Uint8Array(), data: new Uint8Array(),
    framesToGo: 1, seq: 0, checksumOk: true, isAck: false,
    classification: "phone", sub: 0, cmd: 0, ...overrides };
}

test("decode a synthetic 6310i-family operator logo and network", () => {
  const logo = parseNk6510Logo(logoReply());
  assert.equal(logo.status, "present");
  if (logo.status !== "present") throw new Error("expected a logo");
  assert.equal(logo.networkCode, "234 10");
  assert.equal(logo.width, 78);
  assert.equal(logo.height, 21);
  assert.equal(logo.bits.length, 78 * 21);
  assert.equal(logo.bits.slice(0, 8), "10000000");
  assert.equal(logo.bits[7 * 78], "1");
  assert.equal(logo.bits[8 * 78 + 1], "1");
  assert.equal(logo.bits[78], "0");
});

test("recognise the documented empty response without treating malformed replies as empty", () => {
  const empty = new Uint8Array(18);
  empty.set([1, 0x5c, 0, 0x24]);
  assert.deepEqual(parseNk6510Logo(empty), { status: "empty" });
  assert.throws(() => parseNk6510Logo(empty.slice(0, 17)), /too short/i);
  assert.throws(() => parseNk6510Logo(Uint8Array.of(1, 0x5c, 0, 0xf0)), /unexpected/i);
  assert.throws(() => parseNk6510Logo(logoReply().slice(0, -1)), /truncated/i);
  const wrongSize = logoReply();
  wrongSize[25] = 204;
  assert.throws(() => parseNk6510Logo(wrongSize), /size/i);
  const badNet = logoReply();
  badNet[12] = 0xff;
  assert.throws(() => parseNk6510Logo(badNet), /network code/i);
});

test("the handset's captured 18-byte logo reply is recognised as empty", () => {
  const body = Uint8Array.of(0x01, 0x5c, 0x00, 0x24, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x01, 0x0c, 0x08, 0x32, 0xf4, 0x01, 0x02, 0x00, 0x00);
  assert.deepEqual(parseNk6510Logo(body), { status: "empty" });
});

test("6310i read sends only the documented query and requires its own response", async () => {
  const link = new FbusLink();
  link.options.family = "6310i";
  link.identity.model = "NPL-1";
  const internal = link as any;
  let requestCount = 0;
  internal.request = async (type: number, data: number[], options: any) => {
    requestCount++;
    assert.equal(type, 0x0a);
    assert.deepEqual(data, [0, 1, 0, 0x23, 0, 0, 0x55, 0x55, 0x55]);
    assert.equal(options.expectType, 0x0a);
    assert.equal(options.expectSub, 0x0024);
    assert.equal(options.retries, 0);
    assert.equal(options.noRewake, true);
    return phoneFrame({ body: logoReply(), sub: 0x0024 });
  };
  assert.equal((await link.read6310iOperatorLogo())?.status, "present");
  assert.equal(requestCount, 1);
  internal.request = async () => null;
  assert.equal(await link.read6310iOperatorLogo(), null);
});

test("unsolicited network status does not satisfy a logo read", async () => {
  const link = new FbusLink();
  link.options.family = "6310i";
  link.identity.model = "NPL-1";
  const internal = link as any;
  internal.writeRaw = async (_bytes: Uint8Array, _kind: string, label: string) => {
    const sequence = Number.parseInt(label.match(/seq 0x([\da-f]+)/i)![1], 16) & 7;
    internal.dispatch(phoneFrame({ isAck: true, msgType: 0x7f, data: Uint8Array.of(0x0a, sequence) }));
    internal.dispatch(phoneFrame({ msgType: 0x0a, sub: 0x001e }));
    internal.dispatch(phoneFrame({ body: logoReply(), sub: 0x0024 }));
  };
  assert.equal((await link.read6310iOperatorLogo())?.status, "present");
});

test("unidentified or other-family phones cannot run the 6310i read or DCT3 fallback", async () => {
  const link = new FbusLink();
  await assert.rejects(link.read6310iOperatorLogo(), /identify/i);
  link.options.family = "6310i";
  await assert.rejects(link.read6310iOperatorLogo(), /identify/i);
  link.identity.model = "NSE-5";
  await assert.rejects(link.read6310iOperatorLogo(), /identify/i);
  await assert.rejects(link.readOperatorLogoEntries(), /legacy logo probes/i);
});
