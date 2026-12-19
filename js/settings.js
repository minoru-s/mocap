(() => {
    'use strict';
    const byId = id => document.getElementById(id);
    const storeKey = 'mocap-plus.settings.v1';
    const start = byId('pref-start');
    const selects = Array.from(document.querySelectorAll('#settings select[data-pref]'));
    const remember = byId('pref-remember');
    const width = byId('pref-width'), height = byId('pref-height');
    const storageNote = byId('prefs-save-state');
    const toolNames = new Map([...start.options].slice(1).map(o => [o.value, o.textContent]));
    const tools = new Map();
    const rows = new Map();
    const dialog = byId('pref-confirm');
    const confirmAction = byId('confirm-action');
    const selectedButton = byId('purge-selected');
    const allButton = byId('purge-all');
    const purgeResult = byId('purge-result');
    const resetResult = byId('reset-result');
    let pending = null;
    const defaults = {
        startupPage: 'home', autoplay: true, initialSelectAll: false, playbackRate: 1,
        quality: 'standard', rememberAppearance: false, shortenLegends: true, exportWidth: 800, exportHeight: 450
    };
    const appearanceControls = [...document.querySelectorAll('#tab-content-settings input[type="range"]')];

    function validateAppearance(saved) {
        const values = {};
        for (const slider of appearanceControls) {
            const name = slider.id.slice(4).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
            const value = saved?.[name];
            const steps = (value - Number(slider.min)) / Number(slider.step);
            values[name] = Number.isFinite(value) && value >= Number(slider.min) && value <= Number(slider.max)
                && Math.abs(steps - Math.round(steps)) < 1e-6 ? value : Number(slider.defaultValue);
        }
        return values;
    }

    function validSize(w, h) {
        return [w, h].every(v => Number.isInteger(v) && v > 0 && v <= 8192) && w * h <= 16000000;
    }

    function normalize(input) {
        const clean = { ...defaults };
        for (const select of selects) {
            const key = select.dataset.pref;
            const value = input?.[key];
            if (typeof value === typeof defaults[key] && [...select.options].some(o => o.value === String(value))) {
                clean[key] = value;
            }
        }
        clean.rememberAppearance = input?.rememberAppearance === true;
        clean.appearance = validateAppearance(clean.rememberAppearance ? input.appearance : null);
        if (validSize(input?.exportWidth, input?.exportHeight)) {
            clean.exportWidth = input.exportWidth;
            clean.exportHeight = input.exportHeight;
        }
        return clean;
    }

    function storageUnavailable() {
        storageNote.textContent = '設定を保存できないため、このタブでのみ有効です。';
        storageNote.classList.add('storage-error');
    }

    function load() {
        let saved;
        try { saved = localStorage.getItem(storeKey); }
        catch { storageUnavailable(); }
        try { return normalize(JSON.parse(saved || 'null')); }
        catch { return normalize(null); }
    }
    let settings = load();
    function persist(reset) {
        try {
            if (reset) localStorage.removeItem(storeKey);
            else localStorage.setItem(storeKey, JSON.stringify(settings));
            storageNote.textContent = '変更はこのブラウザに自動保存されます';
            storageNote.classList.remove('storage-error');
        } catch { storageUnavailable(); }
    }

    function syncHints() {
        byId('selection-info').hidden = !settings.autoplay || settings.initialSelectAll;
        byId('quality-info').hidden = settings.quality !== 'light';
    }
    function syncForm() {
        for (const select of selects) select.value = String(settings[select.dataset.pref]);
        remember.checked = settings.rememberAppearance;
        syncHints();
        width.value = settings.exportWidth;
        height.value = settings.exportHeight;
        validateFields();
    }
    function applySize() {
        byId('export-width').value = settings.exportWidth;
        byId('export-height').value = settings.exportHeight;
    }

    function update(changes, reset = false) {
        const previous = settings;
        settings = normalize(reset ? defaults : { ...settings, ...changes });
        persist(reset);
        resetResult.textContent = '';
        if (reset) syncForm();
        else syncHints();
        if (reset || 'exportWidth' in changes) applySize();
        window.dispatchEvent(new CustomEvent('mocap-settingschange', { detail: { settings, previous, reset } }));
    }

    function validateFields() {
        const ok = validSize(width.valueAsNumber, height.valueAsNumber);
        const error = byId('size-error');
        error.hidden = ok;
        error.textContent = ok ? '' : '幅と高さは1〜8192の整数で、合計1,600万画素以内にしてください。変更は未保存です。';
        for (const input of [width, height]) input.setAttribute('aria-invalid', String(!ok));
        return ok;
    }

    for (const select of selects) {
        select.addEventListener('change', () => {
            const key = select.dataset.pref;
            const value = select.value;
            const type = typeof defaults[key];
            update({ [key]: type === 'boolean' ? value === 'true' : type === 'number' ? Number(value) : value });
        });
    }
    remember.addEventListener('change', () => update({ rememberAppearance: remember.checked }));
    for (const input of [width, height]) {
        input.addEventListener('input', validateFields);
        input.addEventListener('change', () => {
            if (validateFields()) update({ exportWidth: width.valueAsNumber, exportHeight: height.valueAsNumber });
        });
        input.addEventListener('keydown', event => {
            if (event.key === 'Enter') input.blur();
            if (event.key === 'Escape') syncForm();
        });
    }
    syncForm();
    applySize();

    const statusLabels = { empty: 'データなし', busy: '処理中', ready: 'データあり' };
    for (const [id, name] of toolNames) {
        const label = document.createElement('label');
        label.className = 'pref-row purge-row';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.value = id;
        input.disabled = true;
        const state = document.createElement('span');
        state.className = 'data-state';
        const text = document.createElement('span');
        text.textContent = name;
        label.append(input, text, state);
        byId('purge-tools').append(label);
        rows.set(id, { label, input, state });
        input.addEventListener('change', () => {
            purgeResult.textContent = '';
            refresh();
        });
    }

    function refresh() {
        let hasBusy = false, count = 0, selected = 0;
        for (const [id, row] of rows) {
            const status = tools.get(id)?.status() || 'empty';
            row.label.dataset.state = status;
            row.state.textContent = statusLabels[status];
            row.input.disabled = status !== 'ready';
            if (row.input.disabled) row.input.checked = false;
            if (status === 'busy') hasBusy = true;
            if (status === 'ready') count++;
            if (row.input.checked) selected++;
        }
        selectedButton.disabled = selected === 0;
        selectedButton.textContent = selected ? '選択したデータを破棄（' + selected + '）' : '選択したデータを破棄';
        allButton.disabled = !count || hasBusy;
        byId('purge-busy').hidden = !hasBusy;
    }

    function requestConfirmation(kind) {
        if (dialog.open) return;
        refresh();
        const reset = kind === 'reset';
        const all = kind === 'all';
        const ids = reset ? [] : [...rows].filter(([, row]) => !row.input.disabled && (all || row.input.checked)).map(([id]) => id);
        if (!reset && (!ids.length || (all && allButton.disabled))) return;
        pending = { kind, ids };
        byId('confirm-question').textContent = reset ? '設定を初期値に戻しますか？'
            : all ? 'すべてのデータを破棄しますか？' : '選択したデータを破棄しますか？';
        byId('confirm-note').textContent = reset ? 'この画面の設定とビューアの表示設定をリセットします。読み込んだデータと解析結果は残ります。'
            : '次のツールで読み込んだデータと解析結果が消えます。元のCSVファイルと設定は残ります。';
        byId('confirm-targets').replaceChildren(...ids.map(id => {
            const item = document.createElement('li');
            item.textContent = toolNames.get(id);
            return item;
        }));
        confirmAction.textContent = reset ? '初期値に戻す' : '破棄する';
        dialog.showModal();
        byId('confirm-cancel').focus();
    }
    function confirm() {
        if (!pending) return;
        const { kind, ids } = pending;
        pending = null;
        dialog.close();
        if (kind === 'reset') {
            update({}, true);
            resetResult.textContent = '設定を初期値に戻しました。';
            return;
        }
        // Recheck the snapshot. Never include a tool that wasn't in the confirmation.
        if (ids.some(id => tools.get(id)?.status() !== 'ready')) {
            refresh();
            purgeResult.textContent = 'データの状態が変わりました。対象を選び直してください。';
            return;
        }
        const failed = [];
        for (const id of ids) {
            try {
                if (tools.get(id).clear() === false) failed.push(toolNames.get(id));
            } catch (error) {
                console.error(error);
                failed.push(toolNames.get(id));
            }
        }
        refresh();
        const target = kind === 'all' ? 'すべてのツール'
            : ids.length === 1 ? toolNames.get(ids[0]) : '選択した' + ids.length + 'つのツール';
        purgeResult.textContent = failed.length ? failed.join('、') + 'のデータを破棄できませんでした。'
            : target + 'のデータを破棄しました。';
    }
    selectedButton.addEventListener('click', () => requestConfirmation('selected'));
    allButton.addEventListener('click', () => requestConfirmation('all'));
    byId('reset-preferences').addEventListener('click', () => requestConfirmation('reset'));
    byId('confirm-cancel').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => { pending = null; });
    confirmAction.addEventListener('click', confirm);
    window.addEventListener('mocap-pagechange', ({ detail }) => {
        if (detail.pageId === 'settings') {
            refresh();
        } else {
            if (dialog.open) dialog.close();
            for (const row of rows.values()) row.input.checked = false;
            resetResult.textContent = '';
            purgeResult.textContent = '';
            syncForm();
        }
    });
    window.MocapSettings = {
        get: () => settings,
        saveAppearance(values) {
            if (!settings.rememberAppearance) return;
            settings = { ...settings, appearance: validateAppearance(values) };
            persist(false);
        },
        registerTool(id, tool) {
            if (!rows.has(id)) return;
            tools.set(id, tool);
            refresh();
        },
        refresh
    };
    refresh();
})();
