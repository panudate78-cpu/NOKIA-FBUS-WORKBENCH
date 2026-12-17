'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const lab = require('../package.json');

test('idle test is opt-in, disables other controls, and stop sends no extra reads', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const elements = new Map();
  function element() {
    return { disabled: false, textContent: '', hidden: false, children: [], classList: { toggle() {} },
      addEventListener(_name, handler) { this.click = handler; },
      append(child) { this.children.push(child); },
      get firstElementChild() { return this.children[0]; },
    };
  }
  ids.forEach((id) => elements.set(id, element()));
  let reads = 0, identifications = 0, finishRead;
  class FakeLink {
    constructor() { this.isOpen = false; }
    async open() { this.isOpen = true; }
    async identify() { identifications++; return { model: 'NPL-1', version: 'V 5.10', date: '11-09-02' }; }
    async probeLogo() { reads++; return new Promise((resolve) => { finishRead = resolve; }); }
  }
  // Load the same deferred scripts, in the same order, that the real page uses.
  // In particular, do not inject NokiaIdleTest: its browser export must exist.
  const scripts = [...html.matchAll(/<script\s+([^>]+)><\/script>/g)];
  const sources = scripts.map((m) => {
    assert.match(m[1], /\bdefer\b/);
    const src = m[1].match(/\bsrc="\.\/([^"]+)"/);
    assert.ok(src, 'script must use a relative local source');
    assert.ok(lab.build.files.includes(src[1]), `${src[1]} must be included in the installer`);
    return src[1];
  });
  assert.deepEqual(sources, ['logo-upload.js', 'protocol.js', 'idle-test.js', 'renderer.js']);
  const context = vm.createContext({ document: { getElementById: (id) => elements.get(id), createElement: element },
    navigator: { serial: { requestPort: async () => ({}) } },
    AbortController, Date, console, performance, setTimeout, clearTimeout });
  for (const file of sources) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, { filename: file });
    if (file === 'protocol.js') context.Nokia6310i.Fbus6310i = FakeLink;
  }
  assert.equal(elements.get('startIdle').disabled, true);
  assert.equal(reads, 0);
  await elements.get('connect').click();
  assert.equal(elements.get('startIdle').disabled, false);
  assert.equal(identifications, 1);
  assert.equal(reads, 0);
  elements.get('wakeBefore').checked = true; // idle experiment remains unchanged
  const testRun = elements.get('startIdle').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(identifications, 2); assert.equal(reads, 1);
  assert.equal(elements.get('readLogo').disabled, true);
  assert.equal(elements.get('disconnect').disabled, true);
  assert.equal(elements.get('stopIdle').disabled, false);
  elements.get('stopIdle').click();
  assert.equal(elements.get('stopIdle').disabled, true);
  finishRead({ status: 'empty' });
  await testRun;
  assert.equal(reads, 1);
  assert.match(elements.get('idleStatus').textContent, /Stopped: 1 matching replies/);
  assert.equal(elements.get('readLogo').disabled, false);
});

test('logo preview resizes for 78x21 and 72x14 with no leftover canvas area', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const elements = new Map();
  const rects = [];
  const ctx = { fillStyle: '', fillRect(x, y, w, h) { rects.push({ color: this.fillStyle, x, y, w, h }); } };
  function element() {
    return { disabled: false, textContent: '', hidden: false, children: [], classList: { toggle() {} },
      addEventListener(_name, handler) { this.click = handler; }, append(child) { this.children.push(child); },
      get firstElementChild() { return this.children[0]; }, getContext() { return ctx; } };
  }
  [...html.matchAll(/\bid="([^"]+)"/g)].forEach((m) => elements.set(m[1], element()));
  let reads = 0;
  class FakeLink {
    async open() { this.isOpen = true; }
    async identify() { return { model: 'NPL-1', version: 'V 5.10', date: '11-09-02' }; }
    async readLogo() {
      const [width, height] = reads++ === 0 ? [78, 21] : [72, 14];
      return { status: 'present', width, height, network: '234 10', bits: '0'.repeat(width * height - 1) + '1' };
    }
  }
  const context = vm.createContext({ document: { getElementById: (id) => elements.get(id), createElement: element },
    navigator: { serial: { requestPort: async () => ({}) } },
    AbortController, Date, console, performance, setTimeout, clearTimeout });
  const files = [...html.matchAll(/<script\s+[^>]*src="\.\/([^"]+)"[^>]*><\/script>/g)].map((m) => m[1]);
  assert.deepEqual(files, ['logo-upload.js', 'protocol.js', 'idle-test.js', 'renderer.js']);
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, { filename: file });
    if (file === 'protocol.js') context.Nokia6310i.Fbus6310i = FakeLink;
  }
  await elements.get('connect').click();
  await elements.get('readLogo').click();
  const canvas = elements.get('preview');
  assert.equal(canvas.width, 78); assert.equal(canvas.height, 21);
  assert.deepEqual(rects.slice(-1)[0], { color: '#203a18', x: 77, y: 20, w: 1, h: 1 });
  await elements.get('readLogo').click();
  assert.equal(canvas.width, 72); assert.equal(canvas.height, 14);
  assert.deepEqual(rects.slice(-2), [
    { color: '#c3df95', x: 0, y: 0, w: 72, h: 14 },
    { color: '#203a18', x: 71, y: 13, w: 1, h: 1 },
  ]);
  assert.equal(elements.get('previewWrap').hidden, false);
  assert.match(elements.get('logoMeta').textContent, /^72 × 14/);
});

