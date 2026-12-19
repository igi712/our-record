// UI controls, events, and app initialization.

import {
    state,
    applyCheek,
    applyEyeClose,
    applyMouthOpen,
    applySoulGem,
    applyTear,
    buildModelId,
    clearAssetsBaseOverride,
    destroyCurrentModels,
    downloadModelSnapshot,
    downloadSceneSnapshot,
    getOutfitsForCharacter,
    getSelectedCheekValue,
    getTargetControllers,
    loadModel,
    loadAdditionalModel,
    persistAssetsBaseOverride,
    playRandomMotion,
    refreshControlDropdowns,
    resolveMaReAssetsBase,
    setFollowEnabledGlobal,
    showToast,
    swapDualPositions
} from './model.js';
import { getDualUnitConfig } from './model-scenario.js';
import { isBackgroundModalOpen, setupBackgroundSelector } from './viewer-bg.js';
import { repoUrl } from '../paths.js';

function populateCharacterDropdown() {
    const characterSelect = document.getElementById('characterSelect');
    if (!characterSelect) return;

    // Clear existing options
    characterSelect.innerHTML = '';

    // Add all characters
    state.charaListData.forEach(chara => {
        const option = document.createElement('option');
        option.value = chara.id;
        // Include optional title (e.g., "Momoko Togame (Sister)")
        const label = chara.title ? `${chara.name} (${chara.title})` : chara.name;
        option.textContent = `${chara.id} - ${label}`;
        if (chara.id === state.currentCharacterId) {
            option.selected = true;
        }
        characterSelect.appendChild(option);
    });
}

function populateOutfitDropdown(charaId) {
    const outfitSelect = document.getElementById('outfitSelect');
    if (!outfitSelect) return;

    // Clear existing options
    outfitSelect.innerHTML = '';

    // Get outfits for the selected character
    const outfits = getOutfitsForCharacter(charaId);

    outfits.forEach(outfit => {
        const option = document.createElement('option');
        option.value = outfit.live2dId;
        const live2dId = String(outfit.live2dId).padStart(2, '0');
        option.textContent = `${live2dId} - ${outfit.description || live2dId}`;
        if (outfit.live2dId === state.currentLive2dId) {
            option.selected = true;
        }
        outfitSelect.appendChild(option);
    });
}


