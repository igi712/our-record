// magica/js/story/story-stage-dom.js — Story Stage DOM construction, viewport scaling, drag-scroll, and native tap VFX.

import { WORLD_W, HOME16_H, applyViewportBounds, getStageViewportTransform } from './story-utils.js';

// The overlay is integer-bounded (floor/ceil) and unscaled; only the 1024 x viewH UI/text stages get
// transform: scale(). Full-bleed BG/vignette/cover/curtain layers must live directly in the overlay
// (inset: 0) and dim via rgba() background-color, never opacity < 1: with fractional scale in
// pillarboxed windows, Chromium rounds a scaled/opacity layer's GPU quad edge differently and leaves
// an undimmed 1px fringe.
export function syncStageBounds(overlayEl, scaledStages) {
    if (!overlayEl) return;
    applyViewportBounds(overlayEl);
    const t = getStageViewportTransform();
    for (const el of scaledStages) {
        if (!el) continue;
        el.style.width = `${t.viewW}px`;
        el.style.height = `${t.viewH}px`;
        el.style.transform = `scale(${t.scale})`;
    }
}

export function attachDragScroll(scrollEl) {
    if (!scrollEl) return;
    let pointerDown = false;
    let dragging = false;
    let startY = 0;
    let startScrollTop = 0;

    scrollEl._wasDragged = false;
    scrollEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        pointerDown = true;
        dragging = false;
        scrollEl._wasDragged = false;
        startY = e.clientY;
        startScrollTop = scrollEl.scrollTop;
    });
    scrollEl.addEventListener('pointermove', (e) => {
        if (!pointerDown) return;
        const dy = e.clientY - startY;
        if (!dragging && Math.abs(dy) > 4) {
            dragging = true;
            scrollEl._wasDragged = true;
            scrollEl.style.cursor = 'grabbing';
        }
        if (dragging) {
            const scale = window.cameraContainer?.scale?.x || 1;
            scrollEl.scrollTop = startScrollTop - dy / scale;
        }
    });
    const endDrag = () => {
        pointerDown = false;
        dragging = false;
        scrollEl.style.cursor = 'grab';
    };
    scrollEl.addEventListener('pointerup', endDrag);
    scrollEl.addEventListener('pointercancel', endDrag);
    scrollEl.addEventListener('pointerleave', endDrag);
}

export function spawnNativeTapEffect(tapLayer, e) {
    if (!tapLayer) return;
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    let x;
    let y;
    if (camera && vp) {
        const scale = camera.scale?.x || 1;
        const activeW = vp.viewW * scale;
        const activeH = vp.viewH * scale;
        if (e.clientX < camera.x || e.clientX > camera.x + activeW || e.clientY < camera.y || e.clientY > camera.y + activeH) {
            return;
        }
        x = (e.clientX - camera.x) / scale;
        y = (e.clientY - camera.y) / scale;
    } else {
        const w = window.innerWidth || WORLD_W;
        const h = window.innerHeight || HOME16_H;
        const scale = Math.min(w / WORLD_W, h / HOME16_H) || 1;
        x = e.clientX / scale;
        y = e.clientY / scale;
    }

    const fx = document.createElement('div');
    fx.className = 'storyTapEffect';
    fx.style.left = `${x}px`;
    fx.style.top = `${y}px`;

    const ring = document.createElement('div');
    ring.className = 'storyTapRing';
    const dots = document.createElement('div');
    dots.className = 'storyTapDots';
    const stars = document.createElement('div');
    stars.className = 'storyTapStars';

    fx.appendChild(ring);
    fx.appendChild(dots);
    fx.appendChild(stars);
    tapLayer.appendChild(fx);
    setTimeout(() => fx.remove(), 480);
}

