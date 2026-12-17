'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const lab = require('../package.json');
const original = require('../../package.json');

test('companion has distinct identity, output and packaged files', () => {
  assert.notEqual(lab.build.appId, original.build.appId);
  assert.notEqual(lab.build.productName, original.build.productName);
  assert.notEqual(path.resolve(__dirname, '..', lab.build.directories.output), path.resolve(__dirname, '..', '..', original.build.directories.output));
  assert.deepEqual(lab.build.files, ['main.cjs', 'index.html', 'style.css', 'logo-upload.js', 'protocol.js', 'idle-test.js', 'renderer.js']);
  assert.deepEqual(lab.build.win.target, ['nsis']);
});

async function loadMain(response = 0) {
  let serialHandler, dialogOptions, userData, windowOptions;
  const session = { on(name, handler) { if (name === 'select-serial-port') serialHandler = handler; }, setPermissionCheckHandler() {}, setDevicePermissionHandler() {} };
  class BrowserWindow {
    constructor(options) { windowOptions = options; this.webContents = { session, setWindowOpenHandler() {} }; }
    loadFile() { return Promise.resolve(); }
  }
  const app = { setName() {}, setPath(key, value) { if (key === 'userData') userData = value; }, getPath() { return '/appData'; }, whenReady() { return Promise.resolve(); }, on() {}, quit() {} };
  const dialog = { showMessageBox(_win, options) { dialogOptions = options; return Promise.resolve({ response }); } };
  const code = fs.readFileSync(path.join(__dirname, '..', 'main.cjs'), 'utf8');
  vm.runInNewContext(code, { require(name) { return name === 'electron' ? { app, BrowserWindow, dialog } : require(name); }, __dirname: path.resolve(__dirname, '..'), process });
  await new Promise((resolve) => setImmediate(resolve));
  return { serialHandler, dialogOptions: () => dialogOptions, userData, windowOptions };
}

test('separate data path, sandbox and explicit COM chooser', async () => {
  const { serialHandler, dialogOptions, userData, windowOptions } = await loadMain(1);
  assert.equal(userData, path.join('/appData', 'Nokia 6310i Lab'));
  assert.equal(windowOptions.webPreferences.sandbox, true);
  assert.equal(windowOptions.webPreferences.nodeIntegration, false);
  let chosen, prevented = false;
  serialHandler({ preventDefault() { prevented = true; } }, [{ portName: 'COM1', portId: '1' }, { portName: 'COM5', portId: '5' }], null, (id) => { chosen = id; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(prevented, true);
  assert.deepEqual(Array.from(dialogOptions().buttons), ['COM1', 'COM5', 'Cancel']);
  assert.equal(chosen, '5');
});

test('cancel or empty COM list never selects a device', async () => {
  const { serialHandler } = await loadMain(1);
  let chosen = 'unset';
  serialHandler({ preventDefault() {} }, [{ portName: 'COM5', portId: '5' }], null, (id) => { chosen = id; });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(chosen, '');
  chosen = 'unset';
  serialHandler({ preventDefault() {} }, [], null, (id) => { chosen = id; });
  assert.equal(chosen, '');
});