// Bootstrap: Load JSON data and initialize dropdowns
export async function initializeApp() {
    try {
        // Load character and outfit data
        const [charaResponse, live2dResponse] = await Promise.all([
            fetch(repoUrl('assets/charaList.json')),
            fetch(repoUrl('assets/live2dList.json'))
        ]);

        const [registeredChars, registeredLive2d] = await Promise.all([
            charaResponse.json(),
            live2dResponse.json()
        ]);

        let missingChars = [];
        let missingLive2d = [];
        try {
            const [missingCharsResponse, missingLive2dResponse] = await Promise.all([
                fetch(repoUrl('assets/missingCharaList.json')),
                fetch(repoUrl('assets/missingLive2dList.json'))
            ]);
            if (missingCharsResponse.ok) missingChars = await missingCharsResponse.json();
            if (missingLive2dResponse.ok) missingLive2d = await missingLive2dResponse.json();
        } catch (e) {
            // Missing files are optional; ignore if not present.
        }

        const registeredCharIds = new Set(registeredChars.map((c) => Number(c.id)));
        const registeredLive2dKeys = new Set(
            registeredLive2d.map((o) => `${Number(o.charaId)}-${String(o.live2dId).padStart(2, '0')}`)
        );

        const appendedChars = missingChars.filter((c) => !registeredCharIds.has(Number(c.id)));
        const appendedLive2d = missingLive2d.filter((o) => !registeredLive2dKeys.has(`${Number(o.charaId)}-${String(o.live2dId).padStart(2, '0')}`));

        state.charaListData = registeredChars.concat(appendedChars);
        state.live2dListData = registeredLive2d.concat(appendedLive2d);

        // Populate character dropdown
        populateCharacterDropdown();

        // Determine the initial outfit (lowest live2dId) for the default character
        const initialOutfits = getOutfitsForCharacter(state.currentCharacterId);
        if (initialOutfits.length > 0) {
            state.currentLive2dId = initialOutfits[0].live2dId;
        }

        // Populate outfit dropdown for default character
        populateOutfitDropdown(state.currentCharacterId);

        // Ensure currentModelId matches selected character + outfit
        state.currentModelId = buildModelId(state.currentCharacterId, state.currentLive2dId);


        // Setup assets base UI (override / test)
        try {
            const assetsInput = document.getElementById('assetsBaseInput');
            const testBtn = document.getElementById('assetsBaseTestBtn');
            const saveBtn = document.getElementById('assetsBaseSaveBtn');
            const clearBtn = document.getElementById('assetsBaseClearBtn');

            async function refreshAssetsInput() {
                try {
                    if (!assetsInput) return; // UI removed or hidden - nothing to do
                    const override = (typeof localStorage !== 'undefined') ? localStorage.getItem('mrAssetsBase') : null;
                    if (override) { assetsInput.value = override; return; }
                    // show resolved base (probe may take a moment)
                    assetsInput.value = await resolveMaReAssetsBase();
                } catch (e) {}
            }

            if (assetsInput) {
                assetsInput.onkeydown = (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); testBtn?.click(); } };
            }

            if (testBtn) testBtn.onclick = async () => {
                try {
                    const val = assetsInput ? assetsInput.value.trim() : '';
                    const url = val ? (String(val).replace(/\/$/, '')) : (await resolveMaReAssetsBase());
                    // Probe one well-known file under the base
                    const probe = `${url}/100100/model.model3.json`;
                    const r = await fetch(probe, { method: 'GET', cache: 'no-store' });
                    if (r && r.ok) {
                        alert('Probe OK: assets reachable at ' + url);
                    } else {
                        alert('Probe failed (HTTP ' + (r ? r.status : 'no response') + ') for ' + probe);
                    }
                    // reflect resolved value in input after probe
                    assetsInput.value = url;
                } catch (e) {
                    alert('Probe error: ' + (e && e.message ? e.message : String(e)));
                }
            };

            if (saveBtn) saveBtn.onclick = () => {
                try {
                    const val = assetsInput ? assetsInput.value.trim() : '';
                    if (!val) { clearAssetsBaseOverride(); alert('Override cleared'); }
                    else { persistAssetsBaseOverride(val); alert('Override saved'); }
                } catch (e) { alert('Save failed: ' + (e && e.message ? e.message : String(e))); }
            };

            if (clearBtn) clearBtn.onclick = () => { try { clearAssetsBaseOverride(); assetsInput.value = ''; alert('Override cleared'); } catch (e) { alert('Clear failed'); } };

            // initial fill
            (async () => { try { await refreshAssetsInput(); } catch (e) {} })();
        } catch (e) {}

        function updateDualControlVisibility(isDual) {
            const dualTargetRow = document.getElementById('dualTargetRow');
            if (dualTargetRow) {
                dualTargetRow.style.display = isDual ? '' : 'none';
            }
            // Reset target to Unit 1 on model load
            const u1Radio = document.getElementById('targetUnit1');
            if (u1Radio) u1Radio.checked = true;
            state.activeTarget = 'primary';
        }

        let selectionToken = 0;

        async function loadSelectedModel(charaId, live2dId) {
            const token = ++selectionToken;
            const isStale = () => token !== selectionToken;
            try {
                const dualConfig = await getDualUnitConfig(charaId, live2dId);
                if (isStale()) return;
                updateDualControlVisibility(dualConfig.isDual);
                if (dualConfig.isDual) {
                    state.dualMode = true;
                    await loadModel(dualConfig.primaryId, {
                        xOverride: 244.0,
                        zOrder: dualConfig.primaryZOrder
                    });
                    if (isStale()) return;
                    await loadAdditionalModel(dualConfig.secondaryId, {
                        xOverride: 480.0,
                        zOrder: dualConfig.secondaryZOrder,
                        isStale
                    });
                } else {
                    state.dualMode = false;
                    const modelId = buildModelId(charaId, live2dId);
                    await loadModel(modelId);
                }
            } catch (e) {
                if (isStale()) return;
                console.error('Failed to load selected model:', e);
                const modelId = buildModelId(charaId, live2dId);
                await loadModel(modelId).catch((err) => console.error(err));
            }
        }

        // Setup event handlers
        const characterSelect = document.getElementById('characterSelect');
        const outfitSelect = document.getElementById('outfitSelect');

        if (characterSelect) {
            characterSelect.onchange = () => {
                const charaId = parseInt(characterSelect.value);
                if (!charaId) return;

                state.currentCharacterId = charaId;

                // Get the lowest live2dId for this character
                const outfits = getOutfitsForCharacter(charaId);
                if (outfits.length > 0) {
                    state.currentLive2dId = outfits[0].live2dId;
                }

                // Update outfit dropdown
                populateOutfitDropdown(charaId);

                // Load the model (character change: reset UI/controller state)
                loadSelectedModel(charaId, state.currentLive2dId);
            };
        }

        if (outfitSelect) {
            outfitSelect.onchange = () => {
                const live2dId = outfitSelect.value;
                if (!live2dId) return;

                state.currentLive2dId = live2dId;

                // Load the model (outfit change: reset UI/controller state)
                loadSelectedModel(state.currentCharacterId, live2dId);
            };
        }

        // Load the default model
        loadSelectedModel(state.currentCharacterId, state.currentLive2dId);
    } catch (error) {
        console.error('Failed to initialize app:', error);
        // Fallback: try to load default model anyway
        const modelId = buildModelId(state.currentCharacterId, state.currentLive2dId);
        loadModel(modelId).catch((e) => console.error(e));
    }
}

