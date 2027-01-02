/**
 * Puts the finished website at the top of the repo, which is what apexslice.com serves. Run: npm run site
 * The program is cut into files: a small one to start with, and fonts, the modelling kernel, the sample boat
 * and so on that browsers fetch when they are needed. Chat apps read the small page for its preview picture.
 */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
const top = '..', dir = `${top}/assets`, from = 'dist-site';
/** Files of the version that is live now. They stay for one round, for pages that are still open. */
const git = (f) => { try { return execSync(`git show HEAD:${f}`, { cwd: top, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch { return ''; } };
const was = git('assets/files.json'), before = was ? JSON.parse(was).now : [...git('index.html').matchAll(/\.\/assets\/([\w.-]+)/g)].map((m) => m[1]);
const now = readdirSync(`${from}/assets`).sort(), page = readFileSync(`${from}/index.html`, 'utf8');
if (page.length > 100_000) throw new Error(`The page is ${page.length} bytes: link previews need it small`);
if (!/assets\/apexslice-/.test(page)) throw new Error('The page does not name the program');
mkdirSync(dir, { recursive: true });
cpSync(from, top, { recursive: true });
const keep = new Set([...now, ...before, 'files.json']);
for (const f of readdirSync(dir)) if (!keep.has(f)) rmSync(`${dir}/${f}`);
writeFileSync(`${dir}/files.json`, JSON.stringify({ now, before }));
// For use without a connection: everything but the lettering fonts and the boat, which are kept once they were used.
const first = now.filter((f) => /\.(js|css)$|^(barlow|ibm-plex).*\.woff2$/.test(f) && !/-benchy-/.test(f));
writeFileSync(`${top}/sw.js`, readFileSync('public/sw.js', 'utf8').replace('/*FIRST*/[]', JSON.stringify(first)).replace('/*LIVE*/[]', JSON.stringify([...new Set([...now, ...before])])));
const kb = (f) => readFileSync(`${from}/assets/${f}`).length / 1024;
console.log(`Start: ${named(page).reduce((a, f) => a + kb(f), 0).toFixed(0)} KB of ${now.reduce((a, f) => a + kb(f), 0).toFixed(0)} KB. The site files at the top of the repo are up to date. Commit and push main to put them live.`);
function named(t) { return [...t.matchAll(/\.\/assets\/([\w.-]+)/g)].map((m) => m[1]); }
