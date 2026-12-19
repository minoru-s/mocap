// Run with node --expose-gc tests/discard.cjs to include the buffer lifetime check.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Worker } = require('node:worker_threads');
const root = path.resolve(__dirname, '..');
const tools = new Map(), nodes = new Map(), alerts = [], charts = new Set();
const sample = path.join(root, 'testData/Take 2025-06-06 Normal Pad.csv');
const file = { path: sample, name: path.basename(sample), size: fs.statSync(sample).size };
const inputs = {
    'data-analysis': 'csv-files',
    'standard-velocity': 'csv-file-input-std',
    'distance-measurement': 'csv-files-distance',
    'data-trimming': 'csv-file-trimming',
    'wide-area-analysis': 'csv-files-wide'
};

// Supply only the DOM methods used by these handlers. The CSV parser, worker
// and tool registration all run through their regular production entry points.
function element(id) {
    const classes = new Set(), handlers = {};
    const node = {
        id, dataset: {}, children: [], value: '', files: [],
        attributes: {},
        setAttribute(name, value) { this.attributes[name] = String(value); },
        classList: {
            add(name) { classes.add(name); }, remove(name) { classes.delete(name); },
            contains(name) { return classes.has(name); }, toggle(name, on) { on ? classes.add(name) : classes.delete(name); }
        },
        set innerHTML(text) { this.html = text; this.replaceChildren(); },
        appendChild(child) { this.children.push(child); },
        replaceChildren() { this.children.length = 0; },
        addEventListener(name, handler) { handlers[name] = handler; },
        fire(name) { return handlers[name]({ target: this }); },
        querySelector() { return element(); }, scrollIntoView() {}, remove() {}
    };
    return node;
}
function get(id) {
    if (!nodes.has(id)) nodes.set(id, element(id));
    return nodes.get(id);
}
get('trimming-rigidbody-select').value = 'all';
const brand = { cloneNode(deep) { assert.equal(deep, true); return element('brand-copy'); } };
get('mobile-nav-links').before = node => { assert.equal(node.id, 'brand-copy'); };
const document = {
    ...element('document'), body: element('body'),
    getElementById: get, createElement: () => element(),
    querySelector: selector => selector === '.glass-sidebar .sidebar-brand' ? brand : { value: 'mm' },
    querySelectorAll: () => [],
    currentScript: { src: 'https://example.invalid/js/csv-loader.js' }
};
const context = vm.createContext({
    URL, document, console, navigator: {}, localStorage: { getItem() {} }, setTimeout, clearTimeout,
    addEventListener() {}, dispatchEvent() {}, CustomEvent: class {}, scrollTo() {},
    matchMedia: () => ({ addEventListener() {} }), location: { hash: '#home' },
    alert: message => alerts.push(message),
    Chart: class {
        constructor(canvas, config) { this.config = config; charts.add(this); }
        destroy() { charts.delete(this); }
    },
    Worker: class {
        constructor() {
            this.worker = new Worker(path.join(__dirname, 'worker-adapter.cjs'));
            this.worker.on('message', data => this.onmessage({ data }));
            this.worker.on('error', error => this.onerror(error));
        }
        postMessage(data) { this.worker.postMessage(data); }
        terminate() { this.worker.terminate(); }
    },
    MocapSettings: {
        get: () => ({ startupPage: 'home' }),
        registerTool(id, api) { tools.set(id, api); },
        refresh() { for (const tool of tools.values()) tool.latest = tool.status(); }
    }
});
context.window = context;
for (const name of ['csv-loader', 'analysis']) {
    vm.runInContext(fs.readFileSync(path.join(root, 'js', name + '.js'), 'utf8'), context);
}
document.fire('DOMContentLoaded');
async function load(id, files = [file]) {
    const node = get(inputs[id]), tool = tools.get(id);
    node.files = files;
    node.value = files[0].name;
    node.fire('change');
    assert.equal(tool.latest, 'busy', id);
    assert.equal(tool.clear(), false, id);
    const deadline = Date.now() + 10000;
    while (tool.latest === 'busy' && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.equal(tool.latest, 'ready', id + ': ' + alerts.join(', '));
}

(async () => {
    for (const id of Object.keys(inputs)) {
        assert.equal(tools.get(id).status(), 'empty');
        await load(id);
    }
    assert.equal(alerts.length, 0);
    const csvRow = get('file-list').children[0];
    assert.equal(csvRow.attributes.role, 'group');
    assert(csvRow.html.includes('id="' + csvRow.attributes['aria-labelledby'] + '"'));
    assert.equal(charts.size, 3);
    assert.equal(get('pair-list-container').children.length, 1);
    const target = tools.get('data-trimming');
    target.clear();
    assert.equal(charts.size, 0);
    assert.equal(get('trim-end-time').value, '');
    assert.equal(target.latest, 'empty');
    for (const tool of tools.values()) if (tool !== target) assert.equal(tool.latest, 'ready');
    console.log('PASS isolated discard releases trimming charts and preserves four other tools');

    for (const [id, input] of Object.entries(inputs)) {
        assert(tools.get(id).clear());
        assert.equal(tools.get(id).latest, 'empty');
        assert.equal(get(input).value, '');
    }
    assert.equal(get('pair-list-container').children.length, 0);
    assert.equal(get('rigidbody-radio-container-std').children.length, 0);
    assert.equal(get('rigidbody-list').children.length, 0);
    assert.equal(get('rigidbody-list-container-wide').html, '');
    for (const id of Object.keys(inputs)) await load(id);
    assert.equal(alerts.length, 0);
    assert.equal(get('pair-list-container').children.length, 1);
    assert.equal(charts.size, 3);
    console.log('PASS all five tools accept the same CSV after clearing');

    const wide = tools.get('wide-area-analysis');
    get('clear-files-btn-wide').fire('click');
    assert.equal(wide.latest, 'empty');
    await load('wide-area-analysis', [{ ...file, size: 16, name: 'bad.csv' }, file]);
    assert.equal(alerts.length, 1);
    assert(alerts[0].includes('bad.csv'));
    assert(get('file-list-area-wide').html.includes(file.name));
    assert(wide.clear());
    console.log('PASS a failed read never unlocks discard before later files finish');

    if (global.gc) {
        let storage;
        const original = context.MocapCsv.parse;
        context.MocapCsv.parse = (file, options) => original(file, {
            ...options,
            complete(result) { storage = new WeakRef(result.data.storage); options.complete(result); }
        });
        await load('data-trimming');
        assert(storage.deref());
        target.clear();
        for (let i = 0; i < 12; i++) {
            await new Promise(resolve => setImmediate(resolve));
            global.gc();
            if (!storage.deref()) break;
        }
        assert.equal(storage.deref(), undefined, 'last CSV still reachable after discard');
        console.log('PASS last parsed numeric storage is collectible without a subsequent load');
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