export function createStageDom({
    onSkipClick,
    onLogClick,
    onAutoClick,
    onPauseClick,
    onLogClose,
    onPauseResume,
    onPauseExit
}) {
    const overlay = document.createElement('div');
    overlay.id = 'storyPlayerOverlay';
    overlay.setAttribute('aria-label', 'Story playback');

    const turnEffectLayer = document.createElement('div');
    turnEffectLayer.className = 'storyTurnEffectLayer';

    const narrationBg = document.createElement('div');
    narrationBg.className = 'storyNarrationBg';

    const fnarrationCover = document.createElement('div');
    fnarrationCover.className = 'storyFnarrationCover';

    const narrationCover = document.createElement('div');
    narrationCover.className = 'storyNarrationCover';

    // Scaled 1024 x viewH UI stage for dialogue, narration, Fnarration, AV subtitles & choices
    const stage = document.createElement('div');
    stage.className = 'storyStage';

    const dialogueLayer = document.createElement('div');
    dialogueLayer.className = 'storyDialogueLayer';

    const narrationWrap = document.createElement('div');
    narrationWrap.className = 'storyNarrationWrap';
    const narrationText = document.createElement('div');
    narrationText.className = 'storyNarrationText';
    narrationWrap.appendChild(narrationText);

    const fnarrationBox = document.createElement('div');
    fnarrationBox.className = 'storyFnarrationBox';
    const fnarrationText = document.createElement('div');
    fnarrationText.className = 'storyFnarrationText';
    fnarrationBox.appendChild(fnarrationText);

    const speechBox = document.createElement('div');
    speechBox.className = 'storySpeechBox pos-left has-name';

    const speakerName = document.createElement('div');
    speakerName.className = 'storySpeakerName';

    const speechText = document.createElement('div');
    speechText.className = 'storySpeechText';

    const nextIndicator = document.createElement('div');
    nextIndicator.className = 'storyNextIndicator';
    const nextShadow = document.createElement('div');
    nextShadow.className = 'storyNextShadow';
    const nextArrow = document.createElement('div');
    nextArrow.className = 'storyNextArrow';
    nextIndicator.appendChild(nextShadow);
    nextIndicator.appendChild(nextArrow);

    speechBox.appendChild(speakerName);
    speechBox.appendChild(speechText);
    speechBox.appendChild(nextIndicator);

    const avBox = document.createElement('div');
    avBox.className = 'storyAvBox';
    const avInner = document.createElement('div');
    avInner.className = 'storyAvInner';
    const avName = document.createElement('div');
    avName.className = 'storyAvName';
    const avTextWrap = document.createElement('div');
    avTextWrap.className = 'storyAvTextWrap';
    const avText = document.createElement('div');
    avText.className = 'storyAvText';
    const avNextIndicator = document.createElement('div');
    avNextIndicator.className = 'storyNextIndicator';
    const avNextShadow = document.createElement('div');
    avNextShadow.className = 'storyNextShadow';
    const avNextArrow = document.createElement('div');
    avNextArrow.className = 'storyNextArrow';
    avNextIndicator.appendChild(avNextShadow);
    avNextIndicator.appendChild(avNextArrow);
    avTextWrap.appendChild(avText);
    avTextWrap.appendChild(avNextIndicator);
    avInner.appendChild(avName);
    avInner.appendChild(avTextWrap);
    avBox.appendChild(avInner);

    dialogueLayer.appendChild(speechBox);
    dialogueLayer.appendChild(avBox);
    stage.appendChild(dialogueLayer);

    // Scaled 1024 x viewH branch-choice stage (native LayoutOrder = 17, above narration at 14 & curtains at 16)
    const selectStage = document.createElement('div');
    selectStage.className = 'storySelectStage';
    const selectOverlay = document.createElement('div');
    selectOverlay.className = 'storySelectOverlay';
    selectStage.appendChild(selectOverlay);

    // Scaled 1024 x viewH narration stage (native LayoutOrder = 14, above flash at 10 & dialogue at 8)
    const narrationStage = document.createElement('div');
    narrationStage.className = 'storyNarrationStage';
    narrationStage.appendChild(narrationWrap);
    narrationStage.appendChild(fnarrationBox);

    // Scaled 1024 x viewH stage for front items (`messageFront`, `top`, `anchor: "skip"`)
    const frontItemStage = document.createElement('div');
    frontItemStage.className = 'storyFrontItemStage';
    const frontItemLayer = document.createElement('div');
    frontItemLayer.className = 'storyFrontItemLayer';
    frontItemStage.appendChild(frontItemLayer);

    // Full-bleed flash overlay (`flashEffect`)
    const flashLayer = document.createElement('div');
    flashLayer.className = 'storyFlashLayer';

    // Full-bleed transition curtain (above dialogue/items/flash, below HUD)
    const curtain = document.createElement('div');
    curtain.className = 'storyCurtain';

    // Scaled 1024 x viewH faction logo curtain stage (native scale 1.0, fixed-center clip wipes)
    const curtainLogoStage = document.createElement('div');
    curtainLogoStage.className = 'storyCurtainLogoStage';

    // Scaled 1024 x viewH HUD stage (stays visible above fade curtains)
    const hudStage = document.createElement('div');
    hudStage.className = 'storyHudStage';

    const hudLayer = document.createElement('div');
    hudLayer.className = 'storyHudLayer';

    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'storySkipBtn se_decide';
    skipBtn.setAttribute('aria-label', 'Skip story');
    skipBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onSkipClick();
    });

    const logBtn = document.createElement('button');
    logBtn.type = 'button';
    logBtn.className = 'storyHudCircleBtn storyLogBtn se_decide';
    logBtn.setAttribute('aria-label', 'Story backlog');
    logBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onLogClick();
    });

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'storyHudCircleBtn storyAutoBtn se_decide';
    autoBtn.setAttribute('aria-label', 'Toggle auto advance');
    autoBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onAutoClick();
    });

    const pauseBtn = document.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'storyHudCircleBtn storyPauseBtn se_decide';
    pauseBtn.setAttribute('aria-label', 'Pause story');
    pauseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onPauseClick();
    });

    hudLayer.appendChild(skipBtn);
    hudLayer.appendChild(logBtn);
    hudLayer.appendChild(autoBtn);
    hudLayer.appendChild(pauseBtn);
    hudStage.appendChild(hudLayer);

    // Backlog (`LOG`) modal
    const logOverlay = document.createElement('div');
    logOverlay.className = 'storyLogOverlay';
    logOverlay.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target === logOverlay) onLogClose();
    });
    const logStage = document.createElement('div');
    logStage.className = 'storyLogStage';
    const logScroll = document.createElement('div');
    logScroll.className = 'storyLogScroll';
    attachDragScroll(logScroll);
    const logCloseBtn = document.createElement('button');
    logCloseBtn.type = 'button';
    logCloseBtn.className = 'storyLogCloseBtn se_cancel';
    logCloseBtn.setAttribute('aria-label', 'Close backlog');
    logCloseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onLogClose();
    });
    logStage.appendChild(logScroll);
    logStage.appendChild(logCloseBtn);
    logOverlay.appendChild(logStage);

    // Pause dialog (`PAUSE`) modal — native Magia Record popup frame (bg_popup + title ribbon + b_white buttons)
    const pauseOverlay = document.createElement('div');
    pauseOverlay.className = 'storyPauseOverlay';
    pauseOverlay.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target === pauseOverlay) onPauseResume();
    });
    const pauseStage = document.createElement('div');
    pauseStage.className = 'storyPauseStage';
    const pauseCard = document.createElement('div');
    pauseCard.className = 'storyPauseCard';
    const pauseTitle = document.createElement('h3');
    pauseTitle.className = 'storyPauseTitle';
    pauseTitle.textContent = 'Pause Story';
    const pauseMsg = document.createElement('div');
    pauseMsg.className = 'storyPauseMsg';
    pauseMsg.innerHTML = 'Pause watching this story?<br>Next time, you can resume from where you left off.<br>*If saved data already exists, it will be overwritten.';
    const pauseActions = document.createElement('div');
    pauseActions.className = 'storyPauseActions';
    const pauseResumeBtn = document.createElement('button');
    pauseResumeBtn.type = 'button';
    pauseResumeBtn.className = 'storyPauseActionBtn storyPauseNoBtn se_cancel';
    pauseResumeBtn.textContent = 'No';
    pauseResumeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onPauseResume();
    });
    const pauseExitBtn = document.createElement('button');
    pauseExitBtn.type = 'button';
    pauseExitBtn.className = 'storyPauseActionBtn storyPauseYesBtn se_decide';
    pauseExitBtn.textContent = 'Yes';
    pauseExitBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onPauseExit();
    });
    pauseActions.appendChild(pauseResumeBtn);
    pauseActions.appendChild(pauseExitBtn);
    pauseCard.appendChild(pauseTitle);
    pauseCard.appendChild(pauseMsg);
    pauseCard.appendChild(pauseActions);
    pauseStage.appendChild(pauseCard);
    pauseOverlay.appendChild(pauseStage);

    const tapLayer = document.createElement('div');
    tapLayer.className = 'storyTapLayer';

    // Player Name Input (`inputText`) modal
    const inputOverlay = document.createElement('div');
    inputOverlay.className = 'storyInputOverlay';
    inputOverlay.addEventListener('click', (e) => {
        e.stopPropagation();
    });
    const inputStage = document.createElement('div');
    inputStage.className = 'storyInputStage';
    const inputCard = document.createElement('form');
    inputCard.className = 'storyInputCard';
    const inputTitle = document.createElement('h3');
    inputTitle.className = 'storyInputTitle';
    inputTitle.textContent = 'Enter your name';
    const inputField = document.createElement('input');
    inputField.type = 'text';
    inputField.className = 'storyInputField';
    inputField.maxLength = 8;
    const inputSubmitBtn = document.createElement('button');
    inputSubmitBtn.type = 'submit';
    inputSubmitBtn.className = 'storyInputSubmitBtn se_decide';
    inputSubmitBtn.textContent = 'Confirm';
    inputCard.appendChild(inputTitle);
    inputCard.appendChild(inputField);
    inputCard.appendChild(inputSubmitBtn);
    inputStage.appendChild(inputCard);
    inputOverlay.appendChild(inputStage);

    overlay.appendChild(turnEffectLayer);
    overlay.appendChild(stage);
    overlay.appendChild(flashLayer);
    overlay.appendChild(narrationBg);
    overlay.appendChild(fnarrationCover);
    overlay.appendChild(narrationCover);
    overlay.appendChild(narrationStage);
    overlay.appendChild(frontItemStage);
    overlay.appendChild(curtain);
    overlay.appendChild(curtainLogoStage);
    overlay.appendChild(selectStage);
    overlay.appendChild(hudStage);
    overlay.appendChild(logOverlay);
    overlay.appendChild(pauseOverlay);
    overlay.appendChild(inputOverlay);
    overlay.appendChild(tapLayer);

    return {
        overlay,
        stage,
        narrationStage,
        frontItemStage,
        frontItemLayer,
        hudStage,
        tapLayer,
        turnEffectLayer,
        flashLayer,
        narrationWrap,
        narrationBg,
        fnarrationCover,
        narrationCover,
        narrationText,
        fnarrationBox,
        fnarrationText,
        speechBox,
        speakerName,
        speechText,
        nextIndicator,
        avBox,
        avName,
        avTextWrap,
        avText,
        avNextIndicator,
        selectStage,
        selectOverlay,
        curtain,
        curtainLogoStage,
        activeCurtainLogo: null,
        skipBtn,
        logBtn,
        autoBtn,
        pauseBtn,
        logOverlay,
        logStage,
        logScroll,
        logCloseBtn,
        pauseOverlay,
        pauseStage,
        inputOverlay,
        inputStage,
        inputTitle,
        inputCard,
        inputField
    };
}
