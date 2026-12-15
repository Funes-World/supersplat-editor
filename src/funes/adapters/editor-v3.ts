// All version-specific editor imports and resource ownership live in this adapter.
import { type ChunkSource, MemoryFileSystem, logger } from '@playcanvas/splat-transform';
import { BoundingBox, Vec3 } from 'playcanvas';

import { EditorSplatResource } from '../../editor-splat-resource';
import { ElementType } from '../../element';
import { MappedReadFileSystem, PermutedChunkSource, loadSplatSource } from '../../io';
import type { Scene } from '../../scene';
import { Splat } from '../../splat';
import { createExportSource, createGpuDevice, writeSplatFile } from '../../splat-serialize';
import { createBrowserLodScratch } from '../lod/scratch';
import { generateBrowserLod } from '../lod/generate';
import { isLodArchiveFilename } from '../lod/archive';
import { isLodFilename } from '../lod/manifest';
import { openLodSource } from '../lod/source';
import type { ImportTarget } from '../types';
import { centralBox } from './central-bound';
import { createGenerationProgress } from './generation-progress';
import { exportCmsSingleFile } from './save-export';

const splatsInScene = (scene: Scene) => scene.getElementsByType(ElementType.splat) as Splat[];

const loadModel = async (scene: Scene, target: ImportTarget): Promise<Splat> => {
    const controller = new AbortController();
    const abort = () => controller.abort(target.signal?.reason ?? new DOMException('Model loading was cancelled.', 'AbortError'));
    target.signal?.addEventListener('abort', abort, { once: true });
    window.addEventListener('pagehide', abort, { once: true });
    const timer = setTimeout(() => controller.abort(new Error('Model loading timed out. Please try again.')), 600_000);
    let source;
    let resource: EditorSplatResource;
    let model: Splat;
    try {
        if (target.signal?.aborted) abort();
        controller.signal.throwIfAborted();
        const lod = isLodArchiveFilename(target.filename) || isLodFilename(target.filename);
        let lodMetadata = {};
        let reorder = false;
        if (lod) {
            const loaded = await openLodSource(target, controller.signal);
            source = loaded.source;
            lodMetadata = { format: 'streamed-sog', lodEnvironment: !!loaded.plan.environment,
                lodLevel: loaded.plan.level, lodLevels: loaded.plan.lodLevels, pointCount: loaded.pointCount };
        } else {
            const resolvedUrl = target.url ? new URL(target.url, window.location.href).href : undefined;
            const fs = new MappedReadFileSystem(resolvedUrl ? new URL('.', resolvedUrl).href : undefined);
            if (target.contents) fs.addFile(target.filename, target.contents, target.handle);
            const filename = target.contents || target.filename === 'meta.json' ? target.filename : resolvedUrl;
            const loaded = await loadSplatSource(filename, fs, false, async () => 0);
            if (!loaded) throw new Error('The model was not loaded.');
            source = loaded.source;
            reorder = loaded.reorder;
        }
        controller.signal.throwIfAborted();
        resource = await EditorSplatResource.create(scene.app.graphicsDevice, source, reorder, phase =>
            target.onProgress?.(phase === 'sort' ? 'Ordering the full-detail model…' : 'Uploading the full-detail model to the graphics device…'));
        controller.signal.throwIfAborted();
        const asset = scene.assetLoader.createGSplatAsset(resource, target.filename);
        asset.data = lodMetadata;
        model = new Splat(asset, source.meta.transform.rotation);
        return model;
    } catch (error) {
        if (model) model.destroy();
        else if (resource) resource.destroy();
        else await source?.close();
        throw error;
    } finally {
        clearTimeout(timer);
        target.signal?.removeEventListener('abort', abort);
        window.removeEventListener('pagehide', abort);
    }
};

