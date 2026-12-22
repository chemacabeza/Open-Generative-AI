import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const shell = readFileSync(new URL('../components/StandaloneShell.js', import.meta.url), 'utf8');

test('every studio container in the shell is wrapped in StudioErrorBoundary', () => {
    const containers = [...shell.matchAll(/activeTab === '([a-z-]+)' \? "h-full w-full" : "hidden"/g)].map((m) => m[1]);
    const wrapped = [...shell.matchAll(/<StudioErrorBoundary name="([a-z-]+)"/g)].map((m) => m[1]);
    assert.ok(containers.length > 0, 'expected to find studio containers');
    assert.deepEqual(wrapped, containers, 'wrap each studio so one crash does not take down the whole shell');
});

test('every locale has the studio error copy', () => {
    for (const locale of ['en', 'zh', 'ar']) {
        const common = JSON.parse(readFileSync(new URL(`../messages/${locale}/common.json`, import.meta.url), 'utf8'));
        for (const key of ['title', 'message', 'retry']) {
            assert.equal(typeof common.studioError?.[key], 'string', `${locale}: studioError.${key}`);
        }
    }
});