test('recovery UI is opt-in and tries the wake only after an idle timeout', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const elements = new Map(), calls = [];
  function element() {
    return { disabled: false, textContent: '', hidden: false, children: [], classList: { toggle() {} },
      addEventListener(_name, handler) { this.click = handler; }, append(child) { this.children.push(child); },
      get firstElementChild() { return this.children[0]; } };
  }
  [...html.matchAll(/\bid="([^"]+)"/g)].forEach((m) => elements.set(m[1], element()));
  let readCount = 0, context;
  class FakeLink {
    async open() { this.isOpen = true; }
    async identify() { calls.push('identify'); return { model: 'NPL-1', version: 'V 5.10', date: '11-09-02' }; }
    async probeLogo() {
      calls.push('read');
      if (++readCount === 2) throw new context.Nokia6310i.NoMatchingReplyError('no matching reply');
      return { status: 'present' };
    }
    async wake6310i() { calls.push('wake'); }
  }
  let nextTimer = 0; const cancelled = new Set();
  const fastSetTimeout = (callback) => { const id = ++nextTimer; queueMicrotask(() => { if (!cancelled.has(id)) callback(); }); return id; };
  context = vm.createContext({ document: { getElementById: (id) => elements.get(id), createElement: element },
    navigator: { serial: { requestPort: async () => ({}) } }, AbortController, Date, console, performance,
    setTimeout: fastSetTimeout, clearTimeout: (id) => cancelled.add(id) });
  const files = [...html.matchAll(/<script\s+[^>]*src="\.\/([^"]+)"[^>]*><\/script>/g)].map((m) => m[1]);
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, { filename: file });
    if (file === 'protocol.js') context.Nokia6310i.Fbus6310i = FakeLink;
  }
  assert.equal(elements.get('startRecovery').disabled, true);
  await elements.get('connect').click();
  assert.deepEqual(calls, ['identify']);
  assert.equal(elements.get('startRecovery').disabled, false);
  elements.get('wakeBefore').checked = true; // option must not change the test's controlled sequence
  await elements.get('startRecovery').click();
  assert.deepEqual(calls, ['identify', 'identify', 'read', 'read', 'wake', 'read']);
  assert.match(elements.get('recoveryStatus').textContent, /reply arrived after the wake-only step/i);
  assert.equal(elements.get('recoveryResults').children.length, 3);
  assert.match(elements.get('recoveryResults').children[1].textContent, /timed out/);
  assert.match(elements.get('recoveryResults').children[2].textContent, /After wake preamble only/);
  assert.equal(elements.get('stopRecovery').disabled, true);
});

