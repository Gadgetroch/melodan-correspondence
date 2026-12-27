import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const patch = readFileSync(join(ROOT, 'async-match.patch'), 'utf8');

/** A main.ts that only holds the lines the patch expects, at the places it expects them. */
function fakeGame() {
    const source = mkdtempSync(join(tmpdir(), 'game-'));
    mkdirSync(join(source, 'src'));
    const lines = [];
    for (const hunk of patch.split(/^@@ -/m).slice(1)) {
        const [head, ...body] = hunk.split('\n');
        while (lines.length < Number(head.split(',')[0]) - 1) lines.push('');
        for (const line of body) if (/^[ -]/.test(line)) lines.push(line.slice(1));
    }
    writeFileSync(join(source, 'src/main.ts'), `${lines.join('\n')}\n`);
    spawnSync('git', ['init', '-q', source]);
    return source;
}
const install = (...given) => spawnSync(process.execPath, [join(ROOT, 'install.mjs'), ...given], { encoding: 'utf8' });
const main = (source) => readFileSync(join(source, 'src/main.ts'), 'utf8');

test('the patch is applied and the files are added', () => {
    const source = fakeGame();
    const { status, stderr } = install(source, '--no-build');
    assert.strictEqual(status, 0, stderr);
    assert.match(main(source), /startAsync/);
    assert.ok(existsSync(join(source, 'backend/async.php')));
});

test('a file already there: refused, nothing changed', () => {
    const source = fakeGame();
    mkdirSync(join(source, 'backend'));
    writeFileSync(join(source, 'backend/async.php'), 'theirs');
    assert.notStrictEqual(install(source, '--no-build').status, 0);
    assert.doesNotMatch(main(source), /startAsync/);
    assert.strictEqual(readFileSync(join(source, 'backend/async.php'), 'utf8'), 'theirs');
});

test('a main.ts that has changed: refused, nothing added', () => {
    const source = fakeGame();
    writeFileSync(join(source, 'src/main.ts'), 'other\n');
    assert.notStrictEqual(install(source, '--no-build').status, 0);
    assert.ok(!existsSync(join(source, 'backend')));
});

test('no game folder: usage', () => assert.strictEqual(install().status, 2));
