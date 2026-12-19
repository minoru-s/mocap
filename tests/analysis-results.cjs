// Run with node tests/analysis-results.cjs. Use the actual analysis controls
// and calculation functions, replacing only rendering and CSV I/O.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../js/analysis.js'), 'utf8');
const nodes = new Map(), alerts = [], filesRead = [];
function element() {
    const handlers = {}, classes = new Set();
    return {
        dataset: {}, children: [], value: '',
        attributes: {},
        setAttribute(name, value) { this.attributes[name] = String(value); },
        classList: {
            add: k => classes.add(k), remove: k => classes.delete(k), contains: k => classes.has(k),
            toggle: (k, on) => on ? classes.add(k) : classes.delete(k)
        },
        addEventListener(event, handler) { handlers[event] = handler; },
        fire(event) { handlers[event]({ target: this }); },
        set innerHTML(value) { this.html = value; this.replaceChildren(); },
        appendChild(child) { this.children.push(child); },
        replaceChildren() { this.children.length = 0; },
        scrollIntoView() {}
    };
}
function get(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
}
const ctx = vm.createContext({
    document: { getElementById: get, createElement: element, querySelector: () => ({ value: 'm' }), querySelectorAll: () => [] },
    window: {}, console, alert: message => alerts.push(message), setTimeout: fn => fn(), nextFileId: 0,
    registerDataTool: () => ({ begin: () => () => {} }), bindFileRemoval() {}, escapeHtml: String,
    removeFileButton() { return ''; }, modalChartInstance: null,
    MocapCsv: { parse({ name }) { filesRead.push(name); return Promise.resolve(); } },
    findNamedInput: () => get('reference')
});
ctx.window.addEventListener = () => {};
vm.runInContext(source.slice(source.indexOf('// --- DATA ANALYSIS TOOL'), source.indexOf('// --- STANDARD VELOCITY TOOL')), ctx);
const store = vm.runInContext('fileDataStore', ctx);
const exported = () => vm.runInContext('allInstantaneousVelocities', ctx);
let selected = [], renders = 0;
ctx.syncLegendFields = () => selected.map(bodyName => ({ filename: 'a.csv', bodyName, label: bodyName }));
ctx.renderAllCharts = () => { renders++; };
const body = (name, xs, time = i => i) => ({
    name, data: xs.map((X, i) => ({ time: time(i), pos: { X, Y: 0, Z: 0 } }))
});
store['a.csv'] = { rigidBodies: [
    body('moving', [0, 0, 2, 4]), body('stationary', Array(25).fill(1)),
    body('missing', []), body('bad time', [0, 3], () => 1), body('short', [0, 2])
] };
for (const [id, value] of Object.entries({
    'travel-axis': 'X', 'vertical-axis': 'Y', 'motion-threshold-multiplier': '0.001',
    'filter-lower-bound': '-0.01', 'filter-upper-bound': '0.01', reference: '2'
})) get(id).value = value;
function run(...names) {
    selected = names;
    get('start-analysis-btn').fire('click');
    assert.deepEqual(alerts, []);
}
const result = () => get('average-velocities').children[0].children[0].html;
function toggle(on) {
    const cb = get('filter-velocity-checkbox');
    cb.checked = on;
    cb.fire('change');
}
run('moving');
const original = result();
assert.match(original, /1\.333 m\/s/);
assert.match(original, /33\.33 %/);
assert.match(original, /0\.88889/);
const csv = JSON.stringify(exported());
toggle(true);
const filtered = result();
assert.match(filtered, /2\.000 m\/s/);
assert.match(filtered, /0\.00 %/);
assert.match(filtered, /0\.00000/);
assert.doesNotMatch(filtered, /算出不可/);
run('moving');
assert.equal(result(), filtered);
get('filter-upper-bound').value = '2';
get('recalculate-avg-btn').fire('click');
assert.equal(result().match(/算出不可/g).length, 6);
assert.equal(JSON.stringify(exported()), csv);
toggle(false);
assert.equal(result(), original);
console.log('PASS excluding velocities applies on toggle and rerun, restores all summaries and keeps the raw CSV');

run('short');
assert.match(result(), /標本分散 σ²: 0\.00000/);
assert.match(result(), /不偏分散 u²: 算出不可/);
get('reference').value = '0';
run('moving');
assert.match(result(), /1\.333 m\/s/);
assert.equal(result().match(/算出不可/g).length, 3);
assert(exported().every(row => row['スリップ率 (%)'] === ''));
console.log('PASS zero reference speed and insufficient samples are distinct from measured zeros');

const notice = get('analysis-exclusions');
run('moving', 'stationary', 'missing', 'bad time');
assert.match(notice.children[0].textContent, /4件のうち、3件/);
assert.equal(notice.children.length, 4);
assert.equal(get('results-section').classList.contains('hidden'), false);
const previousRenders = renders;
run('stationary', 'missing');
assert.match(notice.children[0].textContent, /2件のうち、2件/);
assert.equal(get('results-section').classList.contains('hidden'), true);
assert.equal(exported().length, 0);
assert.equal(renders, previousRenders);
run('moving');
assert(notice.hidden);
console.log('PASS exclusions explain omitted bodies and hide stale results when all are skipped');

get('csv-files').files = ['a.csv', 'b.csv', 'a.csv', 'b.csv', 'c.csv'].map(name => ({ name }));
get('csv-files').fire('change');
assert.deepEqual(filesRead, ['b.csv', 'c.csv']);
assert.deepEqual(alerts, ['同名のCSVが追加済みのため、次のファイルは読み込みませんでした。\na.csv\nb.csv']);
console.log('PASS loaded and pending duplicate names are reported together exactly once');
