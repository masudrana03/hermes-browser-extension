// Local mod: the http/https host of a page URL, '' when there is none worth asking about.
export function hostOfSiteUrl(url) {
  let parsed;
  try {
    parsed = new URL(String(url || ''));
  } catch {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  return parsed.host.replace(/\.$/, '');
}
