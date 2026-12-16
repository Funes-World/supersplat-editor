import { attachFraming, captureFraming } from './adapters/framing';
import './ui/styles.scss';
import i18next from 'i18next';
import { createGraphicsDevice, type GraphicsDevice } from 'playcanvas';
import type { Events } from '../events';
import type { Scene } from '../scene';
import type { EditorUI } from '../ui/editor';
import { centralModelBound, generateLodModel, exportModel, loadModel, splatsInScene } from './adapters/editor-v3';
import { OPENING_FIT_PADDING } from './adapters/central-bound';
import { registerBridge } from './bridge';
import { isLodArchiveFilename } from './lod/archive';
import { isLodFilename } from './lod/manifest';
import { registerLodPreview } from './lod/preview';
import { collectImportTargets } from './query';
import type { ImportTarget } from './types';
import { attachEditorUi } from './ui/editor-ui';

let startupFailure: (error: unknown) => void;

const createFunesIntegration = (events: Events, url: URL) => {
    const preview = url.searchParams.get('lodPreview') === '1';
    const readOnly = preview || url.searchParams.get('mode') === 'viewer';
    let scene: Scene;
    let framingSession: ReturnType<typeof attachFraming> | undefined;
    const bridge = registerBridge(events, url, {
        hasModel: () => !!scene && splatsInScene(scene).length > 0,
        pointCount: () => scene ? splatsInScene(scene).reduce((sum, model) => sum + model.numSplats, 0) : 0,
        export: (format, filename, bands) => exportModel(scene, format, filename, bands,
            !readOnly && url.searchParams.get('gaussianFraming') === '1'),
        generateLod: (settings, onProgress) => generateLodModel(scene, settings, onProgress),
        framing: () => url.searchParams.get('gaussianFraming') === '1' ? captureFraming(scene, Number(url.searchParams.get('safeFrameAspect'))) : null,
        cameraMoved: () => framingSession ? framingSession.cameraMoved() : true
    });
    startupFailure = error => bridge.setStatus({ state: 'error', preview,
        error: error instanceof Error ? error.message : 'The editor could not start.' });
    const importTarget = async (target: ImportTarget) => {
        events.fire('startSpinner');
        try {
            const model = await loadModel(scene, { ...target, onProgress: progress => {
                target.onProgress?.(progress);
                bridge.setStatus({ state: 'loading', preview, progress });
            } });
            try { await scene.add(model); return model; } catch (error) { model.destroy(); throw error; }
        } finally {
            events.fire('stopSpinner');
        }
    };
    return {
        preview,
        readOnly,
        localize: () => i18next.changeLanguage(url.searchParams.get('lng') || 'en'),
        createGraphicsDevice: async (...args: Parameters<typeof createGraphicsDevice>): Promise<GraphicsDevice | null> => {
            // PlayCanvas appends WebGL2 even to a WebGPU-only request. Scene allocates
            // storage buffers immediately, so only pass through a real WebGPU device.
            if (navigator.gpu) {
                let device: GraphicsDevice;
                try {
                    device = await createGraphicsDevice(...args);
                } catch (error) {
                    console.error(error);
                }
                if (device?.isWebGPU) return device;
                device?.destroy();
            }
            const message = i18next.resolvedLanguage && i18next.resolvedLanguage !== 'en' ?
                i18next.t('startup.webgpu-unavailable') :
                'SuperSplat requires WebGPU. Enable hardware acceleration and restart your browser, or try a device that supports WebGPU.';
            bridge.setStatus({ state: 'error', preview, error: message });
            const notice = document.createElement('div');
            notice.id = 'startup-error';
            notice.textContent = message;
            document.body.replaceChildren(notice);
            return null;
        },
        defaults: { controls: { initialAzim: 0, initialElev: 0 } },
        attach: (value: Scene, ui: EditorUI) => {
            scene = value;
            attachEditorUi(events, scene, ui, readOnly, Number(url.searchParams.get('safeFrameAspect')));
            if (preview) registerLodPreview(events, scene, target => loadModel(scene, target));
            if (!readOnly) events.function('funes.import', async (files: ImportTarget[]) => {
                if (!files.some(file => isLodArchiveFilename(file.filename) || isLodFilename(file.filename))) return null;
                if (files.length !== 1) throw new Error('Open one LOD ZIP or uploaded LOD index at a time.');
                return [await importTarget(files[0])];
            });
        },
        load: async () => {
            try {
                if (!preview) for (const target of collectImportTargets(url)) await importTarget(target);
                const models = splatsInScene(scene);
                if (!preview && collectImportTargets(url).length && !models.length) throw new Error('The model is empty.');
                if (models.length) {
                    // Open on the central 99 % of the splats, so far outliers do not make the
                    // model a speck. Reset view returns here; the raw bound still sets clipping.
                    const raw = scene.bound; // synchronises the camera's scene radius first
                    bridge.setStatus({ state: 'loading', preview, progress: 'Preparing the opening camera…' });
                    const bounds = await centralModelBound(scene) ?? raw;
                    const padding = !readOnly && url.searchParams.get('gaussianFraming') === '1' ? OPENING_FIT_PADDING : 1;
                    scene.camera.focus({ focalPoint: bounds.center, radius: bounds.halfExtents.length() * padding, speed: 0 });
                }
                if (!readOnly && url.searchParams.get('gaussianFraming') === '1') {
                    let restored;
                    try { restored = JSON.parse(url.searchParams.get('initialFraming') || 'null'); } catch {}
                    framingSession = attachFraming(scene, restored, Number(url.searchParams.get('safeFrameAspect')));
                }
                bridge.setStatus({ state: 'ready', preview,
                    lodEnvironment: models.some(model => !!(model.asset.data as { lodEnvironment?: boolean }).lodEnvironment) });
            } catch (error) {
                bridge.setStatus({ state: 'error', preview, error: error?.message || String(error) });
                throw error;
            }
        }
    };
};

const reportStartupError = (error: unknown) => startupFailure?.(error);
export { createFunesIntegration, reportStartupError };
