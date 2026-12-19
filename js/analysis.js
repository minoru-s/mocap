        document.addEventListener('DOMContentLoaded', () => {
            // --- Global Variables ---
            let modalChartInstance = null;
            let trajectory3DSession = null;
            let nextFileId = 0;
            const escapeHtml = MocapCsv.escapeHtml;

            function findNamedInput(selector, filename, bodyName) {
                return Array.from(document.querySelectorAll(selector)).find(input => input.dataset.filename === filename && (bodyName === undefined || input.dataset.bodyname === bodyName));
            }

            function syncTrajectoryVisibility() {
                if (!trajectory3DSession) return;
                const page = document.getElementById('wide-area-analysis');
                const view = document.getElementById('trajectory-3d-view-wide');
                if (page.classList.contains('active') && !view.classList.contains('hidden') && !document.hidden) trajectory3DSession.start();
                else trajectory3DSession.stop();
            }

            function disposeTrajectory3D() {
                if (trajectory3DSession) trajectory3DSession.destroy();
                trajectory3DSession = null;
            }
            document.addEventListener('visibilitychange', syncTrajectoryVisibility);

            // Avoid passing one argument per sample to Math.min/Math.max.
            function pointBounds(points, xValue, yValue) {
                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                for (const point of points) {
                    const x = xValue(point), y = yValue(point);
                    if (x < minX) minX = x;
                    if (x > maxX) maxX = x;
                    if (y < minY) minY = y;
                    if (y > maxY) maxY = y;
                }
                return { minX, maxX, minY, maxY };
            }

            function chartDisplayPoints(points, limit = 6000) {
                if (points.length <= limit) return points;
                const result = [points[0]];
                const bucketSize = Math.ceil(points.length / Math.floor((limit - 2) / 4));
                for (let start = 1; start < points.length - 1; start += bucketSize) {
                    const end = Math.min(points.length - 1, start + bucketSize);
                    let minX = start, maxX = start, minY = start, maxY = start;
                    for (let i = start + 1; i < end; i++) {
                        if (points[i].x < points[minX].x) minX = i;
                        if (points[i].x > points[maxX].x) maxX = i;
                        if (points[i].y < points[minY].y) minY = i;
                        if (points[i].y > points[maxY].y) maxY = i;
                    }
                    for (const index of [...new Set([minX, maxX, minY, maxY])].sort((a, b) => a - b)) result.push(points[index]);
                }
                result.push(points[points.length - 1]);
                return result;
            }

            // --- SPA Navigation ---
            const pages = document.querySelectorAll('.page');
            const mobileMenuBtn = document.getElementById('mobile-menu-btn');
            const mobileMenuOverlay = document.getElementById('mobile-menu-overlay');
            const mobileMenuContent = document.getElementById('mobile-menu-content');
            const mobileMenuCloseBtn = document.getElementById('mobile-menu-close-btn');
            const appShell = document.getElementById('app-shell');
            let menuTimer;
            const mobileTitle = document.getElementById('mobile-title');
            const mainContentArea = document.getElementById('main-content-area');
            const pageScrollOffsets = new Map();
            // The page panels share a scrolling element, including on history navigation.
            if (window.history && 'scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
            const mobileNav = document.getElementById('mobile-nav-links');
            mobileNav.before(document.querySelector('.glass-sidebar .sidebar-brand').cloneNode(true));
            document.querySelectorAll('.glass-sidebar .nav-link').forEach(link => {
                mobileNav.append(link.cloneNode(true));
            });
            document.querySelectorAll('.docs-contents a').forEach(link => {
                const icon = document.querySelector(`.glass-sidebar a[href="#${link.dataset.tool}"] svg`)?.cloneNode(true);
                if (!icon) return;
                icon.setAttribute('aria-hidden', 'true');
                link.prepend(icon);
            });

            function openMobileMenu() {
                if (!mobileMenuOverlay) return;
                clearTimeout(menuTimer);
                mobileMenuBtn.setAttribute('aria-expanded', 'true');
                document.body.classList.add('mobile-menu-open');
                appShell.inert = true;
                mobileMenuOverlay.inert = false;
                mobileMenuOverlay.classList.remove('hidden');
                mobileMenuCloseBtn.focus({ preventScroll: true });
                menuTimer = setTimeout(() => {
                    mobileMenuOverlay.classList.remove('opacity-0');
                    if (mobileMenuContent) mobileMenuContent.classList.remove('-translate-x-full');
                }, 10);
            }

            function closeMobileMenu() {
                if (!mobileMenuOverlay || !document.body.classList.contains('mobile-menu-open')) return;
                clearTimeout(menuTimer);
                mobileMenuBtn.setAttribute('aria-expanded', 'false');
                mobileMenuOverlay.inert = true;
                appShell.inert = false;
                mobileMenuBtn.focus({ preventScroll: true });
                document.body.classList.remove('mobile-menu-open');
                mobileMenuOverlay.classList.add('opacity-0');
                if (mobileMenuContent) mobileMenuContent.classList.add('-translate-x-full');
                menuTimer = setTimeout(() => {
                    mobileMenuOverlay.classList.add('hidden');
                }, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220);
            }

            function renderMath() {
                if (window.renderMathInElement) {
                    renderMathInElement(document.getElementById('algorithms'), {
                        delimiters: [
                            { left: '$$', right: '$$', display: true },
                            { left: '$', right: '$', display: false },
                            { left: '\\(', right: '\\)', display: false },
                            { left: '\\[', right: '\\]', display: true }
                        ],
                        throwOnError: false
                    });
                }
            }

            function showPage(pageId, section = null) {
                if (!Array.from(pages).some(page => page.id === pageId)) pageId = 'home';
                const previousPage = Array.from(pages).find(page => page.classList.contains('active'));
                if (previousPage && mainContentArea) {
                    pageScrollOffsets.set(previousPage.id, mainContentArea.scrollTop);
                }
                pages.forEach(page => {
                    page.classList.remove('active');
                });
                const targetPage = document.getElementById(pageId);
                if (targetPage) {
                    targetPage.classList.add('active');
                }

                document.querySelectorAll('.nav-link').forEach(link => {
                    const linkPageId = link.getAttribute('href').substring(1);
                    const isActive = linkPageId === pageId;
                    link.classList.toggle('active', isActive);
                    if (isActive) link.setAttribute('aria-current', 'page');
                    else link.removeAttribute('aria-current');

                    if (isActive) {
                        const titleText = link.querySelector('span')?.textContent || link.textContent.trim();
                        if (mobileTitle) mobileTitle.textContent = titleText;
                    }
                });
                window.scrollTo(0, 0);
                if (pageId === 'algorithms') {
                    renderMath();
                }

                // --- Theater Mode Control ---
                if (pageId === 'mocap-viewer') {
                    document.body.classList.add('theater-mode');
                    // Canvas resize might be needed when element becomes visible
                    setTimeout(() => window.dispatchEvent(new Event('resize')), 50);
                } else {
                    document.body.classList.remove('theater-mode');
                }
                window.dispatchEvent(new CustomEvent('mocap-pagechange', { detail: { pageId } }));
                syncTrajectoryVisibility();
                if (mainContentArea) {
                    // Re-selecting the visible tool is a quick way back to its inputs.
                    mainContentArea.scrollTop = previousPage?.id === pageId ? 0 : pageScrollOffsets.get(pageId) || 0;
                }
                if (section) {
                    section.focus({ preventScroll: true });
                    section.scrollIntoView({ block: 'start' });
                }
            }

            function showLocation(fragment) {
                const entry = /^(guide|spec)-/.test(fragment) && document.getElementById(fragment);
                if (entry && entry.matches('.docs-page .docs-panel > [tabindex="-1"]')) showPage(entry.closest('.page').id, entry);
                else showPage(fragment);
            }

            if (mobileMenuBtn) mobileMenuBtn.addEventListener('click', openMobileMenu);
            if (mobileMenuCloseBtn) mobileMenuCloseBtn.addEventListener('click', closeMobileMenu);
            if (mobileMenuOverlay) {
                mobileMenuOverlay.addEventListener('click', (e) => {
                    if (!mobileMenuContent.contains(e.target)) closeMobileMenu();
                });
                mobileMenuOverlay.addEventListener('keydown', e => {
                    if (e.key === 'Escape') closeMobileMenu();
                });
                window.matchMedia('(min-width: 1024px)').addEventListener('change', closeMobileMenu);
            }

            const allNavLinks = document.querySelectorAll('.nav-link, #home a[href^="#"], .docs-contents a');
            allNavLinks.forEach(link => {
                link.addEventListener('click', (e) => {
                    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                    e.preventDefault();
                    const pageId = link.getAttribute('href').substring(1);
                    if (window.location.hash !== '#' + pageId) history.pushState(null, '', '#' + pageId);
                    showLocation(pageId);
                    closeMobileMenu();
                });
            });

            const initialPage = window.MocapSettings?.get().startupPage || 'home';
            window.addEventListener('popstate', () => {
                closeMobileMenu();
                showLocation(window.location.hash.slice(1) || initialPage);
            });

            showLocation(window.location.hash.slice(1) || initialPage);

            // Several files can be queued for one tool. Keep its data locked
            // until the last read, calculation or export has settled.
            function registerDataTool(pageId, hasData, discard, clearButton) {
                let jobs = 0;
                function changed() {
                    if (clearButton) {
                        clearButton.disabled = jobs > 0;
                        clearButton.classList.toggle('hidden', !hasData());
                        for (const button of document.querySelectorAll('#' + pageId + ' .remove-file')) {
                            button.disabled = jobs > 0;
                        }
                    }
                    window.MocapSettings?.refresh();
                }
                function begin() {
                    if (++jobs === 1) changed();
                    return () => {
                        if (--jobs === 0) changed();
                    };
                }
                function changeWhenIdle(action) {
                    if (jobs) return false;
                    action();
                    changed();
                    return true;
                }
                const clear = () => changeWhenIdle(() => {
                    discard();
                    pageScrollOffsets.delete(pageId);
                });
                clearButton?.addEventListener('click', clear);
                window.MocapSettings?.registerTool(pageId, {
                    status: () => jobs ? 'busy' : hasData() ? 'ready' : 'empty',
                    clear
                });
                return { begin, changeWhenIdle };
            }

            function removeFileButton(filename, disabled = false) {
                const label = `「${escapeHtml(filename)}」を一覧から削除`;
                return `<button type="button" class="remove-file" aria-label="${label}" title="${label}"${disabled ? ' disabled' : ''}>
                    <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor"
                        stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M3 6h18M9 6V4a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 4v2M5.5 6l.9 13a2 2 0 0 0 2 2h7.2a2 2 0 0 0 2-2l.9-13M10 10l.3 7M14 10l-.3 7"/>
                    </svg>
                </button>`;
            }

            function bindFileRemoval(tool, input, fileList, bodyList, removeFile) {
                fileList.addEventListener('click', event => {
                    const button = event.target.closest('.remove-file');
                    if (!button || button.disabled) return;
                    const row = button.parentElement;
                    const index = Array.from(fileList.children).indexOf(row);
                    const filename = row.dataset.filename;
                    const removed = tool.changeWhenIdle(() => {
                        row.remove();
                        for (const group of bodyList.children) {
                            if (group.dataset.filename === filename) {
                                group.remove();
                                break;
                            }
                        }
                        removeFile(filename);
                    });
                    if (removed) {
                        const next = fileList.children[index] || fileList.lastElementChild;
                        (next?.querySelector('.remove-file') || input).focus({ preventScroll: true });
                    }
                });
            }

            // --- DATA ANALYSIS TOOL SCRIPT ---
            const fileDataStore = Object.create(null);
            const pendingFiles = new Set();
            let normalLoadGeneration = 0;
            const chartInstances = {};
            const seriesColors = [
                '#3b82f6', '#ef4444', '#10b981', '#f97316', '#8b5cf6', '#f59e0b', '#14b8a6', '#ec4899',
                '#6929c4', '#1192e8', '#005d5d', '#9f1853', '#fa4d56', '#570408', '#198038', '#002d9c',
                '#ee538b', '#b28600', '#009d9a', '#012749'
            ];
            const seriesColor = index => seriesColors[index % seriesColors.length];
            let lowpassApplied = false;
            let allInstantaneousVelocities = [];
            let lastProcessedData = [];
            let excludedBodies = [];

            const csvFileInput = document.getElementById('csv-files');
            const fileListDiv = document.getElementById('file-list');
            const clearFilesBtn = document.getElementById('clear-files-btn');
            const travelAxisSelect = document.getElementById('travel-axis');
            const verticalAxisSelect = document.getElementById('vertical-axis');
            const rigidbodySelectionSection = document.getElementById('rigidbody-selection-section');
            const rigidbodyListDiv = document.getElementById('rigidbody-list');
            const startAnalysisBtn = document.getElementById('start-analysis-btn');
            const resultsSection = document.getElementById('results-section');
            const exclusionNotice = document.getElementById('analysis-exclusions');
            const loadingDiv = document.getElementById('loading');
            const downloadOverlay = document.getElementById('download-overlay');
            const filterVelocityCheckbox = document.getElementById('filter-velocity-checkbox');
            const filterRangeInputs = document.getElementById('filter-range-inputs');
            const recalculateAvgBtn = document.getElementById('recalculate-avg-btn');
            const redrawChartsBtn = document.getElementById('redraw-charts-btn');
            const loadingText = document.getElementById('loading-text');

            const lowpassFilterTypeSelect = document.getElementById('lowpass-filter-type');
            const lowpassStrengthInput = document.getElementById('lowpass-strength');
            const lowpassStrengthLabel = document.getElementById('lowpass-strength-label');
            const filterDescription = document.getElementById('filter-description');


            // --- Modal Elements ---
            const chartZoomModal = document.getElementById('chart-zoom-modal');
            const modalCloseBtn = document.getElementById('modal-close-btn');
            const modalChartCanvas = document.getElementById('modal-chart-canvas');

            // --- Low Pass Filter Helpers ---
            function applyMovingAverageFilter(dataPoints, windowSize) {
                windowSize = Math.floor(windowSize);
                if (!Number.isFinite(windowSize) || windowSize <= 1 || dataPoints.length < windowSize) return dataPoints;
                const smoothedPoints = [];
                const left = Math.floor((windowSize - 1) / 2), right = windowSize - 1 - left;
                let start = 0, end = 0, sumY = 0, count = 0;
                for (let i = 0; i < dataPoints.length; i++) {
                    const nextStart = Math.max(0, i - left), nextEnd = Math.min(dataPoints.length, i + right + 1);
                    while (end < nextEnd) { if (Number.isFinite(dataPoints[end].y)) { sumY += dataPoints[end].y; count++; } end++; }
                    while (start < nextStart) { if (Number.isFinite(dataPoints[start].y)) { sumY -= dataPoints[start].y; count--; } start++; }
                    smoothedPoints.push({ x: dataPoints[i].x, y: dataPoints[i].y === null ? null : count ? sumY / count : null });
                }
                return smoothedPoints;
            }

            function applyGaussianFilter(dataPoints, sigma) {
                if (!Number.isFinite(sigma) || sigma <= 0 || dataPoints.length < 3) return dataPoints;

                const radius = Math.ceil(sigma * 3);
                const kernel = [];
                let kernelSum = 0;
                for (let i = -radius; i <= radius; i++) {
                    const val = Math.exp(-0.5 * (i / sigma) * (i / sigma));
                    kernel.push(val);
                    kernelSum += val;
                }
                for (let i = 0; i < kernel.length; i++) {
                    kernel[i] /= kernelSum;
                }

                const smoothedPoints = [];
                const halfKernel = Math.floor(kernel.length / 2);

                for (let i = 0; i < dataPoints.length; i++) {
                    let weightedSumY = 0;
                    let weight = 0;
                    for (let j = 0; j < kernel.length; j++) {
                        const dataIndex = i + j - halfKernel;
                        const clampedIndex = Math.max(0, Math.min(dataPoints.length - 1, dataIndex));
                        if (Number.isFinite(dataPoints[clampedIndex].y)) {
                            weightedSumY += dataPoints[clampedIndex].y * kernel[j];
                            weight += kernel[j];
                        }
                    }
                    smoothedPoints.push({ x: dataPoints[i].x, y: dataPoints[i].y === null ? null : weight ? weightedSumY / weight : null });
                }
                return smoothedPoints;
            }

            function rerenderCharts() {
                if (lastProcessedData && lastProcessedData.length > 0) {
                    renderAllCharts(lastProcessedData);
                } else {
                    alert('先に解析を実行してください。');
                }
            }

            const analysisTool = registerDataTool('data-analysis', () => Object.keys(fileDataStore).length > 0, clearAllFiles, clearFilesBtn);

            if (csvFileInput) {
                bindFileRemoval(analysisTool, csvFileInput, fileListDiv, rigidbodyListDiv, removeAnalysisFile);
                csvFileInput.addEventListener('change', (e) => handleFileSelect(e, 'data-analysis'));
                startAnalysisBtn.addEventListener('click', startAnalysis);

                lowpassFilterTypeSelect.addEventListener('change', (e) => {
                    const filterType = e.target.value;
                    if (filterType === 'none') {
                        lowpassStrengthInput.disabled = true;
                        lowpassStrengthLabel.textContent = '強度';
                        filterDescription.textContent = 'フィルタを選択すると、強度を指定できます。';
                    } else if (filterType === 'moving-average') {
                        lowpassStrengthInput.disabled = false;
                        lowpassStrengthInput.value = 10;
                        lowpassStrengthInput.step = 1;
                        lowpassStrengthLabel.textContent = 'サンプル数';
                        filterDescription.textContent = '移動平均のサンプル数（整数）を指定します。値が大きいほど滑らかになります。';
                    } else if (filterType === 'gaussian') {
                        lowpassStrengthInput.disabled = false;
                        lowpassStrengthInput.value = 2.0;
                        lowpassStrengthInput.step = 0.1;
                        lowpassStrengthLabel.textContent = 'σ値';
                        filterDescription.innerHTML = '<b>σ値の目安:</b> 1.0-2.5(弱), 2.5-3.5(標準), 3.5-5.0(強)';
                    }
                });

                bindLegendFields(rigidbodyListDiv, '', () => lastProcessedData, syncDrawnLegends);

                fileListDiv.addEventListener('click', async (event) => {
                    const pasteBtn = event.target.closest('.paste-btn');
                    if (!pasteBtn) return;

                    try {
                        const text = await navigator.clipboard.readText();
                        const targetId = pasteBtn.dataset.targetId;
                        const targetInput = document.getElementById(targetId);
                        if (targetInput && !isNaN(parseFloat(text))) {
                            targetInput.value = parseFloat(text);
                        } else {
                            console.warn("Pasted content is not a valid number.");
                        }
                    } catch (err) {
                        console.error('Failed to read clipboard contents: ', err);
                        alert("クリップボードの読み取りに失敗しました。ブラウザの権限設定を確認してください。");
                    }
                });

                filterVelocityCheckbox.addEventListener('change', () => {
                    filterRangeInputs.classList.toggle('hidden', !filterVelocityCheckbox.checked);
                    recalculateAverages();
                });
                recalculateAvgBtn.addEventListener('click', recalculateAverages);

                if (redrawChartsBtn) redrawChartsBtn.addEventListener('click', rerenderCharts);


                document.querySelectorAll('.style-btn').forEach(btn => btn.addEventListener('click', handleStyleChange));
                document.getElementById('download-velocity-csv').addEventListener('click', downloadVelocityCSV);
                document.querySelectorAll('.chart-label-input').forEach(input => {
                    input.addEventListener('input', updateChartLabel);
                });

                resultsSection.addEventListener('click', (event) => {
                    const button = event.target.closest('button');
                    if (!button) return;

                    if (button.classList.contains('zoom-btn')) {
                        handleZoom(button.dataset.chartId);
                    } else if (button.classList.contains('download-btn')) {
                        const done = analysisTool.begin();
                        handleDownload(button.dataset.chartId, button.dataset.format).finally(done);
                    }
                });
            }

            if (modalCloseBtn) modalCloseBtn.addEventListener('click', closeZoomModal);
            if (chartZoomModal) chartZoomModal.addEventListener('click', (e) => { if (e.target === chartZoomModal) closeZoomModal(); });

            // Chart.js stores legend toggles on the chart, not in the source datasets.
            // Share sample arrays, but keep visibility changes local to each chart.
            function chartDataForDisplay(chart) {
                return {
                    ...chart.data,
                    datasets: chart.data.datasets.map((dataset, i) => ({ ...dataset, hidden: !chart.isDatasetVisible(i) }))
                };
            }

            function handleZoom(chartId) {
                const originalChart = chartInstances[chartId];
                if (!originalChart) return;
                if (modalChartInstance) modalChartInstance.destroy();
                const modalChartOptions = JSON.parse(JSON.stringify(originalChart.config.options));
                modalChartOptions.maintainAspectRatio = false;
                modalChartOptions.plugins.title.font.size = 20;
                modalChartOptions.plugins.legend.labels.font.size = 14;
                modalChartOptions.plugins.legend.labels.generateLabels = plotLegendLabels;
                modalChartOptions.scales.x.title.font.size = 16;
                modalChartOptions.scales.y.title.font.size = 16;
                modalChartOptions.scales.x.ticks.font.size = 14;
                modalChartOptions.scales.y.ticks.font.size = 14;
                chartZoomModal.classList.remove('hidden');
                modalChartInstance = new Chart(modalChartCanvas, { type: originalChart.config.type, data: chartDataForDisplay(originalChart), options: modalChartOptions });
            }

            function closeZoomModal() {
                if (modalChartInstance) { modalChartInstance.destroy(); modalChartInstance = null; }
                chartZoomModal.classList.add('hidden');
            }


            function clearAnalysisResults() {
                resultsSection.classList.add('hidden');
                document.getElementById('average-velocities').replaceChildren();
                lastProcessedData = [];
                excludedBodies = [];
                showExcludedBodies();
                allInstantaneousVelocities = [];
                closeZoomModal();
                for (const key of Object.keys(chartInstances)) {
                    chartInstances[key].destroy();
                    delete chartInstances[key];
                }
            }

            function clearAllFiles() {
                normalLoadGeneration++;
                pendingFiles.clear();
                for (const key in fileDataStore) delete fileDataStore[key];
                fileListDiv.innerHTML = '';
                rigidbodyListDiv.innerHTML = '';
                rigidbodySelectionSection.classList.add('hidden');
                csvFileInput.value = '';
                document.getElementById('analysis-notice').textContent = '';
                syncLegendFields();
                clearAnalysisResults();
            }

            function removeAnalysisFile(filename) {
                delete fileDataStore[filename];
                if (!Object.keys(fileDataStore).length) return clearAllFiles();
                if (lastProcessedData.some(series => series.filename === filename)) {
                    clearAnalysisResults();
                    document.getElementById('analysis-notice').textContent = '残りのCSVで再解析してください。';
                } else if (excludedBodies.some(series => series.filename === filename)) {
                    excludedBodies = excludedBodies.filter(series => series.filename !== filename);
                    showExcludedBodies();
                }
                syncLegendFields();
            }

            function handleFileSelect(event, tool) {
                const files = Array.from(event.target.files);
                if (files.length === 0) return;

                if (tool === 'data-analysis') {
                    const generation = normalLoadGeneration;
                    const duplicates = new Set();

                    files.forEach(file => {
                        if (fileDataStore[file.name] || pendingFiles.has(file.name)) {
                            duplicates.add(file.name);
                            return;
                        }
                        pendingFiles.add(file.name);

                        const fileId = `file-${++nextFileId}`;
                        const fileElement = document.createElement('div');
                        fileElement.className = 'analysis-file';
                        fileElement.setAttribute('role', 'group');
                        fileElement.setAttribute('aria-labelledby', 'name-' + fileId);
                        fileElement.dataset.filename = file.name;
                        fileElement.innerHTML = `
                            <p id="name-${fileId}">${escapeHtml(file.name)}</p>
                            <div class="reference-speed">
                                <label for="speed-${fileId}">基準速度</label>
                                <div class="speed-field">
                                    <input type="number" id="speed-${fileId}" data-filename="${escapeHtml(file.name)}" aria-describedby="name-${fileId}" class="reference-speed-input" min="0" step="any" inputmode="decimal" value="1.0">
                                    <label class="speed-unit" for="speed-${fileId}">m/s</label>
                                    <button type="button" class="paste-btn" data-target-id="speed-${fileId}" aria-describedby="name-${fileId}" title="基準速度を貼り付け" aria-label="基準速度を貼り付け">
                                        <svg aria-hidden="true" fill="none" viewBox="0 0 24 24" stroke-width="1.6" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 002.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 00-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 00.75-.75 2.25 2.25 0 00-.1-.664m-5.8 0A2.251 2.251 0 0113.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25z" /></svg>
                                    </button>
                                </div>
                            </div>
                            ${removeFileButton(file.name, true)}
                        `;
                        fileListDiv.appendChild(fileElement);
                        const done = analysisTool.begin();
                        MocapCsv.parse(file, {
                            complete: (results) => {
                                if (generation !== normalLoadGeneration) return;
                                try {
                                    const rigidBodies = extractRigidBodies(results.data);
                                    fileDataStore[file.name] = { rigidBodies };
                                    displayRigidBodySelector(file.name, rigidBodies);
                                    rigidbodySelectionSection.classList.remove('hidden');
                                    syncLegendFields();
                                } catch (error) {
                                    fileElement.remove();
                                    alert(`ファイル "${file.name}" の解析中にエラーが発生しました: ${error.message}`);
                                } finally {
                                    pendingFiles.delete(file.name);
                                }
                            },
                            error: (error) => {
                                if (generation !== normalLoadGeneration) return;
                                pendingFiles.delete(file.name);
                                fileElement.remove();
                                alert(`ファイル "${file.name}" の読み込みに失敗しました: ${error.message}`);
                            }
                        }).finally(done);
                    });
                    if (duplicates.size) {
                        alert('同名のCSVが追加済みのため、次のファイルは読み込みませんでした。\n' + [...duplicates].join('\n'));
                    }
                }
                event.target.value = '';
            }

            function extractRigidBodies(data) {
                let typeRowIndex = -1, nameRowIndex = -1, propertyRowIndex = -1, dataStartIndex = -1;
                for (let i = 0; i < 15 && i < data.length; i++) {
                    if (data[i][1] === 'Type') typeRowIndex = i;
                    if (data[i][1] === 'Name') nameRowIndex = i;
                    if (data[i][2] === 'Rotation' || data[i][2] === 'Position') propertyRowIndex = i;
                    if (data[i][0] === 'Frame' && data[i][1] === 'Time (Seconds)') dataStartIndex = i + 1;
                }
                if (typeRowIndex === -1 || nameRowIndex === -1 || propertyRowIndex === -1 || dataStartIndex === -1) throw new Error("CSVのヘッダー形式が不正です。");

                const [typeRow, nameRow, propertyRow] = [data[typeRowIndex], data[nameRowIndex], data[propertyRowIndex]];
                const rigidBodies = Object.create(null);
                const nameCounts = Object.create(null);

                for (let i = 2; i < typeRow.length; i++) {
                    if (typeRow[i] === 'Rigid Body' && propertyRow[i] === 'Position') {
                        const rawName = nameRow[i];
                        const count = nameCounts[rawName] = (nameCounts[rawName] || 0) + 1;
                        let name = count === 1 ? rawName : `${rawName} (${count})`;
                        while (Object.hasOwn(rigidBodies, name)) name += " (2)";
                        if (!rigidBodies[name]) rigidBodies[name] = { name: name, posIndices: {} };
                        rigidBodies[name].posIndices = { X: i, Y: i + 1, Z: i + 2 };
                        i += 2;
                    }
                }

                const actualData = data.slice(dataStartIndex).filter(row => row.length > 1 && row[1] !== '');
                Object.values(rigidBodies).forEach(body => {
                    body.data = MocapCsv.positionSeries(actualData, body.posIndices, 1);
                });
                return Object.values(rigidBodies);
            }

            function displayRigidBodySelector(filename, rigidBodies) {
                const fileGroupContainer = document.createElement('div');
                fileGroupContainer.dataset.filename = filename;
                fileGroupContainer.className = 'body-file';
                let listHTML = `<h3>${escapeHtml(filename)}</h3><div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-y-2 gap-x-4">`;
                if (rigidBodies.length === 0) {
                    listHTML += `<p class="text-slate-500 col-span-full text-sm">剛体データが見つかりませんでした。</p>`;
                } else {
                    rigidBodies.forEach(body => {
                        const defaultLabel = `${filename} - ${body.name}`;
                        listHTML += `
                        <div class="rigidbody-item-container">
                            <label class="choice">
                                <input type="checkbox" class="rigidbody-checkbox" data-filename="${escapeHtml(filename)}" data-bodyname="${escapeHtml(body.name)}">
                                <span class="text-slate-800 text-sm">${escapeHtml(body.name)}</span>
                            </label>
                            <div class="legend-input-container hidden pl-7 mt-1">
                                <label class="text-xs text-slate-500">凡例名
                                    <input type="text" class="legend-label-input mt-1 block w-full rounded-md shadow-sm p-1.5 text-sm border-slate-300 focus:ring-1 focus:ring-blue-500 focus:border-blue-500" data-filename="${escapeHtml(filename)}" data-bodyname="${escapeHtml(body.name)}" value="${escapeHtml(defaultLabel)}" title="空欄で確定すると自動の凡例名に戻ります">
                                </label>
                            </div>
                        </div>`;
                    });
                }
                listHTML += `</div>`;
                fileGroupContainer.innerHTML = listHTML;
                rigidbodyListDiv.appendChild(fileGroupContainer);
            }

            // Compare complete components so dates and Motive timestamps stay intact.
            function shortFileNames(filenames) {
                const stems = filenames.map(file => file.replace(/\.csv$/i, '').trim() || file);
                const token = /\d{4}[-_.]\d{1,2}[-_.]\d{1,2}|\d{1,2}[:._-]\d{2}[:._-]\d{2}(?:[.,]\d+)?(?:[\s_-]*(?:AM|PM|午前|午後))?|[^\s_-]+/gi;
                const parts = stems.map(stem => [...stem.matchAll(token)]);
                let start = 0, tail = 0;
                // Leave at least one complete component in every name.
                while (parts.every(list => list.length > start + 1 && list[start][0] === parts[0][start][0])) start++;
                // Trim shared trailing fields, but keep phrases such as "Normal Pad".
                while (parts.every((list, i) => {
                    if (list.length <= start + tail + 1) return false;
                    const part = list[list.length - tail - 1];
                    if (part[0] !== parts[0][parts[0].length - tail - 1][0]) return false;
                    return /[_-]/.test(stems[i][part.index - 1]) || /^\d/.test(part[0]);
                })) tail++;
                return new Map(filenames.map((file, i) => {
                    const list = parts[i], last = list[list.length - tail - 1];
                    const name = stems[i].slice(start ? list[start].index : 0, tail ? last.index + last[0].length : undefined);
                    return [file, name];
                }));
            }

            function legendNames(series, shorten = window.MocapSettings?.get().shortenLegends ?? true) {
                if (!series.length) return [];
                const files = [...new Set(series.map(s => s.filename))];
                const sameBody = series.every(s => s.bodyName === series[0].bodyName);
                const shortFiles = shorten && files.length > 1 ? shortFileNames(files) : null;
                const fullName = s => `${s.filename} - ${s.bodyName}`;
                const key = text => text.trim().normalize();
                const used = new Set(series.filter(s => s.customLabel).map(s => key(s.customLabel)));
                return series.map(s => {
                    if (s.customLabel) return s.customLabel;
                    let name = fullName(s);
                    if (shorten) {
                        if (!shortFiles) name = s.bodyName;
                        else if (sameBody) name = shortFiles.get(s.filename);
                        else name = `${shortFiles.get(s.filename)} - ${s.bodyName}`;
                    }
                    if (!key(name) || used.has(key(name))) name = fullName(s);
                    for (let n = 2; used.has(key(name)); n++) name = `${fullName(s)} (${n})`;
                    used.add(key(name));
                    return name;
                });
            }

            // Each tool has its own selection and last analysis, but both read the same preference.
            function bindLegendFields(list, suffix, getResults, syncChart) {
                const inputClass = 'legend-label-input' + suffix;
                const all = document.getElementById('select-bodies' + suffix);
                function showLegendInput(box) {
                    const item = box.closest('.rigidbody-item-container' + suffix);
                    item.querySelector('.legend-input-container' + suffix).classList.toggle('hidden', !box.checked);
                }
                all.addEventListener('change', () => {
                    for (const box of list.querySelectorAll('.rigidbody-checkbox' + suffix)) {
                        box.checked = all.checked;
                        showLegendInput(box);
                    }
                    // Recompute the suggested labels once, after the whole set has changed.
                    syncLegendFields(suffix);
                });
                list.addEventListener('input', ({ target }) => {
                    // A typed name stays manual even if it matches the current suggestion.
                    if (target.classList.contains(inputClass)) target.dataset.manual = 'true';
                });
                list.addEventListener('change', ({ target }) => {
                    if (!target.classList.contains('rigidbody-checkbox' + suffix)) return;
                    showLegendInput(target);
                    syncLegendFields(suffix);
                });
                list.addEventListener('focusout', ({ target: input }) => {
                    if (!input.classList.contains(inputClass) || !input.dataset.manual) return;
                    // Wait until editing ends so a temporary blank during IME input is not replaced.
                    const customLabel = input.value.trim() ? input.value : '';
                    if (!customLabel) delete input.dataset.manual;
                    syncLegendFields(suffix);
                    const result = getResults().find(d => d.filename === input.dataset.filename && d.bodyName === input.dataset.bodyname);
                    if (result && result.customLabel !== customLabel) {
                        result.customLabel = customLabel;
                        syncChart();
                    }
                });
                list.addEventListener('keydown', event => {
                    if (event.key === 'Enter' && !event.isComposing && event.target.classList.contains(inputClass)) {
                        event.target.blur();
                    }
                });
                window.addEventListener('mocap-settingschange', ({ detail: { settings, previous } }) => {
                    if (settings.shortenLegends === previous.shortenLegends) return;
                    syncLegendFields(suffix);
                    syncChart();
                });
            }

            function syncLegendFields(suffix = '') {
                const boxes = document.querySelectorAll('.rigidbody-checkbox' + suffix);
                const inputs = Array.from(boxes).filter(cb => cb.checked)
                    .map(cb => cb.closest('.rigidbody-item-container' + suffix).querySelector('.legend-label-input' + suffix));
                const all = document.getElementById('select-bodies' + suffix);
                all.disabled = boxes.length === 0;
                all.checked = boxes.length > 0 && inputs.length === boxes.length;
                all.indeterminate = inputs.length > 0 && inputs.length < boxes.length;
                document.getElementById('body-count' + suffix).textContent = inputs.length + ' / ' + boxes.length;
                (suffix ? analyzeBtnWide : startAnalysisBtn).disabled = !inputs.length;
                const series = inputs.map(input => ({
                    filename: input.dataset.filename, bodyName: input.dataset.bodyname,
                    customLabel: input.dataset.manual ? input.value : ''
                }));
                const names = legendNames(series);
                series.forEach((s, i) => {
                    s.label = names[i];
                    if (!s.customLabel) inputs[i].value = names[i];
                });
                return series;
            }

            // The last analysis can differ from the current checkboxes, e.g. a series
            // with no motion was skipped. Relabel it without reprocessing any samples.
            function syncDrawnLegends() {
                const names = legendNames(lastProcessedData);
                if (names.every((name, i) => name === lastProcessedData[i].name)) return;
                const headings = document.querySelectorAll('#average-velocities .series-name');
                names.forEach((name, i) => {
                    lastProcessedData[i].name = name;
                    if (headings[i]) headings[i].textContent = name;
                });
                for (const chart of Object.values(chartInstances)) {
                    chart.data.datasets.forEach((dataset, i) => { dataset.label = names[i]; });
                    chart.update('none');
                }
            }

            function showExcludedBodies() {
                exclusionNotice.replaceChildren();
                exclusionNotice.hidden = !excludedBodies.length;
                if (exclusionNotice.hidden) return;

                const total = excludedBodies.length + lastProcessedData.length;
                const summary = document.createElement('p');
                summary.textContent = `選択した剛体${total}件のうち、${excludedBodies.length}件を除外しました`;
                exclusionNotice.appendChild(summary);
                const groups = new Map();
                for (const { filename, bodyName, reason } of excludedBodies) {
                    if (!groups.has(reason)) groups.set(reason, new Map());
                    const files = groups.get(reason);
                    if (!files.has(filename)) files.set(filename, []);
                    files.get(filename).push(bodyName);
                }
                for (const [reason, files] of groups) {
                    const line = document.createElement('p');
                    line.textContent = reason + '\n' + Array.from(files, ([name, bodies]) =>
                        name + '（' + bodies.join('、') + '）').join('\n');
                    exclusionNotice.appendChild(line);
                }
            }

            function startAnalysis() {
                const travelAxis = travelAxisSelect.value;
                const verticalAxis = verticalAxisSelect.value;
                if (travelAxis === verticalAxis) {
                    alert('進行方向と鉛直方向は異なる軸を選択してください。');
                    return;
                }

                const motionDetectionSettings = {
                    multiplier: parseFloat(document.getElementById('motion-threshold-multiplier').value)
                };
                if (!Number.isFinite(motionDetectionSettings.multiplier) || motionDetectionSettings.multiplier < 0) {
                    alert('静止範囲の倍率は0以上の数値で入力してください。');
                    return;
                }

                const selectedBodies = syncLegendFields();
                if (selectedBodies.length === 0) {
                    alert('解析する剛体を少なくとも1つ選択してください。');
                    return;
                }
                loadingText.textContent = '解析中...';
                loadingDiv.classList.remove('hidden');
                clearAnalysisResults();
                document.getElementById('analysis-notice').textContent = '';
                const done = analysisTool.begin();
                setTimeout(() => {
                    try {
                        lastProcessedData = processAllBodies(selectedBodies, travelAxis, verticalAxis, motionDetectionSettings, excludedBodies);
                        showExcludedBodies();
                        if (lastProcessedData.length && excludedBodies.length) {
                            const names = legendNames(lastProcessedData);
                            lastProcessedData.forEach((s, i) => { s.name = names[i]; });
                        }
                        if (lastProcessedData.length) {
                            recalculateAverages();
                            initializeChartLabels(travelAxis, verticalAxis);
                            renderAllCharts(lastProcessedData);
                            resultsSection.classList.remove('hidden');
                        }
                        const target = excludedBodies.length ? exclusionNotice : resultsSection;
                        setTimeout(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
                    } catch (error) {
                        clearAnalysisResults();
                        console.error("解析エラー:", error);
                        alert(`解析中にエラーが発生しました: ${error.message}`);
                    } finally {
                        loadingDiv.classList.add('hidden');
                        done();
                    }
                }, 50);
            }

            function summarizeMotion(data, referenceSpeed, bounds) {
                // Distances are time-weighted. Variances describe the instantaneous
                // samples in the same intervals, accumulated without extra arrays.
                let distance = 0, duration = 0;
                let n = 0, meanV = 0, squaresV = 0;
                let m = 0, meanS = 0, squaresS = 0;
                for (let i = 1; i < data.length; i++) {
                    const { instVelocity: v, slipRate: s } = data[i];
                    if (!Number.isFinite(v) || (bounds && v >= bounds.lower && v <= bounds.upper)) continue;
                    distance += data[i].distance - data[i - 1].distance;
                    duration += data[i].time - data[i - 1].time;
                    const deltaV = v - meanV;
                    meanV += deltaV / ++n;
                    squaresV += deltaV * (v - meanV);
                    if (Number.isFinite(s)) {
                        const deltaS = s - meanS;
                        meanS += deltaS / ++m;
                        squaresS += deltaS * (s - meanS);
                    }
                }

                const avgVelocity = duration > 0 ? distance / duration : null;
                let avgSlipRate = null;
                if (Number.isFinite(avgVelocity) && avgVelocity >= 0 && referenceSpeed > 0) {
                    avgSlipRate = (1 - Math.min(avgVelocity, referenceSpeed) / Math.max(avgVelocity, referenceSpeed)) * 100;
                }
                return {
                    avgVelocity, avgSlipRate,
                    velocitySampleVariance: n ? squaresV / n : null,
                    velocityUnbiasedVariance: n > 1 ? squaresV / (n - 1) : null,
                    slipRateSampleVariance: m ? squaresS / m : null,
                    slipRateUnbiasedVariance: m > 1 ? squaresS / (m - 1) : null
                };
            }

            function recalculateAverages() {
                let bounds = null;
                if (filterVelocityCheckbox.checked) {
                    const lower = parseFloat(document.getElementById('filter-lower-bound').value);
                    const upper = parseFloat(document.getElementById('filter-upper-bound').value);
                    if (!Number.isFinite(lower) || !Number.isFinite(upper) || lower > upper) {
                        document.getElementById('average-velocities').textContent =
                            '除外範囲の下限と上限を、下限が上限以下になるように入力して再計算してください。';
                        return;
                    }
                    bounds = { lower, upper };
                }
                displayResults(lastProcessedData.map(series => ({
                    ...series, ...summarizeMotion(series.data, series.referenceSpeed, bounds)
                })));
            }

            function processAllBodies(selectedBodies, travelAxis, verticalAxis, motionDetectionSettings, excluded = []) {
                allInstantaneousVelocities = [];
                return selectedBodies.map(selection => {
                    const { filename, bodyName, label } = selection;
                    function skip(reason) {
                        excluded.push({ filename, bodyName, reason });
                        return null;
                    }
                    const body = fileDataStore[filename].rigidBodies.find(b => b.name === bodyName);
                    const referenceSpeedInput = findNamedInput('.reference-speed-input', filename);
                    if (!referenceSpeedInput) throw new Error(`基準速度の入力が見つかりません: ${filename}`);
                    const referenceSpeed = parseFloat(referenceSpeedInput.value);

                    if (!body || !Number.isFinite(referenceSpeed) || referenceSpeed < 0) throw new Error(`データまたは基準速度が不正です: ${filename} - ${bodyName}`);
                    if (body.data.setFactor) body.data.setFactor(document.querySelector('input[name="data-unit"]:checked').value === 'mm' ? 1000 : 1);

                    if (body.data.length < 2) return skip('有効な座標が2フレーム未満です。');
                    const motionRange = findMotionRange(body.data, travelAxis, motionDetectionSettings);
                    if (!motionRange) return skip('進行方向の動作区間を検出できませんでした。');

                    const workingData = body.data.slice(motionRange.start, motionRange.end);
                    if (workingData.length < 2) return skip('動作区間が2フレーム未満です。');

                    const startTime = workingData[0].time;
                    const initialPos = workingData[0].pos;
                    const horizontalAxes = ['X', 'Y', 'Z'].filter(ax => ax !== verticalAxis);

                    workingData.forEach((d, i) => {
                        d.time = d.time - startTime;
                        const d_h1 = d.pos[horizontalAxes[0]] - initialPos[horizontalAxes[0]];
                        const d_h2 = d.pos[horizontalAxes[1]] - initialPos[horizontalAxes[1]];
                        d.distance = Math.sqrt(d_h1 ** 2 + d_h2 ** 2);
                        d.verticalDisp = d.pos[verticalAxis] - initialPos[verticalAxis];

                        const chartXAxisName = travelAxis;
                        const chartYAxisName = horizontalAxes.find(ax => ax !== travelAxis);
                        d.trajectory_x = d.pos[chartXAxisName] - initialPos[chartXAxisName];
                        d.trajectory_y = d.pos[chartYAxisName] - initialPos[chartYAxisName];

                        if (i === 0) { d.instVelocity = null; } else {
                            const dt = d.time - workingData[i - 1].time;
                            const dd = d.distance - workingData[i - 1].distance;
                            d.instVelocity = dt > 0 ? dd / dt : null;
                        }
                        const u = referenceSpeed, v = d.instVelocity;
                        if (Number.isFinite(v) && u > 0 && v >= 0) d.slipRate = (u > v) ? (1 - (v / u)) * 100 : (1 - (u / v)) * 100;
                        else d.slipRate = null;
                    });

                    if (!workingData.some(d => Number.isFinite(d.instVelocity))) {
                        return skip('速度を計算できる時間間隔がありません。');
                    }

                    workingData.forEach(d => {
                        allInstantaneousVelocities.push({
                            "ファイル名": filename, "剛体名": bodyName, "凡例名": label, "時間 (s)": Number(d.time.toFixed(6)),
                            "距離 (m)": Number(d.distance.toFixed(4)), "微小速度 (m/s)": d.instVelocity === null ? '' : Number(d.instVelocity.toFixed(4)),
                            "スリップ率 (%)": d.slipRate === null ? '' : Number(d.slipRate.toFixed(2)), "鉛直変位 (m)": Number(d.verticalDisp.toFixed(4)),
                        });
                    });
                    return { filename, bodyName, customLabel: selection.customLabel, name: label, data: workingData, referenceSpeed };
                }).filter(d => d !== null);
            }

            function findMotionRange(data, travelAxis, settings) {
                const length = data.length;
                const at = i => data.coordinate ? data.coordinate(i, travelAxis) : data[i].pos[travelAxis];
                if (length < 20) return { start: 0, end: length };

                let overallMax = -Infinity, overallMin = Infinity;
                for (let i = 0; i < length; i++) {
                    const value = at(i);
                    if (value > overallMax) overallMax = value;
                    if (value < overallMin) overallMin = value;
                }
                const overallRange = overallMax - overallMin;
                if (overallRange === 0) return null;

                const margin = overallRange * settings.multiplier;

                const initialValue = at(0);
                const startLowerBound = initialValue - margin;
                const startUpperBound = initialValue + margin;
                let startIndex = 0;
                for (let i = 1; i < length; i++) {
                    if (at(i) < startLowerBound || at(i) > startUpperBound) {
                        startIndex = i;
                        break;
                    }
                }
                if (startIndex === 0) { console.warn("動作開始が検出できませんでした。"); return null; }

                const finalValue = at(length - 1);
                const endLowerBound = finalValue - margin;
                const endUpperBound = finalValue + margin;

                let endIndex = length;
                for (let i = length - 1; i >= startIndex; i--) {
                    if (at(i) < endLowerBound || at(i) > endUpperBound) {
                        endIndex = i + 1;
                        break;
                    }
                }

                if (startIndex >= endIndex) { console.warn("有効な動作区間が見つかりませんでした (開始点が終了点以降)。"); return null; }
                return { start: startIndex, end: endIndex };
            }

            function displayResults(processedData) {
                const metric = (value, places, unit = '') => Number.isFinite(value) ? value.toFixed(places) + unit : '算出不可';
                const container = document.getElementById('average-velocities');
                container.innerHTML = '<h3 class="sr-only">平均値・分散</h3>';
                const list = document.createElement('div');
                list.className = 'series-results';
                processedData.forEach(result => {
                    const item = document.createElement('div');
                    const notes = [];
                    if (result.avgVelocity === null) notes.push('除外後に計算対象のデータが残っていません。');
                    if (result.referenceSpeed === 0) notes.push('基準速度が0のため、スリップ率を算出できません。');
                    else if (result.avgVelocity < 0) notes.push('平均速度が負のため、平均スリップ率を算出できません。');
                    item.className = 'series-result';
                    item.innerHTML = `
                        <div class="series-meta">
                            <div class="series-name" title="${escapeHtml(result.filename)} - ${escapeHtml(result.bodyName)}">${escapeHtml(result.name)}</div>
                            <span>基準速度 ${result.referenceSpeed} m/s</span>
                        </div>
                        <div class="series-metric">
                            <span>平均速度</span>
                            <strong>${metric(result.avgVelocity, 3, ' m/s')}</strong>
                            <small>標本分散 σ²: ${metric(result.velocitySampleVariance, 5)}</small>
                            <small>不偏分散 u²: ${metric(result.velocityUnbiasedVariance, 5)}</small>
                        </div>
                        <div class="series-metric">
                            <span>平均スリップ率</span>
                            <strong>${metric(result.avgSlipRate, 2, ' %')}</strong>
                            <small>標本分散 σ²: ${metric(result.slipRateSampleVariance, 3)}</small>
                            <small>不偏分散 u²: ${metric(result.slipRateUnbiasedVariance, 3)}</small>
                        </div>
                        ${notes.length ? '<p class="series-alert">' + notes.join(' ') + '</p>' : ''}
                    `;
                    list.appendChild(item);
                });
                container.appendChild(list);
            }

            // A filter redraw reuses the labels of the current analysis.
            function initializeChartLabels(travelAxis, verticalAxis) {
                const horizontalAxes = ['X', 'Y', 'Z'].filter(ax => ax !== verticalAxis);
                const trajectoryYAxisName = horizontalAxes.find(ax => ax !== travelAxis);
                function setLabels(prefix, title, x, y) {
                    document.getElementById(`${prefix}-chart-title`).value = title;
                    document.getElementById(`${prefix}-chart-xlabel`).value = x;
                    document.getElementById(`${prefix}-chart-ylabel`).value = y;
                }
                setLabels('v', '速度 vs 距離', '距離 (m)', '速度 (m/s)');
                setLabels('s', 'スリップ率 vs 距離', '距離 (m)', 'スリップ率 (%)');
                setLabels('z', '鉛直変位 vs 距離', '距離 (m)', `鉛直変位 (${verticalAxis}軸) (m)`);
                setLabels('t', '平面移動軌跡', `${travelAxis}軸 変位 (m)`, `${trajectoryYAxisName}軸 変位 (m)`);
            }

            function renderAllCharts(processedData) {
                Object.values(chartInstances).forEach(chart => { if (chart && chart.destroy) chart.destroy() });

                const filterType = lowpassFilterTypeSelect ? lowpassFilterTypeSelect.value : 'none';
                const filterStrength = lowpassStrengthInput ? parseFloat(lowpassStrengthInput.value) : 0;
                lowpassApplied = filterType !== 'none';

                const pointStyles = ['circle', 'rect', 'cross', 'star', 'triangle', 'rectRot', 'crossRot'];

                const datasets = processedData.map((result, index) => {
                    const color = seriesColor(index);
                    const style = pointStyles[index % pointStyles.length];
                    const base = {
                        label: result.name, borderColor: color, backgroundColor: color,
                        pointRadius: 3, pointStyle: style, showLine: true, tension: 0.1, borderWidth: 1.5
                    };

                    let velocityData = result.data.map(d => ({ x: d.distance, y: d.instVelocity }));
                    let slipData = result.data.map(d => ({ x: d.distance, y: d.slipRate }));
                    let verticalData = result.data.map(d => ({ x: d.distance, y: d.verticalDisp }));
                    const trajectoryData = result.data.map(d => ({ x: d.trajectory_x, y: d.trajectory_y }));

                    if (filterType === 'moving-average') {
                        velocityData = applyMovingAverageFilter(velocityData, filterStrength);
                        slipData = applyMovingAverageFilter(slipData, filterStrength);
                        verticalData = applyMovingAverageFilter(verticalData, filterStrength);
                    } else if (filterType === 'gaussian') {
                        velocityData = applyGaussianFilter(velocityData, filterStrength);
                        slipData = applyGaussianFilter(slipData, filterStrength);
                        verticalData = applyGaussianFilter(verticalData, filterStrength);
                    }

                    return {
                        velocity: { ...base, data: chartDisplayPoints(velocityData) },
                        slip: { ...base, data: chartDisplayPoints(slipData) },
                        vertical: { ...base, data: chartDisplayPoints(verticalData) },
                        trajectory: { ...base, data: chartDisplayPoints(trajectoryData) }
                    };
                });

                ['velocity', 'vertical'].forEach(key => {
                    const chartId = `${key}-chart`;
                    const chartData = datasets.map(d => d[key]);
                    chartInstances[chartId] = new Chart(document.getElementById(chartId), {
                        type: 'scatter',
                        plugins: [fitPlotLegend],
                        data: { datasets: chartData },
                        options: getChartOptions(key === 'velocity' ? 'v' : 'z')
                    });
                });

                const slipChartId = 'slip-chart';
                const slipChartData = datasets.map(d => d.slip);
                const slipChartOptions = getChartOptions('s');
                slipChartOptions.scales.y.min = 0;
                slipChartOptions.scales.y.max = 100;
                chartInstances[slipChartId] = new Chart(document.getElementById(slipChartId), {
                    type: 'scatter',
                    plugins: [fitPlotLegend],
                    data: { datasets: slipChartData },
                    options: slipChartOptions
                });

                const trajectoryDatasets = datasets.map(d => d.trajectory);

                let minVal = Infinity, maxVal = -Infinity;
                trajectoryDatasets.forEach(dataset => {
                    dataset.data.forEach(point => {
                        minVal = Math.min(minVal, point.x, point.y);
                        maxVal = Math.max(maxVal, point.x, point.y);
                    });
                });
                const range = maxVal - minVal;
                const padding = range === 0 ? 1 : range * 0.1;
                const finalMin = minVal - padding;
                const finalMax = maxVal + padding;

                const trajectoryOptions = getChartOptions('t');
                trajectoryOptions.scales.x.min = finalMin;
                trajectoryOptions.scales.x.max = finalMax;
                trajectoryOptions.scales.y.min = finalMin;
                trajectoryOptions.scales.y.max = finalMax;
                trajectoryOptions.aspectRatio = 1;

                chartInstances['trajectory-chart'] = new Chart(document.getElementById('trajectory-chart'), {
                    type: 'scatter',
                    plugins: [fitPlotLegend],
                    data: { datasets: trajectoryDatasets },
                    options: trajectoryOptions
                });

                const currentStyle = document.querySelector('.style-btn[aria-pressed=true]');
                handleStyleChange({ target: currentStyle || document.getElementById('style-casual') });
            }

            function chartTitle(input) {
                const suffix = ' (ローパス適用)';
                // The trajectory uses unfiltered positions. Keep the suffix out of the editable text.
                if (!lowpassApplied || input.dataset.chartId === 'trajectory-chart' || !input.value || input.value.endsWith(suffix)) return input.value;
                return input.value + suffix;
            }

            function updateChartLabel(event) {
                const input = event.currentTarget;
                const { chartId, labelType } = input.dataset;
                const chart = chartInstances[chartId];
                if (!chart) return;
                if (labelType === 'title') chart.options.plugins.title.text = chartTitle(input);
                else chart.options.scales[labelType].title.text = input.value;
                chart.update('none');
            }

            function getChartOptions(prefix) {
                const title = chartTitle(document.getElementById(`${prefix}-chart-title`));
                const xLabel = document.getElementById(`${prefix}-chart-xlabel`).value;
                const yLabel = document.getElementById(`${prefix}-chart-ylabel`).value;
                return plotOptions(title, xLabel, yLabel);
            }

            // Chart.js wraps between items only. Split a name only if it cannot
            // fit on its own row, leaving the dataset and editable name untouched.
            function plotLegendLabels(chart) {
                const items = Chart.defaults.plugins.legend.labels.generateLabels(chart);
                const { ctx, width } = chart;
                const labels = chart.legend.options.labels;
                const font = Chart.helpers.toFont(labels.font);
                // A single centred key has no neighbouring keys that need padding.
                const maxWidth = width - labels.boxWidth - font.size / 2 - 6;
                if (maxWidth < font.size * 2) return items;
                ctx.save();
                ctx.font = font.string;
                const result = [];
                for (const item of items) {
                    if (ctx.measureText(item.text).width <= maxWidth) {
                        result.push(item);
                        continue;
                    }
                    let line = '', marker = item.pointStyle;
                    for (const char of item.text) {
                        if (ctx.measureText(line + char).width > maxWidth) {
                            const separator = line.lastIndexOf(' - ');
                            const space = separator > 0 ? separator : line.lastIndexOf(' ');
                            const split = space > line.length / 2 ? space + 1 : line.length;
                            result.push({ ...item, pointStyle: marker, text: line.slice(0, split).trimEnd() });
                            marker = false;
                            line = line.slice(split);
                        }
                        line += char;
                    }
                    result.push({ ...item, pointStyle: marker, text: line.trimStart() });
                }
                ctx.restore();
                return result;
            }

            // Only the responsive page charts can grow. Zoom and export have fixed bounds.
            const fitPlotLegend = {
                id: 'fitPlotLegend',
                afterLayout({ canvas, legend, width }) {
                    if (!width) return;
                    const labels = legend.options.labels;
                    const rows = legend.options.display ? (legend.legendHitBoxes.at(-1)?.row ?? -1) + 1 : 0;
                    // Chart.js caps legend.height at half the canvas even if there are more rows.
                    const height = rows ? rows * (labels.font.size + labels.padding) + 10 : 0;
                    const frame = canvas.closest('.aspect-video, .aspect-square');
                    frame.style.setProperty('--legend-height', height + 'px');
                }
            };

            function plotOptions(title, xLabel, yLabel, showLegend = true) {
                const color = '#334155';
                const axis = text => ({
                    title: { display: true, text, color, font: { size: 13 } },
                    ticks: { color, font: { size: 12 } },
                    grid: { color: '#e2e8f0' },
                    border: { color: '#cbd5e1' }
                });
                return {
                    responsive: true,
                    maintainAspectRatio: false,
                    scales: {
                        y: axis(yLabel),
                        x: { ...axis(xLabel), type: 'linear', position: 'bottom' }
                    },
                    plugins: {
                        legend: {
                            display: showLegend, position: 'top',
                            labels: {
                                // The marker radius is boxHeight / √2. Leave pointStyleWidth
                                // unset so Chart.js draws the original shape without stretching it.
                                usePointStyle: true, boxHeight: 4.5, boxWidth: 10,
                                generateLabels: plotLegendLabels,
                                padding: 11, color, font: { size: 13 }
                            }
                        },
                        title: { display: true, text: title, color, font: { size: 15, weight: '600' }, padding: { top: 6, bottom: showLegend ? 2 : 12 } }
                    },
                    animation: { duration: 0 }
                };
            }

            function handleStyleChange(event) {
                if (!event || !event.target) return;
                const mode = event.target.id.includes('formal') ? 'formal' : 'casual';
                const casualBtn = document.getElementById('style-casual');
                const formalBtn = document.getElementById('style-formal');
                casualBtn.ariaPressed = String(mode === 'casual');
                formalBtn.ariaPressed = String(mode === 'formal');
                const isFormal = mode === 'formal';
                const formalStyles = { color: '#000', font: { weight: 'bold' } };
                const casualStyles = { color: '#334155', font: { weight: 'normal' } };
                const newStyles = isFormal ? formalStyles : casualStyles;

                Object.values(chartInstances).forEach(chart => {
                    if (!chart || !chart.options || !chart.options.plugins || !chart.options.scales) return;

                    chart.options.plugins.title.color = newStyles.color;
                    chart.options.plugins.title.font.weight = isFormal ? 'bold' : '600';
                    chart.options.plugins.legend.labels.color = newStyles.color;
                    chart.options.scales.x.title.color = newStyles.color;
                    chart.options.scales.x.title.font.weight = newStyles.font.weight;
                    chart.options.scales.x.ticks.color = newStyles.color;
                    chart.options.scales.y.title.color = newStyles.color;
                    chart.options.scales.y.title.font.weight = newStyles.font.weight;
                    chart.options.scales.y.ticks.color = newStyles.color;

                    if (isFormal) {
                        chart.options.scales.x.grid.display = false;
                        chart.options.scales.y.grid.display = false;
                        chart.options.scales.x.border = { color: '#000', width: 2 };
                        chart.options.scales.y.border = { color: '#000', width: 2 };
                        chart.data.datasets.forEach(dataset => {
                            Object.assign(dataset, { borderColor: '#000', backgroundColor: 'rgba(0,0,0,0.1)', borderWidth: 1, pointRadius: 2.5 });
                        });
                    } else {
                        chart.options.scales.x.grid.display = true;
                        chart.options.scales.y.grid.display = true;
                        chart.options.scales.x.grid.color = '#e2e8f0';
                        chart.options.scales.y.grid.color = '#e2e8f0';
                        chart.options.scales.x.border = { color: '#cbd5e1' };
                        chart.options.scales.y.border = { color: '#cbd5e1' };

                        chart.data.datasets.forEach((dataset, i) => {
                            const color = seriesColor(i);
                            Object.assign(dataset, { borderColor: color, backgroundColor: color, borderWidth: 1.5, pointRadius: 3 });
                        });
                    }
                    chart.update('none');
                });
            }

            function downloadVelocityCSV() {
                if (allInstantaneousVelocities.length === 0) {
                    alert('ダウンロードするデータがありません。');
                    return;
                }
                // Rows are appended per series. Apply later edits only when exporting,
                // without creating another copy of a large recording.
                let offset = 0;
                for (const series of lastProcessedData) {
                    const end = offset + series.data.length;
                    if (allInstantaneousVelocities[offset]['凡例名'] !== series.name) {
                        for (let i = offset; i < end; i++) allInstantaneousVelocities[i]['凡例名'] = series.name;
                    }
                    offset = end;
                }
                const csv = Papa.unparse(allInstantaneousVelocities, { escapeFormulae: true });
                const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
                const link = document.createElement('a');
                const url = URL.createObjectURL(blob);
                link.href = url;
                link.setAttribute('download', 'instantaneous_velocities.csv');
                document.body.appendChild(link);
                link.click();
                document.body.removeChild(link);
                setTimeout(() => URL.revokeObjectURL(url), 1000);
            }

            async function handleDownload(chartId, format) {
                const chart = chartInstances[chartId];
                if (!chart) return;

                downloadOverlay.classList.remove('hidden');

                const widthInput = document.getElementById('export-width');
                const heightInput = document.getElementById('export-height');
                const exportWidth = Number(widthInput.value);
                const exportHeight = Number(heightInput.value);
                const validSide = n => Number.isInteger(n) && n > 0 && n <= 8192;
                if (!validSide(exportWidth) || !validSide(exportHeight) || exportWidth * exportHeight > 16000000) {
                    downloadOverlay.classList.add('hidden');
                    document.getElementById('graph-details').open = true;
                    alert('画像サイズは各辺8192px以下、合計1600万画素以下の正の整数で指定してください。');
                    (validSide(exportWidth) ? heightInput : widthInput).focus();
                    return;
                }

                const tempCanvas = document.createElement('canvas');
                tempCanvas.width = exportWidth;
                tempCanvas.height = exportHeight;

                tempCanvas.style.position = 'absolute';
                tempCanvas.style.left = '-9999px';
                tempCanvas.style.top = '0px';
                document.body.appendChild(tempCanvas);

                const tempChart = new Chart(tempCanvas, {
                    type: chart.config.type,
                    data: chartDataForDisplay(chart),
                    options: { ...chart.config.options, animation: false, responsive: false, maintainAspectRatio: false, devicePixelRatio: 1 }
                });

                await new Promise(resolve => setTimeout(resolve, 500));

                try {
                    const canvas = tempCanvas;
                    const exportContext = canvas.getContext('2d');
                    exportContext.save();
                    exportContext.globalCompositeOperation = 'destination-over';
                    exportContext.fillStyle = '#FFFFFF';
                    exportContext.fillRect(0, 0, canvas.width, canvas.height);
                    exportContext.restore();

                    if (format === 'png') {
                        const image = canvas.toDataURL('image/png', 1.0);
                        const link = document.createElement('a');
                        link.href = image;
                        link.download = `${chartId}.png`;
                        document.body.appendChild(link);
                        link.click();
                        document.body.removeChild(link);
                    } else if (format === 'pdf') {
                        if (!window.jspdf || !window.jspdf.jsPDF) {
                            alert('PDF generation library (jsPDF) is not loaded.'); return;
                        }
                        const { jsPDF } = window.jspdf;
                        const pdf = new jsPDF({
                            orientation: canvas.width > canvas.height ? 'landscape' : 'portrait',
                            unit: 'px',
                            format: [canvas.width, canvas.height]
                        });
                        pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, canvas.width, canvas.height);
                        pdf.save(`${chartId}.pdf`);
                    }
                } catch (e) {
                    console.error("Failed to generate download:", e);
                    alert("An error occurred during download. Please check the console.");
                } finally {
                    tempChart.destroy();
                    document.body.removeChild(tempCanvas);
                    downloadOverlay.classList.add('hidden');
                }
            }

            // --- STANDARD VELOCITY TOOL SCRIPT ---
            const fileInputStd = document.getElementById('csv-file-input-std');
            const fileNameDisplayStd = document.getElementById('file-name-display-std');
            const loadingIndicatorStd = document.getElementById('loading-indicator-std');
            const parametersSectionStd = document.getElementById('step-2-parameters-std');
            const resultsSectionStd = document.getElementById('step-3-results-std');
            const rigidbodyContainerStd = document.getElementById('rigidbody-radio-container-std');
            const radiusInputStd = document.getElementById('radius-input-std');
            const axisSelectStd = document.getElementById('axis-select-std');
            const calculateBtnStd = document.getElementById('calculate-btn-std');
            const resultDisplayStd = document.getElementById('result-display-std');
            const resultValueStd = document.getElementById('result-value-std');
            const copyBtnStd = document.getElementById('copy-btn-std');
            const errorDisplayStd = document.getElementById('error-display-std');

            let parsedCsvDataStd = null;

            if (fileInputStd) {
                fileInputStd.addEventListener('change', handleFileSelectStd);
                calculateBtnStd.addEventListener('click', handleCalculationStd);
                copyBtnStd.addEventListener('click', handleCopyStd);
                radiusInputStd.addEventListener('input', clearStandardResult);
                parametersSectionStd.addEventListener('change', clearStandardResult);
            }

            let parseVersionStd = 0;
            const standardTool = registerDataTool('standard-velocity', () => !!parsedCsvDataStd, clearStandard);

            function clearStandard(resetInput = true) {
                parseVersionStd++;
                parsedCsvDataStd = null;
                if (resetInput) fileInputStd.value = '';
                fileNameDisplayStd.textContent = 'ファイルが選択されていません';
                rigidbodyContainerStd.replaceChildren();
                parametersSectionStd.classList.add('hidden');
                clearStandardResult();
            }

            function clearStandardResult() {
                resultsSectionStd.classList.add('hidden');
                resultDisplayStd.classList.add('hidden');
                resultValueStd.textContent = '';
                copyBtnStd.disabled = true;
                copyBtnStd.dataset.copyValue = '';
                copyBtnStd.textContent = '結果をコピー';
                errorDisplayStd.classList.add('hidden');
                errorDisplayStd.textContent = '';
            }

            function handleFileSelectStd(event) {
                const file = event.target.files[0];
                if (!file) return;
                const done = standardTool.begin();
                clearStandard(false);
                const version = parseVersionStd;

                fileNameDisplayStd.textContent = file.name;
                loadingIndicatorStd.classList.remove('hidden');

                MocapCsv.parse(file, {
                    mode: 'rotation',
                    complete: (results) => {
                        if (version !== parseVersionStd) return;
                        try {
                            parseCsvAndSetupUIStd(results.data);
                        } catch (e) {
                            clearStandard();
                            showErrorStd(`ファイル解析エラー: ${e.message}`);
                        } finally {
                            loadingIndicatorStd.classList.add('hidden');
                        }
                    },
                    error: (error) => {
                        if (version !== parseVersionStd) return;
                        clearStandard();
                        showErrorStd(`CSVファイルの読み込みに失敗しました: ${error.message}`);
                        loadingIndicatorStd.classList.add('hidden');
                    }
                }).finally(done);
            }

            function parseCsvAndSetupUIStd(csvData) {
                let dataStartIndex = -1, propertyRowIndex = -1, nameRowIndex = -1, typeRowIndex = -1;

                for (let i = 0; i < Math.min(15, csvData.length); i++) {
                    if (csvData[i][0] === 'Frame' && csvData[i][1] === 'Time (Seconds)') dataStartIndex = i + 1;
                    if (csvData[i][2] === 'Rotation' || csvData[i][2] === 'Position') propertyRowIndex = i;
                    if (csvData[i][1] === 'Name') nameRowIndex = i;
                    if (csvData[i][1] === 'Type') typeRowIndex = i;
                }

                if (dataStartIndex === -1 || propertyRowIndex === -1 || nameRowIndex === -1 || typeRowIndex === -1) {
                    throw new Error("CSVのヘッダー形式がMotiveエクスポート形式と異なります。");
                }

                const headerInfo = { dataStartIndex, propertyRowIndex, nameRowIndex, typeRowIndex };
                const rigidBodies = extractRigidBodiesStd(csvData, headerInfo);
                if (Object.keys(rigidBodies).length === 0) {
                    throw new Error("ファイル内に有効な剛体(Rigid Body)データが見つかりませんでした。");
                }

                parsedCsvDataStd = {
                    headerInfo,
                    dataRows: csvData.slice(headerInfo.dataStartIndex),
                    rigidBodies
                };

                populateRigidBodyRadiosStd(Object.keys(rigidBodies));
                parametersSectionStd.classList.remove('hidden');
                // Keep the inferred wheel visible without scrolling the whole page.
                const selected = rigidbodyContainerStd.querySelector('input:checked')?.parentElement;
                if (selected) {
                    rigidbodyContainerStd.scrollTop = Math.max(0, selected.offsetTop + selected.offsetHeight - rigidbodyContainerStd.clientHeight + 5);
                }
            }

            function extractRigidBodiesStd(csvData, headerInfo) {
                const rigidBodies = Object.create(null);
                const nameCounts = Object.create(null);
                let currentBody;
                const typeRow = csvData[headerInfo.typeRowIndex];
                const nameRow = csvData[headerInfo.nameRowIndex];
                const propertyRow = csvData[headerInfo.propertyRowIndex];
                const dataHeaderRow = csvData[headerInfo.dataStartIndex - 1];

                for (let i = 2; i < typeRow.length; i++) {
                    if (typeRow[i] === 'Rigid Body' && propertyRow[i] === 'Rotation') {
                        if (i === 2 || typeRow[i - 1] !== 'Rigid Body' || propertyRow[i - 1] !== 'Rotation' || nameRow[i - 1] !== nameRow[i]) {
                            const rawName = nameRow[i];
                            const count = nameCounts[rawName] = (nameCounts[rawName] || 0) + 1;
                            let name = count === 1 ? rawName : `${rawName} (${count})`;
                            while (Object.hasOwn(rigidBodies, name)) name += " (2)";
                            currentBody = rigidBodies[name] = { name, rotation: Object.create(null) };
                        }
                        const axisName = dataHeaderRow[i];
                        currentBody.rotation[axisName] = i;
                    }
                }
                return rigidBodies;
            }

            function populateRigidBodyRadiosStd(bodyNames) {
                rigidbodyContainerStd.innerHTML = '';
                const keywords = ['wheel', 'tire'];
                let defaultIndex = 0;
                const firstMatchIndex = bodyNames.findIndex(name =>
                    keywords.some(keyword => name.toLowerCase().includes(keyword))
                );
                if (firstMatchIndex !== -1) { defaultIndex = firstMatchIndex; }
                bodyNames.forEach((name, index) => {
                    const id = `body-radio-std-${index}`;
                    const label = document.createElement('label');
                    label.className = 'choice';
                    label.innerHTML = `
                        <input id="${id}" type="radio" value="${escapeHtml(name)}" name="rigidbody-select-std" class="rigidbody-radio-std" ${index === defaultIndex ? 'checked' : ''}>
                        <span>${escapeHtml(name)}</span>
                    `;
                    rigidbodyContainerStd.appendChild(label);
                });
            }

            function handleCalculationStd() {
                if (!parsedCsvDataStd) {
                    showErrorStd("先にファイルを解析してください。"); return;
                }
                clearStandardResult();

                const selectedRadio = document.querySelector('.rigidbody-radio-std:checked');
                if (!selectedRadio) {
                    showErrorStd("解析する剛体を選択してください。"); return;
                }
                const radiusCm = parseFloat(radiusInputStd.value);
                if (!Number.isFinite(radiusCm) || radiusCm <= 0) {
                    showErrorStd("半径には正の数値を入力してください。"); return;
                }
                const radiusM = radiusCm / 100.0;
                const selectedAxis = axisSelectStd.value;
                const selectedBodyName = selectedRadio.value;
                const rotationFormat = document.querySelector('input[name="rotation-format-std"]:checked').value;

                try {
                    const bodyInfo = parsedCsvDataStd.rigidBodies[selectedBodyName];
                    const timeData = [];
                    const angleData = [];

                    if (rotationFormat === 'quaternion') {
                        // Check if we have X, Y, Z, W
                        if (bodyInfo.rotation['X'] === undefined || bodyInfo.rotation['Y'] === undefined ||
                            bodyInfo.rotation['Z'] === undefined || bodyInfo.rotation['W'] === undefined) {
                            throw new Error("クウォータニオンデータ(X, Y, Z, W)が揃っていません。");
                        }

                        // We will use standard Euler order 'XYZ' for now, but really we just want the selected axis component.
                        // Assuming the user selected axis is the primary rotation axis.
                        // THREE.Euler order 'XYZ' -> rotates X, then Y, then Z.
                        // If selectedAxis is 'Y', we want the rotation around Y.
                        // However, decomposition depends on order.
                        // Let's assume standard 'XYZ' order is sufficient for simple wheel rotation.
                        // Or better, use an order where the selected axis is applied LAST to represent global rotation?
                        // Actually, for a single axis rotation, any valid order containing that axis should show the change.

                        const idxX = bodyInfo.rotation['X'];
                        const idxY = bodyInfo.rotation['Y'];
                        const idxZ = bodyInfo.rotation['Z'];
                        const idxW = bodyInfo.rotation['W'];

                        parsedCsvDataStd.dataRows.forEach(row => {
                            const t = parseFloat(row[1]);
                            const qx = parseFloat(row[idxX]);
                            const qy = parseFloat(row[idxY]);
                            const qz = parseFloat(row[idxZ]);
                            const qw = parseFloat(row[idxW]);

                            if (!isNaN(t) && !isNaN(qx) && !isNaN(qy) && !isNaN(qz) && !isNaN(qw)) {
                                timeData.push(t);
                                const q = new THREE.Quaternion(qx, qy, qz, qw);

                                // Select Euler order to avoid gimbal lock/clamping on the target axis.
                                // The middle axis in Tait-Bryan angles is often clamped to +/- 90 degrees.
                                // We ensure the selected axis is the first applied rotation (outermost in some conventions, or just consistent).
                                let eulerOrder = 'XYZ';
                                if (selectedAxis === 'Y') eulerOrder = 'YXZ';
                                else if (selectedAxis === 'Z') eulerOrder = 'ZXY';
                                else eulerOrder = 'XYZ'; // X is first

                                const euler = new THREE.Euler().setFromQuaternion(q, eulerOrder);

                                let angleVal = 0;
                                if (selectedAxis === 'X') angleVal = euler.x;
                                else if (selectedAxis === 'Y') angleVal = euler.y;
                                else if (selectedAxis === 'Z') angleVal = euler.z;

                                // Convert radians to degrees
                                angleData.push(angleVal * (180 / Math.PI));
                            }
                        });

                    } else {
                        // Euler (Degrees)
                        const rotationColumnIndex = bodyInfo.rotation[selectedAxis];
                        if (rotationColumnIndex === undefined) {
                            throw new Error(`選択された剛体に'${selectedAxis}'軸の回転データが存在しません。`);
                        }
                        parsedCsvDataStd.dataRows.forEach(row => {
                            const t = parseFloat(row[1]);
                            const a = parseFloat(row[rotationColumnIndex]);
                            if (!isNaN(t) && !isNaN(a)) {
                                timeData.push(t);
                                angleData.push(a);
                            }
                        });
                    }

                    if (timeData.length !== angleData.length || timeData.length < 2) {
                        throw new Error("有効な時間または角度データが不足しています。");
                    }

                    const unwrappedAngles = unwrapAnglesStd(angleData);
                    const period = findRotationPeriodStd(timeData, unwrappedAngles);

                    if (period === null) {
                        throw new Error("データ内で1回転以上の回転を検出できませんでした。回転軸の選択が間違っているか、データに乱れがある可能性があります。");
                    }
                    const omega = (2 * Math.PI) / period;
                    const velocity = radiusM * omega;
                    const velocityStr = velocity.toFixed(8);

                    resultValueStd.textContent = velocityStr;
                    copyBtnStd.dataset.copyValue = velocityStr;
                    copyBtnStd.disabled = false;
                    resultDisplayStd.classList.remove('hidden');
                    resultsSectionStd.classList.remove('hidden');
                    setTimeout(() => resultsSectionStd.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);

                } catch (e) {
                    showErrorStd(`[${selectedBodyName}] ${e.message}`);
                }
            }

            function unwrapAnglesStd(angles) {
                const unwrapped = [angles[0]];
                let offset = 0;
                for (let i = 1; i < angles.length; i++) {
                    const diff = angles[i] - angles[i - 1];
                    if (diff > 180) { offset -= 360; }
                    else if (diff < -180) { offset += 360; }
                    unwrapped.push(angles[i] + offset);
                }
                return unwrapped;
            }

            function findRotationPeriodStd(times, angles) {
                if (times.length !== angles.length || times.length < 2) return null;
                // Maintain angle extrema; any starting phase can form a turn.
                // Equal-angle dwell updates its timestamp instead of adding rest.
                let minIndex = 0, maxIndex = 0;
                for (let i = 1; i < angles.length; i++) {
                    if (!Number.isFinite(times[i]) || !Number.isFinite(angles[i]) || times[i] <= times[i - 1]) continue;
                    const upward = angles[i] - angles[minIndex] >= 360 - 1e-8;
                    const downward = angles[maxIndex] - angles[i] >= 360 - 1e-8;
                    if (upward || downward) {
                        const anchor = upward ? minIndex : maxIndex;
                        const target = angles[anchor] + (upward ? 360 : -360);
                        const change = angles[i] - angles[i - 1];
                        if (change === 0) continue;
                        const fraction = (target - angles[i - 1]) / change;
                        const endTime = times[i - 1] + Math.max(0, Math.min(1, fraction)) * (times[i] - times[i - 1]);
                        const period = endTime - times[anchor];
                        if (period > 0) return period;
                    }
                    if (angles[i] <= angles[minIndex]) minIndex = i;
                    if (angles[i] >= angles[maxIndex]) maxIndex = i;
                }
                return null;
            }

            function handleCopyStd() {
                const textToCopy = copyBtnStd.dataset.copyValue;
                if (!textToCopy) return;

                const textArea = document.createElement('textarea');
                textArea.value = textToCopy;
                document.body.appendChild(textArea);
                textArea.select();
                try {
                    copyBtnStd.textContent = document.execCommand('copy') ? 'コピーしました' : 'コピー失敗';
                    setTimeout(() => { copyBtnStd.textContent = '結果をコピー'; }, 2000);
                } catch (err) {
                    copyBtnStd.textContent = 'コピー失敗';
                }
                document.body.removeChild(textArea);
            }

            function showErrorStd(message) {
                errorDisplayStd.textContent = message;
                errorDisplayStd.classList.remove('hidden');
                resultsSectionStd.classList.remove('hidden');
                setTimeout(() => resultsSectionStd.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
            }

            // --- WIDE AREA ANALYSIS TOOL SCRIPT (kiseki) ---
            const csvFileInputWide = document.getElementById('csv-files-wide');
            const fileListAreaWide = document.getElementById('file-list-area-wide');
            const clearFilesBtnWide = document.getElementById('clear-files-btn-wide');

            // UI Elements for Sampling Settings
            const samplingModeSelectWide = document.getElementById('sampling-mode-wide');
            const samplingSecondsContainer = document.getElementById('sampling-seconds-container');
            const samplingFramesContainer = document.getElementById('sampling-frames-container');
            const samplingWarningWide = document.getElementById('sampling-warning-wide');
            const samplingRateInputWide = document.getElementById('sampling-rate-wide');
            const samplingFramesInputWide = document.getElementById('sampling-frames-wide');
            const invertZCheckboxWide = document.getElementById('invert-z-wide');

            const gridSizeInputWide = document.getElementById('heatmap-grid-size-wide');
            const verticalAxisSelectWide = document.getElementById('vertical-axis-wide');
            const rigidbodySelectionAreaWide = document.getElementById('rigidbody-selection-area-wide');
            const rigidbodyListContainerWide = document.getElementById('rigidbody-list-container-wide');
            const analyzeBtnWide = document.getElementById('analyze-btn-wide');
            const resultsCardWide = document.getElementById('results-card-wide');

            const showTrajectoryBtnWide = document.getElementById('show-trajectory-btn-wide');
            const showHeatmapBtnWide = document.getElementById('show-heatmap-btn-wide');
            const show3DTrajectoryBtnWide = document.getElementById('show-3d-trajectory-btn-wide');
            const trajectoryViewWide = document.getElementById('trajectory-view-wide');
            const heatmapViewWide = document.getElementById('heatmap-view-wide');
            const trajectory3DViewWide = document.getElementById('trajectory-3d-view-wide');
            const heatmapMaxValueWide = document.getElementById('heatmap-max-value-wide');

            const calculateCoverageBtnWide = document.getElementById('calculate-coverage-btn-wide');
            const coverageResultElWide = document.getElementById('coverage-result-wide');
            const areaShapeRadiosWide = document.querySelectorAll('input[name="area-shape-wide"]');
            const centerTypeRadiosWide = document.querySelectorAll('input[name="center-type-wide"]');
            const customCenterInputsWide = document.getElementById('custom-center-inputs-wide');
            const areaSizeLabelWide = document.getElementById('area-size-label-wide');
            const areaSizeInputWide = document.getElementById('area-size-wide');
            const centerXInputWide = document.getElementById('center-x-wide');
            const centerYInputWide = document.getElementById('center-y-wide');
            const centerXLabelWide = document.getElementById('center-x-label-wide');
            const centerYLabelWide = document.getElementById('center-y-label-wide');
            const dataUnitRadiosWide = document.querySelectorAll('input[name="data-unit-wide"]');
            const autoUnitCheckboxWide = document.getElementById('auto-unit-wide');
            const unitDetectionNoteWide = document.getElementById('unit-detection-note-wide');
            let selectedDataUnitWide = document.querySelector('input[name="data-unit-wide"]:checked').value;
            const unitLabels = document.querySelectorAll('.unit-label');
            const coordinateUnitNote = document.getElementById('coordinate-unit-note');

            let trajectoryChartWide = null;
            let fileDataStoreWide = Object.create(null);
            const pendingFilesWide = new Set();
            let analysisRevisionWide = 0;
            let lastSampledDataWide = null;
            let lastSeriesWide = [];
            let lastHeatmapGridWide = null;
            let is3DTrajectoryRendered = false;
            const heatmapTooltip = document.getElementById('heatmap-tooltip');
            const heatmapCanvas = document.getElementById('heatmap-canvas-wide');
            const heightInfoCheckboxWide = document.getElementById('height-info-checkbox-wide');
            const wideTool = registerDataTool('wide-area-analysis', () => Object.keys(fileDataStoreWide).length > 0, clearAllFilesWide, clearFilesBtnWide);
            bindFileRemoval(wideTool, csvFileInputWide, fileListAreaWide, rigidbodyListContainerWide, removeWideFile);

            heightInfoCheckboxWide.addEventListener('change', () => {
                if (lastSampledDataWide) {
                    const { hAxis1, hAxis2, verticalAxis } = lastHeatmapGridWide;
                    drawTrajectoryWide(lastSampledDataWide, hAxis1, hAxis2, verticalAxis);
                }
            });

            heatmapCanvas.addEventListener('mousemove', (event) => {
                if (!lastHeatmapGridWide || !lastHeatmapGridWide.gridInfo) return;

                const rect = heatmapCanvas.getBoundingClientRect();
                const x = event.clientX - rect.left;
                const y = event.clientY - rect.top;

                const { grid, gridInfo } = lastHeatmapGridWide;
                const { rows, cols } = gridInfo;
                const cellWidth = heatmapCanvas.width / cols;
                const cellHeight = heatmapCanvas.height / rows;

                const col = Math.floor(x / cellWidth);
                const row = rows - 1 - Math.floor(y / cellHeight);

                if (col >= 0 && col < cols && row >= 0 && row < rows) {
                    const count = grid[row][col];
                    heatmapTooltip.textContent = `カウント: ${count}`;
                    heatmapTooltip.style.left = `${event.clientX - rect.left + 10}px`;
                    heatmapTooltip.style.top = `${event.clientY - rect.top + 10}px`;
                    heatmapTooltip.classList.remove('hidden');
                } else {
                    heatmapTooltip.classList.add('hidden');
                }
            });

            heatmapCanvas.addEventListener('mouseout', () => {
                heatmapTooltip.classList.add('hidden');
            });

            csvFileInputWide.addEventListener('change', handleFileSelectWide);
            analyzeBtnWide.addEventListener('click', analyzeDataWide);
            showTrajectoryBtnWide.addEventListener('click', () => switchViewWide('trajectory'));
            showHeatmapBtnWide.addEventListener('click', () => switchViewWide('heatmap'));
            show3DTrajectoryBtnWide.addEventListener('click', () => switchViewWide('3d-trajectory'));
            document.querySelectorAll('.download-btn-wide').forEach(btn => btn.addEventListener('click', event => {
                const done = wideTool.begin();
                handleDownloadWide(event).finally(done);
            }));

            calculateCoverageBtnWide.addEventListener('click', calculateAndDisplayCoverageWide);
            areaShapeRadiosWide.forEach(radio => radio.addEventListener('change', (e) => {
                areaSizeLabelWide.textContent = e.target.value === 'circle' ? '半径' : '一辺の長さ';
                clearCoverageWide();
            }));
            centerTypeRadiosWide.forEach(radio => radio.addEventListener('change', (e) => {
                customCenterInputsWide.classList.toggle('hidden', e.target.value === 'data');
                clearCoverageWide();
            }));
            for (const input of [areaSizeInputWide, centerXInputWide, centerYInputWide]) {
                input.addEventListener('input', clearCoverageWide);
            }
            function clearCoverageWide() {
                if (!lastHeatmapGridWide?.area) return;
                lastHeatmapGridWide.area = null;
                coverageResultElWide.textContent = '--';
                if (!heatmapViewWide.classList.contains('hidden')) drawHeatmapCanvasWide();
            }

            // Only changes to the sampled points or their projection invalidate the grid.
            for (const field of [verticalAxisSelectWide, invertZCheckboxWide, samplingModeSelectWide, document.getElementById('select-bodies-wide')]) {
                field.addEventListener('change', invalidateAnalysisWide);
            }
            for (const input of [samplingRateInputWide, samplingFramesInputWide, gridSizeInputWide]) {
                input.addEventListener('input', invalidateAnalysisWide);
            }
            rigidbodyListContainerWide.addEventListener('change', ({ target }) => {
                if (target.classList.contains('rigidbody-checkbox-wide')) invalidateAnalysisWide();
            });

            // Handle Sampling Mode Change
            samplingModeSelectWide.addEventListener('change', (e) => {
                const mode = e.target.value;
                samplingSecondsContainer.classList.add('hidden');
                samplingFramesContainer.classList.add('hidden');
                samplingWarningWide.classList.add('hidden');

                if (mode === 'seconds') {
                    samplingSecondsContainer.classList.remove('hidden');
                } else if (mode === 'frames') {
                    samplingFramesContainer.classList.remove('hidden');
                } else if (mode === 'none') {
                    samplingWarningWide.classList.remove('hidden');
                }
            });

            dataUnitRadiosWide.forEach(radio => radio.addEventListener('change', (e) => {
                autoUnitCheckboxWide.checked = false;
                setDataUnitWide(e.target.value);
                invalidateAnalysisWide();
                updateWideUnitInfo();
            }));
            autoUnitCheckboxWide.addEventListener('change', () => {
                selectDetectedUnitWide();
                invalidateAnalysisWide();
                updateWideUnitInfo();
            });

            function invalidateAnalysisWide() {
                // An edit can arrive while the loading overlay is waiting to paint.
                analysisRevisionWide++;
                invalidateUnitResultsWide();
            }

            function invalidateUnitResultsWide() {
                if (!lastSampledDataWide) return;
                disposeTrajectory3D();
                if (trajectoryChartWide) { trajectoryChartWide.destroy(); trajectoryChartWide = null; }
                lastSampledDataWide = null;
                lastSeriesWide = [];
                lastHeatmapGridWide = null;
                is3DTrajectoryRendered = false;
                heatmapCanvas.width = heatmapCanvas.height = 0;
                heatmapTooltip.classList.add('hidden');
                heatmapTooltip.textContent = '';
                heatmapMaxValueWide.textContent = '0';
                coverageResultElWide.textContent = '--';
                resultsCardWide.classList.add('hidden');
            }

            function setDataUnitWide(unit) {
                if (unit !== selectedDataUnitWide) {
                    const ratio = unit === 'm' ? 0.001 : 1000;
                    for (const input of [gridSizeInputWide, areaSizeInputWide, centerXInputWide, centerYInputWide]) {
                        const value = parseFloat(input.value);
                        if (Number.isFinite(value)) input.value = Number((value * ratio).toPrecision(12));
                    }
                    selectedDataUnitWide = unit;
                }
                dataUnitRadiosWide.forEach(radio => { radio.checked = radio.value === unit; });
                unitLabels.forEach(label => { label.textContent = unit; });
                gridSizeInputWide.step = unit === 'm' ? 0.1 : 100;
                areaSizeInputWide.step = unit === 'm' ? 0.1 : 100;
                coordinateUnitNote.textContent = '※ ファイルの単位をメートルに揃えて解析・描画しています。';
            }

            function selectDetectedUnitWide() {
                if (!autoUnitCheckboxWide.checked) return;
                const units = new Set(Object.values(fileDataStoreWide).map(file => file.unitDetection.unit).filter(Boolean));
                if (units.size === 1) setDataUnitWide(units.values().next().value);
                else if (units.size > 1) setDataUnitWide('m');
            }

            function updateWideUnitInfo() {
                const automatic = autoUnitCheckboxWide.checked;
                const files = Object.values(fileDataStoreWide);
                const units = new Set(files.map(file => file.unitDetection.unit).filter(Boolean));
                let note = automatic ? 'CSVの単位情報を優先します。情報がない場合は座標の広がりから推定します。' : `全ファイルを${selectedDataUnitWide}として解析します。`;
                if (automatic && files.length) {
                    note = units.size > 1
                        ? 'm・mmが混在しています。ファイルごとに変換し、マス目・基準範囲の入力にはmを使います。'
                        : `読み込み時に${selectedDataUnitWide}を選択しました。手動で変更することもできます。`;
                    if (files.some(file => file.unitDetection.source === 'scale')) note += ' 座標からの推定は目安です。';
                    if (files.some(file => !file.unitDetection.unit)) note += ` 未判定のファイルは${selectedDataUnitWide}として扱います。必要に応じて自動選択を解除してください。`;
                }
                unitDetectionNoteWide.textContent = note;
                fileListAreaWide.innerHTML = Object.entries(fileDataStoreWide).map(([filename, file]) => {
                    const detection = file.unitDetection;
                    const unit = automatic && detection.unit ? detection.unit : selectedDataUnitWide;
                    const source = !automatic ? '手動' : detection.source === 'header' ? 'CSV' : detection.source === 'scale' ? '推定' : '未判定';
                    return `<div class="wide-file" role="group" aria-label="${escapeHtml(filename)}" data-filename="${escapeHtml(filename)}">
                        <span>${escapeHtml(filename)}</span>
                        <span class="file-unit">${source}: ${unit}</span>
                        ${removeFileButton(filename)}
                    </div>`;
                }).join('');
            }
            updateWideUnitInfo();

            function handleFileSelectWide(event) {
                const files = Array.from(event.target.files);
                if (files.length === 0) return;

                const done = wideTool.begin();
                loadingDiv.classList.remove('hidden');
                loadingText.textContent = "ファイルを読み込み中...";

                const duplicates = new Set();
                const filePromises = files.map(file => {
                    if (fileDataStoreWide[file.name] || pendingFilesWide.has(file.name)) {
                        duplicates.add(file.name);
                        return Promise.resolve();
                    }
                    pendingFilesWide.add(file.name);
                    return new Promise((resolve, reject) => {
                        MocapCsv.parse(file, {
                            complete: (results) => {
                                try {
                                    const { rigidBodyInfo, rawData: processedData } = parseHeaderWide(results.data);
                                    fileDataStoreWide[file.name] = {
                                        rawData: processedData,
                                        rigidBodyInfo: rigidBodyInfo,
                                        unitDetection: MocapCsv.detectLengthUnit(results.data)
                                    };
                                    resolve(file.name);
                                } catch (error) {
                                    reject(new Error(`"${file.name}"の解析に失敗: ${error.message}`));
                                }
                            },
                            error: (err) => reject(new Error(`"${file.name}"の読み込みに失敗: ${err.message}`))
                        });
                    }).finally(() => pendingFilesWide.delete(file.name));
                });

                // A bad file must not unlock discard while queued reads can
                // still add data. Keep the good files available for analysis.
                Promise.allSettled(filePromises)
                    .then(results => {
                        const added = results.filter(r => r.status === 'fulfilled' && r.value).map(r => r.value);
                        if (added.length) {
                            invalidateAnalysisWide();
                            selectDetectedUnitWide();
                            updateFileAndRigidBodyUIWide(added);
                        }
                        const messages = results.filter(entry => entry.status === 'rejected').map(entry => entry.reason.message);
                        if (duplicates.size) messages.push('同名のCSVが追加済みのため、次のファイルは読み込みませんでした。\n' + [...duplicates].join('\n'));
                        if (messages.length) alert(messages.join('\n'));
                    })
                    .catch(error => {
                        alert(error.message);
                    })
                    .finally(() => {
                        loadingDiv.classList.add('hidden');
                        csvFileInputWide.value = '';
                        done();
                    });
            }

            function parseHeaderWide(data) {
                let typeRowIndex = -1, nameRowIndex = -1, propertyRowIndex = -1, dataHeaderRowIndex = -1;
                for (let i = 0; i < Math.min(20, data.length); i++) {
                    const row = data[i];
                    if (!row || row.length < 2) continue;
                    if (row[1] === 'Type') typeRowIndex = i;
                    if (row[1] === 'Name') nameRowIndex = i;
                    if (row.includes('Position') && row.includes('Rotation')) propertyRowIndex = i;
                    if (row[0] === 'Frame' && row[1] === 'Time (Seconds)') {
                        dataHeaderRowIndex = i;
                        break;
                    }
                }
                if ([typeRowIndex, nameRowIndex, propertyRowIndex, dataHeaderRowIndex].includes(-1)) {
                    throw new Error("OptiTrack CSVのヘッダー形式を認識できませんでした。");
                }

                const typeRow = data[typeRowIndex];
                const nameRow = data[nameRowIndex];
                const propertyRow = data[propertyRowIndex];
                const dataHeaderRow = data[dataHeaderRowIndex];
                const dataStartIndex = dataHeaderRowIndex + 1;

                let rigidBodyInfo = Object.create(null);
                let nameCounts = Object.create(null);

                for (let i = 2; i < typeRow.length; i++) {
                    if (typeRow[i] === 'Rigid Body' && propertyRow[i] === 'Position') {
                        // Check if this is the start of a triplet (X)
                        // This prevents processing Y and Z columns as new bodies
                        if (dataHeaderRow[i].toUpperCase() !== 'X') continue;

                        // Use the same disambiguation as the data analysis tool, even
                        // when a name already includes a suffix such as "Wheel (2)".
                        const rawName = nameRow[i];
                        const count = nameCounts[rawName] = (nameCounts[rawName] || 0) + 1;
                        let uniqueName = count === 1 ? rawName : `${rawName} (${count})`;
                        while (Object.hasOwn(rigidBodyInfo, uniqueName)) uniqueName += ' (2)';
                        rigidBodyInfo[uniqueName] = { name: uniqueName, xIndex: -1, yIndex: -1, zIndex: -1 };
                        for (let j = 0; j < 3; j++) {
                            const colIndex = i + j;
                            // Check rawName for columns since CSV repeats it
                            if (colIndex >= dataHeaderRow.length || nameRow[colIndex] !== rawName || propertyRow[colIndex] !== 'Position') break;
                            const axis = dataHeaderRow[colIndex].toUpperCase();
                            if (axis === 'X') rigidBodyInfo[uniqueName].xIndex = colIndex;
                            else if (axis === 'Y') rigidBodyInfo[uniqueName].yIndex = colIndex;
                            else if (axis === 'Z') rigidBodyInfo[uniqueName].zIndex = colIndex;
                        }
                    }
                }

                Object.keys(rigidBodyInfo).forEach(name => {
                    const info = rigidBodyInfo[name];
                    if (info.xIndex === -1 || info.yIndex === -1 || info.zIndex === -1) {
                        console.warn(`剛体 "${name}" の座標(X,Y,Z)の一部が見つかりませんでした。この剛体は無視されます。`);
                        delete rigidBodyInfo[name];
                    }
                });

                const rawData = data.slice(dataStartIndex).filter(row => row.length > 1 && row[1] !== '');
                return { rigidBodyInfo, rawData };
            }

            bindLegendFields(rigidbodyListContainerWide, '-wide', () => lastSeriesWide, syncDrawnLegendsWide);

            function syncDrawnLegendsWide() {
                if (!trajectoryChartWide) return;
                const names = legendNames(lastSeriesWide);
                if (names.every((name, i) => lastSeriesWide[i].label === name)) return;
                names.forEach((name, i) => {
                    lastSeriesWide[i].label = name;
                    trajectoryChartWide.data.datasets[i].label = name;
                });
                trajectoryChartWide.update('none');
            }

            function updateFileAndRigidBodyUIWide(added) {
                updateWideUnitInfo();
                // Keep previous checkboxes and manual edits, including hidden fields.
                for (const filename of added) {
                    const names = Object.keys(fileDataStoreWide[filename].rigidBodyInfo);
                    if (!names.length) continue;
                    const group = document.createElement('div');
                    group.dataset.filename = filename;
                    group.className = 'body-file';
                    group.innerHTML = `
                        <h4>${escapeHtml(filename)}</h4>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-y-2 gap-x-4">
                            ${names.map(name => `
                                <div class="rigidbody-item-container-wide">
                                    <label class="choice">
                                        <input type="checkbox" class="rigidbody-checkbox-wide" data-filename="${escapeHtml(filename)}" value="${escapeHtml(name)}" checked>
                                        <span class="text-slate-800 text-sm">${escapeHtml(name)}</span>
                                    </label>
                                    <div class="legend-input-container-wide pl-7 mt-1">
                                        <label class="text-xs text-slate-500">凡例名
                                            <input type="text" class="legend-label-input-wide mt-1 block w-full rounded-md shadow-sm p-1.5 text-sm border-slate-300 focus:ring-1 focus:ring-blue-500" data-filename="${escapeHtml(filename)}" data-bodyname="${escapeHtml(name)}" title="空欄で確定すると自動の凡例名に戻ります">
                                        </label>
                                    </div>
                                </div>
                            `).join('')}
                        </div>
                    `;
                    rigidbodyListContainerWide.appendChild(group);
                }
                syncLegendFields('-wide');
                rigidbodySelectionAreaWide.classList.toggle('hidden', Object.keys(fileDataStoreWide).length === 0);
            }

            function removeWideFile(filename) {
                delete fileDataStoreWide[filename];
                if (!Object.keys(fileDataStoreWide).length) return clearAllFilesWide();
                selectDetectedUnitWide();
                // Changing the input unit (e.g. after removing the only m file)
                // leaves known-unit samples intact. Only unknown units use the fallback.
                if (lastSeriesWide.some(series => series.filename === filename ||
                    (series.fallbackUnit && series.fallbackUnit !== selectedDataUnitWide))) {
                    invalidateAnalysisWide();
                    document.getElementById('analysis-notice-wide').textContent = '残りのCSVで再解析してください。';
                }
                updateFileAndRigidBodyUIWide([]);
            }

            function clearAllFilesWide() {
                invalidateAnalysisWide();
                fileDataStoreWide = Object.create(null);
                csvFileInputWide.value = '';
                document.getElementById('analysis-notice-wide').textContent = '';
                centerXInputWide.value = centerYInputWide.value = '0';
                rigidbodyListContainerWide.innerHTML = '';
                updateFileAndRigidBodyUIWide([]);
            }

            function analyzeDataWide() {
                const verticalAxis = verticalAxisSelectWide.value;
                const dataUnit = document.querySelector('input[name="data-unit-wide"]:checked').value;
                const selectedBodies = syncLegendFields('-wide');

                if (selectedBodies.length === 0) { alert('解析する剛体を少なくとも1つ選択してください。'); return; }

                const samplingMode = samplingModeSelectWide.value;
                const invertZ = invertZCheckboxWide.checked;
                let samplingValue = 0;

                if (samplingMode === 'seconds') {
                    samplingValue = parseFloat(samplingRateInputWide.value);
                    if (!Number.isFinite(samplingValue) || samplingValue <= 0) { alert('データ取得間隔(秒)には正の数値を入力してください。'); return; }
                } else if (samplingMode === 'frames') {
                    samplingValue = parseInt(samplingFramesInputWide.value, 10);
                    if (isNaN(samplingValue) || samplingValue < 1) { alert('データ取得間隔(フレーム)には1以上の整数を入力してください。'); return; }
                }

                let gridSize = parseFloat(gridSizeInputWide.value);
                if (!Number.isFinite(gridSize) || gridSize <= 0) { alert('マス目のサイズには正の数値を入力してください。'); return; }

                if (dataUnit === 'mm') {
                    gridSize /= 1000;
                }

                // Handle 3D Button State
                if (samplingMode === 'none') {
                    show3DTrajectoryBtnWide.disabled = true;
                    show3DTrajectoryBtnWide.title = "ダウンサンプリングなしの場合は3D軌跡機能は使用できません";
                    show3DTrajectoryBtnWide.classList.add('opacity-50', 'cursor-not-allowed');
                } else {
                    show3DTrajectoryBtnWide.disabled = false;
                    show3DTrajectoryBtnWide.title = "";
                    show3DTrajectoryBtnWide.classList.remove('opacity-50', 'cursor-not-allowed');
                }

                loadingDiv.classList.remove('hidden');
                loadingText.textContent = "解析中...";
                invalidateAnalysisWide();
                const revision = analysisRevisionWide;

                const done = wideTool.begin();
                setTimeout(() => {
                    try {
                        if (revision !== analysisRevisionWide) return;
                        const axes = ['X', 'Y', 'Z'];
                        const horizontalAxes = axes.filter(ax => ax !== verticalAxis);
                        const hAxis1 = horizontalAxes[0];
                        const hAxis2 = horizontalAxes[1];

                        const samplingParams = { mode: samplingMode, value: samplingValue };
                        // Numeric or identical legend names must never reorder series or their 2D/3D colors.
                        const sources = selectedBodies.map(({ filename, bodyName }, i) => ({ filename, bodyName, label: 'series-' + i }));
                        const samples = sampleAllDataWide(sources, samplingParams, dataUnit, invertZ, autoUnitCheckboxWide.checked);
                        const heatmap = calculateHeatmapGridWide(samples, gridSize, hAxis1, hAxis2);
                        if (!heatmap.gridInfo) throw new Error('指定した条件で有効な座標が見つかりませんでした。');
                        // Keep the projected center and axes with the grid that produced them.
                        const dataCenter = calculateDataCenterWide([].concat(...Object.values(samples)), verticalAxis);
                        lastSeriesWide = selectedBodies.map(series => ({
                            ...series,
                            fallbackUnit: autoUnitCheckboxWide.checked && !fileDataStoreWide[series.filename].unitDetection.unit ? dataUnit : null
                        }));
                        lastSampledDataWide = samples;
                        lastHeatmapGridWide = { ...heatmap, hAxis1, hAxis2, verticalAxis, dataCenter, area: null };
                        drawTrajectoryWide(lastSampledDataWide, hAxis1, hAxis2, verticalAxis);
                        heatmapMaxValueWide.textContent = lastHeatmapGridWide.maxCount;

                        if (dataUnit === 'mm') {
                            centerXInputWide.value = (dataCenter.x * 1000).toFixed(2);
                            centerYInputWide.value = (dataCenter.y * 1000).toFixed(2);
                        } else {
                            centerXInputWide.value = dataCenter.x.toFixed(2);
                            centerYInputWide.value = dataCenter.y.toFixed(2);
                        }

                        centerXLabelWide.textContent = `${hAxis1}:`;
                        centerYLabelWide.textContent = `−${hAxis2}:`;

                        document.getElementById('analysis-notice-wide').textContent = '';
                        resultsCardWide.classList.remove('hidden');
                        switchViewWide('trajectory');
                        setTimeout(() => {
                            if (revision === analysisRevisionWide) resultsCardWide.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }, 100);
                    } catch (error) {
                        invalidateAnalysisWide();
                        alert(`解析エラー: ${error.message}`);
                    } finally {
                        loadingDiv.classList.add('hidden');
                        done();
                    }
                }, 50);
            }

            function sampleAllDataWide(selectedBodies, samplingParams, dataUnit, invertZ, automaticUnits = false) {
                const result = Object.create(null);
                selectedBodies.forEach(({ filename, bodyName, label }) => {
                    let uniqueKey = label;
                    let duplicate = 2;
                    while (Object.hasOwn(result, uniqueKey)) uniqueKey = `${label} (${duplicate++})`;
                    result[uniqueKey] = [];
                    const { rawData, rigidBodyInfo, unitDetection } = fileDataStoreWide[filename];
                    const sourceUnit = automaticUnits && unitDetection && unitDetection.unit ? unitDetection.unit : dataUnit;
                    const info = rigidBodyInfo[bodyName];
                    if (!info) return;

                    const mode = samplingParams.mode;
                    const val = samplingParams.value;

                    let nextSampleTime = 0;

                    for (let i = 0; i < rawData.length; i++) {
                        const row = rawData[i];
                        const time = parseFloat(row[1]);
                        if (!Number.isFinite(time)) continue;

                        let shouldSample = false;
                        if (mode === 'none') {
                            shouldSample = true;
                        } else if (mode === 'frames') {
                            // Raw data includes index, so i is index relative to start of data
                            // Actually rawData is sliced. i is 0-based index.
                            shouldSample = (i % val === 0);
                        } else { // seconds
                            if (time + 1e-9 >= nextSampleTime) {
                                shouldSample = true;
                                nextSampleTime = time + val;
                            }
                        }

                        if (shouldSample) {
                            let x = parseFloat(row[info.xIndex]);
                            let y = parseFloat(row[info.yIndex]);
                            let z = parseFloat(row[info.zIndex]);

                            if (sourceUnit === 'mm') {
                                x /= 1000;
                                y /= 1000;
                                z /= 1000;
                            }

                            if (invertZ) {
                                z = -z;
                            }

                            if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
                                result[uniqueKey].push({ t: time, x: x, y: y, z: z });
                            }
                        }
                    }
                });
                return result;
            }

            function hexToRgb(hex) {
                let r = 0, g = 0, b = 0;
                if (hex.length == 4) {
                    r = "0x" + hex[1] + hex[1];
                    g = "0x" + hex[2] + hex[2];
                    b = "0x" + hex[3] + hex[3];
                } else if (hex.length == 7) {
                    r = "0x" + hex[1] + hex[2];
                    g = "0x" + hex[3] + hex[4];
                    b = "0x" + hex[5] + hex[6];
                }
                return { r: +r, g: +g, b: +b };
            }

            function rgbToHsl(r, g, b) {
                r /= 255, g /= 255, b /= 255;
                let max = Math.max(r, g, b), min = Math.min(r, g, b);
                let h, s, l = (max + min) / 2;
                if (max == min) {
                    h = s = 0; // achromatic
                } else {
                    let d = max - min;
                    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
                    switch (max) {
                        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
                        case g: h = (b - r) / d + 2; break;
                        case b: h = (r - g) / d + 4; break;
                    }
                    h /= 6;
                }
                return { h, s, l };
            }

            function hslToRgb(h, s, l) {
                let r, g, b;
                if (s == 0) {
                    r = g = b = l; // achromatic
                } else {
                    const hue2rgb = (p, q, t) => {
                        if (t < 0) t += 1;
                        if (t > 1) t -= 1;
                        if (t < 1 / 6) return p + (q - p) * 6 * t;
                        if (t < 1 / 2) return q;
                        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
                        return p;
                    };
                    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
                    const p = 2 * l - q;
                    r = hue2rgb(p, q, h + 1 / 3);
                    g = hue2rgb(p, q, h);
                    b = hue2rgb(p, q, h - 1 / 3);
                }
                return `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`;
            }

            function getColorForHeight(value, min, max, baseColorHex) {
                const { r, g, b } = hexToRgb(baseColorHex);
                const { h, s } = rgbToHsl(r, g, b);

                if (min === max) {
                    return hslToRgb(h, s, 0.2); // Return a dark shade if no height difference
                }

                const ratio = (value - min) / (max - min);
                const lightness = 0.2 + ratio * 0.65; // Interpolate lightness from 20% to 85%

                return hslToRgb(h, s, lightness);
            }

            function drawTrajectoryWide(data, hAxis1, hAxis2, verticalAxis = verticalAxisSelectWide.value) {
                const ctx = document.getElementById('trajectory-chart-wide').getContext('2d');
                if (trajectoryChartWide) trajectoryChartWide.destroy();

                const legendContainer = document.getElementById('height-legend-wide');
                const showHeightInfo = document.getElementById('height-info-checkbox-wide').checked;
                let minHeight = Infinity;
                let maxHeight = -Infinity;
                const heightKey = verticalAxis.toLowerCase();

                if (showHeightInfo) {
                    Object.values(data).forEach(points => {
                        points.forEach(p => {
                            const height = p[heightKey];
                            if (height < minHeight) minHeight = height;
                            if (height > maxHeight) maxHeight = height;
                        });
                    });
                }

                const datasets = Object.keys(data).map((uniqueKey, index) => {
                    const baseColor = seriesColor(index);
                    const baseProps = {
                        label: lastSeriesWide[index].label,
                        data: data[uniqueKey].map(p => ({ x: p[hAxis1.toLowerCase()], y: -p[hAxis2.toLowerCase()] })),
                        showLine: true,
                        tension: 0.1,
                        borderWidth: showHeightInfo ? 1 : 2,
                    };

                    if (showHeightInfo) {
                        const pointColors = data[uniqueKey].map(p => getColorForHeight(p[heightKey], minHeight, maxHeight, baseColor));
                        const { r, g, b } = hexToRgb(baseColor);
                        return {
                            ...baseProps,
                            borderColor: `rgba(${r}, ${g}, ${b}, 0.6)`,
                            pointBackgroundColor: pointColors,
                            pointBorderColor: pointColors,
                            pointRadius: 3,
                        };
                    } else {
                        return {
                            ...baseProps,
                            borderColor: baseColor,
                            backgroundColor: baseColor,
                            pointRadius: 2,
                        };
                    }
                });

                const options = plotOptions('剛体の移動軌跡', `${hAxis1}座標 (m)`, `${hAxis2}座標 (m)`, !showHeightInfo);
                if (showHeightInfo) {
                    options.plugins.title.padding.bottom = 38;
                    legendContainer.classList.remove('hidden');
                    document.getElementById('height-legend-min-wide').textContent = minHeight.toFixed(2);
                    document.getElementById('height-legend-max-wide').textContent = maxHeight.toFixed(2);
                    const gradientEl = document.getElementById('height-legend-gradient-wide');

                    // For multiple hues, the common height cue is lightness.
                    const ramp = datasets.length === 1 ? seriesColor(0) : '#808080';
                    const dark = getColorForHeight(minHeight, minHeight, maxHeight, ramp);
                    const light = getColorForHeight(maxHeight, minHeight, maxHeight, ramp);
                    gradientEl.style.background = `linear-gradient(to right, ${dark}, ${light})`;
                } else {
                    legendContainer.classList.add('hidden');
                }

                const allPoints = [].concat(...datasets.map(d => d.data));
                if (allPoints.length > 0) {
                    const { minX, maxX, minY, maxY } = pointBounds(allPoints, p => p.x, p => p.y);
                    const rangeX = maxX - minX, rangeY = maxY - minY;
                    const maxRange = Math.max(rangeX, rangeY, 0.1) * 1.1;
                    const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
                    Object.assign(options.scales.x, { min: midX - maxRange / 2, max: midX + maxRange / 2 });
                    Object.assign(options.scales.y, { min: midY - maxRange / 2, max: midY + maxRange / 2 });
                }
                trajectoryChartWide = new Chart(ctx, {
                    type: 'scatter', data: { datasets }, options, plugins: [fitPlotLegend]
                });
            }

            function draw3DTrajectory(data) {
                const container = document.getElementById('trajectory-3d-container-wide');
                if (!container) return;
                disposeTrajectory3D();
                container.innerHTML = '';

                const scene = new THREE.Scene();
                scene.background = new THREE.Color(0xf1f5f9);

                const camera = new THREE.PerspectiveCamera(75, container.clientWidth / container.clientHeight, 0.1, 10000);
                const renderer = new THREE.WebGLRenderer({ antialias: true });
                renderer.setSize(container.clientWidth, container.clientHeight);
                container.appendChild(renderer.domElement);

                const controls = new THREE.OrbitControls(camera, renderer.domElement);
                controls.enableDamping = true;
                controls.dampingFactor = 0.05;

                // Add lights to the scene
                const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
                scene.add(ambientLight);
                const directionalLight = new THREE.DirectionalLight(0xffffff, 0.8);
                directionalLight.position.set(50, 50, 50);
                scene.add(directionalLight);

                const allPoints = Object.values(data).flat();
                // Select one drawing method for the whole view. Per-body switching
                // made short tracks thick tubes next to long, thin line tracks.
                const useLineTrajectories = allPoints.length > 5000;

                if (allPoints.length > 1) {
                    Object.values(data).forEach((pointsData, index) => {
                        const points = pointsData.map(p => new THREE.Vector3(p.x, p.y, p.z));
                        if (points.length < 2) return;

                        if (useLineTrajectories) {
                            // Keep every trajectory vertex without generating a
                            // many-sided tube around hundreds of thousands of points.
                            const geometry = new THREE.BufferGeometry().setFromPoints(points);
                            const material = new THREE.LineBasicMaterial({ color: seriesColor(index) });
                            scene.add(new THREE.Line(geometry, material));
                        } else {
                            const curve = new THREE.CatmullRomCurve3(points);
                            const tubeGeometry = new THREE.TubeGeometry(curve, points.length * 2, 0.05, 8, false);
                            const tubeMaterial = new THREE.MeshStandardMaterial({
                                color: seriesColor(index),
                                metalness: 0.5,
                                roughness: 0.5
                            });
                            scene.add(new THREE.Mesh(tubeGeometry, tubeMaterial));
                        }
                    });

                    const boundingBox = new THREE.Box3().setFromPoints(allPoints);
                    const center = new THREE.Vector3();
                    boundingBox.getCenter(center);
                    const size = new THREE.Vector3();
                    boundingBox.getSize(size);

                    const maxDim = Math.max(size.x, size.y, size.z, 0.1);
                    const fov = camera.fov * (Math.PI / 180);
                    const cameraDistance = Math.abs(maxDim / (2 * Math.tan(fov / 2)));

                    const offset = cameraDistance * 1.2;
                    camera.position.set(center.x, center.y, center.z + Math.max(offset, 5));

                    camera.near = cameraDistance / 100;
                    camera.far = cameraDistance * 100;
                    camera.updateProjectionMatrix();

                    controls.target.copy(center);
                    controls.update();

                    const gridHelper = new THREE.GridHelper(Math.ceil(maxDim * 1.5) || 10, 20, 0xcccccc, 0xcccccc);
                    gridHelper.position.y = boundingBox.min.y;
                    scene.add(gridHelper);

                } else {
                    camera.position.set(0, 5, 10);
                    controls.target.set(0, 0, 0);
                    const gridHelper = new THREE.GridHelper(20, 20, 0xcccccc, 0xcccccc);
                    scene.add(gridHelper);
                }

                let animationId = null;
                let running = false;
                function animate() {
                    animationId = null;
                    if (!running) return;
                    controls.update();
                    renderer.render(scene, camera);
                    animationId = requestAnimationFrame(animate);
                }

                const resizeObserver = new ResizeObserver(entries => {
                    if (entries.length === 0) return;
                    const { width, height } = entries[0].contentRect;
                    if (width <= 0 || height <= 0) return;
                    camera.aspect = width / height;
                    camera.updateProjectionMatrix();
                    renderer.setSize(width, height);
                });

                resizeObserver.observe(container);
                trajectory3DSession = {
                    start() {
                        if (running) return;
                        running = true;
                        if (container.clientWidth > 0 && container.clientHeight > 0) {
                            camera.aspect = container.clientWidth / container.clientHeight;
                            camera.updateProjectionMatrix();
                            renderer.setSize(container.clientWidth, container.clientHeight);
                        }
                        animationId = requestAnimationFrame(animate);
                    },
                    stop() {
                        running = false;
                        if (animationId !== null) cancelAnimationFrame(animationId);
                        animationId = null;
                    },
                    destroy() {
                        this.stop();
                        resizeObserver.disconnect();
                        controls.dispose();
                        scene.traverse(object => {
                            if (object.geometry) object.geometry.dispose();
                            if (object.material) {
                                for (const material of (Array.isArray(object.material) ? object.material : [object.material])) material.dispose();
                            }
                        });
                        renderer.dispose();
                        if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
                    }
                };
                syncTrajectoryVisibility();
            }

            function calculateHeatmapGridWide(data, gridSize, hAxis1, hAxis2) {
                const hAxis1Lower = hAxis1.toLowerCase();
                const hAxis2Lower = hAxis2.toLowerCase();
                const allPoints = [].concat(...Object.values(data));
                if (allPoints.length === 0) return { grid: [], maxCount: 0, gridInfo: null };

                const { minX, maxX, minY, maxY } = pointBounds(allPoints, p => p[hAxis1Lower], p => -p[hAxis2Lower]);
                const rangeX = maxX - minX, rangeY = maxY - minY;
                const maxRange = Math.max(rangeX, rangeY, 0.1);
                const midX = (minX + maxX) / 2, midY = (minY + maxY) / 2;
                const gridMinX = midX - maxRange / 2, gridMinY = midY - maxRange / 2;
                const divisions = Math.ceil(maxRange / gridSize);
                const cols = Math.max(1, divisions), rows = Math.max(1, divisions);
                if (!Number.isFinite(divisions) || rows * cols > 1000000) {
                    throw new Error('ヒートマップのセル数が多すぎます。グリッドサイズを大きくして100万セル以下にしてください。');
                }

                const grid = Array(rows).fill(0).map(() => Array(cols).fill(0));
                let maxCount = 0;
                // Count distinct sampled timestamps, including in frame/none
                // modes. A hidden seconds input must not change the result.
                allPoints.sort((a, b) => a.t - b.t);
                let currentTime;
                const visitedCells = new Set();
                for (const point of allPoints) {
                    if (point.t !== currentTime) { visitedCells.clear(); currentTime = point.t; }
                    const x = (point[hAxis1Lower] - gridMinX) / gridSize;
                    const y = (-point[hAxis2Lower] - gridMinY) / gridSize;
                    // Include the outer maximum boundary in the final cell.
                    const c = Math.min(cols - 1, Math.floor(x));
                    const r = Math.min(rows - 1, Math.floor(y));
                    if (c < 0 || r < 0 || x > cols + 1e-9 || y > rows + 1e-9) continue;
                    const cell = r * cols + c;
                    if (visitedCells.has(cell)) continue;
                    visitedCells.add(cell);
                    grid[r][c]++;
                    if (grid[r][c] > maxCount) maxCount = grid[r][c];
                }
                const gridInfo = { gridMinX, gridMinY, rows, cols, gridSize };
                return { grid, maxCount, gridInfo };
            }

            function drawHeatmapCanvasWide() {
                if (!lastHeatmapGridWide) return;
                const { grid, maxCount, gridInfo, area } = lastHeatmapGridWide;
                const canvas = heatmapCanvas;
                const container = document.getElementById('heatmap-container-wide');
                if (!container) return;
                const ctx = canvas.getContext('2d');
                canvas.width = container.clientWidth;
                canvas.height = container.clientHeight;
                ctx.clearRect(0, 0, canvas.width, canvas.height);
                const rows = grid.length;
                if (rows === 0 || grid[0].length === 0) return;
                const cols = grid[0].length;
                const cellWidth = canvas.width / cols, cellHeight = canvas.height / rows;
                if (maxCount > 0) {
                    for (let r = 0; r < rows; r++) {
                        for (let c = 0; c < cols; c++) {
                            const count = grid[r][c];
                            if (count > 0) {
                                const value = count / maxCount;
                                ctx.fillStyle = getColorForValueWide(value);
                                ctx.fillRect(c * cellWidth, (rows - 1 - r) * cellHeight, cellWidth + 1, cellHeight + 1);
                            }
                        }
                    }
                }
                if (area) drawCoverageAreaWide(ctx, gridInfo, area);
            }

            function getColorForValueWide(value) {
                // Blue -> Cyan -> Green -> Yellow -> Red
                const colors = [
                    { r: 0, g: 0, b: 255 }, // Blue
                    { r: 0, g: 255, b: 255 }, // Cyan
                    { r: 0, g: 255, b: 0 },   // Green
                    { r: 255, g: 255, b: 0 },   // Yellow
                    { r: 255, g: 0, b: 0 }    // Red
                ];

                const segment = 1 / (colors.length - 1);
                const index = Math.min(Math.floor(value / segment), colors.length - 2);
                const t = (value - (index * segment)) / segment;

                const r = colors[index].r + t * (colors[index + 1].r - colors[index].r);
                const g = colors[index].g + t * (colors[index + 1].g - colors[index].g);
                const b = colors[index].b + t * (colors[index + 1].b - colors[index].b);

                return `rgb(${r}, ${g}, ${b})`;
            }

            function switchViewWide(viewName) {
                trajectoryViewWide.classList.add('hidden');
                heatmapViewWide.classList.add('hidden');
                trajectory3DViewWide.classList.add('hidden');
                showTrajectoryBtnWide.ariaPressed = String(viewName === 'trajectory');
                showHeatmapBtnWide.ariaPressed = String(viewName === 'heatmap');
                show3DTrajectoryBtnWide.ariaPressed = String(viewName === '3d-trajectory');
                syncTrajectoryVisibility();

                if (viewName === 'trajectory') {
                    trajectoryViewWide.classList.remove('hidden');
                } else if (viewName === 'heatmap') {
                    heatmapViewWide.classList.remove('hidden');
                    drawHeatmapCanvasWide();
                } else if (viewName === '3d-trajectory') {
                    trajectory3DViewWide.classList.remove('hidden');
                    if (lastSampledDataWide && !is3DTrajectoryRendered) {
                        setTimeout(() => { // Use setTimeout to ensure the container is fully visible
                            if (!lastSampledDataWide || is3DTrajectoryRendered || trajectory3DViewWide.classList.contains('hidden')) return;
                            draw3DTrajectory(lastSampledDataWide);
                            is3DTrajectoryRendered = true;
                        }, 50);
                    }
                }
                syncTrajectoryVisibility();
            }

            function calculateDataCenterWide(allPoints, verticalAxis = verticalAxisSelectWide.value) {
                if (allPoints.length === 0) return { x: 0, y: 0 };
                const axes = ['X', 'Y', 'Z'].filter(axis => axis !== verticalAxis);
                const sumX = allPoints.reduce((sum, p) => sum + p[axes[0].toLowerCase()], 0);
                const sumY = allPoints.reduce((sum, p) => sum - p[axes[1].toLowerCase()], 0);
                return { x: sumX / allPoints.length, y: sumY / allPoints.length };
            }

            function calculateCoverageWide(grid, gridInfo, shape, size, centerX, centerY) {
                const { gridMinX, gridMinY, rows, cols, gridSize } = gridInfo;
                const originX = gridMinX + gridSize / 2, originY = gridMinY + gridSize / 2;
                const half = shape === 'circle' ? size : size / 2;
                const firstRow = Math.ceil((centerY - half - originY) / gridSize - 1e-9);
                const lastRow = Math.floor((centerY + half - originY) / gridSize + 1e-9);
                let totalCells = 0;
                if (shape === 'square') {
                    const firstCol = Math.ceil((centerX - half - originX) / gridSize - 1e-9);
                    const lastCol = Math.floor((centerX + half - originX) / gridSize + 1e-9);
                    totalCells = Math.max(0, lastCol - firstCol + 1) * Math.max(0, lastRow - firstRow + 1);
                } else {
                    if (lastRow - firstRow > 2000000) throw new Error('基準範囲に対してグリッドが細かすぎます。マス目を大きくしてください。');
                    // Count one row at a time across the entire reference area.
                    // Empty cells outside the trajectory grid need no allocation.
                    for (let r = firstRow; r <= lastRow; r++) {
                        const dy = originY + r * gridSize - centerY;
                        const width = Math.sqrt(Math.max(0, size * size - dy * dy));
                        const firstCol = Math.ceil((centerX - width - originX) / gridSize - 1e-9);
                        const lastCol = Math.floor((centerX + width - originX) / gridSize + 1e-9);
                        totalCells += Math.max(0, lastCol - firstCol + 1);
                    }
                }
                let reachedCells = 0;
                for (let r = 0; r < rows; r++) {
                    for (let c = 0; c < cols; c++) {
                        if (grid[r][c] <= 0) continue;
                        const dx = originX + c * gridSize - centerX;
                        const dy = originY + r * gridSize - centerY;
                        const inside = shape === 'circle'
                            ? dx * dx + dy * dy <= size * size + gridSize * gridSize * 1e-9
                            : Math.abs(dx) <= half + gridSize * 1e-9 && Math.abs(dy) <= half + gridSize * 1e-9;
                        if (inside) reachedCells++;
                    }
                }
                return { totalCells, reachedCells, coverage: totalCells ? reachedCells / totalCells * 100 : 0 };
            }

            function calculateAndDisplayCoverageWide() {
                if (!lastHeatmapGridWide || !lastHeatmapGridWide.gridInfo) {
                    alert('先にデータを解析してください。');
                    return;
                }

                const { grid, gridInfo, dataCenter } = lastHeatmapGridWide;
                const shape = document.querySelector('input[name="area-shape-wide"]:checked').value;
                const scale = selectedDataUnitWide === 'mm' ? 1000 : 1;
                const size = parseFloat(areaSizeInputWide.value) / scale;
                if (!Number.isFinite(size) || size <= 0) {
                    alert('基準範囲のサイズには正の数値を入力してください。');
                    return;
                }

                let { x: centerX, y: centerY } = dataCenter;
                if (document.querySelector('input[name="center-type-wide"]:checked').value === 'custom') {
                    centerX = parseFloat(centerXInputWide.value) / scale;
                    centerY = parseFloat(centerYInputWide.value) / scale;
                    if (!Number.isFinite(centerX) || !Number.isFinite(centerY)) {
                        alert('中心座標には有効な数値を入力してください。');
                        return;
                    }
                }

                let coverage;
                try { ({ coverage } = calculateCoverageWide(grid, gridInfo, shape, size, centerX, centerY)); }
                catch (error) { alert(error.message); return; }
                coverageResultElWide.textContent = coverage.toFixed(2);
                lastHeatmapGridWide.area = { shape, size, centerX, centerY };
                switchViewWide('heatmap');
            }

            function drawCoverageAreaWide(ctx, gridInfo, area) {
                const { gridMinX, gridMinY, rows, cols, gridSize } = gridInfo;
                const { shape, size, centerX, centerY } = area;
                const sx = heatmapCanvas.width / (cols * gridSize);
                const sy = heatmapCanvas.height / (rows * gridSize);
                const x = (centerX - gridMinX) * sx;
                const y = heatmapCanvas.height - (centerY - gridMinY) * sy;
                ctx.strokeStyle = '#0d9488';
                ctx.lineWidth = 2;
                ctx.setLineDash([5, 5]);
                if (shape === 'circle') {
                    ctx.beginPath();
                    ctx.ellipse(x, y, size * sx, size * sy, 0, 0, 2 * Math.PI);
                    ctx.stroke();
                } else {
                    ctx.strokeRect(x - size * sx / 2, y - size * sy / 2, size * sx, size * sy);
                }
                ctx.setLineDash([]);
            }

            async function handleDownloadWide(event) {
                const { target, format } = event.target.dataset;
                const element = document.getElementById(target);
                if (!element) return;

                loadingDiv.classList.remove('hidden');
                loadingText.textContent = "画像を生成中...";

                await new Promise(resolve => setTimeout(resolve, 100));

                try {
                    const includeHeight = target === 'trajectory-chart-wide' && heightInfoCheckboxWide.checked;
                    const canvas = await html2canvas(includeHeight ? element.parentElement : element, { backgroundColor: '#ffffff', scale: 2 });
                    const image = canvas.toDataURL('image/png', 1.0);

                    if (format === 'png') {
                        const link = document.createElement('a');
                        link.href = image;
                        link.download = `${target}.png`;
                        link.click();
                    } else if (format === 'pdf') {
                        const { jsPDF } = window.jspdf;
                        const orientation = canvas.width > canvas.height ? 'landscape' : 'portrait';
                        const pdf = new jsPDF({ orientation, unit: 'px', format: [canvas.width, canvas.height] });
                        pdf.addImage(image, 'PNG', 0, 0, canvas.width, canvas.height);
                        pdf.save(`${target}.pdf`);
                    }
                } catch (error) {
                    console.error("Download failed:", error);
                    alert("画像の生成に失敗しました。");
                } finally {
                    loadingDiv.classList.add('hidden');
                }
            }

            // --- DISTANCE MEASUREMENT TOOL SCRIPT ---
            const csvFilesDistance = document.getElementById('csv-files-distance');
            const fileNameDistance = document.getElementById('file-name-distance');
            const analysisTypeDistanceRadios = document.querySelectorAll('input[name="analysis-type-distance"]');
            const samplingRateDistance = document.getElementById('sampling-rate-distance');
            const enableDownsamplingCheckbox = document.getElementById('enable-downsampling-distance');
            const samplingRateContainer = document.getElementById('sampling-rate-container-distance');
            const dataUnitDistanceRadios = document.querySelectorAll('input[name="data-unit-distance"]');
            const pairSelectionArea = document.getElementById('pair-selection-area');
            const pairListContainer = document.getElementById('pair-list-container');
            const addPairBtn = document.getElementById('add-pair-btn');
            const analyzeBtnDistance = document.getElementById('analyze-btn-distance');
            const resultsCardDistance = document.getElementById('results-card-distance');
            const distanceResults = document.getElementById('distance-results');
            const distanceNote = document.getElementById('distance-note');
            const distanceUnitNote = document.getElementById('distance-unit-note');
            // Screening heuristics, not tolerances or an estimate of measurement accuracy.
            const distanceLimits = { rms: 2, max: 10 }; // mm

            let fileDataStoreDistance = null;
            let pairCount = 0;

            if (csvFilesDistance) {
                csvFilesDistance.addEventListener('change', handleFileSelectDistance);
                addPairBtn.addEventListener('click', addPairRow);
                analyzeBtnDistance.addEventListener('click', calculateDistance);
                analysisTypeDistanceRadios.forEach(radio => radio.addEventListener('change', updatePairSelectors));
                dataUnitDistanceRadios.forEach(radio => radio.addEventListener('change', updateDistanceUnitNote));
                pairListContainer.addEventListener('change', hideDistanceResults);
                samplingRateDistance.addEventListener('input', hideDistanceResults);
                enableDownsamplingCheckbox.addEventListener('change', (e) => {
                    samplingRateContainer.classList.toggle('hidden', !e.target.checked);
                    hideDistanceResults();
                });
            }

            let parseVersionDistance = 0;
            const distanceTool = registerDataTool('distance-measurement', () => !!fileDataStoreDistance, clearDistance);

            function hideDistanceResults() {
                resultsCardDistance.classList.add('hidden');
                distanceResults.replaceChildren();
                distanceNote.textContent = '';
            }

            function updateDistanceUnitNote() {
                hideDistanceResults();
                const unit = fileDataStoreDistance?.headerUnit;
                const selected = document.querySelector('input[name="data-unit-distance"]:checked').value;
                distanceUnitNote.textContent = unit && unit !== selected ? `CSVに記載された単位は ${unit} です。設定を確認してください。` : '';
            }

            function clearDistance() {
                parseVersionDistance++;
                fileDataStoreDistance = null;
                csvFilesDistance.value = '';
                fileNameDistance.textContent = '';
                pairListContainer.replaceChildren();
                pairCount = 0;
                pairSelectionArea.classList.add('hidden');
                hideDistanceResults();
                distanceUnitNote.textContent = '';
                updateAnalyzeButtonState();
            }

            function handleFileSelectDistance(event) {
                const file = event.target.files[0];
                if (!file) return;
                const done = distanceTool.begin();
                const version = ++parseVersionDistance;
                fileDataStoreDistance = null;
                pairSelectionArea.classList.add('hidden');
                hideDistanceResults();
                distanceUnitNote.textContent = '';

                fileNameDistance.textContent = file.name;
                loadingDiv.classList.remove('hidden');
                loadingText.textContent = "ファイルを読み込み中...";

                MocapCsv.parse(file, {
                    mode: 'distance',
                    complete: (results) => {
                        if (version !== parseVersionDistance) return;
                        try {
                            fileDataStoreDistance = parseHeaderDistance(results.data);
                            // A static recording has too little movement to infer its unit from the range.
                            const detected = MocapCsv.detectLengthUnit(results.data, { headerOnly: true });
                            if (detected.source === 'header') {
                                fileDataStoreDistance.headerUnit = detected.unit;
                                dataUnitDistanceRadios.forEach(radio => { radio.checked = radio.value === detected.unit; });
                            }
                            pairSelectionArea.classList.remove('hidden');
                            // Initialize with one pair row if empty
                            if (pairCount === 0) addPairRow();
                            updatePairSelectors(); // Populate selectors
                        } catch (error) {
                            alert(`解析エラー: ${error.message}`);
                            clearDistance();
                        } finally {
                            loadingDiv.classList.add('hidden');
                        }
                    },
                    error: (error) => {
                        if (version !== parseVersionDistance) return;
                        alert(`ファイルの読み込みに失敗しました: ${error.message}`);
                        clearDistance();
                        loadingDiv.classList.add('hidden');
                    }
                }).finally(done);
            }

            function parseHeaderDistance(data) {
                // Robust parsing for both Rigid Bodies and Markers
                let typeRowIndex = -1, nameRowIndex = -1, propertyRowIndex = -1, dataHeaderRowIndex = -1;
                let localSpace = false;
                let idRow = [];
                for (let i = 0; i < Math.min(20, data.length); i++) {
                    const row = data[i];
                    if (!row || row.length < 2) continue;
                    if (typeRowIndex < 0) {
                        const space = row.indexOf('Coordinate Space');
                        if (space >= 0) localSpace = String(row[space + 1]).trim().toLowerCase() === 'local';
                    }
                    if (row[1] === 'Type') typeRowIndex = i;
                    if (row[1] === 'Name') nameRowIndex = i;
                    if (row[1] === 'ID') idRow = row;
                    if (row.includes('Position')) propertyRowIndex = i;
                    if (row[0] === 'Frame' && row[1] === 'Time (Seconds)') {
                        dataHeaderRowIndex = i;
                        break;
                    }
                }

                if ([typeRowIndex, nameRowIndex, propertyRowIndex, dataHeaderRowIndex].includes(-1)) {
                    throw new Error("CSVのヘッダー形式を認識できませんでした。");
                }

                const typeRow = data[typeRowIndex];
                const nameRow = data[nameRowIndex];
                const propertyRow = data[propertyRowIndex];
                const dataHeaderRow = data[dataHeaderRowIndex];
                const dataStartIndex = dataHeaderRowIndex + 1;

                // Refined loop to ensure we only pick up the start of a triplet
                const uniqueObjects = { rigidBodies: [], markers: [] };
                const nameCounts = new Map(), usedNames = new Set();
                function uniqueName(group, name) {
                    const prefix = group + ':';
                    const count = (nameCounts.get(prefix + name) || 0) + 1;
                    nameCounts.set(prefix + name, count);
                    let result = count === 1 ? name : name + ' (' + count + ')';
                    while (usedNames.has(prefix + result)) result += ' (2)';
                    usedNames.add(prefix + result);
                    return result;
                }
                for (let i = 2; i < typeRow.length; i++) {
                    if (propertyRow[i] === 'Position' && dataHeaderRow[i].toUpperCase() === 'X') {
                        const type = typeRow[i];
                        const name = nameRow[i];
                        const xIndex = i;
                        const yIndex = i + 1;
                        const zIndex = i + 2;

                        // Verify Y and Z exist
                        if (yIndex < dataHeaderRow.length && dataHeaderRow[yIndex].toUpperCase() === 'Y' &&
                            zIndex < dataHeaderRow.length && dataHeaderRow[zIndex].toUpperCase() === 'Z') {

                            const obj = { name, xIndex, yIndex, zIndex };
                            if (type === 'Rigid Body') {
                                obj.name = uniqueName('body', name);
                                uniqueObjects.rigidBodies.push(obj);
                            } else if (type === 'Marker' || type === 'Rigid Body Marker') {
                                obj.localMarker = localSpace && type === 'Rigid Body Marker';
                                // In a Local export, only points with the same parent ID share an origin.
                                if (obj.localMarker) obj.parentId = String(idRow[i] ?? '').trim();
                                obj.name = uniqueName('marker', name);
                                uniqueObjects.markers.push(obj);
                            }
                        }
                    }
                }

                // The CSV worker already filters rows without a finite timestamp.
                const rows = data.slice(dataStartIndex);
                const rawData = rows.value ? rows : rows.filter(row => row.length > 1 && row[1] !== '');

                return { objects: uniqueObjects, rawData };
            }

            function addPairRow() {
                if (pairCount >= 5) {
                    alert("最大5件まで選択できます。");
                    return;
                }
                pairCount++;
                hideDistanceResults();

                const rowId = `pair-row-${Date.now()}`;
                const div = document.createElement('div');
                div.className = 'pair-row flex items-center space-x-4';
                div.id = rowId;
                div.innerHTML = `
                    <span class="font-medium text-slate-500 text-sm w-6">#${pairCount}</span>
                    <div class="flex-1 grid grid-cols-2 gap-4">
                        <div>
                            <label for="${rowId}-a" class="block text-xs text-slate-500 mb-1">点A</label>
                            <select id="${rowId}-a" class="pair-select-a block w-full bg-white border-slate-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500 text-sm max-w-xs"></select>
                        </div>
                        <div>
                            <label for="${rowId}-b" class="block text-xs text-slate-500 mb-1">点B</label>
                            <select id="${rowId}-b" class="pair-select-b block w-full bg-white border-slate-300 rounded-md shadow-sm py-2 px-3 focus:outline-none focus:ring-1 focus:ring-blue-500 focus:border-blue-500 text-sm max-w-xs"></select>
                        </div>
                    </div>
                    <button type="button" class="text-red-500 hover:text-red-700" aria-label="このペアを削除" onclick="removePairRow('${rowId}')">
                        <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd" /></svg>
                    </button>
                `;
                pairListContainer.appendChild(div);

                // Populate the new selects if data is loaded
                if (fileDataStoreDistance) {
                    updateSelectOptions(div.querySelector('.pair-select-a'));
                    updateSelectOptions(div.querySelector('.pair-select-b'));
                }

                updateAnalyzeButtonState();
            }

            // Expose remove function to global scope
            window.removePairRow = function (rowId) {
                const row = document.getElementById(rowId);
                if (row) {
                    row.remove();
                    pairCount--;
                    hideDistanceResults();
                    // Renumber rows? Optional but looks nicer
                    document.querySelectorAll('#pair-list-container .pair-row').forEach((row, index) => {
                        row.querySelector('span').textContent = `#${index + 1}`;
                    });
                    updateAnalyzeButtonState();
                }
            };

            function updateAnalyzeButtonState() {
                analyzeBtnDistance.disabled = pairCount === 0 || !fileDataStoreDistance;
            }

            function updatePairSelectors() {
                hideDistanceResults();
                if (!fileDataStoreDistance) return;
                document.querySelectorAll('.pair-select-a, .pair-select-b').forEach(select => {
                    updateSelectOptions(select);
                });
            }

            function updateSelectOptions(selectElement) {
                const type = document.querySelector('input[name="analysis-type-distance"]:checked').value;
                const objects = fileDataStoreDistance.objects;
                const list = type === 'marker' ? objects.markers : objects.rigidBodies;

                const currentValue = selectElement.value;
                selectElement.innerHTML = '<option value="">選択してください</option>';

                list.forEach(obj => {
                    const option = document.createElement('option');
                    option.value = obj.name;
                    option.textContent = obj.localMarker ? `${obj.name}（剛体基準）` : obj.name;
                    selectElement.appendChild(option);
                });

                if (currentValue) selectElement.value = currentValue;
            }

            function calculateDistance() {
                if (!fileDataStoreDistance) return;

                const pairs = [];
                document.querySelectorAll('#pair-list-container .pair-row').forEach((row, index) => {
                    const selectA = row.querySelector('.pair-select-a');
                    const selectB = row.querySelector('.pair-select-b');
                    if (selectA.value && selectB.value) {
                        pairs.push({ number: index + 1, a: selectA.value, b: selectB.value });
                    }
                });

                if (pairs.length === 0) {
                    alert("有効なペアが選択されていません。");
                    return;
                }

                const type = document.querySelector('input[name="analysis-type-distance"]:checked').value;
                const objectList = type === 'marker' ? fileDataStoreDistance.objects.markers : fileDataStoreDistance.objects.rigidBodies;
                const isDownsampling = enableDownsamplingCheckbox.checked;
                const samplingRate = isDownsampling ? parseFloat(samplingRateDistance.value) : 0;
                const dataUnit = document.querySelector('input[name="data-unit-distance"]:checked').value;
                if (isDownsampling && !samplingRateDistance.reportValidity()) return;

                const done = distanceTool.begin();
                loadingDiv.classList.remove('hidden');
                loadingText.textContent = "解析中...";

                setTimeout(() => {
                    try {
                        const points = new Map();
                        for (const name of new Set(pairs.flatMap(pair => [pair.a, pair.b]))) {
                            const object = objectList.find(o => o.name === name);
                            if (!object) throw new Error(`測定対象「${name}」が見つかりません。`);
                            points.set(name, calculateAveragePosition(object, samplingRate, isDownsampling, dataUnit));
                        }
                        displayDistanceResults(pairs, points, isDownsampling);

                    } catch (e) {
                        console.error(e);
                        alert(`計算中にエラーが発生しました: ${e.message}`);
                    } finally {
                        loadingDiv.classList.add('hidden');
                        done();
                    }
                }, 50);
            }

            function calculateAveragePosition(objInfo, samplingRate, isDownsampling, dataUnit) {
                const rows = fileDataStoreDistance.rawData;
                const { xIndex, yIndex, zIndex, localMarker } = objInfo;
                const factor = dataUnit === 'mm' ? 1 : 1000;
                function scan(visit) {
                    if (rows.forEachPosition) return rows.forEachPosition(objInfo, visit);
                    for (const row of rows) {
                        visit(parseFloat(row[1]), parseFloat(row[xIndex]), parseFloat(row[yIndex]), parseFloat(row[zIndex]));
                    }
                }
                let validCount = 0, sampleCount = 0, nextSampleTime = -Infinity;
                let meanX = 0, meanY = 0, meanZ = 0;
                let sampleX = 0, sampleY = 0, sampleZ = 0;

                // Preserve the time grid for the distance even when an individual point is missing.
                // The motion check uses every valid frame, including those skipped by that grid.
                scan((time, x, y, z) => {
                    if (!Number.isFinite(time)) return;
                    const sample = !isDownsampling || time + 1e-9 >= nextSampleTime;
                    if (sample && isDownsampling) nextSampleTime = time + samplingRate;
                    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
                    validCount++;
                    meanX += (x - meanX) / validCount;
                    meanY += (y - meanY) / validCount;
                    meanZ += (z - meanZ) / validCount;
                    if (isDownsampling && sample) {
                        sampleCount++;
                        sampleX += (x - sampleX) / sampleCount;
                        sampleY += (y - sampleY) / sampleCount;
                        sampleZ += (z - sampleZ) / sampleCount;
                    }
                });
                if (!isDownsampling) {
                    sampleCount = validCount;
                    sampleX = meanX;
                    sampleY = meanY;
                    sampleZ = meanZ;
                }

                const mean = sampleCount ? [sampleX, sampleY, sampleZ].map(v => dataUnit === 'mm' ? v / 1000 : v) : null;
                const point = { mean, validCount, sampleCount, localMarker, parentId: objInfo.parentId };
                if (validCount < 2) return point;

                // A second pass gives the exact maximum about the final mean without storing a trajectory.
                let sumSquares = 0, maxSquare = -1, peakTime;
                scan((time, x, y, z) => {
                    if (!Number.isFinite(time)) return;
                    const dx = (x - meanX) * factor;
                    const dy = (y - meanY) * factor;
                    const dz = (z - meanZ) * factor;
                    const square = dx * dx + dy * dy + dz * dz;
                    if (!Number.isFinite(square)) return;
                    sumSquares += square;
                    if (square > maxSquare) {
                        maxSquare = square;
                        peakTime = time;
                    }
                });
                const variance = sumSquares / validCount;
                return { ...point, variance, rms: Math.sqrt(variance), max: Math.sqrt(maxSquare), peakTime };
            }

            function distanceAssessment(pair, a, b) {
                const warnings = [];
                const which = test => [test(a) && '点A', test(b) && '点B'].filter(Boolean).join('・');
                const missing = which(p => !p.validCount);
                const skipped = which(p => p.validCount && !p.sampleCount);
                const single = which(p => p.validCount === 1);
                const local = which(p => p.localMarker);
                const moving = which(p => p.rms > distanceLimits.rms);
                const outlier = which(p => p.max > distanceLimits.max && p.rms <= distanceLimits.rms);
                if (pair.a === pair.b) warnings.push('同じ点が選択されています。異なる2点を選んでください。');
                if (missing) warnings.push(`${missing}に有効な座標がありません。`);
                if (skipped) warnings.push(`${skipped}の座標が抽出したフレームにありません。ダウンサンプリングを解除してください。`);
                if (single) warnings.push(`${single}の有効なデータが1フレームしかないため、静止を判定できません。`);
                if (moving) warnings.push(`${moving}が静止していない可能性があります。対象の動きや外れ値を確認してください。`);
                if (outlier) warnings.push(`${outlier}に平均位置から大きく離れたフレームがあります。外れ値を確認してください。`);
                const sameOrigin = !local || (a.localMarker && b.localMarker && a.parentId && a.parentId === b.parentId);
                if (!sameOrigin) {
                    const reason = !a.localMarker || !b.localMarker ? '剛体基準と実験室基準の点が混在しています。'
                        : !a.parentId || !b.parentId ? '基準となる剛体のIDを確認できません。'
                        : '2点の基準となる剛体が異なります。';
                    warnings.push(reason + '実験室基準の2点か、同じ剛体を基準とする2点を選んでください。');
                } else if (local) {
                    warnings.push('2点とも同じ剛体基準の座標です。実験室内での静止は判定できません。');
                }
                const distance = sameOrigin && a.mean && b.mean && pair.a !== pair.b
                    ? Math.hypot(...a.mean.map((v, i) => v - b.mean[i])) : null;
                return { distance, warnings };
            }

            function displayDistanceResults(pairs, points, isDownsampling) {
                const columns = ['測定点', '平均座標 (X, Y, Z) [m]', 'RMS偏差 (mm)', '最大偏差 (mm)', '分散 (mm²)', '有効フレーム数'];
                const headers = columns.map(label => `<th scope="col">${label}</th>`).join('');
                const cell = (index, text, high = false) =>
                    `<td data-label="${columns[index]}"${high ? ' class="distance-high"' : ''}>${text}</td>`;
                const metric = value => value == null ? '—' : value > 0 && value < 0.01 ? '&lt;0.01' : value.toFixed(2);
                function row(side, name, point) {
                    const coords = point.mean ? point.mean.map(n => n.toFixed(4)).join(', ') : '—';
                    const highRms = point.rms > distanceLimits.rms;
                    const highMax = point.max > distanceLimits.max;
                    const time = highMax || highRms ? `<small>${point.peakTime.toFixed(3)} 秒時点</small>` : '';
                    return `<tr>
                                <th scope="row"><span>点${side}</span> ${escapeHtml(name)}${point.localMarker ? '（剛体基準）' : ''}</th>
                        ${cell(1, coords)}
                        ${cell(2, metric(point.rms), highRms)}
                        ${cell(3, metric(point.max) + time, highMax)}
                        ${cell(4, metric(point.variance))}
                        ${cell(5, point.validCount.toLocaleString('ja-JP'))}
                    </tr>`;
                }

                distanceResults.innerHTML = pairs.map(pair => {
                    const a = points.get(pair.a), b = points.get(pair.b);
                    const { distance, warnings } = distanceAssessment(pair, a, b);
                    const result = distance == null ? '<strong>測定不可</strong>'
                        : `<strong class="distance-value">${distance.toFixed(4)} <span>m</span></strong>`;
                    const note = warnings.length && distance != null ? '<span class="distance-high">参考値</span>' : '';
                    const message = warnings.length ? `<p class="distance-warning">
                        <svg aria-hidden="true" viewBox="0 0 20 20"><path d="M9 3a1.15 1.15 0 0 1 2 0l7.4 13a1.15 1.15 0 0 1-1 1.7H2.6a1.15 1.15 0 0 1-1-1.7Z M10 7v4.5 M10 14v.35"/></svg>
                        <span>${warnings.join(' ')}</span></p>` : '';
                    return `<section class="distance-pair">
                        <h3><span>#${pair.number}</span> 距離 ${result} ${note}</h3>
                        ${message}
                        <table aria-label="ペア${pair.number}の測定結果"><thead><tr>${headers}</tr></thead>
                            <tbody>${row('A', pair.a, a)}${row('B', pair.b, b)}</tbody>
                        </table>
                    </section>`;
                }).join('');
                distanceNote.textContent = (isDownsampling ? '距離と平均座標は指定した間隔で計算しています。' : '') +
                    `位置のばらつきは全有効フレームから求めます。警告の目安はRMS偏差が${distanceLimits.rms} mm超、または最大偏差が${distanceLimits.max} mm超です。`;
                resultsCardDistance.classList.remove('hidden');
                resultsCardDistance.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }

            // --- DATA TRIMMING TOOL SCRIPT ---
            const csvFileTrimming = document.getElementById('csv-file-trimming');
            const fileNameTrimming = document.getElementById('file-name-trimming');
            const trimmingUI = document.getElementById('trimming-ui');
            const trimmingRigidbodySelect = document.getElementById('trimming-rigidbody-select');
            const trimmingDownsampleCheckbox = document.getElementById('trimming-downsample');
            const trimStartTimeInput = document.getElementById('trim-start-time');
            const trimEndTimeInput = document.getElementById('trim-end-time');
            const trimDurationInput = document.getElementById('trim-duration');
            const resetZoomTrimmingBtn = document.getElementById('reset-zoom-trimming');
            const exportTrimmedCsvBtn = document.getElementById('export-trimmed-csv');
            const chartCanvasX = document.getElementById('trim-chart-x');
            const chartCanvasY = document.getElementById('trim-chart-y');
            const chartCanvasZ = document.getElementById('trim-chart-z');

            let trimmingData = null; // { headerLines, rigidBodies: [...], rawData: [...] }
            let trimmingCharts = { x: null, y: null, z: null };
            let trimmingRange = { start: 0, end: 0 };
            const trimEditBtn = document.getElementById('trim-edit');
            const trimPanBtn = document.getElementById('trim-pan');
            const trimHint = document.getElementById('trim-hint');
            let trimMode = 'edit';
            let trimBounds = null;
            let trimView = null;
            let trimDrag = null;

            if (csvFileTrimming) {
                csvFileTrimming.addEventListener('change', handleFileSelectTrimming);
                trimmingRigidbodySelect.addEventListener('change', updateTrimmingCharts);
                trimmingDownsampleCheckbox.addEventListener('change', updateTrimmingCharts);
                resetZoomTrimmingBtn.addEventListener('click', resetTrimmingZoom);
                exportTrimmedCsvBtn.addEventListener('click', exportTrimmedData);
                trimEditBtn.addEventListener('click', () => setTrimMode('edit'));
                trimPanBtn.addEventListener('click', () => setTrimMode('pan'));
                for (const [axis, canvas] of Object.entries({ x: chartCanvasX, y: chartCanvasY, z: chartCanvasZ })) {
                    bindTrimPointer(axis, canvas);
                }
                window.addEventListener('blur', cancelTrimDrag);
                window.addEventListener('mocap-pagechange', cancelTrimDrag);

                [trimStartTimeInput, trimEndTimeInput].forEach(input => {
                    input.addEventListener('change', () => {
                        const s = parseFloat(trimStartTimeInput.value);
                        const e = parseFloat(trimEndTimeInput.value);
                        if (Number.isFinite(s) && Number.isFinite(e) && s < e) updateTrimmingRange(s, e);
                    });
                });
            }

            let parseVersionTrimming = 0;
            const trimmingTool = registerDataTool('data-trimming', () => !!trimmingData, clearTrimming);

            function clearTrimming(resetInput = true) {
                setTrimMode('edit');
                parseVersionTrimming++;
                trimmingData = null;
                if (resetInput) csvFileTrimming.value = '';
                fileNameTrimming.textContent = 'ファイルが選択されていません';
                trimmingUI.classList.add('hidden');
                for (const axis of Object.keys(trimmingCharts)) {
                    trimmingCharts[axis]?.destroy();
                    trimmingCharts[axis] = null;
                }
                trimmingRigidbodySelect.innerHTML = '<option value="all">すべて表示</option>';
                trimStartTimeInput.value = trimEndTimeInput.value = trimDurationInput.value = '';
                trimStartTimeInput.defaultValue = trimEndTimeInput.defaultValue = '';
                trimmingRange = { start: 0, end: 0 };
                trimBounds = trimView = null;
            }

            function handleFileSelectTrimming(event) {
                const file = event.target.files[0];
                if (!file) return;
                const done = trimmingTool.begin();
                clearTrimming(false);
                const version = parseVersionTrimming;

                fileNameTrimming.textContent = file.name;
                loadingDiv.classList.remove('hidden');
                loadingText.textContent = "ファイルを読み込み中...";

                MocapCsv.parse(file, {
                    complete: (results) => {
                        if (version !== parseVersionTrimming) return;
                        try {
                            trimmingData = parseHeaderTrimming(results.data);
                            trimmingData.file = file;
                            setupTrimmingUI();
                        } catch (error) {
                            clearTrimming();
                            alert(`解析エラー: ${error.message}`);
                        } finally {
                            loadingDiv.classList.add('hidden');
                        }
                    },
                    error: (error) => {
                        if (version !== parseVersionTrimming) return;
                        clearTrimming();
                        alert(`ファイルの読み込みに失敗しました: ${error.message}`);
                        loadingDiv.classList.add('hidden');
                    }
                }).finally(done);
            }

            function parseHeaderTrimming(data) {
                // Determine header structure
                let dataStartIndex = -1;
                for (let i = 0; i < Math.min(20, data.length); i++) {
                    if (data[i][0] === 'Frame' && data[i][1] === 'Time (Seconds)') {
                        dataStartIndex = i + 1;
                        break;
                    }
                }
                if (dataStartIndex === -1) throw new Error("Motive CSV形式として認識できませんでした。");

                const headerLines = data.slice(0, dataStartIndex);
                const rawData = data.slice(dataStartIndex).filter(row => row.length > 1 && row[1] !== ''); // Filter empty

                // Parse Rigid Bodies for selector
                // Assume Type row is at dataStartIndex - 5 (standard) or scan for "Type"
                let typeRowIndex = -1, nameRowIndex = -1;
                for (let i = 0; i < dataStartIndex; i++) {
                    if (data[i][1] === 'Type') typeRowIndex = i;
                    if (data[i][1] === 'Name') nameRowIndex = i;
                }

                const rigidBodies = [];
                const nameCounts = Object.create(null);
                const parsedBodyData = Object.create(null);

                // We need to find Position X, Y, Z for each rigid body
                let propertyRowIndex = -1;
                for (let i = 0; i < dataStartIndex; i++) {
                    if (data[i].includes('Position')) propertyRowIndex = i;
                }

                if (typeRowIndex !== -1 && nameRowIndex !== -1 && propertyRowIndex !== -1) {
                    const typeRow = data[typeRowIndex];
                    const nameRow = data[nameRowIndex];
                    const propRow = data[propertyRowIndex];
                    const headerRow = data[dataStartIndex - 1];

                    for (let i = 2; i < typeRow.length; i++) {
                        if (typeRow[i] !== 'Rigid Body' || propRow[i] !== 'Position' ||
                            headerRow[i]?.toUpperCase() !== 'X' || headerRow[i + 1]?.toUpperCase() !== 'Y' ||
                            headerRow[i + 2]?.toUpperCase() !== 'Z') continue;

                        const rawName = nameRow[i];
                        const count = nameCounts[rawName] = (nameCounts[rawName] || 0) + 1;
                        let uniqueName = count === 1 ? rawName : `${rawName} (${count})`;
                        while (Object.hasOwn(parsedBodyData, uniqueName)) uniqueName += ' (2)';
                        rigidBodies.push(uniqueName);
                        parsedBodyData[uniqueName] = { xIdx: i, yIdx: i + 1, zIdx: i + 2 };
                    }
                }

                return { headerLines, rawData, rigidBodies, parsedBodyData };
            }

            function setupTrimmingUI() {
                trimmingUI.classList.remove('hidden');

                // Populate Rigid Body Selector
                trimmingRigidbodySelect.innerHTML = '<option value="all">すべて表示</option>';
                trimmingData.rigidBodies.forEach(name => {
                    const option = document.createElement('option');
                    option.value = name;
                    option.textContent = name;
                    trimmingRigidbodySelect.appendChild(option);
                });

                const rows = trimmingData.rawData;
                const min = parseFloat(rows[0]?.[1]);
                const max = parseFloat(rows[rows.length - 1]?.[1]);
                if (!Number.isFinite(min) || !Number.isFinite(max) || min >= max) {
                    throw new Error('開始時刻と終了時刻が異なるデータが必要です。');
                }
                trimBounds = { min, max };
                trimView = { min, max };
                updateTrimHint();
                updateTrimmingRange(min, max);
                updateTrimmingCharts();
                if (window.matchMedia('(max-width: 600px)').matches && trimmingUI.closest('.page.active') &&
                    chartCanvasX.getBoundingClientRect().bottom > window.innerHeight) {
                    trimmingUI.scrollIntoView({ block: 'start' });
                }
            }

            function updateTrimmingCharts() {
                if (!trimmingData) return;
                cancelTrimDrag();

                const downsample = trimmingDownsampleCheckbox.checked;
                const targetBody = trimmingRigidbodySelect.value;
                const bodiesToPlot = targetBody === 'all' ? Object.keys(trimmingData.parsedBodyData) : [targetBody];

                const datasetsX = [];
                const datasetsY = [];
                const datasetsZ = [];

                bodiesToPlot.forEach((name, idx) => {
                    const indices = trimmingData.parsedBodyData[name];
                    if (!indices) return;

                    const color = seriesColor(idx);
                    const dataX = [];
                    const dataY = [];
                    const dataZ = [];

                    // Sampling
                    const step = downsample ? Math.max(1, Math.floor(trimmingData.rawData.length / 1000)) : 1;

                    for (let i = 0; i < trimmingData.rawData.length; i += step) {
                        const row = trimmingData.rawData[i];
                        const t = parseFloat(row[1]);
                        const x = parseFloat(row[indices.xIdx]);
                        const y = parseFloat(row[indices.yIdx]);
                        const z = parseFloat(row[indices.zIdx]);

                        if (!isNaN(t)) {
                            if (!isNaN(x)) dataX.push({ x: t, y: x });
                            if (!isNaN(y)) dataY.push({ x: t, y: y });
                            if (!isNaN(z)) dataZ.push({ x: t, y: z });
                        }
                    }

                    const common = {
                        label: name,
                        borderColor: color,
                        borderWidth: 1,
                        pointRadius: 0,
                        tension: 0,
                        fill: false
                    };

                    datasetsX.push({ ...common, data: dataX });
                    datasetsY.push({ ...common, data: dataY });
                    datasetsZ.push({ ...common, data: dataZ });
                });

                createTrimmingChart('x', chartCanvasX, datasetsX, 'X軸');
                createTrimmingChart('y', chartCanvasY, datasetsY, 'Y軸');
                createTrimmingChart('z', chartCanvasZ, datasetsZ, 'Z軸');
            }

            // The selection is a clipped HTML overlay. Moving it never re-plots the CSV.
            function positionTrimOverlay(chart) {
                const { canvas, chartArea: area } = chart;
                const clip = canvas.nextElementSibling;
                if (!area || !clip || !chart.width || !chart.height) return;
                clip.style.left = (canvas.offsetLeft + area.left) + 'px';
                clip.style.top = (canvas.offsetTop + area.top) + 'px';
                clip.style.width = area.width + 'px';
                clip.style.height = area.height + 'px';
                positionTrimSelection(chart);
            }

            function positionTrimSelection(chart) {
                const { canvas, chartArea: area, scales } = chart;
                if (!area || !canvas.nextElementSibling) return;
                const selection = canvas.nextElementSibling.firstElementChild;
                const left = Math.max(-6, scales.x.getPixelForValue(trimmingRange.start) - area.left);
                const right = Math.min(area.width + 6, scales.x.getPixelForValue(trimmingRange.end) - area.left);
                selection.hidden = right <= left;
                selection.style.left = left + 'px';
                selection.style.width = Math.max(0, right - left) + 'px';
            }

            function updateTrimmingRange(start, end) {
                // Never round an untouched endpoint. Export compares times against the original CSV.
                start = Math.max(start, trimBounds.min);
                end = Math.min(end, trimBounds.max);
                if (start >= end) return;
                trimmingRange = { start, end };
                // Keep the native 1 ms step relative to the selected time, including fractional milliseconds.
                trimStartTimeInput.defaultValue = start;
                trimEndTimeInput.defaultValue = end;
                trimStartTimeInput.value = start;
                trimEndTimeInput.value = end;
                trimDurationInput.value = (end - start).toFixed(3);
                for (const chart of Object.values(trimmingCharts)) {
                    if (chart) positionTrimSelection(chart);
                }
            }

            function setTrimMode(mode) {
                cancelTrimDrag();
                if (trimMode === mode) return;
                trimMode = mode;
                trimEditBtn.setAttribute('aria-pressed', mode === 'edit');
                trimPanBtn.setAttribute('aria-pressed', mode === 'pan');
                updateTrimHint();
                for (const chart of Object.values(trimmingCharts)) {
                    if (chart) chart.canvas.style.cursor = '';
                }
            }

            function updateTrimHint() {
                trimHint.textContent = trimMode === 'pan'
                    ? 'ホイールやピンチで拡大後にドラッグで移動'
                    : 'ドラッグで選択・内側で移動・両端で調整';
            }

            function setTrimView(min, max, source = null) {
                trimView = { min, max };
                for (const chart of Object.values(trimmingCharts)) {
                    if (!chart || chart === source) continue;
                    chart.options.scales.x.min = min;
                    chart.options.scales.x.max = max;
                    chart.update('none');
                }
            }

            function resetTrimmingZoom() {
                cancelTrimDrag();
                if (trimBounds) setTrimView(trimBounds.min, trimBounds.max);
            }

            function trimHit(chart, event) {
                const area = chart.chartArea;
                const rect = chart.canvas.getBoundingClientRect();
                const x = (event.clientX - rect.left) * chart.width / rect.width;
                const y = (event.clientY - rect.top) * chart.height / rect.height;
                if (x < area.left || x > area.right || y < area.top || y > area.bottom) return null;
                const scale = chart.scales.x;
                if (trimMode === 'pan') return 'pan';
                if (event.shiftKey) return 'select';
                const left = scale.getPixelForValue(trimmingRange.start);
                const right = scale.getPixelForValue(trimmingRange.end);
                // Leave the centre draggable even for a narrow interval. Ignore clipped edges.
                const near = event.pointerType === 'touch' ? 16 : 8;
                const edgeRadius = x > left && x < right ? Math.min(near, (right - left) / 3) : near;
                const distance = edge => edge < area.left - 0.5 || edge > area.right + 0.5 ? Infinity : Math.abs(x - edge);
                const startDist = distance(left), endDist = distance(right);
                if (Math.min(startDist, endDist) <= edgeRadius) return startDist < endDist ? 'start' : 'end';
                const full = trimmingRange.start === trimBounds.min && trimmingRange.end === trimBounds.max;
                return !full && left < x && x < right ? 'move' : 'select';
            }

            function applyTrimDrag(drag) {
                const { action, view, start, end, anchor, secondsPerPixel, dx } = drag;
                const { min, max } = trimBounds;
                const delta = dx * secondsPerPixel;
                if (action === 'pan') {
                    const shift = Math.max(min - view.min, Math.min(max - view.max, -delta));
                    const nextMin = view.min + shift;
                    if (trimView.min !== nextMin) setTrimView(nextMin, view.max + shift);
                    return;
                }
                const rounded = value => Number(value.toFixed(6));
                if (action === 'move') {
                    const shift = Math.max(min - start, Math.min(max - end, rounded(delta)));
                    updateTrimmingRange(shift === min - start ? min : rounded(start + shift),
                        shift === max - end ? max : rounded(end + shift));
                } else if (action === 'start') {
                    updateTrimmingRange(rounded(start + delta), end);
                } else if (action === 'end') {
                    updateTrimmingRange(start, rounded(end + delta));
                } else {
                    const target = anchor + delta;
                    updateTrimmingRange(rounded(Math.min(anchor, target)), rounded(Math.max(anchor, target)));
                }
            }

            function cancelTrimDrag() {
                const drag = trimDrag;
                if (!drag) return;
                trimDrag = null;
                if (drag.frame) cancelAnimationFrame(drag.frame);
                if (drag.canvas.hasPointerCapture(drag.id)) drag.canvas.releasePointerCapture(drag.id);
                drag.canvas.style.cursor = '';
            }

            // Bind once per canvas. Rebuilding a chart must not add another set of drag handlers.
            function bindTrimPointer(axis, canvas) {
                const cursors = { start: 'ew-resize', end: 'ew-resize', move: 'move', select: 'crosshair', pan: 'grab' };
                canvas.addEventListener('pointerdown', event => {
                    if (!event.isPrimary) {
                        // Undo any drift of the first finger before the pinch began.
                        if (trimDrag?.moved && trimDrag.action !== 'pan') {
                            updateTrimmingRange(trimDrag.start, trimDrag.end);
                        }
                        cancelTrimDrag();
                        return;
                    }
                    const chart = trimmingCharts[axis];
                    if (!chart || trimDrag || event.button !== 0) return;
                    const action = trimHit(chart, event);
                    if (!action) return;
                    const rect = canvas.getBoundingClientRect();
                    const ratio = chart.width / rect.width;
                    const scale = chart.scales.x;
                    canvas.setPointerCapture(event.pointerId);
                    canvas.style.cursor = action === 'pan' ? 'grabbing' : cursors[action];
                    trimDrag = {
                        id: event.pointerId, canvas, action, origin: event.clientX,
                        anchor: scale.getValueForPixel((event.clientX - rect.left) * ratio),
                        secondsPerPixel: ratio * (scale.max - scale.min) / chart.chartArea.width,
                        view: trimView, start: trimmingRange.start, end: trimmingRange.end,
                        dx: 0, moved: false, frame: 0
                    };
                });

                function track(event) {
                    const drag = trimDrag;
                    if (!drag) {
                        const chart = trimmingCharts[axis];
                        if (chart && event.pointerType !== 'touch') canvas.style.cursor = cursors[trimHit(chart, event)] || '';
                        return;
                    }
                    if (drag.canvas !== canvas || event.pointerId !== drag.id) return;
                    const dx = event.clientX - drag.origin;
                    if (!drag.moved && Math.abs(dx) < (event.pointerType === 'touch' ? 6 : 2)) return;
                    drag.moved = true;
                    drag.dx = dx;
                    if (event.type === 'pointerup') {
                        applyTrimDrag(drag);
                    } else if (!drag.frame) {
                        drag.frame = requestAnimationFrame(() => {
                            drag.frame = 0;
                            applyTrimDrag(drag);
                        });
                    }
                }
                canvas.addEventListener('pointermove', track);
                for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
                    canvas.addEventListener(type, event => {
                        if (trimDrag?.id !== event.pointerId || trimDrag.canvas !== canvas) return;
                        if (type === 'pointerup') track(event);
                        cancelTrimDrag();
                    });
                }
            }

            function createTrimmingChart(axis, canvas, datasets, title) {
                trimmingCharts[axis]?.destroy();
                trimmingCharts[axis] = new Chart(canvas, {
                    type: 'line',
                    data: { datasets },
                    plugins: [{ id: 'trimOverlay', afterLayout: positionTrimOverlay }],
                    options: {
                        events: ['click'],
                        responsive: true,
                        maintainAspectRatio: false,
                        animation: false,
                        scales: {
                            x: { type: 'linear', min: trimView.min, max: trimView.max },
                            y: { title: { display: true, text: title } }
                        },
                        plugins: {
                            tooltip: { enabled: false },
                            legend: { display: axis === 'x', labels: { usePointStyle: true, pointStyle: 'line', boxWidth: 12, boxHeight: 9, color: '#334155' } },
                            zoom: {
                                limits: { x: { min: trimBounds.min, max: trimBounds.max, minRange: 0.001 } },
                                pan: { enabled: false },
                                zoom: {
                                    wheel: { enabled: true },
                                    pinch: { enabled: true },
                                    mode: 'x',
                                    onZoomStart: () => !trimDrag,
                                    onZoom: ({ chart }) => {
                                        const { min, max } = chart.scales.x;
                                        setTrimView(min, max, chart);
                                    }
                                }
                            }
                        }
                    }
                });
            }

            async function exportTrimmedData() {
                if (!trimmingData) return;

                const start = parseFloat(trimStartTimeInput.value);
                const end = parseFloat(trimEndTimeInput.value);

                if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) {
                    alert('開始時間は終了時間より前である必要があります。');
                    return;
                }

                loadingDiv.classList.remove('hidden');
                loadingText.textContent = 'CSVを出力中...';
                const done = trimmingTool.begin();
                try {
                    const blob = await MocapCsv.trim(trimmingData.file, start, end);
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `trimmed_${fileNameTrimming.textContent}`;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                } catch (error) {
                    alert(`CSVの出力に失敗しました: ${error.message}`);
                } finally {
                    loadingDiv.classList.add('hidden');
                    done();
                }
            }

            if (location.protocol === 'file:') return;
            if ('serviceWorker' in navigator) {
                window.addEventListener('load', () => {
                    navigator.serviceWorker.register('./service-worker.js', { updateViaCache: 'none' })
                        .then(registration => {
                            console.log('Service Worker registered: ', registration);
                        })
                        .catch(error => {
                            console.log('Service Worker registration failed: ', error);
                        });
                });
            }

            setupInstallBanner();

            function nextInstallReminder(now) {
                const date = new Date(now);
                const day = date.getDate();
                // Clamp to the last day of the target month, e.g. Nov 30 -> Feb 28/29.
                date.setMonth(date.getMonth() + 3, 1);
                const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
                return date.setDate(Math.min(day, last));
            }

            function setupInstallBanner() {
                const banner = document.getElementById('pwa-install-banner');
                const settingsRow = document.getElementById('settings-install-row');
                const storageKey = 'mocap_plus_pwa_dismissed';
                const standalone = window.matchMedia('(display-mode: standalone)');
                let preference = null;
                let promptEvent = null;
                let installed = false;

                function refresh() {
                    const available = !!promptEvent && !installed &&
                        !standalone.matches && navigator.standalone !== true;
                    // Hiding the suggestion on Home must not prevent a manual install.
                    settingsRow.hidden = !available;
                    banner.hidden = !available || preference === 'never' || Number(preference) > Date.now();
                }

                function save(value) {
                    preference = value;
                    refresh();
                    try { localStorage.setItem(storageKey, value); }
                    catch { /* Keep the choice for this page if storage is unavailable. */ }
                }
                function later() {
                    save(String(nextInstallReminder(Date.now())));
                }
                function loadPreference() {
                    try { preference = localStorage.getItem(storageKey); }
                    catch { /* Storage can be unavailable in private browsing. */ }
                    // The original "later" stored true without a date. Migrate it only once.
                    if (preference === 'true') later();
                    else refresh();
                }

                async function install() {
                    if (settingsRow.hidden) return;
                    // Both buttons consume the same single-use browser prompt.
                    const current = promptEvent;
                    promptEvent = null;
                    refresh();
                    try {
                        await current.prompt();
                        const { outcome } = await current.userChoice;
                        if (outcome === 'accepted') installed = true;
                    } catch (error) {
                        console.warn('インストールの確認画面を開けませんでした。', error);
                    }
                    refresh();
                }

                loadPreference();
                document.getElementById('pwa-dismiss-btn').addEventListener('click', later);
                document.getElementById('pwa-never-btn').addEventListener('click', () => save('never'));
                document.getElementById('pwa-install-btn').addEventListener('click', install);
                document.getElementById('settings-install-btn').addEventListener('click', install);
                window.addEventListener('storage', event => {
                    if (event.key === storageKey || event.key === null) loadPreference();
                });
                window.addEventListener('mocap-pagechange', event => {
                    if (event.detail.pageId === 'home') refresh();
                });
                window.addEventListener('pageshow', refresh);
                document.addEventListener('visibilitychange', () => {
                    if (!document.hidden) refresh();
                });
                standalone.addEventListener('change', refresh);
                window.addEventListener('beforeinstallprompt', event => {
                    event.preventDefault();
                    promptEvent = event;
                    refresh();
                });
                window.addEventListener('appinstalled', () => {
                    installed = true;
                    promptEvent = null;
                    refresh();
                });
            }

        });