// Hotkeys: S = stop, C = capture (ignore when typing in inputs)
export function setupHotkeys() {
    try {
        window.addEventListener('keydown', (ev) => {
            try {
                if (ev.repeat) return;
                if (isBackgroundModalOpen()) return;
                const active = document.activeElement;
                if (active) {
                    const t = active.tagName;
                    if (t === 'INPUT' || t === 'TEXTAREA' || active.isContentEditable) return; // ignore when typing
                }
                const k = (ev.key || '').toLowerCase();
                if (k === 's') {
                    try { state.currentController?.stopSequence?.(); } catch(e) { console.warn('stop hotkey failed', e); }
                    ev.preventDefault();
                } else if (k === 'c') {
                    try { downloadModelSnapshot(); } catch(e) { console.warn('capture hotkey failed', e); }
                    ev.preventDefault();
                }
            } catch (e) { console.warn('hotkey handler error', e); }
        }, false);
    } catch (e) { console.warn('setupHotkeys failed', e); }
}

// Global press-to-follow: press anywhere to enable follow; release disables follow.
export function setupPressToFollow() {
    try {
        // Global release handlers: release anywhere disables follow
        window.addEventListener('pointerup', () => setFollowEnabledGlobal(false), true);
        window.addEventListener('pointercancel', () => setFollowEnabledGlobal(false), true);
        // FIX: Only stop follow on window/tab blur, not when an element loses focus (e.g. clicking canvas after using dropdown)
        window.addEventListener('blur', (ev) => {
            if (ev.target === window || ev.target === document) setFollowEnabledGlobal(false);
        }, true);
        document.addEventListener('visibilitychange', () => { if (document.hidden) setFollowEnabledGlobal(false); }, true);

        // touch fallback for releases
        window.addEventListener('touchend', () => setFollowEnabledGlobal(false), true);
        window.addEventListener('touchcancel', () => setFollowEnabledGlobal(false), true);
    } catch (e) { console.warn('setupPressToFollow failed', e); }
}

