/**
 * Copies the finished build to the top folder of the repo, which is what apexslice.com serves. Run: npm run site
 * The build is one 9 MB page, good for a file you double-click. Chat apps give up on a page that big before they
 * read its preview picture, so on the site the program and its styles sit in files next to a small page.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const top = '..', dir = `${top}/assets`;
const named = (page) => [...page.matchAll(/\.\/assets\/([\w.-]+)/g)].map((m) => m[1]);
const before = existsSync(`${top}/index.html`) ? named(readFileSync(`${top}/index.html`, 'utf8')) : [];
cpSync('dist', top, { recursive: true });
mkdirSync(dir, { recursive: true });
let page = readFileSync('dist/index.html', 'utf8');
const cut = (open, close, ext, tag) => {
  const a = page.indexOf(open), b = page.indexOf(close, a);
  if (a < 0 || b < 0) throw new Error(`${open} is not in the build`);
  const text = page.slice(a + open.length, b), name = `apexslice-${createHash('sha256').update(text).digest('hex').slice(0, 10)}.${ext}`;
  writeFileSync(`${dir}/${name}`, text);
  page = page.slice(0, a) + tag(`./assets/${name}`) + page.slice(b + close.length);
};
cut('<script type="module" crossorigin>', '</script>', 'js', (f) => `<script type="module" crossorigin src="${f}"></script>`);
cut('<style rel="stylesheet" crossorigin>', '</style>', 'css', (f) => `<link rel="stylesheet" crossorigin href="${f}">`);
if (page.length > 100_000) throw new Error(`The page is still ${page.length} bytes: link previews need it small`);
writeFileSync(`${top}/index.html`, page);
// The files of the version before stay for one round, for browsers that still hold the old page.
const keep = new Set([...before, ...named(page)]);
for (const f of readdirSync(dir)) if (!keep.has(f)) rmSync(`${dir}/${f}`);
console.log('The site files at the top of the repo are up to date. Commit and push main to put them live.');
