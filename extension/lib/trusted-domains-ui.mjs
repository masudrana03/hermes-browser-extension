// Local mod: the side panel list for trusted domains.
import { resolveBrowserApi } from './browser-api.mjs';
import { normalizeTrustedDomain, TRUSTED_DOMAINS_KEY } from './trusted-domains.mjs';

const storage = resolveBrowserApi().api?.storage?.local;
const input = document.getElementById('trustedDomainsInput');
const button = document.getElementById('trustedDomainsSave');
const status = document.getElementById('trustedDomainsStatus');

if (storage && input && button && status) {
  storage.get(TRUSTED_DOMAINS_KEY).then((stored) => {
    input.value = (stored?.[TRUSTED_DOMAINS_KEY] || []).join('\n');
  });
  button.addEventListener('click', async () => {
    const lines = input.value.split(/[\s,]+/).filter(Boolean);
    const invalid = lines.filter((line) => !normalizeTrustedDomain(line));
    const domains = [...new Set(lines.map(normalizeTrustedDomain).filter(Boolean))];
    await storage.set({ [TRUSTED_DOMAINS_KEY]: domains });
    input.value = domains.join('\n');
    status.textContent = `Saved ${domains.length} domain(s).`
      + (invalid.length ? ` Ignored: ${invalid.join(', ')}` : '');
  });
}
