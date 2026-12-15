import { Button } from '@playcanvas/pcui';
import { Quat, Vec3 } from 'playcanvas';

import { SetModelOriginOp } from '../adapters/set-origin';
import type { Events } from '../../events';
import type { Scene } from '../../scene';
import type { Splat } from '../../splat';
import type { EditorUI } from '../../ui/editor';
import { splatsInScene } from '../adapters/editor-v3';
import { InitialFrameOverlay } from './initial-frame-overlay';
import { OriginMarker } from './origin-marker';

const attachEditorUi = (events: Events, scene: Scene, ui: EditorUI, readOnly: boolean, safeFrameAspect?: number) => {
    document.body.classList.add(readOnly ? 'funes-viewer' : 'funes-editor');
    const applyMode = () => {
        // Start embedded editing with a clear view of the source. Grid remains a
        // native toggle, available from the toolbar and the G shortcut.
        events.fire('grid.setVisible', false);
        events.fire('camera.setBound', false);
        events.fire('view.setEditView', false);
        events.fire('view.setSelectionColor', false);
        events.fire('view.setOutlineSelection', false);
        // Embedded editing keeps blended Gaussians while moving. Upstream's
        // automatic stochastic mode adds sampling noise on expensive frames.
        events.fire('view.setStochastic', 'disabled');
    };
    applyMode();
    events.on('preferences.resume', applyMode);
    if (readOnly) return;
    // The native axis handler changes angles and then enables orthographic mode.
    // Embedded model editing keeps its perspective lens and existing distance.
    events.on('camera.align', () => { scene.camera.ortho = false; });
    const marker = new OriginMarker(scene, ui.canvasContainer.dom);
    let frame: InitialFrameOverlay;
    let initial: { focal: Vec3; azim: number; elev: number; distance: number; radius: number };
    events.on('postrender', () => {
        if (initial || !splatsInScene(scene).length) return;
        initial = { focal: scene.camera.focalPoint.clone(), azim: scene.camera.azim,
            elev: scene.camera.elevation, distance: scene.camera.distance, radius: scene.camera.sceneRadius };
        frame = new InitialFrameOverlay(scene, ui.canvasContainer.dom, safeFrameAspect);
    });
    events.on('scene.clear', () => { initial = undefined; frame?.destroy(); frame = undefined; });
    const resetView = () => {
        if (!initial) return;
        scene.camera.setFocalPoint(initial.focal, 0);
        scene.camera.setAzimElev(initial.azim, initial.elev, 0);
        scene.camera.setDistance(initial.distance * initial.radius / scene.camera.sceneRadius, 0);
        scene.forceRender = true;
    };
    events.on('funes.camera.reset', resetView);
    events.on('camera.reset', resetView);
    events.on('splat.setOrigin', () => {
        const splat = events.invoke('selection') as Splat;
        if (!splat) return;
        if (splat.entity.getLocalPosition().equals(Vec3.ZERO) && !splat.hasLocalFrame) {
            // Picking can move the gizmo independently of the saved local frame.
            // Refresh it even when the geometry already has the requested origin.
            splat.setLocalFrame(Vec3.ZERO, Quat.IDENTITY);
            return;
        }
        events.fire('edit.add', new SetModelOriginOp(splat));
    });
    const buttons: Button[] = [];
    const toolbar = document.getElementById('bottom-toolbar');
    let gridHandle: ReturnType<Events['on']>;
    if (toolbar) {
        const grid = new Button({ id: 'funes-grid-toggle', class: ['toolbar-toggle', 'funes-toolbar-button'] });
        const refreshGrid = (visible = events.invoke('grid.visible') as boolean) => {
            grid.text = visible ? 'Grid on' : 'Grid off';
            grid.dom.setAttribute('aria-pressed', String(!!visible));
            grid.dom.setAttribute('aria-label', `${visible ? 'Hide' : 'Show'} grid (G)`);
            grid.dom.title = 'Toggle grid (G)';
            grid.dom.classList.toggle('active', !!visible);
        };
        grid.on('click', () => events.fire('grid.toggleVisible'));
        gridHandle = events.on('grid.visible', refreshGrid);
        refreshGrid();
        toolbar.appendChild(grid.dom);
        buttons.push(grid);
    }
    for (const [label, event] of [['Set origin', 'splat.setOrigin'], ['Reset view', 'funes.camera.reset']]) {
        const button = new Button({ text: label, class: 'funes-toolbar-button' });
        button.on('click', () => events.fire(event));
        toolbar?.appendChild(button.dom);
        buttons.push(button);
    }
    window.addEventListener('pagehide', () => {
        gridHandle?.off();
        marker.destroy(); frame?.destroy(); buttons.forEach(button => button.destroy());
    }, { once: true });
};

export { attachEditorUi };
