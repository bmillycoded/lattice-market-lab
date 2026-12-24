import test from 'node:test';
import assert from 'node:assert/strict';

// A tiny DOM/canvas test double verifies the controller's data flow without
// requiring browser dependencies. It does not validate real browser rendering.
class StubElement {
  constructor() {
    this.children = []; this.listeners = {}; this.style = {}; this.value = ''; this.textContent = ''; this.disabled = false;
    this.classList = { toggle() {} };
  }
  addEventListener(type, callback) { this.listeners[type] = callback; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  getBoundingClientRect() { return { width: 720, height: 280 }; }
  getContext() { return new Proxy({}, { get: () => () => {}, set: () => true }); }
}

test('controller reads a reproducible URL, completes a run, and renders paired comparison rows', async () => {
  const elements = new Map();
  const get = id => { if (!elements.has(id)) elements.set(id, new StubElement()); return elements.get(id); };
  get('seed').value = '42'; get('scenario').value = 'shock'; get('steps').value = '600'; get('speed').value = '4';
  globalThis.document = { getElementById: get, createElement: () => new StubElement(), createTextNode: text => text };
  globalThis.window = { location: { search: '?scenario=drought&seed=81&steps=300&autorun=1' }, devicePixelRatio: 1, addEventListener() {} };
  await import('../src/app.js');
  assert.equal(get('progress-label').textContent, '300 / 300 ticks');
  assert.equal(get('scenario').value, 'drought');
  assert.equal(get('status-text').textContent, 'Complete');
  assert.equal(get('play').disabled, true);
  assert.ok(get('mid').textContent.startsWith('$'));
  await get('compare').listeners.click();
  assert.equal(get('comparison-body').children.length, 6);
  assert.ok(get('comparison-description').textContent.includes('20 paired trials'));
  get('reset').listeners.click();
  assert.equal(get('progress-label').textContent, '0 / 300 ticks');
  assert.equal(get('play').disabled, false);
  get('finish').listeners.click();
  assert.equal(get('status-text').textContent, 'Complete');
});
