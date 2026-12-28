/** Copies the finished build to the top folder of the repo, which is what apexslice.com serves. Run: npm run site */
import { cpSync } from 'node:fs';
cpSync('dist', '..', { recursive: true });
console.log('The site files at the top of the repo are up to date. Commit and push main to put them live.');
