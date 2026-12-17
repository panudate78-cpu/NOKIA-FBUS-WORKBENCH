import test from "node:test";
import assert from "node:assert/strict";
import { FbusLink } from "../src/lib/fbus/link";

test("a 6310i-style error reply must not enable service commands", async () => {
  const link = new FbusLink();
  (link as any).request = async () => ({ body: Uint8Array.of(0x01, 0x2e, 0x64, 0xf0, 0x14) });
  assert.equal(await link.enableExtendedCommands(), false);
});
