const E = '../extension/lib';
const assert = (await import('node:assert/strict')).default;
const { createBackgroundTaskBrowser, backgroundBrowserConsentIdentity, BACKGROUND_BROWSER_CONSENT } =
  await import(`${E}/background-task-browser.mjs`);
const { normalizeTrustedDomain: norm, isTrustedUrl } = await import(`${E}/trusted-domains.mjs`);

assert.equal(norm('https://App.Example.com/a?b'), 'app.example.com');
assert.equal(norm('*.example.com'), '*.example.com');
for (const bad of ['com', '*.com', '*.com.bd', '', 'a b', '*']) assert.equal(norm(bad), '', bad);
assert.ok(isTrustedUrl('https://a.example.com/x', ['*.example.com']));
assert.ok(isTrustedUrl('https://example.com', ['*.example.com']));
for (const url of ['https://evilexample.com', 'https://example.com.evil.io', 'https://evil.io/?u=example.com',
  'https://example.com@evil.io', 'file:///etc/passwd']) assert.ok(!isTrustedUrl(url, ['*.example.com']), url);
assert.ok(!isTrustedUrl('https://a.example.com', ['example.com']));

const tabMap = new Map([
  [1, { id: 1, windowId: 9, url: 'https://web.telegram.org/k/', title: 'mine' }],
  [2, { id: 2, windowId: 9, url: 'https://bank.test/', title: 'bank' }],
  [3, { id: 3, windowId: 9, url: 'https://web.telegram.org/x', title: 'private', incognito: true }],
]);
let next = 100;
const removed = [];
const settings = { gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'k'.repeat(20), connectionTransport: 'local-api' };
const data = { hermesBrowserSettings: settings, hermesTrustedDomains: [] };
data[BACKGROUND_BROWSER_CONSENT] = await backgroundBrowserConsentIdentity(settings);
assert.ok(data[BACKGROUND_BROWSER_CONSENT]);
const area = { get: async () => structuredClone(data), set: async () => {}, remove: async () => {} };
let clickGoesTo = null;
let onFrame;
const replies = new Map();
const browser = createBackgroundTaskBrowser({
  product: {},
  browserApi: {
    storage: { local: area, session: area },
    alarms: { create: async () => {}, clear: async () => {} },
    windows: { get: async () => ({ id: 9, type: 'normal' }), getLastFocused: async () => ({ id: 9, type: 'normal' }) },
    tabGroups: { update: async () => {}, get: async () => null },
    tabs: {
      get: async (id) => { if (!tabMap.has(id)) throw new Error('gone'); return { status: 'complete', ...tabMap.get(id) }; },
      query: async () => [...tabMap.values()],
      create: async () => { const tab = { id: next++, windowId: 9, url: 'about:blank' }; tabMap.set(tab.id, tab); return tab; },
      update: async (id, change) => Object.assign(tabMap.get(id), change, { status: 'complete' }),
      remove: async (id) => { removed.push(id); tabMap.delete(id); },
      group: async () => 5,
      onUpdated: { addListener() {}, removeListener() {} },
      onRemoved: { addListener() {}, removeListener() {} },
    },
  },
  runtime: {
    releaseTab: async () => {},
    execute: async (params) => {
      if (params.action === 'browser_click' && clickGoesTo) tabMap.get(params.tab_id).url = clickGoesTo;
      return { ok: true, result: { ran: params.action, tab: params.tab_id } };
    },
  },
  connector: {
    connect: async (options) => {
      onFrame = options.onFrame;
      return { send: async (m) => replies.get(m.params.command_id)(m.params), heartbeat: async () => {}, close() {} };
    },
  },
});
await browser.sync();

const { CONTROLLER_METHODS } = await import(`${E}/controller-protocol.mjs`);
let n = 0;
const call = (action, args = {}) => new Promise((resolve) => {
  const id = `c${n++}`;
  replies.set(id, resolve);
  onFrame({ method: CONTROLLER_METHODS.command, params: { command_id: id, action, arguments: args, background_session: 's' } });
});
const ids = async () => (await call('browser_tabs')).result.tabs.map((t) => t.id);

// empty list: behaves as before
assert.deepEqual(await ids(), []);
assert.equal((await call('browser_snapshot', { tab_id: 1 })).error.code, 'site_access_required'); // the site-access flow now asks instead of the generic refusal

data.hermesTrustedDomains = ['web.telegram.org'];
assert.deepEqual(await ids(), [1], 'only the trusted, non-incognito tab');
assert.ok((await call('browser_snapshot', { tab_id: 1 })).ok);
assert.equal((await call('browser_snapshot', { tab_id: 2 })).error.code, 'site_access_required');

// the person's tab is never closed or grouped
assert.ok(!(await call('browser_tab_close', { tab_id: 1 })).ok);
assert.ok(!(await call('browser_tab_close', {})).ok);
assert.ok(!(await call('browser_tab_group', { tab_ids: [1] })).ok);
assert.equal((await call('browser_navigate', { tab_id: 1, url: 'https://bank.test/' })).error.code, 'restricted_url');

// navigate without tab_id opens a new tab instead of steering theirs
assert.ok((await call('browser_navigate', { url: 'https://docs.test/' })).ok);
assert.equal(tabMap.get(1).url, 'https://web.telegram.org/k/');
assert.ok((await call('browser_tab_close', {})).ok);
assert.deepEqual(removed, [100]);

// leaving the domain by click or by the person ends access
clickGoesTo = 'https://bank.test/';
assert.equal((await call('browser_click', { tab_id: 1 })).error.code, 'lease_not_owned');
tabMap.get(1).url = 'https://web.telegram.org/k/';
assert.ok((await call('browser_snapshot', { tab_id: 1 })).ok);
tabMap.get(1).url = 'https://bank.test/';
assert.equal((await call('browser_snapshot', { tab_id: 1 })).error.code, 'lease_not_owned');

// their tab is never brought forward, even with Active task tabs on
data.hermesActiveTaskTabs = true;
await browser.sync();
tabMap.get(1).url = 'https://web.telegram.org/k/';
assert.ok((await call('browser_snapshot', { tab_id: 1 })).ok);
assert.equal((await call('browser_tab_activate', { tab_id: 1 })).error.code, 'lease_not_owned');
data.hermesActiveTaskTabs = false;
await browser.sync();

// removing the domain revokes an adopted tab
tabMap.get(1).url = 'https://web.telegram.org/k/';
assert.ok((await call('browser_snapshot', { tab_id: 1 })).ok);
data.hermesTrustedDomains = [];
assert.equal((await call('browser_snapshot', { tab_id: 1 })).error.code, 'lease_not_owned');

// a domain added from Hermes chat works, and removing it revokes access
let managed = ['web.telegram.org'];
globalThis.chrome = { runtime: { getURL: (file) => file } };
const realFetch = globalThis.fetch;
globalThis.fetch = async () => ({ json: async () => ({ domains: managed }) });
assert.ok((await call('browser_snapshot', { tab_id: 1 })).ok);
managed = [];
assert.equal((await call('browser_snapshot', { tab_id: 1 })).error.code, 'lease_not_owned'); // the live lease is dropped
assert.equal((await call('browser_snapshot', { tab_id: 1 })).error.code, 'site_access_required'); // untrusted again: the site-access flow asks
globalThis.fetch = realFetch;
delete globalThis.chrome;

assert.ok(tabMap.has(1) && tabMap.has(2));
console.log('ALL PASS');
process.exit(0);
