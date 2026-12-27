// Local mod: site access — the person unlocks a site with the access password
// from the desktop pop-up; the host stays open for this browser session only.
const E = '../extension/lib';
const assert = (await import('node:assert/strict')).default;
const { createBackgroundTaskBrowser, backgroundBrowserConsentIdentity, BACKGROUND_BROWSER_CONSENT } =
  await import(`${E}/background-task-browser.mjs`);
const { SITE_ACCESS_KEY, grantSiteAccess, isSiteGranted, readSiteGrants, hostOfSiteUrl } =
  await import(`${E}/masud-site-access.mjs`);

// --- unit: host extraction and the grant store
assert.equal(hostOfSiteUrl('https://app.site.test/a?b'), 'app.site.test');
assert.equal(hostOfSiteUrl('http://LOCALHOST:8080/x'), 'localhost:8080');
for (const bad of ['chrome://extensions/x', 'file:///etc/passwd', 'not a url', '']) {
  assert.equal(hostOfSiteUrl(bad), '', bad);
}
const unitStore = new Map();
const session = {
  get: async (key) => (unitStore.has(key) ? { [key]: structuredClone(unitStore.get(key)) } : {}),
  set: async (pair) => { for (const [k, v] of Object.entries(pair)) unitStore.set(k, v); },
};
const fakeStorage = { session };
assert.ok(!await isSiteGranted('https://app.site.test/', fakeStorage));
assert.ok(await grantSiteAccess('https://app.site.test/a', fakeStorage));
assert.ok(await isSiteGranted('https://app.site.test/other', fakeStorage));
assert.ok(!await isSiteGranted('https://other.test/', fakeStorage));
assert.deepEqual(Object.keys(await readSiteGrants(fakeStorage)), ['app.site.test']);
assert.equal(unitStore.size, 1, 'grants live only in storage.session');
assert.ok(!await grantSiteAccess('chrome://x', fakeStorage), 'no host, no grant');

