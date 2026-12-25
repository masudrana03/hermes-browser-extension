// Local mod: change the access password from the side panel.
import { resolveBrowserApi } from './browser-api.mjs';
import { changeAccessPassword } from './masud-access-gate.mjs';

const storage = resolveBrowserApi().api?.storage?.local;
const current = document.getElementById('accessPasswordCurrent');
const next = document.getElementById('accessPasswordNew');
const button = document.getElementById('accessPasswordSave');
const status = document.getElementById('accessPasswordStatus');

if (storage && current && next && button && status) {
  button.addEventListener('click', async () => {
    const problem = await changeAccessPassword(current.value, next.value, storage);
    status.textContent = problem || 'Access password changed.';
    if (!problem) current.value = next.value = '';
  });
}
