import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoader, pc } from './load-ts.mjs';

const setup = (readOnly = false) => {
    const buttons = [];
    const toolbar = { appendChild() {} };
    const listeners = new Map();
    class Button extends pc.EventHandler {
        constructor(options) {
            super();
            Object.assign(this, options);
            this.attributes = new Map();
            this.active = false;
            this.dom = { setAttribute: (name, value) => this.attributes.set(name, value),
                classList: { toggle: (_name, value) => { this.active = value; } } };
            buttons.push(this);
        }
        destroy() {}
    }
    const load = createLoader({ '@playcanvas/pcui': { Button },
        '../adapters/editor-v3': { splatsInScene: () => [] },
        './origin-marker': { OriginMarker: class { destroy() {} } },
        './initial-frame-overlay': { InitialFrameOverlay: class { destroy() {} } }
    }, { document: { body: { classList: { add() {} } }, getElementById: () => toolbar },
        window: { addEventListener: (name, listener) => listeners.set(name, listener) } });
    const { Events } = load('events.ts');
    const events = new Events();
    let visible = true;
    events.function('grid.visible', () => visible);
    events.on('grid.setVisible', value => { visible = value; events.fire('grid.visible', value); });
    events.on('grid.toggleVisible', () => events.fire('grid.setVisible', !visible));
    load('funes/ui/editor-ui.ts').attachEditorUi(events, { camera: {} }, { canvasContainer: { dom: {} } }, readOnly);
    return { buttons, events, listeners, visible: () => visible };
};

test('embedded editor opens without grid and its button follows the native shortcut toggle', () => {
    const state = setup();
    const grid = state.buttons.find(button => button.id === 'funes-grid-toggle');
    assert.equal(state.visible(), false);
    assert.equal(grid.text, 'Grid off');
    assert.equal(grid.attributes.get('aria-pressed'), 'false');
    assert.equal(grid.attributes.get('aria-label'), 'Show grid (G)');
    grid.fire('click');
    assert.equal(state.visible(), true);
    assert.equal(grid.text, 'Grid on');
    assert.equal(grid.active, true);
    assert.equal(grid.attributes.get('aria-pressed'), 'true');
    // G and the native overlays panel use the same event.
    state.events.fire('grid.toggleVisible');
    assert.equal(state.visible(), false);
    assert.equal(grid.text, 'Grid off');
    assert.equal(grid.active, false);
    state.events.fire('grid.setVisible', true);
    state.events.fire('preferences.resume');
    assert.equal(state.visible(), false);
    assert.equal(grid.text, 'Grid off');
    state.listeners.get('pagehide')();
    state.events.fire('grid.setVisible', true);
    assert.equal(grid.text, 'Grid off', 'the detached button no longer listens to grid state');
});

test('read-only embedding retains its hidden grid and creates no editing controls', () => {
    const state = setup(true);
    assert.equal(state.visible(), false);
    assert.equal(state.buttons.length, 0);
});
