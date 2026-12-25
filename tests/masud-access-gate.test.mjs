import assert from 'node:assert/strict';
import test from 'node:test';
import { createBrowserControlExecutor } from '../extension/lib/browser-control-executor.mjs';
import { createBrowserControlApprovalStore } from '../extension/lib/browser-control-safety.mjs';
import { createBrowserControlRefStore } from '../extension/lib/browser-control-refs.mjs';
import {
  ACCESS_PASSWORD_KEY, DEFAULT_ACCESS_PASSWORD, changeAccessPassword, checkAccessPassword, classifyAccess,
} from '../extension/lib/masud-access-gate.mjs';

const scope = {
  controllerId: 'c', leaseOwnerId: 'c', leaseId: 'l', tabId: 7, frameId: 0, documentGeneration: 1,
};

function memoryStorage() {
  const data = {};
  return { data, get: async () => data, set: async (value) => Object.assign(data, value) };
}

async function run(action, args, { url = 'https://app.test/items', nodes = [], focused } = {}) {
  const refs = createBrowserControlRefStore();
  refs.replace({ ...scope, nodes });
  const performed = [];
  const executor = createBrowserControlExecutor({
    adapter: {
      contract: { enabled: true, actions: ['browser_click', 'browser_fill', 'browser_press', 'browser_snapshot'] },
      inspect: async () => ({ currentUrl: url, hasUnsavedContent: false, focused }),
      execute: async (name) => {
        if (name === 'browser_snapshot') return { title: '', url, text: '', nodes: [] };
        performed.push(name);
        return { ok: true };
      },
    },
    approvals: createBrowserControlApprovalStore(),
    refs,
    developerMode: true,
  });
  const result = await executor.execute({
    command_id: 'cmd', action, arguments: args, tab_id: 7, frame_id: 0, document_generation: 1,
  }, { scope });
  return { result, performed };
}

const button = (name) => [{ role: 'button', name, backendDOMNodeId: 1 }];
const card = [{ role: 'textbox', name: 'Card number', backendDOMNodeId: 2 }];

test('a payment is never clicked, with or without the password', async () => {
  for (const name of ['Pay $10', 'Buy now', 'Place your order']) {
    const { result, performed } = await run('browser_click', { ref: '@e1', _access_password: DEFAULT_ACCESS_PASSWORD }, { nodes: button(name) });
    assert.equal(result.error.code, 'payment_is_manual', name);
    assert.deepEqual(performed, []);
  }
  const confirm = await run('browser_click', { ref: '@e1' }, { url: 'https://shop.test/checkout', nodes: button('Confirm') });
  assert.equal(confirm.result.error.code, 'payment_is_manual');
  const enter = await run('browser_press', { key: 'Enter' }, { url: 'https://shop.test/checkout' });
  assert.equal(enter.result.error.code, 'payment_is_manual');
});

test('delete and card typing wait for the password, then run once', async () => {
  for (const [action, args, nodes] of [
    ['browser_click', { ref: '@e1' }, button('Delete repository')],
    ['browser_fill', { ref: '@e1', text: '4111111111111111' }, card],
  ]) {
    const asked = await run(action, args, { nodes });
    assert.equal(asked.result.error.code, 'access_password_required');
    const wrong = await run(action, { ...args, _access_password: 'nope' }, { nodes });
    assert.equal(wrong.result.error.code, 'access_password_wrong');
    assert.deepEqual([...asked.performed, ...wrong.performed], []);
    const ok = await run(action, { ...args, _access_password: DEFAULT_ACCESS_PASSWORD }, { nodes });
    assert.equal(ok.result.ok, true, JSON.stringify(ok.result));
    assert.deepEqual(ok.performed, [action]);
  }
});

test('ordinary clicks are still free', async () => {
  const { result, performed } = await run('browser_click', { ref: '@e1' }, { nodes: button('Search') });
  assert.equal(result.ok, true);
  assert.deepEqual(performed, ['browser_click']);
  assert.equal(classifyAccess({ action: 'browser_click', target: { name: 'Send' } }), null);
});

test('changing the password needs the current one and retires the default', async () => {
  const storage = memoryStorage();
  assert.ok(await changeAccessPassword('nope', 'secret-123', storage));
  assert.ok(await changeAccessPassword(DEFAULT_ACCESS_PASSWORD, '123', storage));
  assert.equal(await changeAccessPassword(DEFAULT_ACCESS_PASSWORD, 'secret-123', storage), '');
  assert.equal(await checkAccessPassword('secret-123', storage), true);
  assert.equal(await checkAccessPassword(DEFAULT_ACCESS_PASSWORD, storage), false);
  assert.doesNotMatch(JSON.stringify(storage.data[ACCESS_PASSWORD_KEY]), /secret-123/);
  assert.equal(await checkAccessPassword('x', { get: async () => { throw new Error('down'); } }), false);
});
