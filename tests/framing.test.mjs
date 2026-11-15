import assert from 'node:assert/strict';
import test from 'node:test';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import * as pc from 'playcanvas';
import ts from 'typescript';
const source = await readFile(new URL('../src/funes/adapters/framing.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const exports = {};
vm.runInNewContext(compiled, { exports, require: () => pc });
const { captureFraming, restoreFraming } = exports;
test('save/open cycles preserve physical pose and never access model transforms', () => {
  let position = new pc.Vec3(4, 6, 8);
  let target = new pc.Vec3(1, 2, 3);
  const camera = { ortho: false, mainCamera: { getPosition: () => position },
    get focalPoint() { return target; },
    setPose(p, t) { position = p; target = t; } };
  const scene = { camera, get models() { throw new Error('Framing must not touch geometry'); } };
  const first = captureFraming(scene);
  for (let i = 0; i < 4; i++) {
    assert.equal(restoreFraming(scene, JSON.parse(JSON.stringify(first))), true);
    assert.deepEqual(captureFraming(scene), first);
  }
  assert.equal(first.cameraDistance, Math.sqrt(50));
});
test('orthographic export fails explicitly rather than saving an incompatible perspective', () => {
  assert.throws(() => captureFraming({ camera: { ortho: true } }), /perspective/);
  assert.equal(restoreFraming({ camera: {} }, { version: 2 }), false);
});
test('wheel distance updates the percentage without overwriting focused input', () => {
  const handlers = {};
  const input = { value: '', setAttribute() {}, addEventListener() {} };
  const panel = { appendChild() {} };
  const container = { clientWidth: 800, clientHeight: 600, appendChild() {} };
  const document = { activeElement: null, body: { classList: { add() {} } },
    createElement: tag => tag === 'input' ? input : panel, getElementById: () => container };
  const camera = { distance: 10, sceneRadius: 1, fovFactor: 1, fov: 45, camera: { horizontalFov: false },
    controller: { update() {} }, focalPointTween: { value: { x: 0, y: 0, z: 0 } }, focalPoint: { x: 0, y: 0, z: 0 } };
  const api = {};
  vm.runInNewContext(compiled, { exports: api, document, window: { addEventListener() {} },
    require: name => name === 'playcanvas' ? pc : { compositionFov: () => 45 } });
  api.attachFraming({ camera, targetSize: { width: 800, height: 600 }, events: { on: (event, fn) => { handlers[event] = fn; } } });
  handlers.prerender();
  assert.equal(input.value, '100');
  camera.distance = 5;
  handlers.prerender();
  assert.equal(input.value, '200');
  document.activeElement = input;
  input.value = '2'; camera.distance = 20;
  handlers.prerender();
  assert.equal(input.value, '2');
  document.activeElement = null;
  handlers.prerender();
  assert.equal(input.value, '50');
});

test('world origin stays the real orbit target after pan/fly input without touching model geometry', () => {
  let modelPosition = new pc.Vec3(3, 4, 5);
  const camera = { focalPointTween: { value: { x: 4, y: 2, z: 1 } }, focalPoint: new pc.Vec3(4,2,1),
    lookCameraPos: null,
    setFocalPoint(p) { this.focalPoint.copy(p); this.focalPointTween.value = { x:p.x, y:p.y, z:p.z }; this.lookCameraPos = null; },
    controller: { update() { camera.focalPoint.set(10,20,30); camera.lookCameraPos = new pc.Vec3(1,2,3); } } };
  const originalUpdate = camera.controller.update;
  const unlock = exports.lockFramingOrigin({ camera, get models() { throw new Error('Do not change model geometry'); } });
  assert.equal(camera.focalPoint.length(), 0);
  for (let i=0;i<5;i++) {
    modelPosition.addScalar(1); // Native Move operations must remain independent.
    camera.controller.update(0.016);
    assert.equal(camera.focalPoint.length(), 0);
    assert.equal(camera.focalPointTween.value.x, 0);
    assert.equal(camera.lookCameraPos, null);
  }
  assert.equal(modelPosition.x, 8);
  unlock(); assert.equal(camera.controller.update, originalUpdate);
});

test('camera moved: within 1e-4 of the opening distance is not a move; position or target beyond it is', () => {
  const opening = { position: [0, 3, 4], target: [0, 0, 0] }; // distance 5, limit 5e-4
  assert.equal(exports.CAMERA_MOVED_TOLERANCE, 1e-4);
  assert.equal(exports.cameraMovedFrom(opening, { position: [0, 3, 4], target: [0, 0, 0] }), false);
  assert.equal(exports.cameraMovedFrom(opening, { position: [0.0004, 3, 4], target: [0, 0, 0] }), false);
  assert.equal(exports.cameraMovedFrom(opening, { position: [0.0006, 3, 4], target: [0, 0, 0] }), true);
  assert.equal(exports.cameraMovedFrom(opening, { position: [0, 3, 4], target: [0, 0.0006, 0] }), true);
  assert.equal(exports.cameraMovedFrom(opening, { position: [0, 3.05, 4], target: [0, 0, 0] }), true);
});

test('the opening pose is the one after the restored view is applied; returning to it is untouched', () => {
  const handlers = {};
  const node = { value: '', setAttribute() {}, addEventListener() {}, appendChild() {} };
  const container = { clientWidth: 800, clientHeight: 600, appendChild() {} };
  const document = { activeElement: null, body: { classList: { add() {} } }, createElement: () => node, getElementById: () => container };
  let position = new pc.Vec3(7, 7, 7); // the bounds fit before the saved view is applied
  const camera = { ortho: false, distance: 10, sceneRadius: 1, fovFactor: 1, fov: 45, camera: { horizontalFov: false },
    controller: { update() {} }, focalPointTween: { value: new pc.Vec3() }, focalPoint: new pc.Vec3(), lookCameraPos: null,
    mainCamera: { getPosition: () => position },
    setPose(p) { position = p.clone(); } };
  const api = {};
  vm.runInNewContext(compiled, { exports: api, document, window: { addEventListener() {} },
    require: name => name === 'playcanvas' ? pc : { compositionFov: () => 45 } });
  const session = api.attachFraming({ camera, targetSize: { width: 800, height: 600 }, events: { on: (event, fn) => { handlers[event] = fn; } } },
    { version: 1, position: [0, 6, 8], target: [2, 2, 2], fov: 45 });
  assert.equal(session.cameraMoved(), true, 'unknown opening: save as before');
  handlers.prerender(); // applies the saved view, re-aimed at world zero
  assert.deepEqual([position.x, position.y, position.z], [0, 6, 8]);
  assert.equal(session.cameraMoved(), true, 'the position is recalculated on the next frame');
  handlers.prerender();
  assert.equal(session.cameraMoved(), false);
  position = new pc.Vec3(0, 6, 8.5); // a zoom
  assert.equal(session.cameraMoved(), true);
  position = new pc.Vec3(0, 6 + 1e-9, 8); // Reset view: back to the opening pose
  handlers.prerender();
  assert.equal(session.cameraMoved(), false);
  camera.ortho = true;
  assert.equal(session.cameraMoved(), true);
});
