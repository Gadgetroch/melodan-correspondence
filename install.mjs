// Adds the correspondence mode to a copy of the game's source, then builds it: node install.mjs <game source folder> [--no-build]
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

const [given, option] = process.argv.slice(2);
const source = given && resolve(given);
if (!source || !existsSync(join(source, 'src/main.ts'))) {
    console.error('Usage: node install.mjs <game source folder> [--no-build]');
    process.exit(2);
}
const here = import.meta.dirname;
const list = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).sort();
const run = (command, ...words) => {
    if (spawnSync(command, words, { cwd: source, stdio: 'inherit' }).status !== 0) throw new Error(`failed: ${command} ${words.join(' ')}`);
};

// everything is checked before anything is written
const files = list(join(here, 'files')).map((from) => [from, join(source, relative(join(here, 'files'), from))]);
const taken = files.map(([, to]) => to).filter((to) => existsSync(to));
if (taken.length) throw new Error(`already in the game's source, nothing was changed: ${taken.join(', ')}`);
run('git', 'apply', '--check', join(here, 'async-match.patch'));

run('git', 'apply', join(here, 'async-match.patch'));
for (const [from, to] of files) {
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
}
console.log(`${files.length} files added, src/main.ts patched`);
if (option === '--no-build') process.exit(0);

run('npm', 'run', 'build');
const page = join(source, 'dist/index.html');
const FIRST_MODULE = /<script\b[^>]*type="module"/;
let html = readFileSync(page, 'utf8');
if (!FIRST_MODULE.test(html) || !html.includes('</head>')) throw new Error('the built page has changed: the plugins could not be added');
const early = list(join(here, 'plugins/early'));
const late = list(join(here, 'plugins')).filter((file) => !early.includes(file));
const tags = (all, how) => all.map((file) => `<script ${how}src="./${basename(file)}"></script>\n  `).join('');
for (const file of [...early, ...late]) copyFileSync(file, join(source, 'dist', basename(file)));
// plugins/early must run before the game's own code
// the game only sends mechili:match to a page that names its plugins; it shows them in a room's chat
const told = "<script>(window.melodanPlugins ??= []).push('melodan-correspondence')</script>\n  ";
html = html.replace(FIRST_MODULE, (found) => told + tags(early, '') + found).replace('</head>', () => `${tags(late, 'defer ')}</head>`);
writeFileSync(page, html);
console.log(`${early.length + late.length} plugins added to ${page}`);
