import assert from 'node:assert/strict';
import test from 'node:test';
import { checkForNewBuild } from '../extension/lib/masud-hot-reload.mjs';

function harness(installType = 'development') {
  const state = { builtAt: 'one', reloads: 0, stored: {} };
  const browser = {
    runtime: { getURL: (file) => file, reload: () => { state.reloads += 1; } },
    storage: { session: { get: async () => state.stored, set: async (value) => Object.assign(state.stored, value) } },
    management: { getSelf: async () => ({ installType }) },
  };
  const check = (isBusy) => checkForNewBuild(browser, {
    isBusy, fetchImpl: async () => ({ json: async () => ({ builtAt: state.builtAt }) }),
  });
  return { state, check };
}

test('reloads once a different build is on disk, but not while a command runs', async () => {
  const { state, check } = harness();
  await check();
  await check();
  assert.equal(state.reloads, 0);
  state.builtAt = 'two';
  await check(() => true);
  assert.equal(state.reloads, 0);
  await check(() => false);
  assert.equal(state.reloads, 1);
});

test('a store install never reloads itself', async () => {
  const { state, check } = harness('normal');
  await check();
  state.builtAt = 'two';
  await check();
  assert.equal(state.reloads, 0);
});
