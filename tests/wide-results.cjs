// Run with node tests/wide-results.cjs. Exercise the wide-area event handlers
// against the sample CSV without needing Chart.js, WebGL or a browser.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Papa = require('../js/vendor/papaparse.js');
const sample = 'Take 2025-06-06 Normal Pad.csv';
const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'js/analysis.js'), 'utf8');
const data = Papa.parse(fs.readFileSync(path.join(root, 'testData', sample), 'utf8')).data;
const nodes = new Map(), alerts = [], timers = [];
let outlined = false, parsed = 0;
const canvas = {
    clearRect() { outlined = false; }, fillRect() {}, beginPath() {}, ellipse() {}, setLineDash() {},
    stroke() { outlined = true; }, strokeRect() { outlined = true; }
};
function get(id) {
    if (!nodes.has(id)) {
        const handlers = new Map(), classes = new Set();
        nodes.set(id, {
            value: '', dataset: {}, clientWidth: 400, clientHeight: 400,
            classList: {
                add: name => classes.add(name), remove: name => classes.delete(name),
                contains: name => classes.has(name), toggle: (name, on) => on ? classes.add(name) : classes.delete(name)
            },
            addEventListener(name, fn) {
                if (!handlers.has(name)) handlers.set(name, []);
                handlers.get(name).push(fn);
            },
            fire(name, target = this) { for (const fn of handlers.get(name) || []) fn({ target }); },
            getContext() { return canvas; }, appendChild() {}, scrollIntoView() {}
        });
    }
    return nodes.get(id);
}
const field = id => get(id + '-wide');
const radio = sel => field(sel.split('"')[1].replace(/-wide$/, ''));
for (const [id, value] of Object.entries({
    'vertical-axis': 'Y', 'sampling-mode': 'seconds', 'sampling-rate': '0.1',
    'heatmap-grid-size': '200', 'area-size': '400', 'area-shape': 'circle',
    'center-type': 'data', 'data-unit': 'mm'
})) field(id).value = value;
const context = vm.createContext({
    document: {
        getElementById: get, createElement: () => get('group'), querySelector: radio,
        querySelectorAll: selector => selector.startsWith('input[') ? [radio(selector)] : []
    },
    MocapCsv: {
        parse(file, handlers) {
            parsed++;
            if (file.bad) handlers.error(new Error('invalid'));
            else handlers.complete({ data });
        },
        detectLengthUnit: () => ({ unit: 'mm', source: 'header' })
    },
    alert: msg => alerts.push(msg), setTimeout: fn => timers.push(fn),
    loadingDiv: get('loading'), loadingText: get('loading-text'),
    registerDataTool: () => ({ begin: () => () => {} }),
    bindFileRemoval() {}, bindLegendFields() {}, disposeTrajectory3D() {}, syncTrajectoryVisibility() {},
    escapeHtml: String, removeFileButton: () => '',
    syncLegendFields: () => [{ filename: sample, bodyName: 'Red_body (2)', label: 'body' }]
});
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
vm.runInContext(section('function pointBounds(', 'function chartDisplayPoints(') +
    section('// --- WIDE AREA ANALYSIS TOOL', '// --- DISTANCE MEASUREMENT TOOL'), context);
context.drawTrajectoryWide = () => {};
const result = () => field('coverage-result').textContent;
const visible = () => !field('results-card').classList.contains('hidden');
const flush = () => { while (timers.length) timers.shift()(); };
const click = id => { field(id).fire('click'); flush(); };
async function load(files) {
    field('csv-files').files = files;
    field('csv-files').fire('change');
    await new Promise(resolve => setImmediate(resolve));
}

(async () => {
    await load([{ name: sample }]);
    click('analyze-btn');
    click('calculate-coverage-btn');
    assert.equal(result(), '23.08');
    assert(outlined);
    click('show-trajectory-btn');
    click('show-heatmap-btn');
    assert(outlined);
    field('vertical-axis').value = 'Z';
    field('vertical-axis').fire('change');
    assert(!visible());
    assert.equal(result(), '--');
    click('calculate-coverage-btn');
    assert.deepEqual(alerts.splice(0), ['先にデータを解析してください。']);
    click('analyze-btn');
    assert(visible());
    assert.equal(field('center-y-label').textContent, '−Y:');
    click('calculate-coverage-btn');
    assert.equal(result(), '16.67');
    console.log('PASS changing the vertical axis cannot mix an old grid with a new center');

    field('area-size').value = '500';
    field('area-size').fire('input');
    assert(visible() && !outlined);
    assert.equal(result(), '--');
    click('calculate-coverage-btn');
    assert.equal(result(), '10.53');
    click('analyze-btn');
    assert.equal(result(), '--');
    click('show-heatmap-btn');
    assert(!outlined);
    field('analyze-btn').fire('click');
    field('invert-z').fire('change');
    flush();
    assert(!visible());
    console.log('PASS area edits, reanalysis and pending changes clear stale coverage and outline');

    await load([{ name: 'B.csv' }, { name: 'B.csv' }, { name: sample }, { name: sample }, { name: 'bad.csv', bad: true }]);
    assert.equal(parsed, 3);
    assert.equal(alerts.length, 1);
    assert(alerts[0].includes('bad.csv'));
    assert(alerts[0].endsWith('同名のCSVが追加済みのため、次のファイルは読み込みませんでした。\nB.csv\n' + sample));
    console.log('PASS duplicate CSV names are listed once together with read errors');
})().catch(error => { console.error(error); process.exitCode = 1; });
