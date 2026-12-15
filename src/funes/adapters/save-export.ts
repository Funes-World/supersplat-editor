import { MemoryFileSystem, writeSource } from '@playcanvas/splat-transform';
import type { ChunkDataPool, ChunkSource, FileSystem } from '@playcanvas/splat-transform';

const MAX_SAVE_POINTS = 10_000_000;
const MAX_SAVE_BYTES = 2 * 1024 ** 3;
const suggestion = 'Choose LOD (Streamed SOG) to save the complete model, or remove points before saving a single file.';

/** The CMS single-file upload limits apply to the edited source, after queued edits. */
export const exportCmsSingleFile = async (source: ChunkSource, pool: ChunkDataPool, format: 'ply' | 'splat', filename: string) => {
    if (source.meta.numGaussians > MAX_SAVE_POINTS) {
        throw new Error(`This single-file save contains ${source.meta.numGaussians.toLocaleString()} gaussians and supports at most ${MAX_SAVE_POINTS.toLocaleString()}. ${suggestion}`);
    }
    const memory = new MemoryFileSystem();
    // The native PLY writer emits its exact header before requesting any rows.
    // Its canonical records are f32 position + geometry + colour/SH, with the
    // third scale omitted for 2DGS. The native export source has no extra columns.
    const meta = source.meta;
    const plyRowBytes = Object.values(meta.layouts).reduce((sum, layout) => sum + layout.stride, 0) - (meta.model === '2dgs' ? 4 : 0);
    const fs: FileSystem = {
        mkdir: async () => {},
        createWriter: async name => {
            const writer = await memory.createWriter(name);
            return {
                get bytesWritten() { return writer.bytesWritten; },
                write(data) {
                    const predicted = format === 'ply' && writer.bytesWritten === 0
                        ? data.byteLength + meta.numGaussians * plyRowBytes : writer.bytesWritten + data.byteLength;
                    if (predicted > MAX_SAVE_BYTES) throw new Error(`This single-file save exceeds 2 GiB. ${suggestion}`);
                    return writer.write(data);
                },
                close: () => writer.close(),
                abort: () => writer.abort()
            };
        }
    };
    await writeSource({ filename, outputFormat: format, source, pool, options: {} }, fs);
    const bytes = memory.results.get(filename);
    if (!bytes?.byteLength) throw new Error('The editor returned an empty model.');
    return [bytes];
};
