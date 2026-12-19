const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.resolve(__dirname, '..');
const analysis = fs.readFileSync(path.join(root, 'js/analysis.js'), 'utf8');
const viewer = fs.readFileSync(path.join(root, 'js/viewer.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const THREE = require('../js/vendor/three.min.js');
for (const name of ['LineSegmentsGeometry', 'LineMaterial', 'LineSegments2']) {
    vm.runInNewContext(fs.readFileSync(path.join(root, 'js/vendor', name + '.js'), 'utf8'), { THREE, Float32Array });
}
const Papa = require('../js/vendor/papaparse.js');
function fn(source, name, indent = 12) {
    const prefix = ' '.repeat(indent), start = source.indexOf(prefix + 'function ' + name + '(');
    assert(start >= 0, name);
    const end = source.indexOf('\n' + prefix + '}', start);
    return source.slice(start, end + prefix.length + 2);
}
const loader = vm.createContext({ URL, document: { currentScript: { src: 'https://example.invalid/js/csv-loader.js' } }, window: {} });
vm.runInContext(fs.readFileSync(path.join(root, 'js/csv-loader.js'), 'utf8'), loader);
const api = loader.window.MocapCsv;
function ctx(names, values = {}, source = analysis, indent = 12) {
    const context = vm.createContext({ console, Float32Array, MocapCsv: api, escapeHtml: api.escapeHtml, ...values });
    vm.runInContext(names.map(name => fn(source, name, indent)).join('\n'), context);
    return context;
}
let checks = 0;
async function check(name, callback) { await callback(); checks++; console.log('PASS', name); }
const plain = value => JSON.parse(JSON.stringify(value));
const classList = (...initial) => {
    const values = new Set(initial);
    return { add: v => values.add(v), remove: v => values.delete(v), contains: v => values.has(v), toggle: (v, on) => on ? values.add(v) : values.delete(v) };
};
(async () => {
    await check('Coverage counts the full square and circle, including empty cells', () => {
        const c = ctx(['calculateCoverageWide']);
        const gridInfo = { gridMinX: -0.1, gridMinY: -0.1, rows: 2, cols: 2, gridSize: 0.1 };
        const r = c.calculateCoverageWide([[1, 1], [1, 1]], gridInfo, 'square', 10, 0, 0);
        assert.deepEqual(plain(r), { totalCells: 10000, reachedCells: 4, coverage: 0.04 });
        for (let i = 0; i < 100; i++) {
            const x = Math.sin(i) * 0.2, y = Math.cos(i) * 0.2, radius = 0.3 + i / 1000;
            let expected = 0;
            for (let row = -20; row <= 20; row++) for (let col = -20; col <= 20; col++) {
                const dx = -0.05 + col * 0.1 - x, dy = -0.05 + row * 0.1 - y;
                if (dx * dx + dy * dy <= radius * radius) expected++;
            }
            assert.equal(c.calculateCoverageWide([[1, 1], [1, 1]], gridInfo, 'circle', radius, x, y).totalCells, expected);
        }
    });
    await check('Heatmap counts actual sample times, deduplicates bodies and keeps maximum edge', () => {
        const c = ctx(['pointBounds', 'calculateHeatmapGridWide']);
        const samples = [0, 0.1, 0.2, 0.3].map(t => ({ t, x: 0, y: 0, z: 0 }));
        const result = c.calculateHeatmapGridWide({ a: samples, b: samples }, 0.1, 'X', 'Z');
        assert.equal(result.maxCount, 4);
        const edges = c.calculateHeatmapGridWide({ a: [{ t: 0, x: 0, z: 0 }, { t: 1, x: 1, z: 0 }] }, 1, 'X', 'Z');
        assert.equal(edges.maxCount, 2);
        const center = ctx(['calculateDataCenterWide'], { verticalAxisSelectWide: { value: 'Y' } });
        assert.deepEqual(plain(center.calculateDataCenterWide([{ x: 10, y: 20, z: 30 }])), { x: 10, y: -30 });
    });
    await check('Changing units reuses original data and missing XYZ never becomes zero', () => {
        const rows = [['0', '0', '1000', '2000', '3000'], ['1', '1', '2000', '', '4000']];
        const series = api.positionSeries(rows, { X: 2, Y: 3, Z: 4 }, 1000);
        assert.equal(series.length, 1);
        assert.equal(series.slice()[0].pos.X, 1);
        series.setFactor(1);
        assert.equal(series.slice()[0].pos.X, 1000);
        assert.equal(rows[0][2], '1000');
        const c = ctx(['calculateAveragePosition'], { fileDataStoreDistance: { rawData: [[0, 0, '', '', '']] } });
        const missing = c.calculateAveragePosition({ name: 'missing', xIndex: 2, yIndex: 3, zIndex: 4 }, 1, false, 'm');
        assert.equal(missing.mean, null);
        assert.equal(missing.validCount, 0);
    });
    const distanceContext = (rawData = []) => ctx(['calculateAveragePosition', 'distanceAssessment'], {
        fileDataStoreDistance: {rawData}, distanceLimits: { rms: 2, max: 10 }
    });
    const measure = (c, xIndex = 2, unit = 'mm', interval = 0) =>
        c.calculateAveragePosition({xIndex, yIndex: xIndex + 1, zIndex: xIndex + 2}, interval, interval > 0, unit);
    const pair = { a: 'left', b: 'right' };
    await check('Position variance sums all three axes, respects m/mm and skips incomplete frames', () => {
        for (const unit of ['m','mm']) {
            const k = unit === 'm' ? 0.001 : 1;
            const c = distanceContext([[0,0,3*k,4*k,12*k],[1,0.1,0,'',99],[2,NaN,99,99,99],[3,0.3,-3*k,-4*k,-12*k]]);
            const point = measure(c, 2, unit);
            assert.equal(point.validCount, 2);
            assert.deepEqual(plain(point.mean), [0,0,0]);
            assert.equal(point.variance, 169);
            assert.equal(point.max, 13);
            assert.equal(point.rms, 13);
            assert.equal(point.peakTime, 0);
        }
    });
    await check('A pair moving together still triggers warnings even with constant separation', () => {
        const c = distanceContext([[0,0,0,0,0,300,400,0], [1,1,0,0,20,300,400,20]]);
        const result = c.distanceAssessment(pair, measure(c), measure(c,5));
        assert.equal(result.distance, 0.5);
        assert.match(result.warnings.join(''), /点A・点Bが静止/);
    });
    await check('Small jitter stays quiet and an isolated spike between samples still has a time and warning', () => {
        const c = distanceContext(Array.from({length: 200}, (_, i) =>
            [i,i / 100,i % 2 ? 1 : -1,0,0,100,0,i === 51 ? 20 : 0]));
        const a = measure(c,2,'mm',0.1), b = measure(c,5,'mm',0.1);
        assert.equal(a.sampleCount, 20);
        assert.equal(a.validCount, 200);
        assert.deepEqual(plain(b.mean), [0.1,0,0]);
        assert.equal(b.peakTime, 0.51);
        assert.ok(b.rms < 2 && b.max > 10);
        const result = c.distanceAssessment(pair, a, b);
        assert.equal(result.distance, 0.101);
        assert.match(result.warnings.join(''), /点Bに平均位置/);
        assert.equal(c.distanceAssessment(pair, a, a).warnings.length, 0);
        assert.ok(Math.abs(measure(c,5).mean[2] - 0.0001) < 1e-12);
    });
    await check('No valid point, single frame, local coordinates, identical points and skipped samples are not reported as stable', () => {
        const c = distanceContext([[0,0,'',0,0,0,0,0],[1,0.1,1,2,3,0,0,0]]);
        const a = measure(c), b = measure(c,5);
        assert.equal(a.rms, undefined);
        assert.match(c.distanceAssessment(pair,a,b).warnings.join(''), /1フレーム/);
        assert.equal(c.distanceAssessment(pair,measure(c,2,'mm',1),b).distance, null);
        assert.equal(c.distanceAssessment(pair,measure(c,8),b).distance, null);
        assert.equal(c.distanceAssessment({a:'x',b:'x'},b,b).distance, null);
        assert.match(c.distanceAssessment(pair,{...b,localMarker:true},b).warnings.join(''), /剛体基準/);
        assert.equal(c.distanceAssessment(pair,{...b, rms:2, max:10},b).warnings.length, 0);
        assert.equal(c.distanceAssessment(pair,b,{...b, rms:2.01, max:4}).warnings.length, 1);
    });
    await check('Only local rigid body markers get a local coordinate notice, independent of duplicate names', () => {
        const c = ctx(['parseHeaderDistance']);
        const csv = Papa.parse(fs.readFileSync(path.join(root,'testData/Take 2025-07-02 pad_Wship_Hopping.csv'),'utf8')).data;
        const {markers, rigidBodies} = c.parseHeaderDistance(csv).objects;
        assert.equal(markers[0].localMarker, true);
        assert.equal(markers.find(o => o.name === markers[0].name + ' (2)').localMarker, false);
        assert.equal(rigidBodies[0].localMarker, undefined);
        csv[0][csv[0].indexOf('Coordinate Space') + 1] = 'Global';
        assert(!c.parseHeaderDistance(csv).objects.markers.some(o => o.localMarker));
    });
    await check('Local distances require a shared parent ID and never mix laboratory and local points', () => {
        const csv = Papa.parse(fs.readFileSync(path.join(root, 'testData/Take 2025-07-02 pad_Wship_Hopping.csv'), 'utf8')).data;
        const {objects, rawData} = ctx(['parseHeaderDistance']).parseHeaderDistance(csv);
        const c = distanceContext(rawData);
        const point = name => c.calculateAveragePosition(objects.markers.find(o => o.name === name), 0, false, 'mm');
        const a = point('RED_WShip:Marker 001'), b = point('RED_WShip:Marker 002');
        const result = c.distanceAssessment(pair, a, b);
        assert(Number.isFinite(result.distance));
        assert.match(result.warnings.join(''), /同じ剛体基準/);
        for (const other of [point('Wheel:Marker 001'), point('RED_WShip:Marker 001 (2)'), {...b, parentId: ''}]) {
            assert(other.validCount > 0);
            assert.equal(c.distanceAssessment(pair, a, other).distance, null);
        }
    });
    await check('Existing numeric suffixes do not make different objects share one distance selector value', () => {
        const names = ['A', 'A', 'A (2)'];
        const c = ctx(['parseHeaderDistance', 'parseHeaderTrimming', 'extractRigidBodies', 'parseHeaderWide']);
        const rows = [
            ['', 'Type', ...Array(18).fill('Rigid Body'), ...Array(9).fill('Marker')],
            ['', 'Name', ...names.flatMap(name => Array(6).fill(name)), ...names.flatMap(name => Array(3).fill(name))],
            ['', '', ...names.flatMap(() => [...Array(3).fill('Rotation'), ...Array(3).fill('Position')]), ...Array(9).fill('Position')],
            ['Frame', 'Time (Seconds)', ...Array(9).fill(['X', 'Y', 'Z']).flat()],
            [0, 0, ...Array(27).fill(1)]
        ];
        const expected = ['A', 'A (2)', 'A (2) (2)'];
        const {objects} = c.parseHeaderDistance(rows);
        for (const list of [objects.markers, objects.rigidBodies, c.extractRigidBodies(rows)]) {
            assert.deepEqual(plain(list.map(o => o.name)), expected);
        }
        assert.deepEqual(plain(c.parseHeaderTrimming(rows).rigidBodies), expected);
        assert.deepEqual(Object.keys(c.parseHeaderWide(rows).rigidBodyInfo), expected);
    });
    await check('Equal legend labels and timestamp gaps preserve both datasets and intervals', () => {
        const c = ctx(['sampleAllDataWide'], {
            fileDataStoreWide: { f: { rawData: [[0,0,1,0,0],[1,10,2,0,0],[2,10.1,3,0,0],[3,11,4,0,0]], rigidBodyInfo: { b: { xIndex: 2, yIndex: 3, zIndex: 4 } } } }
        });
        const selection = [{ filename: 'f', bodyName: 'b', label: 'same' }, { filename: 'f', bodyName: 'b', label: 'same' }];
        const result = c.sampleAllDataWide(selection, { mode: 'seconds', value: 1 }, 'm', false);
        assert.deepEqual(Object.keys(result), ['same', 'same (2)']);
        assert.deepEqual(plain(result.same.map(p => p.t)), [0, 10, 11]);
        c.fileDataStoreWide.f.rawData = [0, 0.1, 0.2, 0.3].map((t, i) => [i, t, 1, 0, 0]);
        const fractional = c.sampleAllDataWide(selection.slice(0, 1), { mode: 'seconds', value: 0.1 }, 'm', false);
        assert.deepEqual(plain(fractional.same.map(p => p.t)), [0, 0.1, 0.2, 0.3]);
    });
    await check('Even moving-average windows use exactly the requested samples', () => {
        const c = ctx(['applyMovingAverageFilter']);
        const points = Array.from({ length: 20 }, (_, x) => ({ x, y: x === 10 ? 10 : 0 }));
        const smoothed = c.applyMovingAverageFilter(points, 2);
        assert.equal(smoothed[9].y, 5);
        assert.equal(smoothed[10].y, 5);
        assert.equal(smoothed[8].y, 0);
        assert.equal(smoothed[11].y, 0);
    });
    await check('Exact one-turn, slow, reverse and stationary-start rotation periods work', () => {
        const c = ctx(['findRotationPeriodStd']);
        const angles = Array.from({ length: 361 }, (_, i) => i);
        assert.equal(c.findRotationPeriodStd(angles.map(a => a / 12), angles), 30);
        assert.equal(c.findRotationPeriodStd(angles.map(a => a / 12), angles.map(a => -a)), 30);
        assert.equal(c.findRotationPeriodStd([0,1,...angles.map(a => 2 + a / 12)], [0,0,...angles]), 30);
        assert.equal(c.findRotationPeriodStd([0,1,2], [0,90,180]), null);
    });
    await check('Plot keys follow the point shape at a fixed radius across font sizes', () => {
        const c = ctx(['plotOptions', 'plotLegendLabels']);
        const normal = c.plotOptions('speed', 'X', 'Y');
        const wide = c.plotOptions('trajectory', 'X', 'Z');
        const legend = normal.plugins.legend;
        assert.deepEqual(legend, wide.plugins.legend);
        assert.equal(legend.labels.usePointStyle, true);
        assert.equal(legend.labels.pointStyle, undefined);
        assert.equal(legend.labels.pointStyleWidth, undefined);
        assert.ok(legend.labels.boxHeight / Math.SQRT2 <= 3.5);
        legend.labels.font.size = 14;
        assert.equal(wide.plugins.legend.labels.font.size, 13);
        assert.equal(c.plotOptions('height', 'X', 'Z', false).plugins.legend.display, false);
    });
    await check('Wrapping long keys preserves the label and maps every row to the same series', () => {
        const item = { text: '走行試験 0123456789 A', pointStyle: 'triangle', datasetIndex: 2 };
        const c = ctx(['plotOptions', 'plotLegendLabels'], {
            Chart: { defaults: { plugins: { legend: { labels: { generateLabels: () => [item] } } } },
                helpers: { toFont: font => font } }
        });
        const chart = {
            legend: { options: c.plotOptions('title', 'x', 'y').plugins.legend },
            width: 96, ctx: { save() {}, restore() {}, measureText: text => ({ width: text.length * 10 }) }
        };
        const rows = c.plotLegendLabels(chart);
        assert.ok(rows.length > 1);
        assert.equal(rows[0].pointStyle, 'triangle');
        assert.ok(rows.slice(1).every(row => row.pointStyle === false));
        assert.ok(rows.every(row => row.datasetIndex === 2 && row.text.length <= 7));
        assert.equal(rows.map(row => row.text).join('').replaceAll(' ', ''), item.text.replaceAll(' ', ''));
        chart.width = 450;
        assert.equal(c.plotLegendLabels(chart)[0], item);
    });
    await check('Legends preserve body names and distinguish files with shared take metadata', () => {
        const c = ctx(['shortFileNames', 'legendNames']);
        const a = 'Take 2025-06-06 Normal Pad.csv', b = 'Take 2025-06-06 Rubber Pad.csv';
        const labels = (pairs, shorten = true) => plain(c.legendNames(
            pairs.map(([filename, bodyName, customLabel]) => ({ filename, bodyName, customLabel })), shorten));
        assert.deepEqual(labels([[a, 'Red_body']]), ['Red_body']);
        assert.deepEqual(labels([[a, 'small_stone'], [a, 'big_stone'], [a, 'Red_body (2)']]),
            ['small_stone', 'big_stone', 'Red_body (2)']);
        assert.deepEqual(labels([[a, 'Wheel'], [b, 'Wheel']]), ['Normal Pad', 'Rubber Pad']);
        assert.deepEqual(labels([[a, 'Left'], [a, 'Right'], [b, 'Left']]),
            ['Normal Pad - Left', 'Normal Pad - Right', 'Rubber Pad - Left']);
        assert.deepEqual(labels([['試験_左_計測.csv', '車輪'], ['試験_右_計測.csv', '車輪']]), ['左', '右']);
        const timestamp = t => ['Take 2025-10-27 ' + t + '.csv', '155'];
        assert.deepEqual(labels([timestamp('11.01.43 AM'), timestamp('11.01.44 AM')]), ['11.01.43 AM', '11.01.44 AM']);
        assert.deepEqual(labels([['Take 2025-10-27.csv', '155'], ['Take 2025-10-28.csv', '155']]),
            ['2025-10-27', '2025-10-28']);
        assert.deepEqual(labels([[a, 'Wheel'], [b, 'Wheel', '任意']], false), [a + ' - Wheel', '任意']);
    });
    await check('Manual names take precedence over automatic names in either order', () => {
        const c = ctx(['shortFileNames', 'legendNames']);
        const a = { filename: 'file.csv', bodyName: 'Left' };
        const b = { filename: 'file.csv', bodyName: 'Right', customLabel: 'Left' };
        assert.deepEqual(plain(c.legendNames([a, b], true)), ['file.csv - Left', 'Left']);
        assert.deepEqual(plain(c.legendNames([b, a], true)), ['Left', 'file.csv - Left']);
        const other = { ...a, filename: 'file.CSV' };
        assert.equal(new Set(c.legendNames([a, other], true)).size, 2);
        assert.deepEqual(plain(c.legendNames([{ ...a, customLabel: 'Left' }, b], true)), ['Left', 'Left']);
    });
    await check('Both tools retain all bodies and use the same suffix for repeated names', () => {
        const c = ctx(['extractRigidBodies', 'parseHeaderWide']);
        const names = ['Wheel', 'Wheel', 'Wheel (2)', 'Wheel'];
        const rows = [
            ['Format Version', '1.24'], [],
            ['', 'Type', 'Rigid Body', ...Array(12).fill('Rigid Body')],
            ['', 'Name', 'Wheel', ...names.flatMap(n => [n, n, n])],
            ['', 'ID', ...Array(13).fill('1')],
            ['', '', 'Rotation', ...Array(12).fill('Position')],
            ['Frame', 'Time (Seconds)', 'X', ...names.flatMap(() => ['X', 'Y', 'Z'])],
            [0, 0, 0, ...Array.from({ length: 12 }, (_, i) => i + 1)]
        ];
        const regular = c.extractRigidBodies(rows);
        const wide = c.parseHeaderWide(rows).rigidBodyInfo;
        assert.equal(Object.keys(wide).length, 4);
        assert.deepEqual(Object.keys(wide), plain(regular.map(b => b.name)));
        assert.deepEqual(Object.values(wide).map(b => b.xIndex), [3, 6, 9, 12]);
    });
    await check('One checkbox selects and clears all bodies without overwriting manual legend names', () => {
        for (const suffix of ['', '-wide']) {
            const events = {}, all = { addEventListener: (key, fn) => { events[key] = fn; } };
            const count = {}, start = {};
            const boxes = ['A.csv', 'B.csv'].map((filename, i) => {
                const field = { dataset: { filename, bodyname: 'Wheel', manual: i ? 'true' : '' }, value: i ? '手入力' : '' };
                const container = { classList: classList() };
                const item = { querySelector: selector => selector.startsWith('.legend-input') ? container : field };
                return { checked: !!suffix, field, container, closest: () => item };
            });
            const c = ctx(['bindLegendFields', 'syncLegendFields', 'legendNames', 'shortFileNames'], {
                window: { addEventListener() {} }, analyzeBtnWide: start, startAnalysisBtn: start,
                document: { getElementById: id => id === 'select-bodies' + suffix ? all : count, querySelectorAll: () => boxes }
            });
            c.bindLegendFields({ addEventListener() {}, querySelectorAll: () => boxes }, suffix);
            c.syncLegendFields(suffix);
            assert.equal(all.checked, !!suffix);
            boxes[0].checked = !boxes[1].checked;
            c.syncLegendFields(suffix);
            assert(all.indeterminate); assert.equal(count.textContent, '1 / 2');
            for (const checked of [true, false, true]) {
                all.checked = checked;
                events.change();
                assert(!all.indeterminate);
                assert(boxes.every(box => box.checked === checked && box.container.classList.contains('hidden') !== checked));
                assert.equal(start.disabled, !checked);
                assert.equal(boxes[1].field.value, '手入力');
            }
        }
    });
    await check('Height shading keeps a separate connecting line for each wide-area series', () => {
        let config;
        const toggle = { checked: false };
        const c = ctx(['drawTrajectoryWide', 'plotOptions', 'plotLegendLabels', 'pointBounds', 'getColorForHeight', 'hexToRgb', 'rgbToHsl', 'hslToRgb'], {
            document: { getElementById: id => id === 'height-info-checkbox-wide' ? toggle : { getContext() {}, classList: classList(), style: {} } },
            Chart: class { constructor(canvas, options) { config = options; } destroy() {} },
            verticalAxisSelectWide: { value: 'Y' }, trajectoryChartWide: null, fitPlotLegend: {},
            lastSeriesWide: [{ label: 'A' }, { label: 'B' }], seriesColor: i => ['#3b82f6', '#ef4444'][i]
        });
        const points = [{ x: 1, y: 1, z: 2 }, { x: 2, y: 2, z: 3 }];
        for (const checked of [false, true, false]) {
            toggle.checked = checked;
            c.drawTrajectoryWide({ a: points, b: points }, 'X', 'Z');
            const [a,b] = config.data.datasets;
            assert(a.showLine && b.showLine);
            assert.notEqual(a.borderColor, b.borderColor);
            assert.equal(a.borderWidth, checked ? 1 : 2);
            assert.equal(config.options.plugins.legend.display, !checked);
            if (checked) assert.notEqual(a.pointBackgroundColor[0], a.pointBackgroundColor[1]);
        }
    });
    await check('Wide-area chart keeps its series order and data through legend edits and setting changes', () => {
        const lastSeriesWide = ['Wheel', 'Body'].map(bodyName => ({ filename: 'A.csv', bodyName }));
        const datasets = [{ data: [1] }, { data: [2] }];
        const settings = { shortenLegends: true };
        const c = ctx(['shortFileNames', 'legendNames', 'syncDrawnLegendsWide'], {
            lastSeriesWide, trajectoryChartWide: { data: { datasets }, update() {} },
            window: { MocapSettings: { get: () => settings } }
        });
        c.syncDrawnLegendsWide();
        assert.deepEqual(datasets.map(d => d.label), ['Wheel', 'Body']);
        lastSeriesWide[0].customLabel = '155';
        settings.shortenLegends = false;
        c.syncDrawnLegendsWide();
        assert.deepEqual(datasets.map(d => d.label), ['155', 'A.csv - Body']);
        lastSeriesWide[1].customLabel = '155';
        c.syncDrawnLegendsWide();
        assert.deepEqual(datasets, [{ data: [1], label: '155' }, { data: [2], label: '155' }]);
        assert.deepEqual(lastSeriesWide.map(s => s.label), ['155', '155']);
    });
    await check('CSV names are text in HTML and formula escaping leaves numeric negatives numeric', () => {
        let rendered;
        const c = ctx(['displayRigidBodySelector', 'removeFileButton'], {
            document: { createElement() { return { dataset: {} }; } }, rigidbodyListDiv: { appendChild(node) { rendered = node.innerHTML; } }
        });
        c.displayRigidBodySelector('file".csv', [{ name: '<img src=x onerror=alert(1)>' }]);
        assert(!rendered.includes('<img'));
        assert(rendered.includes('&lt;img'));
        assert(rendered.includes('file&quot;.csv'));
        assert(c.removeFileButton('file".csv').includes('file&quot;.csv'));
        const output = Papa.parse(Papa.unparse([{ name: '=1+1', velocity: -1.25 }], { escapeFormulae: true }), { header: true }).data;
        assert.equal(output[0].name, "'=1+1");
        assert.equal(output[0].velocity, '-1.25');
    });
    await check('3D worker honors all six Euler orders, markers and missing coordinates', () => {
        const holder = vm.createContext({});
        vm.runInContext(viewer.slice(0, viewer.indexOf('// 2. Main Logic')) + '\nthis.code = workerScript;', holder);
        for (const order of ['XYZ', 'YXZ', 'ZXY', 'ZYX', 'YZX', 'XZY']) {
            let result;
            const worker = vm.createContext({ self: { postMessage(msg) { if (msg.type === 'complete') result = msg; } } });
            vm.runInContext(holder.code, worker);
            const input = Papa.unparse([
                ['Rotation Type', order], [],
                ['', 'Type', ...Array(6).fill('Rigid Body'), ...Array(3).fill('Rigid Body Marker')],
                ['', 'Name', ...Array(6).fill('Body "A"'), ...Array(3).fill('Body "A":M')],
                ['', 'ID', ...Array(9).fill('1')],
                ['', '', 'Rotation', 'Rotation', 'Rotation', 'Position', 'Position', 'Position', 'Position', 'Position', 'Position'],
                ['Frame', 'Time (Seconds)', 'X','Y','Z','X','Y','Z','X','Y','Z'],
                [0,0,35,65,15,0,0,0,'','','']
            ], { header: false });
            worker.self.onmessage({ data: { type: 'chunk', text: input, isLast: true } });
            assert.equal(result.objects.length, 2);
            assert.equal(result.objects[0].name, 'Body "A"');
            assert.equal(result.objects[1].type, 'Marker');
            assert(Number.isNaN(result.positions[3]));
            const expected = new THREE.Quaternion().setFromEuler(new THREE.Euler(35*Math.PI/180,65*Math.PI/180,15*Math.PI/180,order)).toArray();
            expected.forEach((value, i) => assert(Math.abs(result.rotations[i] - value) < 1e-6, `${order} component ${i}: actual ${result.rotations[i]}, expected ${value}`));
        }
    });
    await check('Display decimation keeps extrema and endpoints; source samples remain intact', () => {
        const c = ctx(['chartDisplayPoints']);
        const points = Array.from({ length: 200000 }, (_, x) => ({ x, y: x === 54321 ? 1000 : x === 60000 ? -1000 : 0 }));
        const displayed = c.chartDisplayPoints(points);
        assert(displayed.length <= 6000);
        assert(displayed.includes(points[54321]) && displayed.includes(points[60000]));
        assert.equal(displayed[0], points[0]); assert.equal(displayed.at(-1), points.at(-1));
        assert.equal(points.length, 200000);
    });
    await check('Rigid-body markers sharing a parent ID keep their own coordinates', () => {
        const holder = vm.createContext({});
        vm.runInContext(viewer.slice(0, viewer.indexOf('// 2. Main Logic')) + '\nthis.code = workerScript;', holder);
        let result;
        const worker = vm.createContext({ self: { postMessage(msg) { if (msg.type === 'complete') result = msg; } } });
        vm.runInContext(holder.code, worker);
        const input = Papa.unparse([
            [], [],
            ['', 'Type', ...Array(3).fill('Rigid Body'), ...Array(6).fill('Rigid Body Marker')],
            ['', 'Name', ...Array(3).fill('body'), ...Array(3).fill('body:Marker 001'), ...Array(3).fill('body:Marker 002')],
            ['', 'ID', ...Array(9).fill('parent-id')],
            ['', '', ...Array(9).fill('Position')],
            ['Frame', 'Time (Seconds)', 'X','Y','Z','X','Y','Z','X','Y','Z'],
            [0,0,1,2,3,4,5,6,7,8,9]
        ], { header: false });
        worker.self.onmessage({ data: { type: 'chunk', text: input, isLast: true } });
        assert.equal(result.objects.length, 3);
        assert.deepEqual(Array.from(result.positions), [1,2,3,4,5,6,7,8,9]);
        assert.equal(result.objects[1].name, 'body:Marker 001');
        assert.equal(result.objects[2].name, 'body:Marker 002');
    });
    await check('Viewer colors distinguish 11 bodies regardless of interleaved markers and match trails and legend', () => {
        function element() { return { children: [], style: {}, classList: classList(), addEventListener() {}, appendChild(node) { this.children.push(node); } }; }
        const list = element();
        const c = ctx(['buildScene', 'applyAppearance', 'fillSlider'], {
            THREE, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), controls: { target: new THREE.Vector3() },
            renderer: { getSize(target) { return target.set(600, 400); } },
            document: { createElement: element }, objectListContainer: list, rightPanel: element(),
            viewerSettings: undefined, timeCurrentLabel: {}, toggleAllRbs: {},
            seekBar: element(), timeTotalLabel: {}, objectCountLabel: {}, loadingOverlay: element(), controlPanel: element(), btnReset: element(),
            globalSettings: { rbSize: 1, markerSize: 1, rbOpacity: 0.5, markerOpacity: 0.5, trailOpacity: 0.5, rbTrailWidth: 3, markerTrailWidth: 1 },
            disposeSceneResources() {}, formatTime: String, applyFrameData() {}, updateSceneState() {}, togglePlayback() {}
        }, viewer, 8);
        let reference;
        for (const markerCount of [0, 1, 5, 7]) {
            list.children.length = 0;
            const objects = [];
            for (let i = 0; i < 11; i++) {
                objects.push({ name: 'body' + i, type: 'Rigid Body' });
                for (let m = 0; m < markerCount; m++) objects.push({ name: 'body' + i + ':Marker ' + m, type: 'Marker' });
            }
            const data = { objects, frameCount: 2, times: new Float32Array([0, 1]), positions: new Float32Array(objects.length * 6) };
            c.buildScene(data);
            assert.equal(c.seekBar.style.backgroundSize, '0% 4px, 100% 4px');
            const color = idx => c.playbackData.meshes[idx].children[0].material.color.getHexString();
            const colors = Array.from(c.playbackData.rigidBodyIndices, color);
            assert.equal(new Set(colors).size, 11);
            if (reference) assert.deepEqual(colors, reference);
            reference = colors;
            c.playbackData.rigidBodyIndices.forEach((idx, order) => {
                assert.equal(c.playbackData.trails[idx].material.color.getHexString(), colors[order]);
                assert.equal(list.children[order].children[1].style.backgroundColor, '#' + colors[order]);
                c.playbackData.objects[idx].childMarkers.forEach(m => {
                    assert.equal(color(m), colors[order]);
                    assert.equal(c.playbackData.trails[m].material.color.getHexString(), colors[order]);
                });
                if (markerCount > 1) assert.equal(c.playbackData.markerLineSegments[idx].material.color.getHexString(), colors[order]);
            });
        }
    });
    await check('Wide-area trajectories use one geometry type for short and long tracks together', () => {
        let scene;
        class CapturedScene extends THREE.Scene { constructor() { super(); scene = this; } }
        class Renderer { constructor() { this.domElement = {}; } setSize() {} render() {} dispose() {} }
        class Controls { constructor() { this.target = new THREE.Vector3(); } update() {} dispose() {} }
        const container = { clientWidth: 600, clientHeight: 600, appendChild() {} };
        const c = ctx(['draw3DTrajectory'], {
            seriesColor: i => ['#3b82f6', '#ef4444'][i],
            THREE: { ...THREE, Scene: CapturedScene, WebGLRenderer: Renderer, OrbitControls: Controls },
            document: { getElementById() { return container; } }, disposeTrajectory3D() {}, syncTrajectoryVisibility() {},
            ResizeObserver: class { observe() {} }, requestAnimationFrame() {}
        });
        for (const lengths of [[2, 3], [2, 5001], [3000, 3000]]) {
            const data = Object.fromEntries(lengths.map((n, i) => [i, Array.from({ length: n }, (_, p) => ({ x: p / n, y: i, z: 0 }))]));
            c.draw3DTrajectory(data);
            const tracks = scene.children.filter(o => o.isMesh || (o.isLine && !o.isLineSegments));
            assert.equal(tracks.length, 2);
            assert(tracks.every(o => o.type === tracks[0].type));
            if (lengths.reduce((sum, n) => sum + n, 0) > 5000) {
                assert(tracks.every(o => o.isLine));
                tracks.forEach((o, i) => assert.equal(o.geometry.getAttribute('position').count, lengths[i]));
            } else assert(tracks.every(o => o.isMesh));
        }
    });
    await check('Repeated wide-area 3D views dispose resources, stop when hidden and resume', () => {
        const pending = new Map(); let id = 0, disposed = 0, disconnected = 0;
        const page = { classList: classList('active') }, view = { classList: classList() };
        const container = { clientWidth: 600, clientHeight: 600, appendChild(node) { node.parentNode = this; }, removeChild(node) { node.parentNode = null; } };
        class Renderer {
            constructor() { this.domElement = {}; } setSize() {} render() {} dispose() { disposed++; }
        }
        class Controls {
            constructor() { this.target = new THREE.Vector3(); } update() {} dispose() {}
        }
        const c = ctx(['syncTrajectoryVisibility', 'disposeTrajectory3D', 'draw3DTrajectory'], {
            seriesColor: () => '#3b82f6',
            trajectory3DSession: null,
            THREE: { ...THREE, WebGLRenderer: Renderer, OrbitControls: Controls },
            document: { hidden: false, getElementById(id) { return id === 'wide-area-analysis' ? page : id === 'trajectory-3d-view-wide' ? view : container; } },
            ResizeObserver: class { observe() {} disconnect() { disconnected++; } },
            requestAnimationFrame(callback) { pending.set(++id, callback); return id; }, cancelAnimationFrame(id) { pending.delete(id); }
        });
        const points = { body: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 2, z: 3 }] };
        for (let i = 0; i < 10; i++) { c.draw3DTrajectory(points); assert.equal(pending.size, 1); }
        assert.equal(disposed, 9); assert.equal(disconnected, 9);
        page.classList.remove('active'); c.syncTrajectoryVisibility(); assert.equal(pending.size, 0);
        page.classList.add('active'); c.syncTrajectoryVisibility(); assert.equal(pending.size, 1);
        view.classList.add('hidden'); c.syncTrajectoryVisibility(); assert.equal(pending.size, 0);
        view.classList.remove('hidden'); c.syncTrajectoryVisibility(); assert.equal(pending.size, 1);
        c.disposeTrajectory3D(); assert.equal(pending.size, 0); assert.equal(disposed, 10);
    });
    await check('Local file copies use chunked fallback without creating a blocked worker', async () => {
        const previousReader = global.FileReader;
        global.FileReader = class {
            readAsText(input) {
                setImmediate(() => this.onload({ target: { result: fs.readFileSync(input.path).subarray(input.start, input.end).toString('utf8') } }));
            }
        };
        try {
            const context = vm.createContext({ URL, Blob, console,
                document: { currentScript: { src: 'file:///tmp/js/csv-loader.js' } },
                window: { Papa }, Worker: class { constructor() { throw new Error('unexpected worker'); } }
            });
            vm.runInContext(fs.readFileSync(path.join(root, 'js/csv-worker.js'), 'utf8'), context);
            vm.runInContext(fs.readFileSync(path.join(root, 'js/csv-loader.js'), 'utf8'), context);
            const p = path.join(root, 'testData/Take 2025-06-06 Normal Pad.csv');
            const localFile = { path: p, size: fs.statSync(p).size, slice(start, end) { return { path: p, start, end }; } };
            const rows = await new Promise((resolve, reject) => context.window.MocapCsv.parse(localFile, { complete: r => resolve(r.data), error: reject }));
            assert.equal(rows.storage.rowCount, 647);
        } finally { global.FileReader = previousReader; }
    });
    await check('SEO metadata, asset paths, single HTML and requested changelogs are consistent', () => {
        assert.equal((html.match(/<html\b/g) || []).length, 1);
        assert.equal((html.match(/設定画面を追加し、デザインと操作性を改善しました。/g) || []).length, 3);
        assert.equal((html.match(/軽微な不具合の修正とパフォーマンスの改善を行いました。/g) || []).length, 2);
        assert(!/noindex|デザイン比較版|プレビュー|vendor\/preview\//.test(html));
        assert(html.includes('Antigravity、Codex）'));
        assert(html.includes('<link rel="canonical" href="https://minoru-s.github.io/mocap/">'));
        const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
        assert.equal(data.softwareVersion, '3.4.0'); assert.equal(data['@type'], 'WebApplication');
        assert(html.includes('v' + data.softwareVersion + ' <time datetime="' + data.dateModified + '">'));
        assert(fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8').includes('<lastmod>' + data.dateModified + '</lastmod>'));
        assert(!data.aggregateRating && !data.review);
        const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
        assert.equal(manifest.name, data.name);
        assert.equal(manifest.short_name, data.name);
        for (const icon of manifest.icons) {
            const png = fs.readFileSync(path.join(root, icon.src));
            assert.equal(icon.sizes, png.readUInt32BE(16) + 'x' + png.readUInt32BE(20));
        }
        const shareIcon = fs.readFileSync(path.join(root, new URL(data.image).pathname.replace('/mocap/', '')));
        assert.equal(shareIcon.readUInt32BE(16), 512); assert.equal(shareIcon.readUInt32BE(20), 512);
        for (const match of html.matchAll(/(?:src|href)="([^"#]+)"/g)) {
            const url = match[1];
            if (/^(https?:|mailto:|data:|javascript:)/.test(url)) continue;
            assert(fs.existsSync(path.join(root, url)), 'missing local asset ' + url);
        }
        assert(fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8').includes('<loc>https://minoru-s.github.io/mocap/</loc>'));
    });
    function installUI(saved = null, blocked = false) {
        const target = () => {
            const events = {};
            return { addEventListener: (name, fn) => { events[name] = fn; }, fire: (name, arg) => events[name]?.(arg) };
        };
        const media = target(), nodes = new Map();
        const now = new Date(2027, 10, 30, 10, 15).getTime();
        let clock = now, prompts = 0;
        const node = id => {
            if (!nodes.has(id)) nodes.set(id, target());
            return nodes.get(id);
        };
        const win = { ...target(), matchMedia: () => media };
        const c = ctx(['nextInstallReminder','setupInstallBanner'], {
            window: win, navigator: {}, document: { ...target(), getElementById: node },
            Date: class extends Date { static now() { return clock; } },
            localStorage: {
                getItem() { if (blocked) throw Error(); return saved; },
                setItem(key, value) { if (blocked) throw Error(); assert.equal(key,'mocap_plus_pwa_dismissed'); saved = value; }
            }
        });
        c.setupInstallBanner();
        return {
            win, media, c, now, saved: () => saved, prompts: () => prompts,
            advance(t) { clock = t; win.fire('mocap-pagechange', { detail: {pageId:'home'} }); },
            show(outcome = 'dismissed') {
                win.fire('beforeinstallprompt', { preventDefault() {}, prompt() { prompts++; }, userChoice: Promise.resolve({outcome}) });
            },
            visible: () => [!node('pwa-install-banner').hidden, !node('settings-install-row').hidden],
            click: id => node(id).fire('click')
        };
    }
    await check('Later hides the home banner for three calendar months and preserves manual installation', () => {
        const ui = installUI();
        assert.deepEqual(ui.visible(), [false,false]);
        ui.show();
        assert.deepEqual(ui.visible(), [true,true]);
        ui.click('pwa-dismiss-btn');
        const due = new Date(2028, 1, 29, 10, 15).getTime();
        assert.equal(Number(ui.saved()), due);
        assert.equal(ui.c.nextInstallReminder(new Date(2026,10,30,10,15)),new Date(2027,1,28,10,15).getTime());
        ui.show();
        ui.advance(due - 1);
        assert.deepEqual(ui.visible(), [false,true]);
        ui.advance(due);
        assert.deepEqual(ui.visible(), [true,true]);
        const old = installUI('true');
        assert.equal(Number(old.saved()),due);
        const restored = installUI(old.saved());
        restored.advance(due + 1);
        restored.show();
        assert.deepEqual(restored.visible(), [true,true]);
    });
    await check('Never suppresses only home, both install actions share a prompt and stop after installation', async () => {
        const ui = installUI();
        ui.show();
        ui.click('pwa-never-btn');
        assert.equal(ui.saved(),'never');
        ui.advance(ui.now + 365 * 86400000);
        assert.deepEqual(ui.visible(), [false,true]);
        await Promise.all([ui.click('settings-install-btn'),ui.click('settings-install-btn')]);
        assert.equal(ui.prompts(),1);
        assert.deepEqual(ui.visible(), [false,false]);
        ui.show('accepted');
        assert.deepEqual(ui.visible(), [false,true]);
        await ui.click('settings-install-btn');
        ui.show();
        assert.deepEqual(ui.visible(), [false,false]);
        const home = installUI();
        home.show();
        await home.click('pwa-install-btn');
        assert.equal(home.prompts(),1);
        home.show();
        home.win.fire('appinstalled');
        assert.deepEqual(home.visible(), [false,false]);
    });
    await check('Standalone mode and unavailable storage do not expose stale install controls', () => {
        const ui = installUI(null,true);
        ui.media.matches = true;
        ui.show();
        assert.deepEqual(ui.visible(), [false,false]);
        ui.media.matches = false;
        ui.media.fire('change');
        ui.click('pwa-dismiss-btn');
        ui.show();
        assert.deepEqual(ui.visible(), [false,true]);
    });
    await check('PWA installation refreshes all local assets and uses the release version', async () => {
        const handlers = {}, requests = [];
        const data = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
        let activated = false;
        const c = vm.createContext({
            console: { log() {} },
            self: { addEventListener(type, cb) { handlers[type] = cb; }, skipWaiting() { activated = true; } },
            Request: class { constructor(url, options) { this.url = url; this.cache = options?.cache; } },
            caches: { async open(name) {
                assert.equal(name, 'mocap-plus-cache-' + data.dateModified.replaceAll('-', '') + '-v' + data.softwareVersion);
                return { async addAll(list) {
                    assert.equal(activated, false);
                    for (const request of list) {
                        assert.equal(request.cache, 'reload');
                        assert(request.url.startsWith('./'));
                        assert(fs.existsSync(path.join(root, request.url)), request.url);
                        requests.push(request.url);
                    }
                } };
            } }
        });
        vm.runInContext(fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8'), c);
        let done; handlers.install({ waitUntil(p) { done = p; } }); await done;
        assert(activated);
        assert.equal(requests.length, new Set(requests).size);
        for (const file of ['./', './index.html', './manifest.json', './img/3dviewer.png']) assert(requests.includes(file), file);
        for (const [, file] of html.matchAll(/(?:src|href)="((?:css|js|img|icons)\/[^"]+)"/g)) {
            assert(requests.includes('./' + file), file);
        }
    });
    await check('PWA upgrade reloads only this app, once; first installation does not reload', async () => {
        for (const update of [false, true]) {
            const handlers = {}, reloaded = [];
            const c = vm.createContext({ console: { log() {} },
                self: { registration: { scope: 'https://example.invalid/mocap/' }, addEventListener(type, cb) { handlers[type] = cb; }, clients: {
                    claim() {},
                    matchAll: async () => ['https://example.invalid/mocap/#data-analysis', 'https://example.invalid/other/'].map(url => ({
                        url,
                        navigate() {
                            reloaded.push(url);
                            // Navigation cannot resolve until the worker has finished activating.
                            return new Promise(() => {});
                        }
                    }))
                } },
                caches: { keys: async () => update ? ['mocap-plus-cache-20261006-v3.3.1', 'mocap-plus-cache-20261219-v3.4.0'] : ['mocap-plus-cache-20261219-v3.4.0'], delete: async () => {} }
            });
            vm.runInContext(fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8'), c);
            let complete; handlers.activate({ waitUntil(p) { complete = p; } });
            await Promise.race([
                complete,
                new Promise((_, reject) => setImmediate(() => reject(Error('Activation blocked on navigation'))))
            ]);
            assert.equal(reloaded.length, update ? 1 : 0);
            if (update) assert.equal(reloaded[0], 'https://example.invalid/mocap/#data-analysis');
        }
    });
    await check('Page navigation preserves analysis state and rejects non-page fragment IDs', () => {
        const pages = ['home', 'data-analysis', 'mocap-viewer', 'wide-area-analysis'].map(id => ({ id, classList: classList('page') }));
        const saved = { f: { parsed: true } };
        const events = [];
        const c = ctx(['showPage'], {
            pages, fileDataStore: saved,
            document: { getElementById: id => pages.find(p => p.id === id), querySelectorAll: () => [], body: { classList: classList() } },
            mobileTitle: null, mainContentArea: {scrollTop: 0}, pageScrollOffsets: new Map(), renderMath() {}, syncTrajectoryVisibility() {},
            window: { scrollTo() {}, dispatchEvent: event => events.push(event.detail?.pageId) },
            CustomEvent: class { constructor(type, options) { this.detail = options.detail; } }, Event: class {}, setTimeout() {}
        });
        for (const page of ['mocap-viewer', 'wide-area-analysis', 'data-analysis', 'loading']) c.showPage(page);
        assert.equal(c.fileDataStore, saved); assert.equal(c.fileDataStore.f.parsed, true);
        assert(pages.find(p => p.id === 'home').classList.contains('active'));
        assert.equal(events.at(-1), 'home');
        c.showPage('data-analysis');
        c.mainContentArea.scrollTop = 470;
        c.showPage('wide-area-analysis');
        assert.equal(c.mainContentArea.scrollTop, 0);
        c.mainContentArea.scrollTop = 310;
        c.showPage('data-analysis');
        assert.equal(c.mainContentArea.scrollTop, 470);
        c.showPage('data-analysis');
        assert.equal(c.mainContentArea.scrollTop, 0);
        c.showPage('wide-area-analysis');
        assert.equal(c.mainContentArea.scrollTop, 310);
    });
    await check('PDF export supplies a real image and always clears temporary rendering', async () => {
        const overlay = { classList: classList('hidden') };
        let image, exported, saved = false, destroyed = false, removed = false;
        const data = { datasets: [{ label: 'A', data: [1] }, { label: 'B', data: [2] }] };
        const canvas = { style: {}, width: 0, height: 0, toDataURL: () => 'data:image/png;base64,AA==', getContext: () => ({ save() {}, restore() {}, fillRect() {} }) };
        const c = vm.createContext({ console,
            chartInstances: { chart: { config: { type: 'scatter', options: {} }, data, isDatasetVisible: i => i === 1 } }, downloadOverlay: overlay,
            document: { getElementById(id) { return { value: id === 'export-width' ? '800' : '600' }; }, createElement() { return canvas; }, body: { appendChild() {}, removeChild() { removed = true; } } },
            Chart: class { constructor(canvas, config) { exported = config.data; } destroy() { destroyed = true; } },
            window: { jspdf: { jsPDF: class { addImage(data) { image = data; } save() { saved = true; } } } },
            setTimeout(callback) { callback(); }, alert(message) { throw new Error(message); }
        });
        const start = analysis.indexOf('            async function handleDownload(');
        const end = analysis.indexOf('\n            }', start);
        vm.runInContext(fn(analysis, 'chartDataForDisplay'), c);
        vm.runInContext(analysis.slice(start, end + 14), c);
        await c.handleDownload('chart', 'pdf');
        assert.deepEqual(exported.datasets.map(d => d.hidden), [true, false]);
        assert.equal(exported.datasets[0].data, data.datasets[0].data);
        assert.equal(data.datasets[0].hidden, undefined);
        assert.equal(image, 'data:image/png;base64,AA=='); assert(saved && destroyed && removed);
        assert(overlay.classList.contains('hidden'));
    });
    console.log(checks + ' stability checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
