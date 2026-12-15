import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoader } from './load-ts.mjs';

const setup = () => {
    let clock = 0;
    let nextTimer = 0;
    const timers = new Map();
    const messages = [];
    const { createGenerationProgress } = createLoader({}, {
        setTimeout: fn => { const id = ++nextTimer; timers.set(id, fn); return id; },
        clearTimeout: id => timers.delete(id)
    })('funes/adapters/generation-progress.ts');
    const progress = createGenerationProgress(message => messages.push(message), () => clock);
    return { progress, messages, timers, advance(ms) { clock += ms; for (const fn of [...timers.values()]) fn(); } };
};

test('reports converter stage counters and throttles only within a stage', () => {
    const { progress, messages, timers, advance } = setup();
    progress.stage('Generating LOD1 of 4');
    progress.renderer.handle({ kind: 'scopeStart', name: 'Decimate generation', depth: 0, index: 1, total: 2 });
    assert.equal(messages.at(-1), 'Generating LOD1 of 4 · Decimate generation 1/2');
    progress.renderer.handle({ kind: 'barStart', name: 'reading positions', depth: 1, total: 100 });
    assert.equal(messages.at(-1), 'Generating LOD1 of 4 · reading positions · 0% (0 / 100)');
    const count = messages.length;
    for (const current of [10, 20, 30]) progress.renderer.handle({ kind: 'barTick', name: 'reading positions', depth: 1, current, total: 100 });
    assert.equal(messages.length, count);
    assert.equal(timers.size, 1);
    advance(250);
    assert.equal(messages.at(-1), 'Generating LOD1 of 4 · reading positions · 30% (30 / 100)');
    progress.renderer.handle({ kind: 'barEnd', name: 'reading positions', depth: 1, current: 100, total: 100, durationMs: 300 });
    assert.equal(messages.at(-1), 'Generating LOD1 of 4 · reading positions · 100% (100 / 100)');
    progress.finish();
});

test('a new LOD stage clears pending old progress and disposal prevents late updates', () => {
    const { progress, messages, timers, advance } = setup();
    progress.stage('Generating LOD1 of 4');
    progress.renderer.handle({ kind: 'barTick', name: 'merging', depth: 1, current: 33, total: 99 });
    assert.equal(timers.size, 1);
    progress.stage('Generating LOD2 of 4');
    assert.equal(timers.size, 0);
    advance(250);
    assert.equal(messages.at(-1), 'Generating LOD2 of 4');
    progress.renderer.handle({ kind: 'barTick', name: 'merging', depth: 1, current: 10, total: 99 });
    progress.renderer.handle({ kind: 'barTick', name: 'merging', depth: 1, current: 20, total: 99 });
    assert.equal(timers.size, 1);
    progress.finish();
    assert.equal(timers.size, 0);
    const count = messages.length;
    advance(250);
    progress.renderer.handle({ kind: 'barEnd', name: 'merging', depth: 1, current: 99, total: 99, durationMs: 500, failed: true });
    assert.equal(messages.length, count);
});

test('unmeasured scopes and bars never acquire a fabricated percentage', () => {
    const { progress, messages } = setup();
    progress.stage('Encoding LOD files');
    progress.renderer.handle({ kind: 'scopeStart', name: 'Partitioning', depth: 0 });
    assert.equal(messages.at(-1), 'Encoding LOD files · Partitioning');
    progress.renderer.handle({ kind: 'barStart', name: 'Writing', depth: 1, total: 0 });
    assert.equal(messages.at(-1), 'Encoding LOD files · Writing');
    progress.finish();
});
