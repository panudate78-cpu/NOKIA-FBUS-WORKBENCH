const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

function createHarness(showMessageBox) {
  let handler;
  const session = {
    on(name, fn) { if (name === 'select-serial-port') handler = fn; },
    setPermissionCheckHandler() {},
    setDevicePermissionHandler() {},
  };
  const app = { whenReady: () => ({ then: (fn) => fn() }), on() {}, getAppPath: () => '/app' };
  class BrowserWindow {
    constructor() { this.webContents = { session }; }
    loadFile() {}
  }
  const electron = { app, BrowserWindow, dialog: { showMessageBox } };
  const source = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  vm.runInNewContext(source, {
    require: (name) => name === 'electron' ? electron : require(name),
    process,
    console: { error() {} },
  });
  return async (ports) => {
    let prevented = false;
    let selected;
    handler({ preventDefault() { prevented = true; } }, ports, {}, (id) => { selected = id; });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(prevented, true);
    return selected;
  };
}

const ports = [
  { portId: 'bluetooth', portName: 'COM6', displayName: 'Bluetooth' },
  { portId: 'usb', portName: 'COM3', displayName: 'USB Serial Port' },
];

test('shows the actual ports and opens the one the user selects', async () => {
  const select = createHarness(async (_win, options) => {
    assert.deepEqual(Array.from(options.buttons), ['COM6 — Bluetooth', 'COM3 — USB Serial Port', 'Cancel']);
    assert.equal(options.cancelId, 2);
    return { response: 1 };
  });
  assert.equal(await select(ports), 'usb');
});

test('cancel and dialog errors do not select a port', async () => {
  assert.equal(await createHarness(async () => ({ response: 2 }))(ports), '');
  assert.equal(await createHarness(async () => { throw new Error('dialog failed'); })(ports), '');
});

test('an empty list does not display a dialog', async () => {
  assert.equal(await createHarness(() => { throw new Error('unexpected dialog'); })([]), '');
});
