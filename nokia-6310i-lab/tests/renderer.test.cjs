'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const idle = require('../idle-test.js');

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
    async readLogo() { reads++; return new Promise((resolve) => { finishRead = resolve; }); }
  }
  const context = { document: { getElementById: (id) => elements.get(id), createElement: element },
    navigator: { serial: { requestPort: async () => ({}) } }, Nokia6310i: { Fbus6310i: FakeLink },
    NokiaIdleTest: idle, AbortController, Date, console };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8'), context);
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
  assert.match(elements.get('idleStatus').textContent, /Stopped: 1 usable replies/);
  assert.equal(elements.get('readLogo').disabled, false);
});