// --- harness: the person's own tabs, none trusted
const tabMap = new Map([
  [1, { id: 1, windowId: 9, url: 'https://app.site.test/', title: 'site' }],
  [2, { id: 2, windowId: 9, url: 'https://app.site.test/x', title: 'private', incognito: true }],
  [3, { id: 3, windowId: 9, url: 'https://other.test/', title: 'other site' }],
]);
let next = 100;
const removed = [];
const settings = { gatewayUrl: 'http://127.0.0.1:8642', apiKey: 'k'.repeat(20), connectionTransport: 'local-api' };
const data = { hermesBrowserSettings: settings, hermesTrustedDomains: [] };
data[BACKGROUND_BROWSER_CONSENT] = await backgroundBrowserConsentIdentity(settings);
const area = { get: async () => structuredClone(data), set: async () => {}, remove: async () => {} };
const sessionStore = new Map();
const sessionArea = {
  get: async (key) => (sessionStore.has(key) ? { [key]: structuredClone(sessionStore.get(key)) } : {}),
  set: async (pair) => { for (const [k, v] of Object.entries(pair)) sessionStore.set(k, v); },
};
let clickGoesTo = null;
let onFrame;
const replies = new Map();
const build = (options) => createBackgroundTaskBrowser({
  ...options,
  product: {},
  browserApi: {
    storage: { local: area, session: sessionArea },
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
const browser = build({});
await browser.sync();
const { CONTROLLER_METHODS } = await import(`${E}/controller-protocol.mjs`);
let n = 0;
const call = (action, args = {}) => new Promise((resolve) => {
  const id = `c${n++}`;
  replies.set(id, resolve);
  onFrame({ method: CONTROLLER_METHODS.command, params: { command_id: id, action, arguments: args, background_session: 's' } });
});
const ids = async () => (await call('browser_tabs')).result.tabs.map((t) => t.id);

assert.deepEqual(await ids(), [], 'no trusted domains, nothing listed');
const first = await call('browser_snapshot', { tab_id: 1 });
assert.equal(first.error.code, 'site_access_required');
assert.match(first.error.message, /app\.site\.test/, 'the pop-up names the site');
assert.equal((await call('browser_snapshot', { tab_id: 3 })).error.code, 'site_access_required');
assert.equal((await call('browser_snapshot', { tab_id: 2 })).error.code, 'lease_not_owned', 'incognito is never unlockable');
assert.deepEqual(await ids(), [], 'listing needs no password and grants nothing');

const wrong = await call('browser_snapshot', { tab_id: 1, _access_password: 'nope' });
assert.equal(wrong.error.code, 'site_access_password_wrong');
assert.ok(!await isSiteGranted('https://app.site.test/', { session: sessionArea }), 'a wrong password grants nothing');

assert.ok((await call('browser_snapshot', { tab_id: 1, _access_password: 'hermes1234' })).ok, 'default password unlocks');
assert.deepEqual(await ids(), [1], 'the unlocked site is listed');
assert.ok((await call('browser_snapshot', { tab_id: 1 })).ok, 'the grant covers the session, no password again');
assert.deepEqual(Object.keys(await readSiteGrants({ session: sessionArea })), ['app.site.test']);

assert.equal((await call('browser_snapshot', { tab_id: 3 })).error.code, 'site_access_required', 'a new site asks again');

// granted site behaves like a trusted domain: person's tab is never closed, grouped or steered
assert.ok(!(await call('browser_tab_close', { tab_id: 1 })).ok);
assert.ok(!(await call('browser_tab_group', { tab_ids: [1] })).ok);
assert.equal((await call('browser_navigate', { tab_id: 1, url: 'https://other.test/' })).error.code, 'restricted_url');
assert.equal(tabMap.get(1).url, 'https://app.site.test/');

// a click off the granted site ends the access for that tab
clickGoesTo = 'https://other.test/inner';
assert.equal((await call('browser_click', { tab_id: 1 })).error.code, 'lease_not_owned');
assert.ok(tabMap.has(1), 'the person keeps their tab');
tabMap.get(1).url = 'https://app.site.test/';
assert.ok((await call('browser_snapshot', { tab_id: 1 })).ok, 'still granted, readopted');

// the grant dies with the browser session: the live lease is dropped first,
// then the tab asks for site access again
sessionStore.clear();
assert.equal((await call('browser_snapshot', { tab_id: 1 })).error.code, 'lease_not_owned');
assert.equal((await call('browser_snapshot', { tab_id: 1 })).error.code, 'site_access_required');

// no host -> the ordinary refusal, no site-access flow
assert.equal((await call('browser_snapshot', { tab_id: 2 })).error.code, 'lease_not_owned');
assert.ok(tabMap.has(1) && tabMap.has(2) && tabMap.has(3));
assert.deepEqual(removed, [], 'a person tab is never closed');
// --- opening a link: locked sites ask, the person's password unlocks the host
sessionStore.clear();
await build({ requireSiteAccess: true }).sync();
for (const action of ['browser_tab_create', 'browser_navigate']) {
  const locked = await call(action, { url: 'https://link.test/page' });
  assert.equal(locked.error.code, 'site_access_required', action);
  assert.match(locked.error.message, /open link\.test/);
}
const before = tabMap.size;
assert.equal((await call('browser_tab_create', { url: 'https://link.test/', _access_password: 'nope' })).error.code,
  'site_access_password_wrong');
assert.equal(tabMap.size, before, 'nothing opens without the right password');
assert.ok((await call('browser_tab_create', { url: 'https://link.test/a', _access_password: 'hermes1234' })).ok);
assert.ok((await call('browser_tab_create', { url: 'https://link.test/b' })).ok, 'same host, no password again');
assert.ok((await call('browser_navigate', { url: 'https://link.test/c' })).ok);
assert.equal((await call('browser_navigate', { url: 'https://else.test/' })).error.code, 'site_access_required');
data.hermesTrustedDomains = ['else.test'];
assert.ok((await call('browser_navigate', { url: 'https://else.test/' })).ok, 'trusted domains never ask');
data.hermesTrustedDomains = [];
assert.ok((await call('browser_tab_create', { url: 'http://myserver/', _access_password: 'hermes1234' })).ok);
assert.ok((await call('browser_tab_create', { url: 'http://myserver/x' })).ok, 'single-label host is remembered');
console.log('ALL PASS');
process.exit(0);
