import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoader } from './load-ts.mjs';

// Percentile p of n values: the sorted value at index floor(p * (n - 1)), per axis
// (3d.world docs/editor/gaussian-bounds-survey.md); the editor opens on 0.5 to 99.5.
const loaded = createLoader()('funes/adapters/central-bound.ts');
const { CENTRAL_LOW, CENTRAL_HIGH, OPENING_FIT_PADDING } = loaded;
// The module runs in its own realm; compare plain copies of what it returns.
const plain = value => JSON.parse(JSON.stringify(value));
const centralRange = (...args) => plain(loaded.centralRange(...args));
const centralBox = (...args) => plain(loaded.centralBox(...args));
const f32 = values => Float32Array.from(values);

test('a cube of points with one far outlier: the box is the cube', () => {
    // 1000 points on the integer grid 0..9 per axis plus one at 10000: n = 1001,
    // low index floor(0.005 * 1000) = 5, high index floor(0.995 * 1000) = 995.
    // Sorted per axis, each of 0..9 fills 100 places, so index 5 is 0 and index 995 is 9.
    const x = [], y = [], z = [];
    for (let i = 0; i < 10; i++) for (let j = 0; j < 10; j++) for (let k = 0; k < 10; k++) { x.push(i); y.push(j); z.push(k); }
    x.push(10000); y.push(-10000); z.push(10000);
    assert.deepEqual(centralBox(f32(x), f32(y), f32(z)), { min: [0, 0, 0], max: [9, 9, 9] });
});

test('a far shell of 0.6 % per tail stays inside, one of 0.4 % is ignored', () => {
    // n = 1001 again: indices 5 and 995. Six shell points per tail fill indices 0..5 and 995..1000.
    const central = (count) => Array.from({ length: count }, (_, i) => i / (count - 1));
    const wide = [...Array(6).fill(-1000), ...central(989), ...Array(6).fill(1000)];
    assert.equal(wide.length, 1001);
    assert.deepEqual(centralRange(f32(wide)), [-1000, 1000]);
    // Four per tail fill 0..3 and 997..1000; index 5 is the second central value (1/992) and
    // index 995 the central value 991 (991/992).
    const thin = [...Array(4).fill(-1000), ...central(993), ...Array(4).fill(1000)];
    assert.equal(thin.length, 1001);
    assert.deepEqual(centralRange(f32(thin)), [Math.fround(1 / 992), Math.fround(991 / 992)]);
});

test('input order does not matter, and the definition holds at the edges', () => {
    const shuffled = [9, 3, 7, 1, 5, 0, 8, 2, 6, 4];
    // n = 10: floor(0.005 * 9) = 0, floor(0.995 * 9) = 8.
    assert.deepEqual(centralRange(f32(shuffled)), [0, 8]);
    assert.deepEqual(centralRange(f32([4])), [4, 4]);
    // n = 2: both indices are 0.
    assert.deepEqual(centralRange(f32([5, -5])), [-5, -5]);
    assert.equal(centralRange(new Float32Array(0)), null);
    // Only the first `count` values count.
    assert.deepEqual(centralRange(f32([3, 1, 2, 1e9, -1e9]), 3), [1, 2]);
    assert.equal(CENTRAL_LOW, 0.005);
    assert.equal(CENTRAL_HIGH, 0.995);
});

test('many values with ties: the selection equals the sorted value at the defined index', () => {
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (const n of [3, 200, 201, 1000, 4097]) {
        const values = f32(Array.from({ length: n }, () => Math.round(next() * 50) - 25));
        const sorted = Array.from(values).sort((a, b) => a - b);
        const expected = [sorted[Math.floor(0.005 * (n - 1))], sorted[Math.floor(0.995 * (n - 1))]];
        assert.deepEqual(centralRange(values), expected, `n = ${n}`);
    }
});

test('the framing-mode opening padding puts the fitted sphere inside the Safe to display frame', () => {
    const deg = Math.PI / 180;
    // Native focus: the sphere tangent to the 85-degree default lens.
    const native = 1 / Math.sin(42.5 * deg);
    // Its angular radius after padding, against the frame's vertical half-angle of 22.5 degrees.
    const halfAngle = Math.asin(1 / (native * OPENING_FIT_PADDING)) / deg;
    assert.equal(OPENING_FIT_PADDING, 2);
    assert.ok(halfAngle < 22.5, `${halfAngle} degrees`);
    assert.ok(Math.asin(1 / (native * 1.5)) / deg > 22.5, '1.5 would still overfill it');
});