// --- Manual parameter controls + mic lipsync, wired to v2 controller ---
export function setupManualControls() {
    const cheekRadios = Array.from(document.querySelectorAll('input[name="cheek"]'));
    const eyeClose = document.getElementById('eyeClose');
    const mouthOpen = document.getElementById('mouthOpen');
    const tear = document.getElementById('tear');
    const soulGem = document.getElementById('soulGem');
    const micToggle = document.getElementById('micToggle');
    const micSensitivityInput = document.getElementById('micSensitivity');

    const dualTargetRadios = Array.from(document.querySelectorAll('input[name="dualTarget"]'));
    const swapBtn = document.getElementById('swapBtn');

    dualTargetRadios.forEach(radio => {
        radio.onchange = (e) => {
            if (!e.target.checked) return;
            refreshControlDropdowns(e.target.value);
            if (micStream && micAnalyzer) {
                const sens = Number(micSensitivityInput?.value) || 1;
                const controllers = getTargetControllers();
                controllers.forEach(c => c?.setMic?.(true, micAnalyzer, micBuf, sens));
            }
        };
    });

    if (swapBtn) swapBtn.onclick = () => swapDualPositions();

    cheekRadios.forEach(el => {
        el.onchange = (e) => applyCheek(e.target.value);
    });

    if (eyeClose) eyeClose.onchange = (e) => applyEyeClose(e.target.checked);

    if (mouthOpen) mouthOpen.onchange = (e) => applyMouthOpen(e.target.checked);

    if (tear) tear.onchange = (e) => applyTear(e.target.checked);

    if (soulGem) soulGem.onchange = (e) => applySoulGem(e.target.checked);

    // mic lipsync: analyser lives here, mouth applied via afterMotionUpdate in live2d_v2
    let micStream = null;
    let micAnalyzer = null;
    let micCtx = null;
    let micBuf = null;
    let micStarting = false;

    async function startMic() {
        if (micStream || micStarting) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            showToast('Microphone not available in this browser/context');
            return;
        }
        if (!window.isSecureContext) {
            showToast('Microphone requires a secure context (HTTPS).');
        }

        micStarting = true;
        try {
            micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (!micStarting) {
                // stopMic() was called while awaiting permission
                try { micStream.getTracks().forEach(t => t.stop()); } catch {}
                micStream = null;
                return;
            }
            micCtx = new (window.AudioContext || window.webkitAudioContext)();
            const src = micCtx.createMediaStreamSource(micStream);
            micAnalyzer = micCtx.createAnalyser();
            micAnalyzer.fftSize = 1024;
            src.connect(micAnalyzer);

            micBuf = new Uint8Array(micAnalyzer.frequencyBinCount);

            // Disable mouth controls while mic is active
            if (mouthOpen) { mouthOpen.disabled = true; mouthOpen.style.pointerEvents = 'none'; mouthOpen.style.opacity = '0.5'; }

            if (micSensitivityInput) {
                micSensitivityInput.disabled = false;
                micSensitivityInput.style.pointerEvents = '';
                micSensitivityInput.style.opacity = '';
            }

            const sens = Number(micSensitivityInput?.value) || 1;
            const controllers = getTargetControllers();
            controllers.forEach(c => c?.setMic?.(true, micAnalyzer, micBuf, sens));

            if (micToggle) micToggle.textContent = 'Stop Mic Lipsync';
        } catch (e) {
            console.error('Mic start failed', e);
            if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) {
                showToast('Microphone access was blocked. Check browser permissions.');
            } else if (e && e.name === 'NotFoundError') {
                showToast('No microphone device found.');
            } else {
                showToast('Microphone start failed: ' + (e && e.message ? e.message : String(e)));
            }
            stopMic();
        } finally {
            micStarting = false;
        }
    }

    function stopMic() {
        micStarting = false;
        if (micCtx) try { micCtx.close(); } catch {}
        micCtx = null;
        if (micStream) {
            try { micStream.getTracks().forEach(t => t.stop()); } catch {}
        }
        micStream = null;
        micAnalyzer = null;
        micBuf = null;

        const sens = Number(micSensitivityInput?.value) || 1;
        const controllers = getTargetControllers();
        controllers.forEach(c => {
            c?.setMic?.(false, null, null, sens);
            c?.clearMouthManualIfUnlocked?.();
        });

        if (mouthOpen) { mouthOpen.disabled = false; mouthOpen.style.pointerEvents = ''; mouthOpen.style.opacity = ''; }

        if (micSensitivityInput) {
            micSensitivityInput.disabled = true;
            micSensitivityInput.style.pointerEvents = 'none';
            micSensitivityInput.style.opacity = '0.5';
        }

        if (micToggle) micToggle.textContent = 'Start Mic Lipsync';
    }

    if (micSensitivityInput) {
        micSensitivityInput.value = 1;
        micSensitivityInput.disabled = true;
        micSensitivityInput.style.pointerEvents = 'none';
        micSensitivityInput.style.opacity = '0.5';
        micSensitivityInput.oninput = (e) => {
            const sens = Number(e.target.value) || 1;
            const controllers = getTargetControllers();
            controllers.forEach(c => c?.setMicSensitivity?.(sens));
        };
    }

    if (micToggle) micToggle.onclick = () => {
        if (micStream) stopMic(); else startMic();
    };

    // init defaults
    function initDefaults() {
        if (eyeClose) eyeClose.checked = false;
        if (mouthOpen) mouthOpen.checked = false;
        if (tear) tear.checked = false;
        if (soulGem) soulGem.checked = false;
        stopMic();
        // Cheek radios in viewer_v2.html are actual ParamCheek values (e.g. -1/0/1/2).
        // Respect whatever is currently selected in HTML.
        applyCheek(getSelectedCheekValue());
        applyEyeClose(false);
        applyMouthOpen(false);
        applyTear(false);
        applySoulGem(false);
    }
    initDefaults();

    // --- UI: menu toggle ---
    try {
        const menuToggle = document.getElementById('menuToggle');
        const controls = document.getElementById('controls');
        if (menuToggle && controls) {
            menuToggle.onclick = () => {
                const collapsed = controls.classList.toggle('collapsed');
                menuToggle.textContent = collapsed ? '☰' : '✕';
                menuToggle.setAttribute('aria-expanded', String(!collapsed));
            };
        }
    } catch (e) { console.warn('Menu init failed', e); }

    // Buttons: capture / random / view mode
    try {
        const captureBtn = document.getElementById('captureBtn');
        const randomBtn = document.getElementById('randomBtn');
        const viewModeBtn = document.getElementById('viewModeBtn');

        if (randomBtn) randomBtn.onclick = () => playRandomMotion();
        if (captureBtn) captureBtn.onclick = () => downloadModelSnapshot();
        const captureBgBtn = document.getElementById('captureBgBtn');
        if (captureBgBtn) captureBgBtn.onclick = () => downloadSceneSnapshot();

        if (viewModeBtn) {
            const labels = {
                full43: '4:3',
                home16: '16:9',
                full: 'Full',
                portrait: 'Normal',
                'portrait-full': 'Full'
            };
            const syncViewModeBtn = (vp) => {
                const mode = vp?.mode || window.VIEWPORT?.mode || 'full43';
                viewModeBtn.textContent = labels[mode] || '4:3';
            };
            syncViewModeBtn(window.VIEWPORT);
            viewModeBtn.onclick = () => window.cycleViewerViewMode?.();
            window.addEventListener('mrv2:viewportChange', (ev) => syncViewModeBtn(ev.detail));
        }
    } catch {}

    setupBackgroundSelector();
}
