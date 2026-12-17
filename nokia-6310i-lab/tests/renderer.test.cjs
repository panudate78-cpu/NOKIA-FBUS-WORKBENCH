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
  assert.deepEqual(sources, ['protocol.js', 'idle-test.js', 'renderer.js']);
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
  assert.deepEqual(files, ['protocol.js', 'idle-test.js', 'renderer.js']);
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