const exportModel = async (scene: Scene, format: 'ply' | 'splat', filename: string, maxSHBands = 3, cmsSave = false): Promise<Uint8Array[]> => {
    // The same queue orders GPU edits, undo/redo and export. Never race an edit
    // that has updated the UI but has not completed its GPU readback yet.
    return scene.commandQueue.enqueue(async () => {
        const splats = splatsInScene(scene);
        if (!splats.length) throw new Error('The model has not finished loading.');
        if (cmsSave) {
            const bands = Math.min(maxSHBands, Math.max(...splats.map(splat => splat.resource.shBands)));
            const built = await createExportSource(splats, { shBands: bands });
            if (!built) throw new Error('The edited model is empty.');
            try { return await exportCmsSingleFile(built.source, built.pool, format, filename); }
            finally { await built.source.close(); built.pool.destroy(); }
        }
        const fs = new MemoryFileSystem();
        await writeSplatFile(splats, { shBands: maxSHBands }, format, filename, {}, fs);
        const bytes = fs.results.get(filename);
        if (!bytes?.byteLength) throw new Error('The editor returned an empty model.');
        return [bytes];
    });
};

// World box of the central 99 % of the live splat centres of every model (`central-bound.ts`),
// for the opening camera only. Reads positions from each model's source in file order, as the
// resource upload does, keeping rows the instance list still holds (rows a file marks deleted
// are not instanced) and finite values, as the native bound does. Instance transforms are
// identity when a model has just loaded; the entity transform (the file's load rotation) is
// applied as the native world bound applies it. Null when no model has a live finite splat.
const centralModelBound = async (scene: Scene): Promise<BoundingBox | null> => {
    let result: BoundingBox | null = null;
    for (const splat of splatsInScene(scene)) {
        const resource = splat.resource as EditorSplatResource;
        const { instances } = splat;
        const live = new Uint8Array(resource.numRows);
        for (let i = 0; i < instances.count; ++i) live[instances.sourceRow[i]] = 1;
        let sweep: ChunkSource = resource.source;
        let remap: Uint32Array | null = null;
        if (sweep instanceof PermutedChunkSource) {
            const { order } = sweep;
            sweep = sweep.parent;
            remap = new Uint32Array(order.length);
            for (let i = 0; i < order.length; ++i) remap[order[i]] = i;
        }
        const xs = new Float32Array(instances.count), ys = new Float32Array(instances.count), zs = new Float32Array(instances.count);
        let n = 0;
        const { chunkSize, numGaussians } = sweep.meta;
        for (let chunkIndex = 0; chunkIndex < sweep.meta.numChunks[0]; ++chunkIndex) {
            const base = chunkIndex * chunkSize;
            const count = Math.min(chunkSize, numGaussians - base);
            const chunk = resource.sourcePool.acquire('position', sweep.meta.layouts.position, count);
            try {
                await sweep.read({ chunkIndex, position: chunk });
                const position = new Float32Array(chunk.data, 0, count * 3);
                for (let i = 0; i < count && n < xs.length; ++i) {
                    if (!live[remap ? remap[base + i] : base + i]) continue;
                    const x = position[i * 3], y = position[i * 3 + 1], z = position[i * 3 + 2];
                    if (!(Math.abs(x) <= 1e30 && Math.abs(y) <= 1e30 && Math.abs(z) <= 1e30)) continue;
                    xs[n] = x; ys[n] = y; zs[n] = z; ++n;
                }
            } finally {
                chunk.release();
            }
        }
        const box = centralBox(xs, ys, zs, n);
        if (!box) continue;
        const local = new BoundingBox();
        local.setMinMax(new Vec3(...box.min), new Vec3(...box.max));
        const world = new BoundingBox();
        world.setFromTransformedAabb(local, splat.entity.getWorldTransform());
        if (result) result.add(world);
        else result = world;
    }
    return result;
};

export { centralModelBound, exportModel, loadModel, splatsInScene };

export const generateLodModel = (scene: Scene, settings: any, onProgress: (message: string) => void) =>
    scene.commandQueue.enqueue(async () => {
        // The native command queue serializes this renderer with other exports.
        // Each embedded iframe owns its converter module and logging lifecycle.
        const progress = createGenerationProgress(onProgress);
        let failed = true;
        logger.setRenderer(progress.renderer);
        try {
            const result = await generateBrowserLod({ settings, onProgress: progress.stage,
                createDevice: createGpuDevice, createScratch: createBrowserLodScratch,
                createSource: async () => {
                    const built = await createExportSource(splatsInScene(scene), {});
                    if (!built) throw new Error('The edited model is empty.');
                    built.pool.destroy();
                    return built.source;
                }
            });
            failed = false;
            return result;
        } finally {
            progress.finish();
            logger.unwindAll(failed);
            logger.setRenderer({ handle() {} });
        }
    });
