// Local mod: sites the person unlocked with the access password from the desktop
// pop-up. Their own tabs on these hosts behave like trusted domains, but the
// grant lives in chrome.storage.session, so it dies with the browser — exactly
// "this link plus this tab, for this session". One pop-up per site: a new host
// asks again, the person stays in the loop.
import { hostOfSiteUrl } from './masud-host.mjs';

export const SITE_ACCESS_KEY = 'hermesSiteAccessGrants';

/** {} when nothing was granted this browser session. */
export async function readSiteGrants(storage) {
  try {
    const stored = await storage?.session?.get(SITE_ACCESS_KEY);
    const grants = stored?.[SITE_ACCESS_KEY];
    return grants && typeof grants === 'object' ? grants : {};
  } catch {
    return {}; // A store that cannot be read grants nothing.
  }
}

/** Granted hosts as plain domain strings, ready to merge with the trusted list. */
export async function readGrantedHosts(storage) {
  return Object.keys(await readSiteGrants(storage));
}

export async function isSiteGranted(url, storage) {
  const host = hostOfSiteUrl(url);
  return Boolean(host) && Boolean((await readSiteGrants(storage))[host]);
}

/** Records the host of `url` as granted for this browser session. */
export async function grantSiteAccess(url, storage) {
  const host = hostOfSiteUrl(url);
  if (!host) return false;
  const grants = await readSiteGrants(storage);
  if (!grants[host]) {
    grants[host] = { grantedAt: Date.now() };
    try {
      await storage.session.set({ [SITE_ACCESS_KEY]: grants });
    } catch {
      return false; // Without a working store the grant cannot outlive this command.
    }
  }
  return true;
}

export { hostOfSiteUrl };
