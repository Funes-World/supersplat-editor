import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoader, st } from './load-ts.mjs';

const { exportCmsSingleFile } = createLoader()('funes/adapters/save-export.ts');
const source = bands => {
    const values = { x: [1, 2], y: [3, 4], z: [5, 6], rot_0: [1, 1], rot_1: [0, 0], rot_2: [0, 0], rot_3: [0, 0],
        scale_0: [-2, -2], scale_1: [-2, -2], scale_2: [-2, -2], opacity_linear: [1.25, .5],
        f_dc_0: [.1, .2], f_dc_1: [.3, .4], f_dc_2: [.5, .6] };
    for (let i = 0; i < [0, 9, 24, 45][bands]; ++i) values[`f_rest_${i}`] = [.01 * i, .02 * i];
    const input = st.dataTableToChunkSource(new st.DataTable(Object.entries(values).map(([name, values]) =>
        new st.Column(name, Float32Array.from(values))), st.Transform.PLY), 16);
    input.meta.model = 'antialiased';
    return input;
};

test('large CMS source is rejected before reading rows, with an actionable complete LOD save path', async () => {
    const base = source(1);
    const input = { meta: { ...base.meta, numGaussians: 28_795_994 }, read() { assert.fail('an over-limit export must not read payloads'); } };
    const pool = st.createChunkDataPool({ chunkSize: 16 });
    await assert.rejects(exportCmsSingleFile(input, pool, 'ply', 'model.ply'), /at most 10,000,000.*Choose LOD/);
    pool.destroy();
    await base.close();
});

test('the exact PLY header and SH3 record size reject an oversized sub-10M export before payload allocation', async () => {
    const base = source(3);
    const input = { meta: { ...base.meta, numGaussians: 9_999_999, lodCounts: [9_999_999], numChunks: [625000] },
        read() { assert.fail('the native header must reject this file before reading payloads'); } };
    const pool = st.createChunkDataPool({ chunkSize: 16 });
    await assert.rejects(exportCmsSingleFile(input, pool, 'ply', 'model.ply'), /exceeds 2 GiB.*Choose LOD/);
    pool.destroy();
    await base.close();
});

test('a cropped SH1 source below the limits keeps native rows, coefficients, model tag and linear opacity', async () => {
    const input = source(1);
    const pool = st.createChunkDataPool({ chunkSize: 16 });
    const expected = new st.MemoryFileSystem();
    await st.writeSource({ filename: 'model.ply', outputFormat: 'ply', source: input, pool, options: {} }, expected);
    const [actual] = await exportCmsSingleFile(input, pool, 'ply', 'model.ply');
    assert.deepEqual(actual, expected.results.get('model.ply'));
    const header = new TextDecoder().decode(actual.subarray(0, actual.indexOf(0)));
    assert.match(header, /element vertex 2/);
    assert.match(header, /SplatRenderMode: mip/);
    assert.match(header, /property float opacity_linear/);
    assert.match(header, /property float f_rest_8/);
    assert.doesNotMatch(header, /property float f_rest_9/);
    pool.destroy();
    await input.close();
});
