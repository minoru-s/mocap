// Optional Node verification; the distributed browser app does not require Node.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'js/viewer.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const THREE = require('../js/vendor/three.min.js');
for (const name of ['LineSegmentsGeometry', 'LineMaterial', 'LineSegments2']) {
    vm.runInNewContext(fs.readFileSync(path.join(root, 'js/vendor', name + '.js'), 'utf8'), { THREE, Float32Array });
}
function harness(settings, active = true) {
    const nodes = new Map(), windowEvents = new Map(), pending = new Map();
    let next = 0;
    function element(id = '') {
        const handlers = new Map(), classes = new Set();
        const node = {
            style: {}, children: [], checked: false, value: '', clientWidth: 800, clientHeight: 600,
            classList: { add(v) { classes.add(v); }, remove(v) { classes.delete(v); }, contains(v) { return classes.has(v); }, replace(a, b) { classes.delete(a); classes.add(b); } },
            addEventListener(name, callback) { handlers.set(name, callback); },
            fire(name) { handlers.get(name)?.({ target: node }); },
            focus() {},
            appendChild(child) { this.children.push(child); },
            setAttribute(name, value) { this[name] = value; }
        };
        let nodeId = '';
        Object.defineProperty(node, 'id', { get() { return nodeId; }, set(value) { nodeId = value; nodes.set(value, node); } });
        Object.defineProperty(node, 'innerHTML', { set() { node.children.length = 0; } });
        if (id) node.id = id;
        return node;
    }
    const document = { hidden: false, addEventListener() {}, createElement() { return element(); }, getElementById(id) { return nodes.get(id) || element(id); } };
    for (const input of html.matchAll(/<input\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
        const node = document.getElementById(input[1]);
        node.value = /\bvalue="([^"]*)"/.exec(input[0])?.[1] || '';
        node.checked = /\bchecked\b/.test(input[0]);
    }
    if (active) document.getElementById('mocap-viewer').classList.add('active');
    document.getElementById('playback-rate').value = '1';
    class Renderer {
        constructor(options) { this.domElement = options.canvas; this.size = new THREE.Vector2(); }
        setSize(w, h) { this.size.set(w, h); } getSize(target) { return target.copy(this.size); }
        setPixelRatio(ratio) { this.ratio = ratio; } render() {}
    }
    class Controls { constructor() { this.target = new THREE.Vector3(); } update() {} }
    const context = vm.createContext({
        console, Float32Array, Uint32Array, MocapCsv: { escapeHtml: String },
        THREE: { ...THREE, WebGLRenderer: Renderer, OrbitControls: Controls }, document,
        window: { MocapSettings: settings, devicePixelRatio: 2, addEventListener(name, cb) { windowEvents.set(name, cb); } },
        performance: { now() { return 0; } }, setTimeout(cb) { cb(); },
        requestAnimationFrame(cb) { pending.set(++next, cb); return next; }, cancelAnimationFrame(id) { pending.delete(id); }
    });
    vm.runInContext(source, context);
    return { context, nodes, pending, document, windowEvents, run(code) { return vm.runInContext(code, context); }, build(data) { context.fixture = data; vm.runInContext('buildScene(fixture)', context); } };
}
function fixture(frameCount = 6) {
    const objects = [{ name: 'body', type: 'Rigid Body' }, { name: 'body:M', type: 'Marker' }, { name: 'free', type: 'Marker' }, { name: 'missing', type: 'Marker' }];
    const positions = new Float32Array(frameCount * objects.length * 3), rotations = new Float32Array(frameCount * objects.length * 4);
    const times = new Float32Array(frameCount);
    for (let f = 0; f < frameCount; f++) {
        times[f] = f / 120;
        for (let i = 0; i < objects.length; i++) {
            const base = (f * objects.length + i) * 3;
            positions[base] = i === 3 || f === 3 ? NaN : f / 120;
            positions[base + 1] = i; positions[base + 2] = 0;
            rotations[(f * objects.length + i) * 4 + 3] = 1;
        }
    }
    return { objects, frameCount, times, positions, rotations };
}
function parseViewerCsv(text) {
    const holder = vm.createContext({});
    vm.runInContext(source.slice(0, source.indexOf('// 2. Main Logic')) + '\nthis.code = workerScript;', holder);
    let result;
    const worker = vm.createContext({ self: { postMessage(msg) {
        if (msg.type === 'complete') result = msg;
        else if (msg.type === 'error') throw Error(msg.message);
    } } });
    vm.runInContext(holder.code, worker);
    for (let i = 0; i < text.length; i += 65536) {
        worker.self.onmessage({ data: { type: 'chunk', text: text.slice(i, i + 65536), isLast: i + 65536 >= text.length } });
    }
    assert(result);
    return result;
}
let checks = 0;
function check(name, action) { action(); checks++; console.log('PASS', name); }
const h = harness();
h.build(fixture());
const data = () => h.run('playbackData');
check('Default playback starts before selection and the selected body appears at the current frame', () => {
    assert.equal(h.run('isPlaying'), true);
    assert.equal(h.nodes.get('rb-cb-0').checked, false);
    assert.match(h.nodes.get('no-selection-description').textContent, /再生中/);
    const [id, tick] = h.pending.entries().next().value;
    h.pending.delete(id);
    tick(10);
    assert.equal(data().meshes[0].visible, false);
    const cb = h.nodes.get('rb-cb-0');
    cb.checked = true;
    cb.fire('change');
    assert.equal(data().meshes[0].visible, true);
    assert.equal(h.run('currentTime'), 0.01);
    assert.equal(data().meshes[0].position.x, 0.01);
    assert.equal(h.nodes.get('toggle-all-rbs').checked, true);
    assert(h.nodes.get('no-selection-hint').classList.contains('hidden'));
});
check('Independent sliders initialize real width uniforms to body 3px and marker 0.5px', () => {
    assert.equal(h.nodes.get('set-rb-trail-width').value, '3');
    assert.equal(h.nodes.get('set-marker-trail-width').value, '0.5');
    data().trails.forEach((trail, i) => {
        assert.equal(trail.type, 'LineSegments2');
        assert.equal(trail.material.uniforms.linewidth.value, i === 0 ? 3 : 0.5);
        assert.deepEqual(trail.material.resolution.toArray(), [800, 600]);
    });
    assert(!html.includes('id="set-trail-width"'));
});
check('Changing either width updates existing GPU data without changing the other width', () => {
    const geometries = data().trails.map(trail => trail.geometry);
    const body = h.nodes.get('set-rb-trail-width'); body.value = '6'; body.fire('input');
    assert.equal(data().trails[0].material.uniforms.linewidth.value, 6);
    data().trails.slice(1).forEach(trail => assert.equal(trail.material.uniforms.linewidth.value, 0.5));
    const marker = h.nodes.get('set-marker-trail-width'); marker.value = '1.5'; marker.fire('input');
    assert.equal(data().trails[0].material.uniforms.linewidth.value, 6);
    data().trails.slice(1).forEach(trail => assert.equal(trail.material.uniforms.linewidth.value, 1.5));
    assert.equal(h.nodes.get('val-rb-trail-width').textContent, '6px');
    assert.equal(h.nodes.get('val-marker-trail-width').textContent, '1.5px');
    data().trails.forEach((trail, i) => assert.equal(trail.geometry, geometries[i]));
});
check('Missing frames remain gaps and all-missing objects have zero instances', () => {
    const trail = data().trails[0], start = trail.geometry.attributes.instanceStart, end = trail.geometry.attributes.instanceEnd;
    assert.deepEqual(Array.from(trail.userData.endFrames), [1, 2, 5]);
    assert.equal(start.count, 3);
    assert(Math.abs(start.getX(2) - 4 / 120) < 1e-7);
    assert(Math.abs(end.getX(2) - 5 / 120) < 1e-7);
    assert.equal(data().trails[3].geometry.attributes.instanceStart.count, 0);
    assert.equal(data().trails[3].geometry.instanceCount, 0);
});
check('Forward and backward seeks and full-trail mode select segment instances, preserving quad indices', () => {
    h.nodes.get('rb-cb-0').checked = true;
    h.nodes.get('toggle-marker-trail').checked = true;
    h.nodes.get('toggle-unassigned-marker').checked = true;
    for (const [frame, count] of [[1, 1], [5, 3], [2, 2], [3, 2], [4, 2], [0, 0]]) {
        h.run(`applyExactFrame(${frame}); updateSceneState();`);
        data().trails.slice(0, 3).forEach(trail => {
            assert.equal(trail.geometry.instanceCount, count);
            assert.equal(trail.geometry.index.count, 18);
            assert.equal(trail.geometry.drawRange.count, Infinity);
        });
    }
    const all = h.nodes.get('toggle-trail-all'); all.checked = true; all.fire('change');
    data().trails.slice(0, 3).forEach(trail => assert.equal(trail.geometry.instanceCount, 3));
    all.checked = false; all.fire('change');
    data().trails.slice(0, 3).forEach(trail => assert.equal(trail.geometry.instanceCount, 0));
});
check('Resizing and returning from another page keep widths in CSS pixels', () => {
    const container = h.nodes.get('playback-viewer'); container.clientWidth = 600; container.clientHeight = 400;
    h.windowEvents.get('resize')();
    data().trails.forEach(trail => assert.deepEqual(trail.material.resolution.toArray(), [600, 400]));
    h.windowEvents.get('mocap-pagechange')({ detail: { pageId: 'wide-area-analysis' } });
    assert.equal(h.pending.size, 0);
    container.clientWidth = 900; container.clientHeight = 300;
    h.windowEvents.get('resize')();
    data().trails.forEach(trail => assert.deepEqual(trail.material.resolution.toArray(), [600, 400]));
    h.windowEvents.get('mocap-pagechange')({ detail: { pageId: 'mocap-viewer' } });
    assert.equal(h.pending.size, 1);
    data().trails.forEach((trail, i) => {
        assert.deepEqual(trail.material.resolution.toArray(), [900, 300]);
        assert.equal(trail.material.linewidth, i === 0 ? 6 : 1.5);
    });
});
check('Replacing a file and clearing it dispose every thick-trail geometry and material', () => {
    let geometries = 0, materials = 0;
    data().trails.forEach(trail => {
        trail.geometry.addEventListener('dispose', () => geometries++);
        trail.material.addEventListener('dispose', () => materials++);
    });
    h.build(fixture());
    assert.equal(geometries, 4); assert.equal(materials, 4);
    data().trails.forEach(trail => {
        trail.geometry.addEventListener('dispose', () => geometries++);
        trail.material.addEventListener('dispose', () => materials++);
    });
    h.run('resetApp()');
    assert.equal(geometries, 8); assert.equal(materials, 8);
    assert.equal(data().trails.length, 0);
    h.build(fixture());
    assert.equal(data().trails[0].material.linewidth, 6);
    assert.equal(data().trails[1].material.linewidth, 1.5);
});
check('Long recordings retain the existing roughly 2000-point trail budget', () => {
    h.build(fixture(200000));
    data().trails.forEach(trail => assert(trail.geometry.attributes.instanceStart.count <= 2000));
});
check('Decimation never bridges a single missing sample, even on an unsampled coordinate', () => {
    const v = harness(), recording = fixture(20001);
    recording.positions[(15 * recording.objects.length + 1) * 3 + 2] = NaN;
    v.build(recording);
    const trail = recording.trails[1];
    const start = trail.geometry.attributes.instanceStart, end = trail.geometry.attributes.instanceEnd;
    for (let i = 0; i < start.count; i++) {
        const a = Math.round(start.getX(i) * 120), b = Math.round(end.getX(i) * 120);
        assert(a < b);
        for (const gap of [3, 15]) assert(b < gap || a > gap);
    }
    assert.equal(trail.userData.endFrames.at(-1), 20000);
    assert(start.count > 1900 && start.count <= 2000);
    v.run('applyFrameData(playbackData.times[14])');
    assert(recording.meshes[1].userData.positionValid);
    v.run('applyFrameData(playbackData.times[15])');
    assert(!recording.meshes[1].userData.positionValid);
});
check('Duplicate rigid bodies use IDs, ambiguous observations stay independent and selection isolates each body', () => {
    const recording = parseViewerCsv(fs.readFileSync(path.join(root, 'testData/Take 2025-06-06 Normal Pad.csv'), 'utf8'));
    const v = harness();
    v.build(recording);
    const { objects, meshes } = recording;
    const bodies = recording.rigidBodyIndices.filter(i => objects[i].rawName === 'Red_body');
    assert.deepEqual(Array.from(bodies, i => objects[i].name), ['Red_body', 'Red_body (2)']);
    for (const [n, idx] of bodies.entries()) {
        const box = v.nodes.get('rb-cb-' + idx);
        box.checked = true;
        v.run('applyFrameData(0.5); updateSceneState()');
        const markers = recording.markerIndices.filter(i => meshes[i].visible);
        assert.equal(markers.length, n === 0 ? 3 : 5);
        for (const i of markers) {
            assert.equal(objects[i].parentRbIdx, idx);
            if (objects[i].sourceType === 'Rigid Body Marker') assert.equal(objects[i].id, objects[idx].id);
        }
        box.checked = false;
    }
    const ambiguous = objects.filter(o => o.rawName === 'Red_body:Marker 001' && o.sourceType === 'Marker');
    assert.equal(ambiguous.length, 1);
    assert.equal(ambiguous[0].parentRbIdx, -1);
});
check('Unique measured markers appear once, while model-only Local markers follow their parent pose', () => {
    const file = fs.readFileSync(path.join(root, 'testData/Take 2025-07-02 pad_Wship_Hopping.csv'), 'utf8');
    const recording = parseViewerCsv(file);
    const v = harness();
    v.build(recording);
    const { objects, meshes } = recording;
    const ship = objects.find(o => o.name === 'RED_WShip');
    const wheel = objects.find(o => o.name === 'Wheel');
    assert.equal(ship.childMarkers.length, 6);
    assert.equal(wheel.childMarkers.length, 3);
    assert(ship.childMarkers.every(i => objects[i].sourceType === 'Marker'));
    assert(wheel.childMarkers.every(i => objects[i].sourceType === 'Rigid Body Marker'));
    const rows = file.trim().split(/\r?\n/);
    for (const f of [0, 60, 360, 600]) {
        const row = rows[f + 7].split(',').map(Number);
        v.run('applyExactFrame(' + f + ')');
        const measured = new THREE.Vector3(...row.slice(41, 44));
        assert(measured.distanceTo(meshes[ship.childMarkers[0]].position) < 0.0001);
        const rotation = new THREE.Euler(row[27] * Math.PI/180, row[26] * Math.PI/180, row[28] * Math.PI/180, 'YXZ');
        const projected = new THREE.Vector3(...row.slice(32, 35)).applyEuler(rotation).add(new THREE.Vector3(...row.slice(29, 32)));
        assert(projected.distanceTo(meshes[wheel.childMarkers[0]].position) < 0.0001);
    }
});
check('Local quaternion projection works with markers before bodies and skips unusable poses', () => {
    const rows = [
        ['Coordinate Space','Local','Rotation Type','Quaternion'],
        ['', 'Type', ...Array(3).fill('Rigid Body Marker'), ...Array(7).fill('Rigid Body')],
        ['', 'Name', ...Array(3).fill('point'), ...Array(7).fill('body')],
        ['', 'ID', ...Array(10).fill('parent-id')],
        ['', '', ...Array(3).fill('Position'), ...Array(4).fill('Rotation'), ...Array(3).fill('Position')],
        ['Frame', 'Time (Seconds)', 'X','Y','Z','X','Y','Z','W','X','Y','Z'],
        [0,0, 1,0,0, 0,0,1,1, 10,20,30],
        [1,1, 1,0,0, 0,'',1,1, 10,20,30],
        [2,2, 1,0,0, 0,0,0,0, 10,20,30],
        [3,3, 1,0,0, 0,0,0,1, 20,20,30]
    ];
    const parse = () => parseViewerCsv(rows.map(row => row.join(',')).join('\n'));
    const local = parse();
    assert.equal(local.objects[0].parentRbIdx, 1);
    assert.deepEqual(Array.from(local.positions.slice(0, 3)), [10, 21, 30]);
    assert(Number.isNaN(local.positions[6]) && Number.isNaN(local.positions[12]));
    assert.deepEqual(Array.from(local.positions.slice(18, 21)), [21, 20, 30]);
    rows[0][1] = 'Global';
    const globalData = parse();
    assert.deepEqual(Array.from(globalData.positions.slice(0, 3)), [1, 0, 0]);
    assert.deepEqual(Array.from(globalData.positions.slice(6, 9)), [1, 0, 0]);
});
check('Only a one-to-one model and observation are merged, with no invented samples in gaps', () => {
    const rows = [
        ['Coordinate Space', 'Local'],
        ['', 'Type', ...Array(3).fill('Rigid Body'), ...Array(6).fill('Rigid Body Marker'), ...Array(3).fill('Marker')],
        ['', 'Name', ...Array(3).fill('Body'), ...Array(3).fill('Body:1'), ...Array(3).fill('Body:2'), ...Array(3).fill('Body:1')],
        ['', '', ...Array(12).fill('Position')],
        ['Frame', 'Time (Seconds)', ...Array(4).fill(['X','Y','Z']).flat()],
        [0,0, 10,20,30, 1,0,0, 0,1,0, 11,20,30],
        [1,1, 10,20,30, 1,0,0, 0,1,0, '','','']
    ];
    const recording = parseViewerCsv(rows.map(row => row.join(',')).join('\n'));
    assert.equal(recording.objects.length, 2);
    assert.equal(recording.objects[1].parentRbIdx, 0);
    assert.equal(recording.objects[1].sourceType, 'Marker');
    assert.equal(recording.positions[3], 11);
    assert(Number.isNaN(recording.positions[9]));
});
check('Missing or duplicated IDs never silently combine same-name bodies or assign their ambiguous markers', () => {
    for (const id of ['', 'shared']) {
        const rows = [
            ['Coordinate Space', 'Global'],
            ['', 'Type', ...Array(6).fill('Rigid Body'), ...Array(3).fill('Rigid Body Marker')],
            ['', 'Name', ...Array(6).fill('Body'), ...Array(3).fill('Body:1')],
            ['', 'ID', ...Array(9).fill(id)],
            ['', '', ...Array(9).fill('Position')],
            ['Frame', 'Time (Seconds)', ...Array(3).fill(['X','Y','Z']).flat()],
            [0,0, 10,20,30, 40,50,60, 11,20,30]
        ];
        const recording = parseViewerCsv(rows.map(row => row.join(',')).join('\n'));
        assert.deepEqual(Array.from(recording.objects, o => o.name), ['Body', 'Body (2)', 'Body:1']);
        assert.equal(recording.objects[2].parentRbIdx, -1);
        assert.deepEqual(Array.from(recording.positions), [10,20,30, 40,50,60, 11,20,30]);
    }
});
function withSettings(overrides = {}) {
    const defaults = { autoplay: true, initialSelectAll: false, playbackRate: 1, rememberAppearance: false, quality: 'standard' };
    let settings = { ...defaults, ...overrides };
    const api = {
        get: () => settings,
        registerTool(id, tool) { assert.equal(id, 'mocap-viewer'); this.tool = tool; },
        refresh() { this.latest = this.tool.status(); },
        saveAppearance(value) { this.saved = value; }
    };
    const viewer = harness(api, false);
    const navigate = pageId => viewer.windowEvents.get('mocap-pagechange')({ detail: { pageId } });
    const change = (diff, reset = false) => {
        const previous = settings;
        settings = reset ? defaults : { ...settings, ...diff };
        viewer.windowEvents.get('mocap-settingschange')({ detail: { settings, previous, reset } });
    };
    assert.equal(viewer.pending.size, 0);
    navigate('mocap-viewer');
    assert.equal(viewer.pending.size, 1);
    return { ...viewer, change, navigate, api };
}
function checkSize(mesh, expected) {
    const scale = mesh.getWorldScale(new THREE.Vector3());
    for (const n of scale.toArray()) assert(Math.abs(n / expected - 1) < 1e-6, n + ' vs ' + expected);
}
check('Zoom before selection keeps cube, edges, axes and both marker types at their initial world sizes', () => {
    const v = withSettings({ autoplay: false });
    const recording = fixture();
    v.build(recording);
    const camera = v.run('camera'), target = v.run('controls.target');
    const offset = camera.position.clone().sub(target);
    const viewHeight = 2 * offset.length() * Math.tan(camera.fov * Math.PI / 360);
    const [cube, edges, axes] = recording.meshes[0].children;
    const side = viewHeight * 0.03, radius = viewHeight * 0.003;
    for (const distanceRatio of [0.25, 3, 1]) {
        camera.position.copy(target).addScaledVector(offset, distanceRatio);
        for (const id of ['toggle-all-rbs', 'toggle-unassigned-marker']) {
            v.nodes.get(id).checked = true;
            v.nodes.get(id).fire('change');
        }
        v.run('applyFrameData(0.01); updateSceneState()');
        checkSize(cube, side);
        checkSize(edges, side);
        axes.updateWorldMatrix(true, false);
        const endpoint = new THREE.Vector3().fromBufferAttribute(axes.geometry.attributes.position, 1);
        assert(Math.abs(axes.localToWorld(endpoint).distanceTo(recording.meshes[0].position) / side - 1.2) < 1e-6);
        for (const i of [1, 2]) {
            assert(recording.meshes[i].visible);
            checkSize(recording.meshes[i].children[0], radius);
        }
        assert.equal(recording.trails[0].material.linewidth, 3);
        assert.equal(recording.trails[1].material.linewidth, 0.5);
    }
});
check('Independent size controls, saved multipliers and reset use the current CSV, even while zoomed', () => {
    const v = withSettings({ initialSelectAll: true, rememberAppearance: true });
    const set = (id, value) => {
        const slider = v.nodes.get(id);
        slider.value = String(value); slider.fire('input'); slider.fire('change');
    };
    const recording = fixture();
    v.build(recording);
    v.run('camera.position.lerp(controls.target, 0.6); updateSceneState()');
    // These data span 2 units. The initial view spans 4 units at the orbit target.
    set('set-rb-size', 0.5);
    checkSize(recording.meshes[0].children[0], 0.06);
    checkSize(recording.meshes[1].children[0], 0.012);
    set('set-marker-size', 2);
    v.navigate('settings'); v.navigate('mocap-viewer');
    checkSize(recording.meshes[0].children[0], 0.06);
    checkSize(recording.meshes[2].children[0], 0.024);
    const mm = fixture();
    mm.positions = mm.positions.map(n => n * 1000);
    const restored = withSettings({rememberAppearance: true, appearance: v.api.saved});
    restored.build(mm);
    checkSize(mm.meshes[0].children[0], 60);
    checkSize(mm.meshes[1].children[0], 24);
    restored.run('camera.position.lerp(controls.target, 0.75)');
    restored.change({}, true);
    checkSize(mm.meshes[0].children[0], 120);
    checkSize(mm.meshes[1].children[0], 12);
    restored.build(fixture());
    checkSize(restored.run('playbackData.meshes[0].children[0]'), 0.12);
});
check('CSV defaults, live quality and appearance, and reset preserve active playback and selections', () => {
    const v = withSettings({ autoplay: false, initialSelectAll: true, playbackRate: 0.5, quality: 'light' });
    const recording = fixture();
    recording.objects[2].type = 'Rigid Body';
    v.build(recording);
    assert.equal(v.run('renderer.ratio'), 1);
    assert.equal(v.run('isPlaying'), false);
    assert.equal(v.nodes.get('playback-rate').value, '0.5');
    assert.equal(v.nodes.get('toggle-all-rbs').checked, true);
    assert(recording.meshes[0].visible && recording.meshes[2].visible);
    const cb = v.nodes.get('rb-cb-2');
    cb.checked = false;
    cb.fire('change');
    assert(v.nodes.get('toggle-all-rbs').indeterminate);
    const width = v.nodes.get('set-marker-trail-width');
    width.value = '1.5';
    width.fire('input');
    width.fire('change');
    assert.equal(v.api.saved, undefined);
    v.change({ rememberAppearance: true, autoplay: true, initialSelectAll: false, playbackRate: 8, quality: 'standard' });
    assert.equal(v.api.saved.markerTrailWidth, 1.5);
    assert.equal(v.run('renderer.ratio'), 2);
    assert.equal(v.run('isPlaying'), false);
    assert.equal(v.nodes.get('playback-rate').value, '0.5');
    width.value = '2';
    width.fire('input');
    width.fire('change');
    const restored = withSettings({ rememberAppearance: true, appearance: v.api.saved });
    restored.build(fixture());
    assert.equal(restored.run('playbackData.trails[1].material.linewidth'), 2);
    assert.equal(restored.nodes.get('val-marker-trail-width').textContent, '2px');
    v.nodes.get('seek-bar').value = '0.02';
    v.nodes.get('seek-bar').fire('input');
    v.nodes.get('btn-play').fire('click');
    v.change({}, true);
    assert.equal(v.nodes.get('playback-rate').value, '1');
    assert.equal(width.value, '0.5');
    assert.equal(recording.trails[1].material.linewidth, 0.5);
    assert(v.nodes.get('rb-cb-0').checked && !cb.checked);
    assert.equal(v.run('currentTime'), 0.02);
    assert.equal(v.run('isPlaying'), true);
    assert.equal(v.api.tool.status(), 'ready');
});
check('Busy viewer is protected, and discarding offscreen drops data, panels and GPU resources', () => {
    const v = withSettings();
    let worker;
    Object.assign(v.context, {
        Blob, URL,
        Worker: class { constructor() { worker = this; } terminate() { this.done = true; } },
        FileReader: class { readAsText() {} }
    });
    v.run("handleFile({name: 'sample.csv', size: 1, slice() {} })");
    assert.equal(v.api.latest, 'busy');
    v.api.tool.clear();
    assert.equal(v.api.tool.status(), 'busy');
    worker.onmessage({ data: { type: 'error', message: 'bad input' } });
    assert(worker.done);
    assert.equal(v.api.latest, 'empty');
    v.nodes.get('btn-reset').fire('click');
    assert(v.nodes.get('loading-overlay').classList.contains('hidden'));
    v.run("handleFile({name: 'sample.csv', size: 1, slice() {} })");
    worker.onmessage({ data: { ...fixture(), type: 'complete' } });
    assert(worker.done);
    assert.equal(v.api.latest, 'ready');
    let disposed = 0;
    v.run('playbackData.trails[0].geometry').addEventListener('dispose', () => disposed++);
    v.nodes.get('minimize-panel-btn').fire('click');
    v.navigate('settings');
    v.api.tool.clear();
    assert.equal(v.api.latest, 'empty');
    assert.equal(disposed, 1);
    assert.equal(v.run('playbackData.positions'), null);
    assert.equal(v.run('playbackData.rotations'), null);
    assert.equal(v.run('playbackData.times'), null);
    assert(v.nodes.get('maximize-panel-btn').classList.contains('hidden'));
    assert.equal(v.nodes.get('object-list').children.length, 0);
    assert.equal(v.pending.size, 0);
    v.navigate('mocap-viewer');
    assert.equal(v.pending.size, 1);
    v.change({ playbackRate: 4 });
    v.build(fixture());
    assert.equal(v.nodes.get('playback-rate').value, '4');
    assert(v.run('isPlaying'));
});
if (process.argv[2]) check('Supplied CSV header and initial frames build body and marker trails at separate widths', () => {
    const fd = fs.openSync(process.argv[2], 'r'), buffer = Buffer.alloc(256 * 1024);
    const bytes = fs.readSync(fd, buffer); fs.closeSync(fd);
    const initial = buffer.subarray(0, bytes).toString('utf8').split('\n').slice(0, 9).join('\n');
    const result = parseViewerCsv(initial);
    const supplied = harness(); supplied.build(result);
    const parsed = supplied.run('playbackData');
    parsed.rigidBodyIndices.forEach(idx => assert.equal(parsed.trails[idx].material.linewidth, 3));
    parsed.markerIndices.forEach(idx => assert.equal(parsed.trails[idx].material.linewidth, 0.5));
    console.log(JSON.stringify({ initialFrames: parsed.frameCount, rigidBodies: parsed.rigidBodyIndices.length, markers: parsed.markerIndices.length }));
});
console.log(checks + ' viewer trail checks passed');
