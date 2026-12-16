import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoader, pc } from './load-ts.mjs';

const setup = (createGraphicsDevice, navigator = { gpu: {} }) => {
    const messages = [];
    const diagnostics = [];
    const listeners = new Map();
    const parent = { postMessage: message => messages.push(message) };
    const window = { parent, addEventListener: (name, listener) => listeners.set(name, listener) };
    const document = { referrer: 'https://cms.example/edit', createElement: () => ({}),
        body: { replaceChildren: notice => { document.notice = notice; } } };
    const load = createLoader({
        playcanvas: { ...pc, createGraphicsDevice },
        i18next: { default: { resolvedLanguage: 'en' } },
        './ui/styles.scss': {}, './ui/editor-ui': {}, './adapters/editor-v3': {},
        './adapters/framing': {}, './lod/preview': {}
    }, { window, document, navigator, console: { ...console, error: error => diagnostics.push(error) } });
    const { Events } = load('events.ts');
    const integration = load('funes/bootstrap.ts').createFunesIntegration(new Events(), new URL('https://editor.example/'));
    const status = () => listeners.get('message')({ origin: 'https://cms.example', source: parent, data: { type: 'supersplat:status' } });
    return { integration, status, messages, document, diagnostics };
};

test('WebGL2 fallback despite navigator.gpu is released and the CMS and iframe share WebGPU guidance', async () => {
    let destroyed = 0;
    const s = setup(async () => ({ isWebGPU: false, destroy: () => destroyed++ }));
    s.status();
    assert.equal(s.messages.at(-1).state, 'loading');
    assert.equal(await s.integration.createGraphicsDevice({}), null);
    assert.equal(destroyed, 1);
    const result = s.messages.at(-1);
    assert.equal(result.type, 'supersplat:load:result');
    assert.equal(result.state, 'error');
    assert.match(result.error, /WebGPU.*hardware acceleration/);
    assert.equal(s.document.notice.id, 'startup-error');
    assert.equal(s.document.notice.textContent, result.error);
});

test('missing GPU API and device creation rejection both remain visible to a late status subscriber', async () => {
    let attempts = 0;
    const failure = new Error('No graphics device');
    for (const navigator of [{}, { gpu: {} }]) {
        const s = setup(async () => { attempts++; throw failure; }, navigator);
        assert.equal(await s.integration.createGraphicsDevice({}), null);
        assert.deepEqual(s.diagnostics, navigator.gpu ? [failure] : []);
        s.status();
        assert.equal(s.messages[0].state, 'error');
        assert.match(s.messages[0].error, /WebGPU/);
        assert.equal(s.document.notice.textContent, s.messages[0].error);
    }
    assert.equal(attempts, 1);
});

test('the original WebGPU device and creation options pass through without another GPU request', async () => {
    const device = { isWebGPU: true };
    const canvas = {};
    const options = { deviceTypes: ['webgpu'], powerPreference: 'high-performance' };
    const calls = [];
    const s = setup(async (...args) => { calls.push(args); return device; });
    assert.equal(await s.integration.createGraphicsDevice(canvas, options), device);
    assert.deepEqual(calls, [[canvas, options]]);
    assert.equal(s.document.notice, undefined);
    s.status();
    assert.equal(s.messages[0].state, 'loading');
});
