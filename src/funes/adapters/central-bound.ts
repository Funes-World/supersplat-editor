// The central part of a model for the opening camera: per axis, the splat centres between
// the 0.5th and the 99.5th percentile, so a few far outliers or a thin far shell do not make
// the model open as a speck. Percentile p of n values is the sorted value at index
// floor(p * (n - 1)), each axis independently (3d.world docs/editor/gaussian-bounds-survey.md).
// Camera fit only: selection, editing, export and saved data keep the raw bounds. Pure.

export const CENTRAL_LOW = 0.005;
export const CENTRAL_HIGH = 0.995;

// Rearranges values[0..count) so that values[k] is the k-th smallest (Hoare quickselect,
// median-of-three pivot). Linear on average, no allocation.
const select = (values: Float32Array, count: number, k: number) => {
    let lo = 0, hi = count - 1;
    while (hi > lo) {
        const mid = (lo + hi) >>> 1;
        const a = values[lo], b = values[mid], c = values[hi];
        const pivot = a < b ? (b < c ? b : (a < c ? c : a)) : (a < c ? a : (b < c ? c : b));
        let i = lo, j = hi;
        while (i <= j) {
            while (values[i] < pivot) i++;
            while (values[j] > pivot) j--;
            if (i <= j) {
                const t = values[i]; values[i] = values[j]; values[j] = t;
                i++; j--;
            }
        }
        if (k <= j) hi = j;
        else if (k >= i) lo = i;
        else return values[k];
    }
    return values[k];
};

/**
 * [low, high] percentile values of the first `count` entries (finite values only; the caller
 * filters). Reorders the array. Null when empty.
 */
export const centralRange = (values: Float32Array, count = values.length, low = CENTRAL_LOW, high = CENTRAL_HIGH): [number, number] | null => {
    if (!(count > 0)) return null;
    const kLow = Math.floor(low * (count - 1));
    const kHigh = Math.floor(high * (count - 1));
    const lo = select(values, count, kLow);
    // After selecting kLow everything above index kLow is >= values[kLow]; search there only.
    const tail = values.subarray(kLow);
    const hi = select(tail, count - kLow, kHigh - kLow);
    return [lo, hi];
};

/** Per-axis central box of points given as three coordinate arrays of equal length. Null when empty. */
export const centralBox = (x: Float32Array, y: Float32Array, z: Float32Array, count = x.length) => {
    const rx = centralRange(x, count), ry = centralRange(y, count), rz = centralRange(z, count);
    if (!rx || !ry || !rz) return null;
    return { min: [rx[0], ry[0], rz[0]] as [number, number, number], max: [rx[1], ry[1], rz[1]] as [number, number, number] };
};
