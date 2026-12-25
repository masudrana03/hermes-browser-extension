// Manage the trusted domains Hermes adds after the person says yes.
// Usage: node scripts/masud-trust.mjs list | add <domain...> | remove <domain...> | sync
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeTrustedDomain } from '../extension/lib/trusted-domains.mjs';

const home = process.env.HERMES_HOME || path.join(os.homedir(), '.hermes');
const source = path.join(home, 'trusted-domains.json');
const live = path.join(home, 'tools', 'hermes-browser-extension');
const [command = 'list', ...values] = process.argv.slice(2);

// A damaged list must stop here, not be overwritten with an empty one.
const domains = fs.existsSync(source) ? JSON.parse(fs.readFileSync(source, 'utf8')).domains : [];
const wanted = values.map((value) => {
  const domain = normalizeTrustedDomain(value);
  if (!domain) throw new Error(`Not a usable domain: ${value}`);
  return domain;
});

let next = domains;
if (command === 'add' && wanted.length) next = [...new Set([...domains, ...wanted])];
else if (command === 'remove' && wanted.length) next = domains.filter((domain) => !wanted.includes(domain));
else if (command !== 'list' && command !== 'sync') throw new Error('Usage: list | add <domain...> | remove <domain...> | sync');

const json = `${JSON.stringify({ domains: next }, null, 2)}\n`;
if (command !== 'list') {
  fs.writeFileSync(source, json);
  if (fs.existsSync(live)) fs.writeFileSync(path.join(live, 'trusted-domains.json'), json);
}
console.log(next.length ? next.join('\n') : '(no domains added from Hermes)');
