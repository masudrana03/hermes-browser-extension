// Local mod: reload this unpacked extension when a new build is deployed over it.
export const HOT_RELOAD_ALARM = 'hermes-masud-hot-reload';
const LOADED_BUILD_KEY = 'hermesLoadedBuild';

export async function checkForNewBuild({ runtime, storage, management }, { isBusy = () => false, fetchImpl = fetch } = {}) {
  const self = await management.getSelf();
  if (self?.installType !== 'development') return false;
  const response = await fetchImpl(runtime.getURL('build-info.json'), { cache: 'no-store' });
  const { builtAt } = await response.json();
  if (!builtAt) return false;
  const loaded = (await storage.session.get(LOADED_BUILD_KEY))?.[LOADED_BUILD_KEY];
  if (!loaded) {
    await storage.session.set({ [LOADED_BUILD_KEY]: builtAt });
    return false;
  }
  if (loaded === builtAt || isBusy()) return false;
  runtime.reload();
  return true;
}

export function startHotReload(browser, options) {
  if (!browser?.alarms?.onAlarm || !browser.management?.getSelf || !browser.storage?.session) return;
  // A build can be half written while it is read; the next tick tries again.
  const check = () => checkForNewBuild(browser, options).catch(() => {});
  browser.alarms.onAlarm.addListener((alarm) => { if (alarm.name === HOT_RELOAD_ALARM) check(); });
  Promise.resolve(browser.alarms.get?.(HOT_RELOAD_ALARM))
    .then((alarm) => alarm || browser.alarms.create(HOT_RELOAD_ALARM, { periodInMinutes: 0.5 }))
    .catch(() => {});
  check();
}
