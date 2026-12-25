// Local mod: domains whose already-open tabs Hermes may use without Attach.
export const TRUSTED_DOMAINS_KEY = 'hermesTrustedDomains';

// Domains added from Hermes chat (scripts/masud-trust.mjs). Read on every use,
// so adding or removing one takes effect without a reload.
export async function readManagedDomains() {
  try {
    const url = globalThis.chrome?.runtime?.getURL?.('trusted-domains.json');
    if (!url) return [];
    const data = await (await fetch(url, { cache: 'no-store' })).json();
    return Array.isArray(data?.domains) ? data.domains : [];
  } catch {
    return [];
  }
}

const SECOND_LEVEL = new Set(['ac', 'co', 'com', 'edu', 'gov', 'net', 'org']);

// 'https://app.example.com/x' -> 'app.example.com'; '*.example.com' stays; '' if unusable.
export function normalizeTrustedDomain(value) {
  let text = String(value || '').trim().toLowerCase();
  const wildcard = text.startsWith('*.');
  if (wildcard) text = text.slice(2);
  let host;
  try {
    host = new URL(text.includes('://') ? text : `http://${text}`).hostname.replace(/\.$/, '');
  } catch {
    return '';
  }
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(host)) return '';
  const labels = host.split('.');
  if (labels.length < 2 && (wildcard || host !== 'localhost')) return '';
  // '*.com.bd' would trust a whole public suffix.
  if (wildcard && labels.length === 2 && labels[1].length === 2 && SECOND_LEVEL.has(labels[0])) return '';
  return wildcard ? `*.${host}` : host;
}

export function isTrustedUrl(value, domains) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  const host = url.hostname.replace(/\.$/, '');
  return (Array.isArray(domains) ? domains : []).some((entry) => {
    const domain = normalizeTrustedDomain(entry);
    if (!domain.startsWith('*.')) return domain !== '' && host === domain;
    return host === domain.slice(2) || host.endsWith(domain.slice(1));
  });
}
