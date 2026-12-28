/** Writes public/licenses.txt: the license of every library and font that ends up in the page. Run: node scripts/licenses.mjs */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const pkg = JSON.parse(readFileSync('package.json', 'utf8')), lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages;
const names = new Set(), add = (n) => { if (names.has(n) || !lock[`node_modules/${n}`]) return; names.add(n); Object.keys(lock[`node_modules/${n}`].dependencies ?? {}).forEach(add); };
Object.keys(pkg.dependencies).forEach(add);
Object.keys(pkg.devDependencies).filter((n) => n.startsWith('@fontsource/')).forEach((n) => names.add(n));
const texts = new Map();
for (const n of [...names].sort()) {
  const d = `node_modules/${n}`, f = existsSync(d) && readdirSync(d).find((q) => /^licen[sc]e/i.test(q)), p = JSON.parse(readFileSync(`${d}/package.json`, 'utf8')), t = f ? readFileSync(`${d}/${f}`, 'utf8').trim() : `License: ${p.license}`;
  if (!f) console.log('no license text:', n, p.license);
  texts.set(t, [...(texts.get(t) ?? []), `${n} ${p.version} (${p.license})`]);
}
writeFileSync('public/licenses.txt', `ApexSlice includes these libraries and fonts.\n\n${[...texts].map(([t, l]) => `${'='.repeat(70)}\n${l.join('\n')}\n${'='.repeat(70)}\n\n${t}\n`).join('\n')}`);
console.log(names.size, 'packages');