test('wake-before is off by default and applies only to explicit manual reads', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const checkbox = html.match(/<input\s+[^>]*id="wakeBefore"[^>]*>/)?.[0];
  assert.ok(checkbox); assert.doesNotMatch(checkbox, /\bchecked\b/i);
  const elements = new Map(), calls = [];
  function element() {
    return { disabled: false, checked: false, textContent: '', hidden: false, children: [], classList: { toggle() {} },
      addEventListener(_name, handler) { this.click = handler; }, append(child) { this.children.push(child); },
      get firstElementChild() { return this.children[0]; } };
  }
  [...html.matchAll(/\bid="([^"]+)"/g)].forEach((m) => elements.set(m[1], element()));
  let wakeFailed = false, finishWake;
  class FakeLink {
    async open() { this.isOpen = true; }
    async identify() { calls.push('identify'); return { model: 'NPL-1', version: 'V 5.10', date: '11-09-02' }; }
    async readLogo() { calls.push('logo'); return { status: 'empty' }; }
    async readImei() { calls.push('imei'); return '123456789012345'; } // synthetic identifier
    async wake6310i() {
      calls.push('wake');
      if (wakeFailed) throw new Error('test wake failed');
      if (finishWake === 'defer') await new Promise((resolve) => { finishWake = resolve; });
    }
  }
  const context = vm.createContext({ document: { getElementById: (id) => elements.get(id), createElement: element },
    navigator: { serial: { requestPort: async () => ({}) } }, AbortController, Date, console, performance, setTimeout, clearTimeout });
  const files = [...html.matchAll(/<script\s+[^>]*src="\.\/([^"]+)"[^>]*><\/script>/g)].map((m) => m[1]);
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, { filename: file });
    if (file === 'protocol.js') context.Nokia6310i.Fbus6310i = FakeLink;
  }
  const option = elements.get('wakeBefore');
  assert.equal(option.disabled, true); assert.deepEqual(calls, []);
  await elements.get('connect').click();
  assert.equal(option.disabled, false); assert.equal(option.checked, false);
  await elements.get('readLogo').click();
  await elements.get('readImei').click();
  assert.deepEqual(calls, ['identify', 'logo', 'imei']);
  assert.ok(!elements.get('log').children.some((entry) => entry.textContent.includes('123456789012345')));
  option.checked = true;
  assert.deepEqual(calls, ['identify', 'logo', 'imei']); // selecting the checkbox sends nothing
  finishWake = 'defer';
  const running = elements.get('readLogo').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(option.disabled, true); assert.equal(elements.get('readImei').disabled, true);
  assert.deepEqual(calls, ['identify', 'logo', 'imei', 'wake']);
  finishWake(); await running;
  assert.equal(option.disabled, false);
  finishWake = undefined;
  await elements.get('readImei').click();
  assert.deepEqual(calls, ['identify', 'logo', 'imei', 'wake', 'logo', 'wake', 'imei']);
  wakeFailed = true;
  await elements.get('readLogo').click();
  await elements.get('readImei').click();
  assert.deepEqual(calls, ['identify', 'logo', 'imei', 'wake', 'logo', 'wake', 'imei', 'wake', 'wake']);
  assert.match(elements.get('message').textContent, /test wake failed/);
  assert.equal(elements.get('imei').textContent, 'Unavailable');
  option.checked = false; wakeFailed = false;
  await elements.get('readLogo').click();
  assert.equal(calls.at(-1), 'logo');
});

test('upload requires risk acknowledgement and final confirmation, then reads back without retry', async () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const elements = new Map();
  function element() {
    return { disabled: false, textContent: '', hidden: false, checked: false, children: [], classList: { toggle() {} },
      addEventListener(_name, handler) { this.click = handler; }, append(child) { this.children.push(child); },
      get firstElementChild() { return this.children[0]; }, getContext() { return { fillRect() {} }; } };
  }
  [...html.matchAll(/\bid="([^"]+)"/g)].forEach((m) => elements.set(m[1], element()));
  const bits = '1' + '0'.repeat(1007);
  const nol = new Uint8Array(1028); nol.set([78,79,76,0,1,0]); nol[10]=72; nol[12]=14;
  for (let i=0;i<1008;i++) nol[20+i]=bits.charCodeAt(i);
  elements.get('logoFile').files = [{name:'logo.nol', size:nol.length, arrayBuffer: async () => nol.buffer}];
  elements.get('networkCode').value = '234 10';
  let writes = 0, reads = 0, failed = false;
  class FakeLink {
    async open() { this.isOpen = true; }
    async identify() { return { model: 'NPL-1' }; }
    async writeOperatorLogo(b, code) { writes++; assert.equal(b,bits); assert.equal(code,'234 10'); if (failed) throw Error('timeout'); return {status:'reply_received'}; }
    async readLogo() { reads++; return {status:'present', width:72,height:14,network:'234 10',bits}; }
  }
  const context = vm.createContext({ document: { getElementById: (id) => elements.get(id), createElement: element },
    navigator: { serial: { requestPort: async () => ({}) } }, AbortController, Date, console, performance, setTimeout, clearTimeout });
  const files = [...html.matchAll(/<script\s+[^>]*src="\.\/([^"]+)"[^>]*><\/script>/g)].map((m) => m[1]);
  for (const file of files) {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context, { filename: file });
    if (file === 'protocol.js') context.Nokia6310i.Fbus6310i = FakeLink;
  }
  await elements.get('connect').click();
  await elements.get('logoFile').click();
  assert.equal(elements.get('uploadLogo').disabled, true);
  elements.get('uploadRisk').checked = true; elements.get('uploadRisk').click();
  await elements.get('uploadLogo').click();
  assert.equal(writes, 0); assert.equal(elements.get('uploadConfirm').hidden, false);
  elements.get('cancelUpload').click(); assert.equal(writes, 0);
  elements.get('uploadRisk').checked = true; elements.get('uploadRisk').click();
  await elements.get('uploadLogo').click(); await elements.get('confirmUpload').click();
  assert.equal(writes, 1); assert.equal(reads, 1);
  assert.match(elements.get('uploadStatus').textContent, /Read-back matches/);
  assert.match(elements.get('uploadStatus').textContent, /inspect the phone/i);
  failed = true; elements.get('uploadRisk').checked = true; elements.get('uploadRisk').click();
  await elements.get('uploadLogo').click(); await elements.get('confirmUpload').click();
  assert.equal(writes, 2); assert.equal(reads, 2);
  assert.match(elements.get('uploadStatus').textContent, /Upload was not confirmed/);
});
