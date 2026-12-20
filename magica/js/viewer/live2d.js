// Magia Record / magireco_viewer-inspired Live2D handling (v2):
// - Uses Priority 3 (FORCE) to overwrite motions instantly.
// - "Infinite Tail" Policy: Sets all motions to Loop (to keep them alive), 
//   but overrides the update loop to freeze playback at the final frame.
//   This prevents the "Eye Glitch" (by never stopping) and "Vibration" (by not actually looping).

(function () {
    'use strict';

    // safeWarn is provided globally by pixi-patches.js; fall back defensively
    // so a reordered script tag can't hard-break this file.
    const safeWarn = window.safeWarn || function (...a) { try { console.warn(...a); } catch {} };

    function easeOutCubic(t) {
        const tt = Math.max(0, Math.min(1, Number(t) || 0));
        return 1 - Math.pow(1 - tt, 3);
    }

    function clamp01(v) {
        const n = Number(v);
        if (!Number.isFinite(n)) return 0;
        return Math.max(0, Math.min(1, n));
    }

    // A parameter's working state: current value, whether the user locked it,
    // and whether manual control is active (overriding blink/motion).
    function createParamState(initialValue = 0) {
        return { value: initialValue, locked: false, manualActive: false };
    }

    // Shared setter for the {value, locked, manualActive} triplet.
    function setManualParam(p, value, locked, parseFn) {
        p.value = parseFn ? parseFn(value) : clamp01(value);
        p.locked = !!locked;
        p.manualActive = true;
    }

    function setParameterById(model, id, value) {
        const im = model?.internalModel;
        const core = im?.coreModel;
        if (!core) return false;
        const v = Number(value) || 0;
        try {
            if (typeof core.setParameterValueById === 'function') {
                core.setParameterValueById(id, v, 1);
                return true;
            }
        } catch {}
        return false;
    }

    function getParameterById(model, id, fallback = 1) {
        const core = model?.internalModel?.coreModel;
        if (!core) return fallback;
        try {
            if (typeof core.getParameterValueById === 'function') {
                const v = core.getParameterValueById(id);
                if (Number.isFinite(v)) return v;
            }
        } catch {}
        return fallback;
    }

    function getMotionName(def) {
        const n = def?.Name;
        return typeof n === 'string' ? n : '';
    }

    function isIdleMotionName(name) {
        return /^motion_0\d\d$/i.test(String(name || ''));
    }

    function buildMotionIndexByNumber(definitions) {
        const out = new Map();
        if (!Array.isArray(definitions)) return out;
        for (let i = 0; i < definitions.length; i++) {
            const name = getMotionName(definitions[i]);
            const m = /^motion_(\d+)/i.exec(name);
            if (!m) continue;
            const n = Number(m[1]);
            if (Number.isFinite(n)) out.set(n, i);
        }
        return out;
    }

    function createController(model, modelJson) {
        const im = model.internalModel;

        function mapCheekScenarioToParam(v) {
            const n = Number(v);
            if (!Number.isFinite(n)) return 0;
            return n;
        }

        const state = {
            model,
            modelJson,
            playing: false,
            sequenceTimer: null,
            restartTimer: null,
            steps: [],
            // Clean parameter triplets: cheek / mouth / tear / soulGem.
            // (Eye is special — it tweens, so it keeps a live value + tween
            //  handle and is managed directly below.)
            cheek: createParamState(0),
            mouth: createParamState(0),
            tear: createParamState(0),
            soulGem: createParamState(0),
            eyeManualActive: false,
            eyeLocked: false,
            eyeOpenValue: 1,
            eyeTween: null,
            nativeEyeMode: false,
            nativeEyeClose: false,
            nativeEyeL: 1,
            nativeEyeR: 1,
            micActive: false,
            micAnalyser: null,
            micBuf: null,
            micSensitivity: 1,
            micParamId: 'ParamMouthOpenY',
        };

        const motionDefs = im?.motionManager?.definitions || {};
        const defaultMotionGroup = Object.keys(motionDefs)[0] || 'Motion';
        const motionIndexByNumber = buildMotionIndexByNumber(motionDefs[defaultMotionGroup]);

        function isIdleMotionDef(motionDef, fallback) {
            const raw = String(motionDef?.Name ?? motionDef?.File ?? fallback ?? '');
            const k = raw.split('/').pop();
            return /^motion_0\d\d\b/i.test(k) || /^motion_0\d\d\./i.test(k);
        }

        const getNum = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

        // --- MOTION POLICY: INFINITE TAIL HACK ---
        try {
            const mm = im?.motionManager;
            if (mm && mm.motionDataType === 'json' && typeof mm.createMotion === 'function' && !mm.__mrV2PatchedCreateMotion) {
                const originalCreateMotion = mm.createMotion;
                mm.createMotion = function (motionJson, group, motionDef) {
                    const motion = originalCreateMotion.call(this, motionJson, group, motionDef);
                    const idleByName = isIdleMotionDef(motionDef, 0);

                    if (motion.__mrV2Patched) return motion;
                    motion.__mrV2Patched = true;

                    try {
                        // 1. Force ALL motions to Loop. 
                        // This prevents the engine from killing the motion or fading it out when it ends.
                        // It keeps the motion "Active", which solves the Eye Glitch.
                        if (typeof motion.setIsLoop === 'function') motion.setIsLoop(true);

                        // 2. Disable auto-fadeout on loop end. We handle transitions via Priority 3.
                        if (typeof motion.setIsLoopFadeIn === 'function') motion.setIsLoopFadeIn(false);
                        if (typeof motion.setFadeOutTime === 'function') motion.setFadeOutTime(0);

                        // 3. Hijack the update logic.
                        if (typeof motion.doUpdateParameters === 'function') {
                            const originalDoUpdate = motion.doUpdateParameters;
                            let cachedDuration = undefined;

                            motion.doUpdateParameters = function (coreModel, timeSeconds, weight, queueEntry) {
                                try {
                                    // Calculate how far we are into the animation
                                    const startTime = queueEntry.getStartTime();
                                    const elapsed = timeSeconds - startTime;

                                    if (cachedDuration === undefined) {
                                        const d =
                                            getNum(this.getLoopDuration?.()) ??
                                            getNum(this.getDuration?.()) ??
                                            getNum(this._loopDurationSeconds) ??
                                            getNum(this._motionData?.duration) ??
                                            null;
                                        if (d && d > 0) cachedDuration = d;
                                    }
                                    const duration = cachedDuration;

                                    if (duration && duration > 0) {
                                        // If this is a non-idle motion and we've passed the end...
                                        // (We let idles loop naturally)
                                        if (!idleByName && elapsed >= duration) {
                                            
                                            // FREEZE LOGIC:
                                            // We tell the engine to evaluate the motion at (Duration - 0.001).
                                            // This freezes the pose at the last frame.
                                            // Since we set IsLoop(true) above, the motion stays active forever.
                                            
                                            const freezeTime = startTime + duration - 0.001;
                                            
                                            // Prevent the queue from ever thinking it's done
                                            if (typeof queueEntry.setEndTime === 'function') queueEntry.setEndTime(-1);

                                            return originalDoUpdate.call(this, coreModel, freezeTime, weight, queueEntry);
                                        }
                                    }
                                } catch (e) {}

                                // Normal playback
                                return originalDoUpdate.call(this, coreModel, timeSeconds, weight, queueEntry);
                            };
                        }
                    } catch (e) {
                        safeWarn('Motion policy patch failed', e);
                    }
                    return motion;
                };
                mm.__mrV2PatchedCreateMotion = true;
            }
        } catch (e) {
            safeWarn('Motion policy setup failed', e);
        }

        // Remove body sway (natural movement), but keep breath + blink.
        try {
            if (im && !im.__mrV2NoSwayInstalled && typeof im.updateNaturalMovements === 'function') {
                const breathCycleSec = 3.2345;
                im.updateNaturalMovements = (deltaMs, elapsedMs) => {
                    const coreModel = im.coreModel;
                    if (!coreModel) return;
                    const t = (Number(elapsedMs) / 1000) * 2 * Math.PI;
                    const breathValue = 0.5 + 0.5 * Math.sin(t / breathCycleSec);
                    if (typeof coreModel.setParameterValueById === 'function') {
                        const breathId = im.idParamBreath || 'ParamBreath';
                        coreModel.setParameterValueById(breathId, breathValue, 1);
                    }
                };
                try {
                    const breath = im.breath;
                    if (breath && typeof breath.setParameters === 'function' && !im.__mrV2BreathOnlyConfigured) {
                        const breathId = im.idParamBreath || 'ParamBreath';
                        breath.setParameters([
                            { parameterId: breathId, offset: 0, peak: 0.5, cycle: breathCycleSec, weight: 0.5 }
                        ]);
                        im.__mrV2BreathOnlyConfigured = true;
                    }
                } catch {}
                im.__mrV2NoSwayInstalled = true;
            }
        } catch (e) {
            safeWarn('Natural movement patch failed', e);
        }

        // Blink state
        const blink = {
            state: 0,
            nextBlinkInMs: 6500,
            closingMs: 100,
            closedMs: 50,
            openingMs: 150,
            phaseMs: 0,
            eyeValue: 1,
        };

        function cancelTween(tweenKey) {
            const tw = state[tweenKey];
            if (tw) {
                tw.cancelled = true;
                if (typeof tw.raf === 'number') {
                    cancelAnimationFrame(tw.raf);
                }
            }
            state[tweenKey] = null;
        }

        function tweenValue({
            from,
            to,
            durationMs,
            onUpdate,
            onDone,
            ease = easeOutCubic,
        }) {
            const start = performance.now();
            const f0 = Number(from);
            const t0 = Number(to);
            const dur = Math.max(1, Number(durationMs) || 1);
            const tw = { raf: null, cancelled: false };

            function frame(now) {
                if (tw.cancelled) return;
                const k = Math.min(1, (now - start) / dur);
                const kk = ease(k);
                const v = f0 + (t0 - f0) * kk;
                try { onUpdate(v); } catch {}
                if (tw.cancelled) return;
                if (k < 1) {
                    tw.raf = requestAnimationFrame(frame);
                } else {
                    tw.raf = null;
                    try { onDone && onDone(); } catch {}
                }
            }

            tw.raf = requestAnimationFrame(frame);
            return tw;
        }

        function setEyeOpenTarget(targetOpen, { locked, durationMs = 300, releaseToAuto = false } = {}) {
            const target = clamp01(targetOpen);

            state.eyeLocked = !!locked;
            cancelTween('eyeTween');

            // While tweening, force manual active so blink doesn't fight us.
            state.eyeManualActive = true;

            const from = clamp01(state.eyeOpenValue);
            if (Math.abs(from - target) < 0.0001) {
                state.eyeOpenValue = target;
                if (releaseToAuto && !state.eyeLocked && target >= 0.999) {
                    state.eyeManualActive = false;
                    state.eyeOpenValue = 1;
                }
                return;
            }

            const tw = tweenValue({
                from,
                to: target,
                durationMs,
                onUpdate: (v) => { state.eyeOpenValue = clamp01(v); },
                onDone: () => {
                    state.eyeOpenValue = target;
                    state.eyeTween = null;
                    if (releaseToAuto && !state.eyeLocked && target >= 0.999) {
                        state.eyeManualActive = false;
                        state.eyeOpenValue = 1;
                    }
                },
            });
            state.eyeTween = tw;
            state.__activeTween = tw;
        }



        function setEyes(v) {
            if (state.eyeManualActive) return;
            const vv = clamp01(v);
            setParameterById(model, 'ParamEyeLOpen', vv);
            setParameterById(model, 'ParamEyeROpen', vv);
        }

        function updateBlink(deltaMs) {
            const dt = Number(deltaMs) || 0;
            if (dt <= 0) return;
            switch (blink.state) {
                case 0:
                    blink.nextBlinkInMs -= dt;
                    if (blink.nextBlinkInMs <= 0) {
                        blink.state = 1;
                        blink.phaseMs = 0;
                    }
                    break;
                case 1:
                    blink.phaseMs += dt;
                    const k1 = Math.min(1, blink.phaseMs / blink.closingMs);
                    blink.eyeValue = 1 - k1;
                    if (k1 >= 1) {
                        blink.state = 2;
                        blink.phaseMs = 0;
                    }
                    break;
                case 2:
                    blink.phaseMs += dt;
                    blink.eyeValue = 0;
                    if (blink.phaseMs >= blink.closedMs) {
                        blink.state = 3;
                        blink.phaseMs = 0;
                    }
                    break;
                case 3:
                    blink.phaseMs += dt;
                    const k2 = Math.min(1, blink.phaseMs / blink.openingMs);
                    blink.eyeValue = k2;
                    if (k2 >= 1) {
                        blink.state = 0;
                        blink.phaseMs = 0;
                        blink.nextBlinkInMs = 4500 + (Math.random() * 3500);
                    }
                    break;
            }
        }

        function stopAll() {
            try { im?.motionManager?.stopAllMotions?.(); } catch {}
        }

        function startMotion(group, index) {
            if (!group) group = defaultMotionGroup;
            // DO NOT stopAll(). We blend via Priority 3.

            // Reset internal state to ensure replay works even if frozen
            try {
                if (im.motionManager.state) {
                    im.motionManager.state.reset();
                }
            } catch (e) {}

            try {
                // Priority 3 (FORCE) ensures immediate start + smooth transition
                const result = model.motion(group, index, 3);
                return typeof result === 'undefined' ? true : result;
            } catch (e) {
                safeWarn('startMotion failed', { group, index, e });
                return false;
            }
        }

        function setExpressionByIndex(exprIndex) {
            try {
                model.expression(exprIndex);
                return true;
            } catch (e) {
                return false;
            }
        }

        function cancelSequence() {
            state.playing = false;
            if (state.sequenceTimer) clearTimeout(state.sequenceTimer);
            state.sequenceTimer = null;
            if (state.restartTimer) clearTimeout(state.restartTimer);
            state.restartTimer = null;
            state.steps = [];
        }

        function stopSequence() {
            cancelSequence();
            stopAll();
        }

        async function runNextStep() {
            if (!state.playing) return;
            const step = state.steps.shift();
            if (!step) {
                state.playing = false;
                return;
            }
            if (typeof step.cheek === 'number') {
                state.cheek.manualActive = true;
                state.cheek.value = mapCheekScenarioToParam(step.cheek);
            }
            if (typeof step.eyeOpen === 'number') {
                state.eyeManualActive = true;
                state.eyeOpenValue = clamp01(step.eyeOpen);
            }
            if (typeof step.faceIndex === 'number') {
                setExpressionByIndex(step.faceIndex);
            }
            if (typeof step.motionIndex === 'number') {
                startMotion(step.motionGroup || defaultMotionGroup, step.motionIndex);
            }
            const t = Math.max(0, Number(step.timeMs) || 0);
            if (t > 0) {
                state.sequenceTimer = setTimeout(runNextStep, t);
            } else {
                state.sequenceTimer = setTimeout(runNextStep, 0);
            }
        }

        function playSteps(steps) {
            cancelSequence();
            state.steps = Array.isArray(steps) ? steps.slice() : [];
            if (state.steps.length === 0) return;
            state.playing = true;
            runNextStep();
        }

        function playRandomOnce() {
            const defs = motionDefs[defaultMotionGroup] || [];
            const candidates = [];
            for (let i = 0; i < defs.length; i++) {
                const name = getMotionName(defs[i]);
                if (!name) continue;
                if (isIdleMotionName(name)) continue;
                candidates.push(i);
            }
            if (candidates.length === 0) {
                try { model.motion(defaultMotionGroup, 0); } catch (e) { startMotion(defaultMotionGroup, 0); }
                return;
            }
            const chosen = candidates[(Math.random() * candidates.length) | 0];

            let exprIdx = null;
            let exprName = null;
            try {
                const exprDefs = im?.motionManager?.expressionManager?.definitions;
                if (Array.isArray(exprDefs) && exprDefs.length > 0) {
                    exprIdx = (Math.random() * exprDefs.length) | 0;
                    exprName = String(exprDefs[exprIdx]?.Name ?? null);
                }
            } catch {}

            const cheekPool = [-1, 0, 0, 1, 1, 2];
            const cheek = cheekPool[(Math.random() * cheekPool.length) | 0];
            const eyeClose = Math.random() < 0.3;
            const eyeOpen = eyeClose ? 0 : 1;

            const mouthOpen = Math.random() < 0.5;
            const mouth = mouthOpen ? 1 : 0;

            // Mostly-off extras to avoid looking too noisy.
            const tear = Math.random() < 0.15 ? 1 : 0;

            const choice = {
                motionGroup: defaultMotionGroup,
                motionIndex: chosen,
                faceIndex: exprIdx,
                faceName: exprName,
                cheek,
                eyeClose,
                eyeOpen,
                mouthOpen,
                mouth,
                tear,
                timeMs: 4200
            };

            if (typeof window !== 'undefined' && typeof CustomEvent === 'function') {
                window.dispatchEvent(new CustomEvent('mrv2:randomChoice', { detail: choice }));
            }

            if (exprIdx !== null) setExpressionByIndex(exprIdx);

            state.cheek.manualActive = true;
            state.cheek.value = choice.cheek;
            setParameterById(model, 'ParamCheek', Number(choice.cheek) || 0);

            setEyeOpenTarget(choice.eyeOpen, { locked: true, durationMs: 300, releaseToAuto: false });

            state.mouth.manualActive = true;
            state.mouth.value = clamp01(choice.mouth);
            setParameterById(model, 'ParamMouthOpenY', clamp01(choice.mouth));

            state.tear.manualActive = true;
            state.tear.value = clamp01(choice.tear);
            setParameterById(model, 'ParamTear', clamp01(choice.tear));

            // Soul gem: intentionally not modified by random choice.

            startMotion(defaultMotionGroup, chosen);
        }

        function clickPlayRandom() {
            cancelSequence();
            state.playing = true;
            playRandomOnce();
        }

        function afterMotionUpdate() {
            const m = state.model;
            if (!m) return;

            // SMART BLINK: Only write to eyes if actively closing/opening.
            if (!state.eyeManualActive) {
                const dt = Number(m?.deltaTime);
                if (Number.isFinite(dt) && dt > 0) updateBlink(dt);
                if (blink.state !== 0) {
                    setParameterById(m, 'ParamEyeLOpen', blink.eyeValue);
                    setParameterById(m, 'ParamEyeROpen', blink.eyeValue);
                }
            }

            if (state.eyeManualActive) {
                const v = clamp01(state.eyeOpenValue);
                setParameterById(m, 'ParamEyeLOpen', v);
                setParameterById(m, 'ParamEyeROpen', v);
            } else if (state.nativeEyeMode) {
                // Native LAppModelCustom::UpdateEye: ±0.1 per 30fps frame (3.0/sec), floor -2.0.
                const dtMs = Number(m?.deltaTime);
                const dtSec = Number.isFinite(dtMs) && dtMs > 0 ? Math.min(0.1, dtMs / 1000) : 0;
                const step = 3.0 * dtSec;
                const curL = getParameterById(m, 'ParamEyeLOpen', 1);
                const curR = getParameterById(m, 'ParamEyeROpen', 1);
                if (state.nativeEyeClose) {
                    state.nativeEyeL = Math.max(Math.min(state.nativeEyeL - step, curL), -2.0);
                    state.nativeEyeR = Math.max(Math.min(state.nativeEyeR - step, curR), -2.0);
                } else {
                    state.nativeEyeL = Math.min(state.nativeEyeL + step, curL);
                    state.nativeEyeR = Math.min(state.nativeEyeR + step, curR);
                }
                setParameterById(m, 'ParamEyeLOpen', clamp01(state.nativeEyeL));
                setParameterById(m, 'ParamEyeROpen', clamp01(state.nativeEyeR));
            }

            if (state.cheek.manualActive) {
                const v = Number(state.cheek.value) || 0;
                setParameterById(m, 'ParamCheek', v);
            }

            if (state.tear.manualActive) {
                const v = clamp01(state.tear.value);
                setParameterById(m, 'ParamTear', v);
            }

            if (state.soulGem.manualActive) {
                const v = clamp01(state.soulGem.value);
                // Note: asset parameter id is "ParamSoulgem" (lowercase g)
                setParameterById(m, 'ParamSoulgem', v);
            }

            if (state.micActive && state.micAnalyser && state.micBuf) {
                try {
                    state.micAnalyser.getByteFrequencyData(state.micBuf);
                    const step = 100;
                    const maxIndex = Math.min(700, state.micBuf.length - 1);
                    let sum = 0;
                    let count = 0;
                    for (let i = 0; i <= maxIndex; i += step) {
                        sum += state.micBuf[i];
                        count++;
                    }
                    const avg = count ? (sum / count) : 0;
                    const base = (avg - 20) / 60;
                    const mouthValue = clamp01(base * (Number(state.micSensitivity) || 1));
                    const targetParam = state.micParamId || 'ParamMouthOpenY';
                    setParameterById(m, targetParam, mouthValue);
                    if (targetParam !== 'ParamMouthOpenY' && state.mouth.manualActive) {
                        setParameterById(m, 'ParamMouthOpenY', clamp01(state.mouth.value));
                    }
                } catch {}
            } else if (state.mouth.manualActive) {
                setParameterById(m, 'ParamMouthOpenY', clamp01(state.mouth.value));
            }
        }

        try {
            im.on('afterMotionUpdate', afterMotionUpdate);
        } catch (e) {
            safeWarn('Failed to attach afterMotionUpdate handler', e);
        }

        function beforeModelUpdate() {
            const m = state.model;
            if (!m) return;
            if (!state.cheek.manualActive) return;
            const v = Number(state.cheek.value) || 0;
            setParameterById(m, 'ParamCheek', v);
        }

        try {
            im.on('beforeModelUpdate', beforeModelUpdate);
        } catch (e) { }

        return {
            model,
            get defaultMotionGroup() { return defaultMotionGroup; },
            get motionIndexByNumber() { return motionIndexByNumber; },

            startMotion,
            stopAll,
            stopSequence,
            playSteps,
            clickPlayRandom,

            setCheek(value, locked) {
                setManualParam(state.cheek, value, locked, (v) => Number(v) || 0);
            },

            // scenario_adv.json: eyeClose
            setEyeClose(isClosed, locked, durationMs) {
                return this.setEyeClosed(isClosed, locked, durationMs);
            },

            // Native Story LAppModelCustom::SetEyeClose / UpdateEye (±3.0/s, floor -2.0)
            setNativeEyeClose(isClosed) {
                cancelTween('eyeTween');
                state.eyeManualActive = false;
                state.eyeLocked = false;
                state.nativeEyeMode = true;
                state.nativeEyeClose = !!isClosed;
            },

            setEyeClosed(isClosed, locked, durationMs = 300) {
                const closed = !!isClosed;
                // If user is opening eyes with an unlocked checkbox, release back to blink after tween.
                const releaseToAuto = (!closed && !locked);
                const dur = Number.isFinite(Number(durationMs)) ? Number(durationMs) : 300;
                setEyeOpenTarget(closed ? 0 : 1, { locked: !!locked, durationMs: dur, releaseToAuto });
            },

            // scenario_adv.json: mouthOpen
            setMouthOpen(value, locked) {
                return this.setMouth(value, locked);
            },

            setMouth(value, locked) {
                setManualParam(state.mouth, value, locked);
            },


            // scenario_adv.json: tear
            setTear(value, locked) {
                setManualParam(state.tear, value, locked);
            },

            // scenario_adv.json: soulGem
            setSoulGem(value, locked) {
                setManualParam(state.soulGem, value, locked);
            },

            clearCheekManualIfUnlocked() {
                if (!state.cheek.locked) state.cheek.manualActive = false;
            },

            clearTearManualIfUnlocked() {
                if (!state.tear.locked) state.tear.manualActive = false;
            },

            clearMouthManualIfUnlocked() {
                if (!state.mouth.locked) state.mouth.manualActive = false;
            },

            setMic(active, analyser, buf, sensitivity, paramId = 'ParamMouthOpenY') {
                state.micActive = !!active;
                state.micAnalyser = analyser || null;
                state.micBuf = buf || null;
                state.micSensitivity = Number(sensitivity) || 1;
                state.micParamId = paramId || 'ParamMouthOpenY';
            },

            setMicSensitivity(v) {
                state.micSensitivity = Number(v) || 1;
            },

            setExpressionByName(name) {
                const exprDefs = im?.motionManager?.expressionManager?.definitions;
                if (!Array.isArray(exprDefs)) return false;
                const idx = exprDefs.findIndex(e => String(e?.Name || '').split('.')[0] === String(name || '').split('.')[0]);
                if (idx < 0) return false;
                return setExpressionByIndex(idx);
            },

            resetExpression() {
                try {
                    const em = im?.motionManager?.expressionManager;
                    if (em && typeof em.resetExpression === 'function') {
                        em.reserveExpressionIndex = -1;
                        if (em.defaultExpression) {
                            em.currentExpression = em.defaultExpression;
                        }
                        em.resetExpression();
                        return true;
                    }
                } catch (e) {}
                return false;
            },

            destroy() {
                cancelSequence();
                cancelTween('eyeTween');
                state.micActive = false;
                state.micAnalyser = null;
                state.micBuf = null;
                state.model = null;
                state.modelJson = null;
                try { im?.off?.('afterMotionUpdate', afterMotionUpdate); } catch {}
                try { im?.off?.('beforeModelUpdate', beforeModelUpdate); } catch {}
                try {
                    if (im && im.__mrControllerV2) delete im.__mrControllerV2;
                } catch {}
            },
        };
    }

    window.createMagirecoStyleControllerV2 = function createMagirecoStyleControllerV2(model, modelJson) {
        if (!model?.internalModel) throw new Error('Model missing internalModel');
        const existing = model.internalModel.__mrControllerV2;
        if (existing) return existing;
        const controller = createController(model, modelJson);
        model.internalModel.__mrControllerV2 = controller;
        return controller;
    };
})();