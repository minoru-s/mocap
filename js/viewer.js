        // ==========================================
        // 1. Web Worker Code (Dynamic Blob Generation)
        // ==========================================
        const workerScript = `
            let isHeaderParsed = false;
            let dataStartIndex = -1;
            let objects = []; 
            let numObjects = 0;
            
            // 動的拡張バッファ
            let capacity = 10000;
            let frameCount = 0;
            let times = new Float32Array(capacity);
            let positions = null;
            let rotations = null;
            
            let leftover = '';
            let headerLines = [];
            let eulerOrder = 'XYZ';
            const localMarkers = [];

            function parseCSVLine(line) {
                const result = [];
                let current = '';
                let inQuotes = false;
                for (let i = 0; i < line.length; i++) {
                    const char = line[i];
                    if (char === '"') {
                        if (inQuotes && line[i + 1] === '"') { current += '"'; i++; }
                        else inQuotes = !inQuotes;
                    } else if (char === ',' && !inQuotes) {
                        result.push(current);
                        current = '';
                    } else {
                        current += char;
                    }
                }
                result.push(current);
                return result;
            }

            function resizeIfNeeded() {
                if (frameCount >= capacity) {
                    let newCapacity = capacity * 2;
                    let newTimes = new Float32Array(newCapacity);
                    newTimes.set(times);
                    times = newTimes;
                    
                    let newPos = new Float32Array(newCapacity * numObjects * 3);
                    newPos.set(positions);
                    positions = newPos;
                    
                    let newRot = new Float32Array(newCapacity * numObjects * 4);
                    newRot.set(rotations);
                    rotations = newRot;
                    
                    capacity = newCapacity;
                }
            }

            // The ID of a Rigid Body Marker identifies its body. A measured
            // Marker has its own ID, even when it describes the very same point.
            function resolveMarkers(items, localSpace) {
                const bodies = items.filter(o => o.type === 'Rigid Body');
                const byId = new Map();
                for (const body of bodies) {
                    if (body.id) byId.set(body.id, byId.has(body.id) ? null : body);
                }
                function namedBody(marker) {
                    let match = null;
                    for (const body of bodies) {
                        const n = body.rawName;
                        if (!n || !(marker.rawName.startsWith(n + ':') || marker.rawName.startsWith(n + '_'))) continue;
                        if (match && match.rawName.length >= n.length) continue;
                        match = body;
                    }
                    if (!match || bodies.some(b => b !== match && b.rawName === match.rawName)) return null;
                    return match;
                }
                const byName = new Map();
                for (const o of items) {
                    if (o.type !== 'Marker') continue;
                    if (o.sourceType === 'Rigid Body Marker') {
                        o.parent = o.id && byId.size ? byId.get(o.id) : namedBody(o);
                        o.local = localSpace;
                    } else {
                        o.parent = namedBody(o);
                    }
                    if (!o.rawName) continue;
                    if (!byName.has(o.rawName)) byName.set(o.rawName, { models: [], measured: [] });
                    const group = byName.get(o.rawName);
                    (o.sourceType === 'Rigid Body Marker' ? group.models : group.measured).push(o);
                }
                for (const { models, measured } of byName.values()) {
                    if (models.length === 1 && measured.length === 1) {
                        // Prefer observations, including their gaps, over synthetic
                        // positions. Never fill a tracking loss with model data.
                        measured[0].parent = models[0].parent;
                        models[0].omit = true;
                    } else if (models.length && measured.length) {
                        for (const m of measured) m.parent = null;
                    }
                }
                const kept = items.filter(o => !o.omit && (!o.local || o.parent?.hasRot));
                const indices = new Map(kept.map((o, i) => [o, i]));
                const nameCounts = new Map(), usedNames = new Set();
                for (const obj of kept) {
                    obj.parentRbIdx = indices.get(obj.parent) ?? -1;
                    if (obj.local) localMarkers.push(indices.get(obj));
                    const key = obj.type + ':' + obj.rawName;
                    const count = (nameCounts.get(key) || 0) + 1;
                    nameCounts.set(key, count);
                    if (count > 1) obj.name += ' (' + count + ')';
                    while (usedNames.has(obj.type + ':' + obj.name)) obj.name += ' (2)';
                    usedNames.add(obj.type + ':' + obj.name);
                }
                return kept;
            }

            // Convert model-only points once in the worker, so bounds, playback
            // and trajectories all use the same space. Parents may follow their
            // markers in the CSV, so wait until the entire frame has been read.
            function placeLocalMarkers(offset) {
                for (const idx of localMarkers) {
                    const m = (offset + idx) * 3;
                    const parent = objects[idx].parentRbIdx;
                    if (!objects[parent].rotationValid) {
                        positions[m] = positions[m + 1] = positions[m + 2] = NaN;
                        continue;
                    }
                    const b = (offset + parent) * 3, q = (offset + parent) * 4;
                    const x = positions[m], y = positions[m + 1], z = positions[m + 2];
                    const u = rotations[q], v = rotations[q + 1], w = rotations[q + 2], s = rotations[q + 3];
                    // Rotate p by the unit quaternion (a, s): t = 2a × p,
                    // p' = p + s t + a × t. Then translate by the parent.
                    const tx = 2 * (v*z - w*y), ty = 2 * (w*x - u*z), tz = 2 * (u*y - v*x);
                    positions[m] = positions[b] + x + s*tx + v*tz - w*ty;
                    positions[m + 1] = positions[b + 1] + y + s*ty + w*tx - u*tz;
                    positions[m + 2] = positions[b + 2] + z + s*tz + u*ty - v*tx;
                }
            }

            self.onmessage = function(e) {
                const msg = e.data;
                if (msg.type === 'chunk') {
                    processChunk(msg.text, msg.isLast);
                }
            };

            function processChunk(text, isLast) {
                const fullText = leftover + text;
                const lines = fullText.split(/\\r?\\n/);
                
                if (!isLast) {
                    leftover = lines.pop() || '';
                } else {
                    leftover = '';
                }

                let startIndex = 0;

                if (!isHeaderParsed) {
                    for (let i = 0; i < lines.length; i++) {
                        headerLines.push(parseCSVLine(lines[i]));
                        const row = headerLines[headerLines.length - 1];
                        
                        if (row.length >= 2) {
                            const c0 = row[0] ? row[0].trim() : '';
                            const c1 = row[1] ? row[1].trim() : '';
                            if (c0 === 'Frame' && (c1 === 'Time (Seconds)' || c1 === 'Time(Seconds)')) {
                                dataStartIndex = headerLines.length; 
                                startIndex = i + 1;
                                break;
                            }
                        }
                    }

                    if (dataStartIndex !== -1) {
                        let typeRowIdx = -1, nameRowIdx = -1, propRowIdx = -1, axisRowIdx = dataStartIndex - 1;
                        for (let i = 0; i < dataStartIndex - 1; i++) {
                            const row = headerLines[i];
                            if (!row || row.length < 1) continue;
                            
                            const c0 = row[0] ? row[0].trim() : '';
                            const c1 = row.length > 1 && row[1] ? row[1].trim() : '';
                            
                            if (c0 === 'Type' || c1 === 'Type') typeRowIdx = i;
                            if (c0 === 'Name' || c1 === 'Name') nameRowIdx = i;
                            if (row.includes('Position')) propRowIdx = i;
                        }

                        if (typeRowIdx === -1 || nameRowIdx === -1 || propRowIdx === -1) {
                            self.postMessage({ type: 'error', message: 'Motive CSVのヘッダ形式を認識できませんでした。' });
                            return;
                        }

                        const typeRow = headerLines[typeRowIdx];
                        const nameRow = headerLines[nameRowIdx];
                        const propRow = headerLines[propRowIdx];
                        const axisRow = headerLines[axisRowIdx];
                        const idRow = headerLines.find(row => row[1]?.trim() === 'ID') || [];
                        function metadata(key) {
                            for (let i = 0; i < typeRowIdx; i++) {
                                const index = headerLines[i].findIndex(value => value.trim() === key);
                                if (index >= 0) return headerLines[i][index + 1]?.trim() || '';
                            }
                            return '';
                        }
                        const order = metadata('Rotation Type').toUpperCase();
                        if (['XYZ', 'YXZ', 'ZXY', 'ZYX', 'YZX', 'XZY'].includes(order)) eulerOrder = order;
                        const localSpace = metadata('Coordinate Space').toLowerCase() === 'local';

                        const tempObjects = Object.create(null);
                        const occurrences = new Map();
                        for (let i = 0; i < typeRow.length; i++) {
                            const type = typeRow[i] ? typeRow[i].trim() : '';
                            if (type !== 'Rigid Body' && type !== 'Marker' && type !== 'Rigid Body Marker') continue;
                            
                            const name = nameRow[i] ? nameRow[i].trim() : '';
                            const prop = propRow[i] ? propRow[i].trim() : '';
                            const axis = axisRow[i] ? axisRow[i].trim().toUpperCase() : '';
                            
                            // Rigid Body Marker IDs identify the parent body;
                            // marker names distinguish its individual markers.
                            const id = idRow[i]?.trim() || '';
                            const identity = JSON.stringify([type, id, !id || type === 'Rigid Body Marker' ? name : '']);
                            // In files without IDs, keep repeated XYZ blocks separate.
                            const field = identity + prop + ':' + axis;
                            const occurrence = occurrences.get(field) || 0;
                            occurrences.set(field, occurrence + 1);
                            const key = identity + occurrence;
                            if (!tempObjects[key]) {
                                tempObjects[key] = {
                                    name, rawName: name, id, sourceType: type,
                                    type: type === 'Rigid Body Marker' ? 'Marker' : type,
                                    posIdx: Object.create(null), rotIdx: Object.create(null)
                                };
                            }
                            if (prop === 'Position') tempObjects[key].posIdx[axis] = i;
                            if (prop === 'Rotation') tempObjects[key].rotIdx[axis] = i;
                        }

                        objects = Object.values(tempObjects).filter(obj => 
                            obj.posIdx.X !== undefined && obj.posIdx.Y !== undefined && obj.posIdx.Z !== undefined
                        ).map(obj => {
                            obj.hasRot = ['X','Y','Z'].every(axis => obj.rotIdx[axis] !== undefined);
                            obj.hasQuat = obj.hasRot && obj.rotIdx.W !== undefined;
                            obj.hasEuler = obj.hasRot && !obj.hasQuat;
                            return obj;
                        });

                        objects = resolveMarkers(objects, localSpace);

                        numObjects = objects.length;
                        if (numObjects === 0) {
                            self.postMessage({ type: 'error', message: '有効な剛体やマーカーが見つかりませんでした。' });
                            return;
                        }

                        positions = new Float32Array(capacity * numObjects * 3);
                        rotations = new Float32Array(capacity * numObjects * 4);
                        
                        isHeaderParsed = true;
                    } else {
                        startIndex = lines.length;
                    }
                }

                if (isHeaderParsed) {
                    for (let i = startIndex; i < lines.length; i++) {
                        if (!lines[i].trim()) continue;
                        
                        const row = parseCSVLine(lines[i]);
                        if (row.length < 2 || row[1] === '') continue;
                        
                        const time = parseFloat(row[1]);
                        if (isNaN(time)) continue;
                        
                        times[frameCount] = time;
                        
                        for (let objIdx = 0; objIdx < numObjects; objIdx++) {
                            const obj = objects[objIdx];
                            
                            const px = parseFloat(row[obj.posIdx.X]);
                            const py = parseFloat(row[obj.posIdx.Y]);
                            const pz = parseFloat(row[obj.posIdx.Z]);
                            
                            const pBase = (frameCount * numObjects + objIdx) * 3;
                            positions[pBase] = px;
                            positions[pBase + 1] = py;
                            positions[pBase + 2] = pz;
                            
                            let rx = 0, ry = 0, rz = 0, rw = 1;
                            if (obj.hasQuat) {
                                rx = parseFloat(row[obj.rotIdx.X]);
                                ry = parseFloat(row[obj.rotIdx.Y]);
                                rz = parseFloat(row[obj.rotIdx.Z]);
                                rw = parseFloat(row[obj.rotIdx.W]);
                            } else if (obj.hasEuler) {
                                const ex = parseFloat(row[obj.rotIdx.X]) * Math.PI / 180;
                                const ey = parseFloat(row[obj.rotIdx.Y]) * Math.PI / 180;
                                const ez = parseFloat(row[obj.rotIdx.Z]) * Math.PI / 180;
                                let c1 = Math.cos(ex / 2), s1 = Math.sin(ex / 2);
                                let c2 = Math.cos(ey / 2), s2 = Math.sin(ey / 2);
                                let c3 = Math.cos(ez / 2), s3 = Math.sin(ez / 2);
                                rx = s1 * c2 * c3 + c1 * s2 * s3;
                                ry = c1 * s2 * c3 - s1 * c2 * s3;
                                rz = c1 * c2 * s3 + s1 * s2 * c3;
                                rw = c1 * c2 * c3 - s1 * s2 * s3;
                                // Euler conventions from Three.js r128 Quaternion.setFromEuler.
                                if (eulerOrder === 'YXZ') {
                                    rz = c1 * c2 * s3 - s1 * s2 * c3; rw = c1 * c2 * c3 + s1 * s2 * s3;
                                } else if (eulerOrder === 'ZXY') {
                                    rx = s1 * c2 * c3 - c1 * s2 * s3; ry = c1 * s2 * c3 + s1 * c2 * s3;
                                } else if (eulerOrder === 'ZYX') {
                                    rx = s1 * c2 * c3 - c1 * s2 * s3; ry = c1 * s2 * c3 + s1 * c2 * s3; rz = c1 * c2 * s3 - s1 * s2 * c3; rw = c1 * c2 * c3 + s1 * s2 * s3;
                                } else if (eulerOrder === 'YZX') {
                                    ry = c1 * s2 * c3 + s1 * c2 * s3; rz = c1 * c2 * s3 - s1 * s2 * c3;
                                } else if (eulerOrder === 'XZY') {
                                    rx = s1 * c2 * c3 - c1 * s2 * s3; rw = c1 * c2 * c3 + s1 * s2 * s3;
                                }
                            }
                            if (obj.hasRot) {
                                const norm = Math.hypot(rx, ry, rz, rw);
                                obj.rotationValid = Number.isFinite(norm) && norm > 0;
                                if (obj.rotationValid) { rx /= norm; ry /= norm; rz /= norm; rw /= norm; }
                                else { rx = ry = rz = 0; rw = 1; }
                            }
                            
                            const rBase = (frameCount * numObjects + objIdx) * 4;
                            rotations[rBase] = rx;
                            rotations[rBase + 1] = ry;
                            rotations[rBase + 2] = rz;
                            rotations[rBase + 3] = rw;
                        }
                        
                        if (localMarkers.length) placeLocalMarkers(frameCount * numObjects);
                        frameCount++;
                        resizeIfNeeded();
                    }
                }

                if (isLast) {
                    if (frameCount === 0) {
                        self.postMessage({ type: 'error', message: 'パース可能なデータが存在しませんでした。' });
                        return;
                    }
                    
                    const finalTimes = times.slice(0, frameCount);
                    const finalPos = positions.slice(0, frameCount * numObjects * 3);
                    const finalRot = rotations.slice(0, frameCount * numObjects * 4);
                    
                    self.postMessage({
                        type: 'complete',
                        objects: objects.map(({ name, rawName, type, id, sourceType, parentRbIdx }) =>
                            ({ name, rawName, type, id, sourceType, parentRbIdx })),
                        frameCount: frameCount,
                        times: finalTimes,
                        positions: finalPos,
                        rotations: finalRot
                    }, [finalTimes.buffer, finalPos.buffer, finalRot.buffer]);
                } else {
                    self.postMessage({ type: 'progress_ack' }); 
                }
            }
        `;

        // ==========================================
        // 2. Main Logic & Three.js Setup
        // ==========================================
        let scene, camera, renderer, controls;
        let animationId = null;
        let viewerActive = document.getElementById('mocap-viewer').classList.contains('active');
        
        function emptyPlaybackData() {
            return {
                objects: [], numObjects: 0, frameCount: 0,
                times: null, positions: null, rotations: null,
                meshes: [], trails: [], markerLineSegments: [],
                rigidBodyIndices: [], markerIndices: []
            };
        }
        let playbackData = emptyPlaybackData();
        let viewerLoading = false;

        // UI & Settings Global State
        const defaultAppearance = {
            rbSize: 1.0,
            rbOpacity: 0.5,
            markerSize: 1.0,
            markerOpacity: 1.0,
            rbTrailWidth: 3,
            markerTrailWidth: 0.5,
            trailOpacity: 0.5
        };
        const globalSettings = { ...defaultAppearance };
        const viewerSettings = window.MocapSettings;
        const initialPreferences = viewerSettings?.get();
        if (initialPreferences?.rememberAppearance) {
            Object.assign(globalSettings, initialPreferences.appearance);
        }

        let isPlaying = false;
        let currentTime = 0;
        let duration = 0;
        let lastRealTime = 0;
        let currentFrameIdx = 0;

        const dropZoneContainer = document.getElementById('drop-zone-container');
        const fileInput = document.getElementById('file-input');
        const loadingOverlay = document.getElementById('loading-overlay');
        const loadingStatus = document.getElementById('loading-status');
        const progressPct = document.getElementById('progress-pct');
        const progressBar = document.getElementById('progress-bar');
        const errorDetails = document.getElementById('error-details');
        const controlPanel = document.getElementById('control-panel');
        const rightPanel = document.getElementById('right-panel');
        const objectListContainer = document.getElementById('object-list');
        const objectCountLabel = document.getElementById('object-count');
        const btnPlay = document.getElementById('btn-play');
        const iconPlay = document.getElementById('icon-play');
        const iconPause = document.getElementById('icon-pause');
        function fillSlider(input, value, min, max) {
            const percent = max > min ? Math.round(1000 * (value - min) / (max - min)) / 10 : 0;
            const size = percent + '% 4px, 100% 4px';
            if (input.style.backgroundSize !== size) input.style.backgroundSize = size;
        }

        const seekBar = document.getElementById('seek-bar');
        const timeCurrentLabel = document.getElementById('time-current');
        const timeTotalLabel = document.getElementById('time-total');
        const playbackRateSelect = document.getElementById('playback-rate');
        const btnReset = document.getElementById('btn-reset');
        const maximizePanelBtn = document.getElementById('maximize-panel-btn');
        const noSelectionHint = document.getElementById('no-selection-hint');
        const noSelectionTitle = document.getElementById('no-selection-title');
        const noSelectionDescription = document.getElementById('no-selection-description');
        const compactSelectionHint = document.getElementById('compact-selection-hint');
        let selectionHintState = '';
        
        const toggleRb = document.getElementById('toggle-rb');
        const toggleMarker = document.getElementById('toggle-marker');
        const toggleUnassignedMarker = document.getElementById('toggle-unassigned-marker');
        const toggleRbTrail = document.getElementById('toggle-rb-trail');
        const toggleMarkerTrail = document.getElementById('toggle-marker-trail');
        const toggleTrailAll = document.getElementById('toggle-trail-all');
        const toggleAllRbs = document.getElementById('toggle-all-rbs');

        // Tabs
        const tabBtnList = document.getElementById('tab-btn-list');
        const tabBtnSettings = document.getElementById('tab-btn-settings');
        const tabContentList = document.getElementById('tab-content-list');
        const tabContentSettings = document.getElementById('tab-content-settings');

        const tooltip = document.getElementById('tooltip');
        const raycaster = new THREE.Raycaster();
        const mouse = new THREE.Vector2();

        if (initThreeJS()) setupEventListeners();
        viewerSettings?.registerTool('mocap-viewer', {
            status: () => viewerLoading ? 'busy' : playbackData.frameCount ? 'ready' : 'empty',
            clear() {
                if (viewerLoading || !playbackData.frameCount) return false;
                resetApp();
                return true;
            }
        });

        function setViewerQuality(quality) {
            const cap = quality === 'light' ? 1 : 2;
            renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cap));
        }

        function initThreeJS() {
            const canvas = document.getElementById('three-canvas');
            const container = document.getElementById('playback-viewer');
            const w = Math.max(1, container ? container.clientWidth : window.innerWidth);
            const h = Math.max(1, container ? container.clientHeight : window.innerHeight);
            
            try {
                renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
            } catch {
                dropZoneContainer.textContent = '3D表示にはWebGLが必要です。ブラウザのグラフィック設定をご確認ください。';
                return false;
            }
            renderer.setSize(w, h);
            setViewerQuality(initialPreferences?.quality);

            scene = new THREE.Scene();
            scene.background = new THREE.Color(0x111827);

            camera = new THREE.PerspectiveCamera(60, w / h, 0.1, 1000);
            camera.position.set(2, 2, 3);

            controls = new THREE.OrbitControls(camera, renderer.domElement);
            controls.enableDamping = true;
            controls.dampingFactor = 0.05;

            scene.add(new THREE.AmbientLight(0xffffff, 0.6));
            const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
            dirLight.position.set(10, 20, 10);
            scene.add(dirLight);

            const gridHelper = new THREE.GridHelper(10, 20, 0x4b5563, 0x374151);
            scene.add(gridHelper);

            window.addEventListener('resize', onWindowResize);
            window.addEventListener('mocap-pagechange', ({ detail }) => {
                viewerActive = detail.pageId === 'mocap-viewer';
                syncViewerRendering();
            });
            document.addEventListener('visibilitychange', syncViewerRendering);
            syncViewerRendering();
            return true;
        }

        function syncViewerRendering() {
            if (viewerActive && !document.hidden) {
                onWindowResize();
                lastRealTime = performance.now();
                if (animationId === null) animationId = requestAnimationFrame(animateLoop);
            } else {
                if (animationId !== null) cancelAnimationFrame(animationId);
                animationId = null;
                tooltip.classList.add('hidden');
            }
        }

        function onWindowResize() {
            if (!viewerActive || document.hidden) return;
            const container = document.getElementById('playback-viewer');
            const w = Math.max(1, container ? container.clientWidth : window.innerWidth);
            const h = Math.max(1, container ? container.clientHeight : window.innerHeight);
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h);
            playbackData.trails.forEach(trail => {
                trail.material.resolution.set(w, h);
            });
        }

        function animateLoop(time) {
            animationId = null;
            if (!viewerActive || document.hidden) return;
            animationId = requestAnimationFrame(animateLoop);
            
            if (isPlaying && playbackData.frameCount > 0) {
                const delta = (time - lastRealTime) / 1000;
                const rate = parseFloat(playbackRateSelect.value);
                currentTime += delta * rate;
                
                if (currentTime >= duration) {
                    currentTime = duration;
                    togglePlayback(false);
                }
                
                seekBar.value = currentTime;
                fillSlider(seekBar, currentTime, 0, duration);
                timeCurrentLabel.textContent = formatTime(currentTime);
            }
            lastRealTime = time;

            if (playbackData.frameCount > 0) {
                applyFrameData(currentTime);
                handleRaycast();
            }

            controls.update();
            updateSceneState(); 
            renderer.render(scene, camera);
        }

        function formatTime(seconds) {
            const m = Math.floor(seconds / 60);
            const s = Math.floor(seconds % 60);
            const ms = Math.floor((seconds % 1) * 1000);
            return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${ms.toString().padStart(3, '0')}`;
        }

        function setupEventListeners() {
            const dropZone = document.getElementById('drop-zone');
            dropZone.addEventListener('dragover', (e) => { e.preventDefault(); dropZone.classList.add('is-dragging'); });
            dropZone.addEventListener('dragleave', () => dropZone.classList.remove('is-dragging'));
            dropZone.addEventListener('drop', (e) => {
                e.preventDefault();
                dropZone.classList.remove('is-dragging');
                if (e.dataTransfer.files.length > 0) handleFile(e.dataTransfer.files[0]);
            });

            fileInput.addEventListener('change', (e) => {
                if (e.target.files.length > 0) handleFile(e.target.files[0]);
            });

            btnPlay.addEventListener('click', () => togglePlayback(!isPlaying));
            btnReset.addEventListener('click', resetApp);
            
            seekBar.addEventListener('input', (e) => {
                currentTime = parseFloat(e.target.value);
                fillSlider(seekBar, currentTime, 0, duration);
                timeCurrentLabel.textContent = formatTime(currentTime);
                applyFrameData(currentTime); 
            });
            
            seekBar.addEventListener('mousedown', () => { if(isPlaying) { this.wasPlaying = true; togglePlayback(false); } });
            seekBar.addEventListener('mouseup', () => { if(this.wasPlaying) { togglePlayback(true); this.wasPlaying = false;} });

            // トグルイベント
            toggleRb.addEventListener('change', updateSceneState);
            toggleMarker.addEventListener('change', updateSceneState);
            toggleUnassignedMarker.addEventListener('change', updateSceneState);
            toggleRbTrail.addEventListener('change', updateSceneState);
            toggleMarkerTrail.addEventListener('change', updateSceneState);
            toggleTrailAll.addEventListener('change', updateSceneState);
            
            toggleAllRbs.addEventListener('change', (e) => {
                const isChecked = e.target.checked;
                if (playbackData && playbackData.rigidBodyIndices) {
                    playbackData.rigidBodyIndices.forEach(idx => {
                        const cb = document.getElementById(`rb-cb-${idx}`);
                        if (cb) cb.checked = isChecked;
                    });
                    updateSceneState();
                }
            });

            // Tabs UI
            tabBtnList.addEventListener('click', () => {
                tabBtnList.setAttribute('aria-pressed', 'true');
                tabBtnSettings.setAttribute('aria-pressed', 'false');

                tabContentList.classList.remove('hidden');
                tabContentList.classList.add('flex');
                tabContentSettings.classList.add('hidden');
                tabContentSettings.classList.remove('flex');
            });

            tabBtnSettings.addEventListener('click', () => {
                tabBtnSettings.setAttribute('aria-pressed', 'true');
                tabBtnList.setAttribute('aria-pressed', 'false');

                tabContentSettings.classList.remove('hidden');
                tabContentSettings.classList.add('flex');
                tabContentList.classList.add('hidden');
                tabContentList.classList.remove('flex');
            });

            // Settings Sliders
            function saveAppearance() {
                if (viewerSettings?.get().rememberAppearance) viewerSettings.saveAppearance({ ...globalSettings });
            }
            const syncSliders = Object.keys(defaultAppearance).map(objKey => {
                const key = objKey.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());
                const el = document.getElementById(`set-${key}`);
                const valEl = document.getElementById(`val-${key}`);
                function sync() {
                    const value = globalSettings[objKey];
                    el.value = String(value);
                    fillSlider(el, value, Number(el.min), Number(el.max));
                    valEl.textContent = key.endsWith('-width') ? value + 'px' : value.toFixed(1) + (key.endsWith('-size') ? 'x' : '');
                }
                sync();
                el.addEventListener('input', () => {
                    globalSettings[objKey] = Number(el.value);
                    sync();
                    applyAppearance();
                });
                el.addEventListener('change', saveAppearance);
                return sync;
            });

            window.addEventListener('mocap-settingschange', ({ detail: { settings, previous, reset } }) => {
                // Playback and selection defaults only apply when opening a new CSV.
                if (settings.quality !== previous.quality) setViewerQuality(settings.quality);
                if (reset) {
                    Object.assign(globalSettings, defaultAppearance);
                    syncSliders.forEach(sync => sync());
                    playbackRateSelect.value = String(settings.playbackRate);
                    applyAppearance();
                } else if (settings.rememberAppearance && !previous.rememberAppearance) {
                    saveAppearance();
                }
            });

            // Raycaster Mouse Update
            window.addEventListener('pointermove', (event) => {
                if (!viewerActive || document.hidden) return;
                const canvas = renderer.domElement;
                let rect = null;
                if (canvas) {
                    rect = canvas.getBoundingClientRect();
                    mouse.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
                    mouse.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
                } else {
                    mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
                    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
                }
                tooltip.style.left = (event.clientX - (rect ? rect.left : 0) + 15) + 'px';
                tooltip.style.top = (event.clientY - (rect ? rect.top : 0) + 15) + 'px';
            });
            // Minimize/Maximize panel
            function closeViewerPanel() {
                rightPanel.classList.remove('flex');
                rightPanel.classList.add('hidden');
                maximizePanelBtn.classList.remove('hidden');
                maximizePanelBtn.classList.add('flex');
                maximizePanelBtn.focus();
            }
            document.getElementById('minimize-panel-btn').addEventListener('click', closeViewerPanel);
            document.getElementById('viewer-panel-done').addEventListener('click', closeViewerPanel);
            rightPanel.addEventListener('keydown', event => {
                if (event.key === 'Escape') closeViewerPanel();
            });
            maximizePanelBtn.addEventListener('click', () => {
                rightPanel.classList.add('flex');
                rightPanel.classList.remove('hidden');
                maximizePanelBtn.classList.remove('flex');
                maximizePanelBtn.classList.add('hidden');
                document.getElementById('minimize-panel-btn').focus();
            });

        }

        function togglePlayback(play) {
            isPlaying = play;
            if (isPlaying) {
                if (currentTime >= duration) currentTime = 0;
                lastRealTime = performance.now();
                iconPlay.classList.add('hidden');
                iconPause.classList.remove('hidden');
                btnPlay.setAttribute('aria-label', '一時停止');
            } else {
                iconPlay.classList.remove('hidden');
                iconPause.classList.add('hidden');
                btnPlay.setAttribute('aria-label', '再生');
            }
        }

        function showAppError(msg) {
            loadingStatus.textContent = 'エラーが発生しました';
            loadingStatus.classList.add('text-red-500');
            progressBar.classList.replace('bg-blue-500', 'bg-red-500');
            errorDetails.innerHTML = `<span class="font-bold text-red-400">詳細:</span> ${MocapCsv.escapeHtml(msg)}`;
            btnReset.classList.remove('hidden');
        }

        function applyAppearance() {
            if (!playbackData || playbackData.numObjects === 0) return;

            // At 1x the cube side and sphere radius match 3% and 0.3% of the
            // original view height. Trails and marker links are separate objects.
            const cubeSide = playbackData.initialViewHeight * 0.03 * globalSettings.rbSize;
            const markerRadius = playbackData.initialViewHeight * 0.003 * globalSettings.markerSize;
            playbackData.rigidBodyIndices.forEach(rbIdx => {
                const rbGroup = playbackData.meshes[rbIdx];
                rbGroup.scale.setScalar(cubeSide);
                if(rbGroup.children[0]) {
                    rbGroup.children[0].material.opacity = globalSettings.rbOpacity;
                }
                if(rbGroup.children[1]) {
                    rbGroup.children[1].material.opacity = Math.min(1.0, globalSettings.rbOpacity + 0.3); 
                }
                if(playbackData.trails[rbIdx]) {
                    playbackData.trails[rbIdx].material.opacity = globalSettings.trailOpacity;
                    playbackData.trails[rbIdx].material.linewidth = globalSettings.rbTrailWidth;
                }
                
                if (playbackData.markerLineSegments[rbIdx]) {
                    playbackData.markerLineSegments[rbIdx].material.opacity = globalSettings.trailOpacity;
                }
            });

            playbackData.markerIndices.forEach(mIdx => {
                const mGroup = playbackData.meshes[mIdx];
                mGroup.scale.setScalar(markerRadius);
                if(mGroup.children[0]) {
                    mGroup.children[0].material.opacity = globalSettings.markerOpacity;
                }
                if(playbackData.trails[mIdx]) {
                    playbackData.trails[mIdx].material.opacity = globalSettings.trailOpacity;
                    playbackData.trails[mIdx].material.linewidth = globalSettings.markerTrailWidth;
                }
            });
            updateSceneState();
        }

        function handleRaycast() {
            if(!playbackData || playbackData.frameCount === 0) {
                tooltip.classList.add('hidden');
                return;
            }

            raycaster.setFromCamera(mouse, camera);
            const intersectables = [];
            playbackData.meshes.forEach(group => {
                if(group.visible && group.children.length > 0) {
                    intersectables.push(group.children[0]); // Box or Sphere
                }
            });
            
            const intersects = raycaster.intersectObjects(intersectables, false);
            
            if (intersects.length > 0) {
                const hitMesh = intersects[0].object;
                const hitGroup = hitMesh.parent;
                const idx = playbackData.meshes.indexOf(hitGroup);
                
                if (idx !== -1) {
                    const obj = playbackData.objects[idx];
                    const p = hitGroup.position;
                    const euler = new THREE.Euler().setFromQuaternion(hitGroup.quaternion, 'XYZ');
                    
                    const timeStr = formatTime(currentTime);
                    
                    tooltip.innerHTML = `
                        <div class="font-bold border-b border-gray-600 pb-1 mb-1 flex items-center justify-between gap-4">
                            <span>${MocapCsv.escapeHtml(obj.name)}</span>
                            <span class="text-[10px] bg-gray-700 px-1.5 py-0.5 rounded text-gray-300 uppercase">${obj.type}</span>
                        </div>
                        <div class="text-xs text-gray-300 tabular-nums"><span class="text-gray-400">Time:</span> ${timeStr}</div>
                        <div class="text-xs text-gray-300 tabular-nums mt-1"><span class="text-gray-400">Pos:</span> X:${p.x.toFixed(3)} Y:${p.y.toFixed(3)} Z:${p.z.toFixed(3)}</div>
                        <div class="text-xs text-gray-300 tabular-nums"><span class="text-gray-400">Rot:</span> X:${(euler.x*180/Math.PI).toFixed(1)}° Y:${(euler.y*180/Math.PI).toFixed(1)}° Z:${(euler.z*180/Math.PI).toFixed(1)}°</div>
                    `;
                    tooltip.classList.remove('hidden');
                    return;
                }
            }
            tooltip.classList.add('hidden');
        }

        function handleFile(file) {
            if (viewerLoading) return;
            if (!/\.csv$/i.test(file.name)) {
                showAppError('CSVファイルを選択してください。');
                dropZoneContainer.classList.add('hidden');
                loadingOverlay.classList.remove('hidden');
                return;
            }

            // 新しいファイル読み込み時に再生位置をリセット
            currentTime = 0;
            currentFrameIdx = 0;
            togglePlayback(false);
            toggleAllRbs.checked = false; // 全選択リセット
            noSelectionHint.classList.add('hidden');

            loadingStatus.textContent = 'ファイルを解析中...';
            loadingStatus.classList.remove('text-red-500');
            progressBar.classList.replace('bg-red-500', 'bg-blue-500');
            errorDetails.textContent = 'ファイルを分割して読み込んでいます。完了までお待ちください。';
            btnReset.classList.add('hidden');
            rightPanel.classList.remove('flex'); rightPanel.classList.add('hidden');

            dropZoneContainer.classList.add('hidden');
            loadingOverlay.classList.remove('hidden');
            progressPct.textContent = '0';
            progressBar.style.width = '0%';

            viewerLoading = true;
            viewerSettings?.refresh();
            const chunkSize = 1024 * 1024 * 2;
            let offset = 0;
            let workerUrl, worker, reader;
            let buildTimer;
            let settled = false;

            function finish(error) {
                if (settled) return;
                settled = true;
                if (buildTimer !== undefined) clearTimeout(buildTimer);
                worker?.terminate();
                if (workerUrl) URL.revokeObjectURL(workerUrl);
                viewerLoading = false;
                if (error) {
                    // A failed scene build may already own part of the recording.
                    resetApp();
                    dropZoneContainer.classList.add('hidden');
                    loadingOverlay.classList.remove('hidden');
                    showAppError(error);
                } else {
                    viewerSettings?.refresh();
                }
            }

            try {
                workerUrl = URL.createObjectURL(new Blob([workerScript], { type: 'application/javascript' }));
                worker = new Worker(workerUrl);
                reader = new FileReader();
            } catch (error) {
                finish(error.message || 'ファイルの読み込みを開始できませんでした。');
                return;
            }

            worker.onmessage = function(e) {
                if (settled) return;
                const msg = e.data;
                if (msg.type === 'progress_ack') {
                    const pct = Math.floor((offset / file.size) * 100);
                    progressPct.textContent = Math.min(pct, 100);
                    progressBar.style.width = Math.min(pct, 100) + '%';
                    readNextChunk();
                } else if (msg.type === 'complete') {
                    progressPct.textContent = '100';
                    progressBar.style.width = '100%';
                    buildTimer = setTimeout(() => {
                        try { buildScene(msg); }
                        catch (error) {
                            finish(error.message || '3Dデータを表示できませんでした。');
                            return;
                        }
                        finish();
                    }, 100); 
                } else if (msg.type === 'error') {
                    finish(msg.message);
                }
            };
            
            worker.onerror = function(err) {
                finish(err.message || 'CSVファイルを解析できませんでした。');
            };
            worker.onmessageerror = () => finish('解析結果を読み込めませんでした。');

            function readNextChunk() {
                try {
                    if (offset >= file.size) {
                        worker.postMessage({ type: 'chunk', text: '', isLast: true });
                        return;
                    }
                    reader.readAsText(file.slice(offset, offset + chunkSize));
                } catch (error) {
                    finish(error.message || 'ファイルを読み込めませんでした。');
                }
            }

            reader.onload = function(e) {
                if (settled) return;
                const text = e.target.result;
                offset += chunkSize;
                const isLast = offset >= file.size;
                try {
                    worker.postMessage({ type: 'chunk', text, isLast });
                } catch (error) {
                    finish(error.message || 'CSVファイルを解析できませんでした。');
                }
            };

            reader.onerror = function() {
                finish('ファイルの読み込み中にブラウザエラーが発生しました。');
            };

            readNextChunk(); 
        }

        function buildScene(data) {
            disposeSceneResources();
            const preferences = viewerSettings?.get();
            if (preferences) playbackRateSelect.value = String(preferences.playbackRate);
            playbackData = data;
            playbackData.numObjects = data.objects.length;
            duration = data.times[data.frameCount - 1];
            
            seekBar.max = duration;
            seekBar.value = 0;
            fillSlider(seekBar, 0, 0, 0);
            timeCurrentLabel.textContent = formatTime(0);
            timeTotalLabel.textContent = formatTime(duration);
            
            while(scene.children.length > 0){ 
                scene.remove(scene.children[0]); 
            }
            scene.add(new THREE.AmbientLight(0xffffff, 0.6));
            const dirLight = new THREE.DirectionalLight(0xffffff, 0.8);
            dirLight.position.set(10, 20, 10);
            scene.add(dirLight);

            const colors = ['#3b82f6', '#ef4444', '#10b981', '#f97316', '#8b5cf6', '#f59e0b', '#14b8a6', '#ec4899', '#06b6d4', '#84cc16', '#facc15', '#d946ef'];
            playbackData.meshes = [];
            playbackData.trails = [];
            playbackData.markerLineSegments = [];
            playbackData.rigidBodyIndices = [];
            playbackData.markerIndices = [];

            // 剛体とマーカーを分類し、親子関係を構築
            data.objects.forEach((obj, i) => {
                if (obj.type === 'Rigid Body') {
                    playbackData.rigidBodyIndices.push(i);
                    obj.childMarkers = [];
                } else {
                    playbackData.markerIndices.push(i);
                }
            });

            playbackData.markerIndices.forEach(idx => {
                const marker = data.objects[idx];
                // A worker-supplied -1 is deliberate, even on a labelled marker.
                // Older in-memory data without parent information may use a name.
                if (marker.parentRbIdx == null) {
                    const matches = playbackData.rigidBodyIndices.filter(i => {
                        const name = data.objects[i].rawName || data.objects[i].name;
                        return marker.name.startsWith(name + ':') || marker.name.startsWith(name + '_');
                    });
                    marker.parentRbIdx = matches.length === 1 ? matches[0] : -1;
                }
                if (marker.parentRbIdx !== -1) {
                    playbackData.objects[marker.parentRbIdx].childMarkers.push(idx);
                }
            });

            // Assign colors by rigid-body order, independent of marker count.
            const objectColors = new Array(data.objects.length);
            playbackData.rigidBodyIndices.forEach((idx, order) => {
                objectColors[idx] = colors[order % colors.length];
            });
            playbackData.markerIndices.forEach((idx, order) => {
                const parentIdx = data.objects[idx].parentRbIdx;
                objectColors[idx] = parentIdx !== -1 ? objectColors[parentIdx] : colors[order % colors.length];
            });

            const bbox = new THREE.Box3();
            const position = new THREE.Vector3();
            const finite = Number.isFinite;
            for (let i = 0; i < data.positions.length; i += 3) {
                const x = data.positions[i];
                const y = data.positions[i+1];
                const z = data.positions[i+2];
                if (finite(x) && finite(y) && finite(z)) {
                    bbox.expandByPoint(position.set(x, y, z));
                }
            }

            const size = new THREE.Vector3();
            bbox.getSize(size);
            const globalDim = Math.max(size.x, size.y, size.z, 0.1); 

            objectListContainer.innerHTML = '';
            rightPanel.classList.add('flex'); rightPanel.classList.remove('hidden');
            const trailResolution = renderer.getSize(new THREE.Vector2());

            data.objects.forEach((obj, i) => {
                const colorHex = objectColors[i];
                const color = new THREE.Color(colorHex);
                const group = new THREE.Group();
                
                if (obj.type === 'Rigid Body') {
                    const geometry = new THREE.BoxGeometry(1, 1, 1);
                    const material = new THREE.MeshStandardMaterial({ 
                        color: color, 
                        transparent: true, 
                        opacity: globalSettings.rbOpacity, 
                        roughness: 0.5 
                    });
                    const mesh = new THREE.Mesh(geometry, material);
                    group.add(mesh);
                    
                    const edges = new THREE.EdgesGeometry(geometry);
                    const edgeMat = new THREE.LineBasicMaterial({ 
                        color: color, 
                        transparent: true, 
                        opacity: Math.min(1.0, globalSettings.rbOpacity + 0.3) 
                    });
                    const edgeMesh = new THREE.LineSegments(edges, edgeMat);
                    group.add(edgeMesh);
                    
                    const axesHelper = new THREE.AxesHelper(1.2);
                    group.add(axesHelper);
                } else {
                    const geometry = new THREE.SphereGeometry(1, 16, 16);
                    const material = new THREE.MeshStandardMaterial({ 
                        color: color, 
                        roughness: 0.2,
                        transparent: true,
                        opacity: globalSettings.markerOpacity
                    });
                    const mesh = new THREE.Mesh(geometry, material);
                    group.add(mesh);
                }

                // Independent segments leave tracking gaps open without NaN geometry.
                const trailPoints = [];
                const trailEndFrames = [];
                const step = Math.max(1, Math.ceil((data.frameCount - 1) / 2000));
                const pos = data.positions;
                let previous = -1;
                // Inspect every sample for gaps, but only upload decimated segments.
                for (let f = 0; f < data.frameCount; f++) {
                    const p = (f * data.numObjects + i) * 3;
                    if (!finite(pos[p]) || !finite(pos[p+1]) || !finite(pos[p+2])) {
                        previous = -1;
                        continue;
                    }
                    if (previous >= 0) {
                        if (f % step && f !== data.frameCount - 1) continue;
                        trailPoints.push(pos[previous], pos[previous+1], pos[previous+2], pos[p], pos[p+1], pos[p+2]);
                        trailEndFrames.push(f);
                    }
                    previous = p;
                }
                const trailPositions = new Float32Array(trailPoints);
                const trailGeo = new THREE.LineSegmentsGeometry().setPositions(trailPositions);
                trailGeo.instanceCount = trailEndFrames.length;
                const trailMat = new THREE.LineMaterial({
                    color: color, 
                    transparent: true, 
                    opacity: globalSettings.trailOpacity,
                    depthWrite: false,
                    linewidth: obj.type === 'Rigid Body' ? globalSettings.rbTrailWidth : globalSettings.markerTrailWidth,
                    resolution: trailResolution
                });
                
                const trailObj = new THREE.LineSegments2(trailGeo, trailMat);
                // 追従モードの計算用に保存
                trailObj.userData.step = step;
                trailObj.userData.maxPoints = trailPoints.length / 3;
                trailObj.userData.endFrames = Uint32Array.from(trailEndFrames);

                scene.add(group);
                scene.add(trailObj);
                
                playbackData.meshes.push(group);
                playbackData.trails.push(trailObj);
            });

            // 剛体ごとにマーカー間を結ぶLineSegmentsを作成
            playbackData.rigidBodyIndices.forEach(rbIdx => {
                const obj = data.objects[rbIdx];
                const colorHex = objectColors[rbIdx];
                const numMarkers = obj.childMarkers.length;
                
                if (numMarkers > 1) {
                    const maxLines = (numMarkers * (numMarkers - 1)) / 2;
                    const lineGeo = new THREE.BufferGeometry();
                    const positions = new Float32Array(maxLines * 2 * 3);
                    lineGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
                    const lineMat = new THREE.LineBasicMaterial({ 
                        color: colorHex, 
                        transparent: true, 
                        opacity: globalSettings.trailOpacity
                    });
                    const lineSegments = new THREE.LineSegments(lineGeo, lineMat);
                    scene.add(lineSegments);
                    playbackData.markerLineSegments[rbIdx] = lineSegments;
                }
            });

            playbackData.rigidBodyIndices.forEach(idx => {
                const obj = data.objects[idx];
                const colorHex = objectColors[idx];
                
                const itemDiv = document.createElement('label');
                itemDiv.className = 'choice';
                
                const checkbox = document.createElement('input');
                checkbox.type = 'checkbox';
                checkbox.checked = !!preferences?.initialSelectAll;
                checkbox.id = `rb-cb-${idx}`;
                
                checkbox.addEventListener('change', updateSceneState);

                const colorIndicator = document.createElement('span');
                colorIndicator.className = 'w-3 h-3 rounded-full flex-shrink-0';
                colorIndicator.style.backgroundColor = colorHex;

                const label = document.createElement('span');
                label.className = 'text-xs font-medium text-gray-200 truncate select-none flex-1';
                label.textContent = obj.name;
                label.title = obj.name;

                itemDiv.appendChild(checkbox);
                itemDiv.appendChild(colorIndicator);
                itemDiv.appendChild(label);
                objectListContainer.appendChild(itemDiv);
            });

            objectCountLabel.textContent = playbackData.rigidBodyIndices.length;
            toggleAllRbs.disabled = playbackData.rigidBodyIndices.length === 0;

            if (!bbox.isEmpty()) {
                const center = new THREE.Vector3();
                bbox.getCenter(center);
                
                camera.position.set(center.x + globalDim, center.y + globalDim, center.z + globalDim);
                controls.target.copy(center);
                camera.near = globalDim * 0.001;
                camera.far = globalDim * 100;
                camera.updateProjectionMatrix();

                const gridSize = Math.ceil(globalDim * 2);
                const gridDivisions = 20;
                const gridHelper = new THREE.GridHelper(gridSize, gridDivisions, 0x4b5563, 0x374151);
                
                const bottomY = bbox.min.y;
                gridHelper.position.set(center.x, bottomY - (globalDim * 0.05), center.z);
                scene.add(gridHelper);
            }

            // Set the reference once per CSV, before the user can zoom or pan.
            const initialDistance = camera.position.distanceTo(controls.target);
            const halfFov = THREE.MathUtils.degToRad(camera.getEffectiveFOV()) / 2;
            playbackData.initialViewHeight = 2 * initialDistance * Math.tan(halfFov);
            applyFrameData(0);
            togglePlayback(preferences?.autoplay ?? true);
            applyAppearance();

            loadingOverlay.classList.add('hidden');
            controlPanel.classList.remove('hidden');
            btnReset.classList.remove('hidden');
        }

        const q1 = new THREE.Quaternion();
        const q2 = new THREE.Quaternion();

        function applyFrameData(time) {
            const { frameCount, times, positions, rotations, numObjects, meshes } = playbackData;
            
            if (time <= times[0]) {
                applyExactFrame(0);
                return;
            }
            if (time >= times[frameCount - 1]) {
                applyExactFrame(frameCount - 1);
                return;
            }

            while (currentFrameIdx < frameCount - 2 && times[currentFrameIdx + 1] <= time) {
                currentFrameIdx++;
            }
            while (currentFrameIdx > 0 && times[currentFrameIdx] > time) {
                currentFrameIdx--;
            }

            const idx1 = currentFrameIdx;
            const idx2 = currentFrameIdx + 1;
            const t1 = times[idx1];
            const t2 = times[idx2];
            // A missing next frame must not hide the last measured position.
            if (time === t1) return applyExactFrame(idx1);
            if (time === t2) return applyExactFrame(idx2);
            const ratio = (t2 === t1) ? 0 : (time - t1) / (t2 - t1);

            for (let i = 0; i < numObjects; i++) {
                const group = meshes[i];
                
                const p1Idx = (idx1 * numObjects + i) * 3;
                const p2Idx = (idx2 * numObjects + i) * 3;
                
                const px = positions[p1Idx] + (positions[p2Idx] - positions[p1Idx]) * ratio;
                const py = positions[p1Idx+1] + (positions[p2Idx+1] - positions[p1Idx+1]) * ratio;
                const pz = positions[p1Idx+2] + (positions[p2Idx+2] - positions[p1Idx+2]) * ratio;
                group.userData.positionValid = Number.isFinite(px) && Number.isFinite(py) && Number.isFinite(pz);
                group.position.set(group.userData.positionValid ? px : 0, group.userData.positionValid ? py : 0, group.userData.positionValid ? pz : 0);

                const r1Idx = (idx1 * numObjects + i) * 4;
                const r2Idx = (idx2 * numObjects + i) * 4;
                
                q1.set(rotations[r1Idx], rotations[r1Idx+1], rotations[r1Idx+2], rotations[r1Idx+3]);
                q2.set(rotations[r2Idx], rotations[r2Idx+1], rotations[r2Idx+2], rotations[r2Idx+3]);
                
                group.quaternion.slerpQuaternions(q1, q2, ratio);
            }
        }

        function applyExactFrame(idx) {
            const { positions, rotations, numObjects, meshes } = playbackData;
            for (let i = 0; i < numObjects; i++) {
                const group = meshes[i];
                
                const pIdx = (idx * numObjects + i) * 3;
                const x = positions[pIdx], y = positions[pIdx + 1], z = positions[pIdx + 2];
                group.userData.positionValid = Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
                group.position.set(group.userData.positionValid ? x : 0, group.userData.positionValid ? y : 0, group.userData.positionValid ? z : 0);
                currentFrameIdx = idx;
                
                const rIdx = (idx * numObjects + i) * 4;
                group.quaternion.set(rotations[rIdx], rotations[rIdx+1], rotations[rIdx+2], rotations[rIdx+3]);
            }
        }

        function visibleTrailVertices(trail, frame) {
            const frames = trail.userData.endFrames;
            let low = 0, high = frames.length;
            while (low < high) {
                const mid = (low + high) >>> 1;
                if (frames[mid] <= frame) low = mid + 1;
                else high = mid;
            }
            return low * 2;
        }

        function updateSceneState() {
            if (!playbackData || !playbackData.frameCount || !playbackData.numObjects) return;

            const showRb = toggleRb.checked;
            const showMarker = toggleMarker.checked;
            const showUnassignedMarker = toggleUnassignedMarker.checked;
            const showRbTrail = toggleRbTrail.checked;
            const showMarkerTrail = toggleMarkerTrail.checked;
            const isFollow = !toggleTrailAll.checked;

            let selectedCount = 0;

            playbackData.rigidBodyIndices.forEach(rbIdx => {
                const rbObj = playbackData.objects[rbIdx];
                const rbGroup = playbackData.meshes[rbIdx];
                
                const cb = document.getElementById(`rb-cb-${rbIdx}`);
                const isRbChecked = cb ? cb.checked : false;
                
                if (isRbChecked) selectedCount++;
                
                const rbIsMissing = rbGroup.userData.positionValid === false;

                // 剛体の表示制御
                rbGroup.visible = isRbChecked && showRb && !rbIsMissing;

                // 剛体軌跡の表示制御
                if (playbackData.trails[rbIdx]) {
                    const trail = playbackData.trails[rbIdx];
                    trail.visible = isRbChecked && showRbTrail;
                    
                    if (isFollow) {
                        const count = visibleTrailVertices(trail, currentFrameIdx);
                        trail.geometry.instanceCount = count / 2;
                    } else {
                        trail.geometry.instanceCount = trail.userData.endFrames.length;
                    }
                }

                const validMarkerPositions = [];
                rbObj.childMarkers.forEach(mIdx => {
                    const mGroup = playbackData.meshes[mIdx];
                    const mIsMissing = mGroup.userData.positionValid === false;
                    
                    // マーカーの表示制御
                    mGroup.visible = isRbChecked && showMarker && !mIsMissing;

                    // マーカー軌跡の表示制御
                    if (playbackData.trails[mIdx]) {
                        const mTrail = playbackData.trails[mIdx];
                        mTrail.visible = isRbChecked && showMarkerTrail;
                        
                        if (isFollow) {
                            const count = visibleTrailVertices(mTrail, currentFrameIdx);
                            mTrail.geometry.instanceCount = count / 2;
                        } else {
                            mTrail.geometry.instanceCount = mTrail.userData.endFrames.length;
                        }
                    }

                    if (!mIsMissing) {
                        validMarkerPositions.push(mGroup.position);
                    }
                });

                // マーカー間を結ぶ結線
                if (playbackData.markerLineSegments[rbIdx]) {
                    const lineObj = playbackData.markerLineSegments[rbIdx];
                    
                    if (!isRbChecked || !showMarker || rbIsMissing || validMarkerPositions.length < 2) {
                        lineObj.visible = false;
                    } else {
                        lineObj.visible = true;
                        const positions = lineObj.geometry.attributes.position.array;
                        let pIdx = 0;
                        for (let i = 0; i < validMarkerPositions.length; i++) {
                            for (let j = i + 1; j < validMarkerPositions.length; j++) {
                                const p1 = validMarkerPositions[i];
                                const p2 = validMarkerPositions[j];
                                positions[pIdx++] = p1.x; positions[pIdx++] = p1.y; positions[pIdx++] = p1.z;
                                positions[pIdx++] = p2.x; positions[pIdx++] = p2.y; positions[pIdx++] = p2.z;
                            }
                        }
                        lineObj.geometry.setDrawRange(0, pIdx / 3);
                        lineObj.geometry.attributes.position.needsUpdate = true;
                    }
                }
            });
            
            playbackData.markerIndices.forEach(mIdx => {
                if (playbackData.objects[mIdx].parentRbIdx === -1) {
                    const mGroup = playbackData.meshes[mIdx];
                    const mIsMissing = mGroup.userData.positionValid === false;
                    
                    mGroup.visible = showMarker && showUnassignedMarker && !mIsMissing;
                    
                    if (playbackData.trails[mIdx]) {
                        const trail = playbackData.trails[mIdx];
                        trail.visible = showMarkerTrail && showUnassignedMarker;
                        
                        if (isFollow) {
                            const count = visibleTrailVertices(trail, currentFrameIdx);
                            trail.geometry.instanceCount = count / 2;
                        } else {
                            trail.geometry.instanceCount = trail.userData.endFrames.length;
                        }
                    }
                }
            });

            const count = playbackData.rigidBodyIndices.length;
            const allSelected = count > 0 && selectedCount === count;
            const someSelected = selectedCount > 0 && !allSelected;
            if (toggleAllRbs.checked !== allSelected) toggleAllRbs.checked = allSelected;
            if (toggleAllRbs.indeterminate !== someSelected) toggleAllRbs.indeterminate = someSelected;

            // Only change the hint when its content or visibility changes.
            const hint = selectedCount || showUnassignedMarker ? 'hidden'
                : count === 0 ? 'markers' : isPlaying ? 'playing' : 'paused';
            if (selectionHintState === hint) return;
            selectionHintState = hint;
            compactSelectionHint.textContent = hint === 'hidden' ? ''
                : hint === 'markers' ? '「独立マーカーも描画」をオンにしてください。'
                : hint === 'playing' ? '再生中です。剛体を選んでください。' : '表示する剛体を選んでください。';
            if (hint === 'hidden') {
                noSelectionHint.classList.add('hidden');
                return;
            }
            noSelectionTitle.textContent = hint === 'markers' ? '独立マーカーのみのデータです' : '表示する剛体を選択してください';
            noSelectionDescription.textContent = hint === 'markers' ? '「独立マーカーも描画」をオンにしてください。'
                : hint === 'playing' ? '再生中です。剛体を選ぶと現在の位置から表示されます。'
                : '「オブジェクト」の剛体リストから選べます。';
            noSelectionHint.classList.remove('hidden');
        }

        function disposeSceneResources() {
            const geometries = new Set(), materials = new Set();
            scene.traverse(object => {
                if (object.geometry) geometries.add(object.geometry);
                if (object.material) {
                    for (const material of (Array.isArray(object.material) ? object.material : [object.material])) materials.add(material);
                }
            });
            geometries.forEach(geometry => geometry.dispose());
            materials.forEach(material => material.dispose());
            // Drop the last frame's mesh references even when the viewer is inactive.
            renderer.renderLists?.dispose();
        }

        function resetApp() {
            if (viewerLoading) return;
            currentTime = 0;
            currentFrameIdx = 0;
            duration = 0;
            togglePlayback(false);
            toggleAllRbs.checked = false;
            toggleAllRbs.indeterminate = false;
            tooltip.classList.add('hidden');
            tooltip.textContent = '';
            selectionHintState = '';
            noSelectionHint.classList.add('hidden');
            
            disposeSceneResources();
            playbackData = emptyPlaybackData();
            while(scene.children.length > 0){ scene.remove(scene.children[0]); }
            const gridHelper = new THREE.GridHelper(10, 20, 0x4b5563, 0x374151);
            scene.add(gridHelper);
            
            controlPanel.classList.add('hidden');
            loadingOverlay.classList.add('hidden');
            maximizePanelBtn.classList.remove('flex');
            maximizePanelBtn.classList.add('hidden');
            rightPanel.classList.remove('flex'); rightPanel.classList.add('hidden');
            objectListContainer.innerHTML = '';
            objectCountLabel.textContent = '0';
            seekBar.value = 0;
            fillSlider(seekBar, 0, 0, 0);
            seekBar.max = 0;
            timeCurrentLabel.textContent = timeTotalLabel.textContent = formatTime(0);
            btnReset.classList.add('hidden');
            dropZoneContainer.classList.remove('hidden');
            fileInput.value = '';
            
            camera.position.set(2, 2, 3);
            controls.target.set(0, 0, 0);
            controls.update();
            viewerSettings?.refresh();
        }
