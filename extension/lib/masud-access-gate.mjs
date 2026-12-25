// Local mod: developer mode removes the approval cards. This puts back the ones that matter.
// Paying is the person's own click. Deleting and sensitive typing need the access password.
import { focusedFieldRefusal } from './browser-control-safety.mjs';
import { isEditingKey, isPasteShortcut, isSpaceActivation, isSubmissionKey, resolveKeyPress } from './browser-control-keys.mjs';

export const ACCESS_PASSWORD_KEY = 'hermesAccessPassword';
// Public in the repository, so it only holds until the person sets their own.
export const DEFAULT_ACCESS_PASSWORD = 'hermes1234';
export const ACCESS_ARGUMENT = '_access_password';

const PAY_RE = /\b(?:pay|pay ?now|buy|purchase|place (?:your )?order|order now|complete (?:order|purchase|payment)|confirm (?:and )?(?:order|purchase|payment|pay)|send money|transfer|donate)\b|পে করুন|পেমেন্ট করুন|কিনুন/i;
// Words that only mean money on a payment page.
const PAY_PAGE_URL_RE = /checkout|payment|billing|\/pay\b|\/\/pay\./i;
const PAY_PAGE_SUBMIT_RE = /\b(?:confirm|place|complete|submit|subscribe|upgrade|order)\b/i;
const DELETE_RE = /\b(?:delete|remove|destroy|erase|wipe|trash|discard|revoke|deactivate|uninstall|purge|reset|terminate|drop|close account|cancel (?:subscription|account|order|plan))\b|মুছ|ডিলিট/i;

const PAYMENT = 'payment';
const PASSWORD = 'password';

function shortName(target) {
  return String(target?.name || target?.label || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return 'this page';
  }
}

/** What a command needs before it may run: null (nothing), or { kind, what }. */
export function classifyAccess({ action, args = {}, target, focused, currentUrl = '', blockedReason = '' } = {}) {
  const host = hostOf(currentUrl);
  const payPage = PAY_PAGE_URL_RE.test(currentUrl);
  const need = (kind, what) => ({ kind, what: `${what} on ${host}` });
  const pays = (name) => PAY_RE.test(name) || (payPage && PAY_PAGE_SUBMIT_RE.test(name));
  const press = (name, what) => {
    if (pays(name)) return need(PAYMENT, what);
    return DELETE_RE.test(name) ? need(PASSWORD, what) : null;
  };

  if (blockedReason === 'secret-text') return need(PASSWORD, 'type a secret');
  if (blockedReason.startsWith('sensitive-')) return need(PASSWORD, 'type into a password, card or code field');
  if (action === 'browser_evaluate' || action === 'browser_cdp') return need(PASSWORD, 'run code in the page');
  if (action === 'browser_dialog') {
    const message = String(args.message ?? args.text ?? args.prompt ?? '');
    return args.accept === false ? null : press(message, `accept the dialog "${message.slice(0, 80)}"`);
  }
  if (action === 'browser_click') {
    if (!target?.name && !target?.label && Number.isFinite(Number(args.x)) && Number.isFinite(Number(args.y))) {
      return need(PASSWORD, 'click a screen position that cannot be checked');
    }
    return press(shortName(target), `click "${shortName(target)}"`);
  }
  if (action === 'browser_select') {
    if (target?.sensitive) return need(PASSWORD, 'choose a value in a password or card field');
    return DELETE_RE.test(String(args.value ?? '')) ? need(PASSWORD, `choose "${String(args.value).slice(0, 80)}"`) : null;
  }
  if (action !== 'browser_press') return null;

  let key;
  try {
    key = resolveKeyPress(args);
  } catch {
    return null; // The adapter cannot send a key it cannot read.
  }
  const field = focused ? focusedFieldRefusal(focused) : '';
  if (isSubmissionKey(key) && (payPage || field === 'sensitive-payment-field')) return need(PAYMENT, 'submit the payment form');
  if (field && (isEditingKey(key) || isPasteShortcut(key))) return need(PASSWORD, 'type into a password, card or code field');
  if (isSubmissionKey(key) || isSpaceActivation(key)) {
    return press(shortName(focused), `press "${shortName(focused)}"`);
  }
  return null;
}

async function derive(password, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100_000 }, key, 256,
  );
  return [...new Uint8Array(bits)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function checkAccessPassword(password, storage) {
  if (typeof password !== 'string' || !password) return false;
  try {
    const stored = (await storage?.get(ACCESS_PASSWORD_KEY))?.[ACCESS_PASSWORD_KEY];
    if (!stored) return password === DEFAULT_ACCESS_PASSWORD;
    return await derive(password, stored.salt) === stored.hash;
  } catch {
    return false; // A store that cannot be read unlocks nothing.
  }
}

/** Returns '' on success, or why the password was not changed. */
export async function changeAccessPassword(current, next, storage) {
  if (!await checkAccessPassword(current, storage)) return 'The current password is wrong.';
  if (String(next || '').length < 6) return 'Use at least 6 characters.';
  const salt = crypto.randomUUID();
  await storage.set({ [ACCESS_PASSWORD_KEY]: { salt, hash: await derive(next, salt) } });
  return '';
}

/** Null when the guarded command may run, else the refusal { code, message }. */
export async function accessRefusal(guard, { password, inBatch = false, storage } = {}) {
  if (guard.kind === PAYMENT) {
    return {
      code: 'payment_is_manual',
      message: `Hermes never pays. Ask the person to do this themselves: ${guard.what}. Do not try another way.`,
    };
  }
  if (inBatch) {
    return { code: 'access_password_in_batch', message: `Run this step on its own, outside the batch: ${guard.what}.` };
  }
  if (!password) return { code: 'access_password_required', message: guard.what };
  if (await checkAccessPassword(password, storage)) return null;
  return { code: 'access_password_wrong', message: 'The access password was wrong. Nothing was done.' };
}
