// magica/js/story/story-dialogue-ui.js — Dialogue, AV subtitle, Narration, and Free-Narration DOM controllers.

import { magicaUrl } from '../paths.js';
import { resolveStoryColor } from './story-text.js';
import { BLACK_BG_KEYWORDS } from './story-bg.js';
import { WORLD_W, HOME16_H, waitMs } from './story-utils.js';

export const NARRATION_FADE_MS = 500;
export const DEFAULT_NARRATION_COVER_OPACITY = 185;
const NARRATION_VIGNETTE_URL = magicaUrl('resource/image_native/story/narration.png');

export function createDefaultFnarrationState() {
    return {
        active: false,
        anchor: 'center',
        coverColor: 'textBlack',
        coverOpacity: 110,
        coverBg: '',
        fontSize: 22,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        posX: 0,
        hAlignment: 'center',
        lineSpace: 20,
        lineMargin: 30,
        textColor: 'textWhite',
        textColorRGB: null,
        outlineColor: 'textBlack',
        outlineWeight: 2
    };
}

export function hideDialogue(dom) {
    dom.speechBox.classList.remove('visible', 'shout-shaking');
    dom.nextIndicator.classList.remove('visible');
}

export function hideAvDialogue(dom) {
    dom.avBox.classList.remove('visible');
    dom.avNextIndicator.classList.remove('visible');
    dom.avNextIndicator.style.left = '';
    dom.avName.textContent = '';
    dom.avText.textContent = '';
}

export function prepareAvBox(dom, { speaker, textColor, nameColor }) {
    hideDialogue(dom);
    dom.avBox.className = 'storyAvBox visible';
    dom.avNextIndicator.classList.remove('visible');
    dom.avNextIndicator.style.left = '';
    const resolvedText = resolveStoryColor(textColor) || '#ffffff';
    const resolvedName = resolveStoryColor(nameColor || textColor) || '#ffffff';
    // Native StorySubtitleUnit::createMessageArea wraps non-empty names symmetrically in horizontal bars.
    dom.avName.textContent = speaker ? `\u2015${speaker}\u2015` : '';
    dom.avName.style.display = speaker ? '' : 'none';
    dom.avName.style.color = resolvedName;
    dom.avText.textContent = '';
    dom.avText.style.color = resolvedText;
}

export function setNarrationBg(dom, bgName, assets, resourceBase, { instant = false, crossfade = false, durationMs = NARRATION_FADE_MS } = {}) {
    const raw = String(bgName || '').trim();
    dom.narrationBg.style.transitionDuration = instant ? '0ms' : `${NARRATION_FADE_MS}ms`;
    if (!raw) {
        if (instant) {
            dom.narrationBg.style.opacity = '0';
            dom.narrationBg.textContent = '';
        } else {
            dom.narrationBg.style.opacity = '0';
        }
        return;
    }

    const slide = document.createElement('div');
    slide.className = 'storyNarrationBgSlide';
    slide.style.transitionDuration = `${durationMs}ms`;

    const lower = raw.toLowerCase();
    if (lower === 'narration') {
        // narration.png is a transparent-center black vignette overlay (RGBA 0,0,0,1 -> 0,0,0,191)
        const preloadedVignette = assets?.uiImages?.get('narration');
        slide.style.backgroundColor = 'transparent';
        slide.style.backgroundImage = `url("${preloadedVignette?.src || NARRATION_VIGNETTE_URL}")`;
    } else if (lower === 'white') {
        slide.style.backgroundColor = '#ffffff';
    } else if (BLACK_BG_KEYWORDS.has(lower)) {
        slide.style.backgroundColor = '#000000';
    } else if (/\.(jpg|jpeg|png|webp)$/i.test(raw)) {
        const preloaded = assets?.bgs?.get(raw);
        if (!preloaded) {
            console.warn(`[story-player] Narration background image not preloaded, using fallback URL: ${raw}`);
        }
        const url = preloaded?.src || `${resourceBase}/image_native/bg/story/${raw}`;
        slide.style.backgroundColor = '#000000';
        const img = preloaded ? preloaded.cloneNode(false) : document.createElement('img');
        if (!preloaded) {
            if (!/^data:/i.test(url)) img.crossOrigin = 'anonymous';
            img.src = url;
        }
        img.className = 'storyNarrationBgImg';
        img.alt = '';
        img.draggable = false;
        slide.appendChild(img);
    } else {
        console.warn(`[story-player] Unrecognized narration background "${raw}", falling back to black`);
        slide.style.backgroundColor = '#000000';
    }

    if (crossfade && dom.narrationBg.childElementCount > 0 && dom.narrationBg.style.opacity === '1') {
        slide.classList.add('fade-in-init');
        dom.narrationBg.appendChild(slide);
        void slide.offsetWidth;
        slide.classList.remove('fade-in-init');
        setTimeout(() => {
            while (dom.narrationBg.childElementCount > 1) {
                dom.narrationBg.firstElementChild?.remove();
            }
        }, durationMs + 30);
    } else {
        dom.narrationBg.textContent = '';
        dom.narrationBg.appendChild(slide);
        void dom.narrationBg.offsetWidth;
        dom.narrationBg.style.opacity = '1';
    }
}

export function setNarrationCover(dom, opacityByte, { instant = false } = {}) {
    const alpha = Math.max(0, Math.min(1, Number(opacityByte) / 255));
    dom.narrationCover.style.transitionDuration = instant ? '0ms' : `${NARRATION_FADE_MS}ms`;
    if (instant) void dom.narrationCover.offsetWidth;
    dom.narrationCover.style.backgroundColor = `rgba(0, 0, 0, ${alpha})`;
}

export function syncNarrationBottomCover(dom) {
    if (!dom?.narrationWrap?.classList.contains('anchor-bottom')) return;
    const viewH = window.VIEWPORT?.viewH || HOME16_H;
    const wrapH = dom.narrationWrap.offsetHeight || 0;
    if (wrapH > 0 && viewH > 0) {
        dom.narrationCover.style.height = `${Math.min(100, (wrapH / viewH) * 100)}%`;
    }
}

export function showNarrationLayer(dom, {
    anchor,
    coverOpacity,
    fontSize,
    lineSpace,
    hAlign = 'center',
    posX = 0,
    lineMargin = null,
    lineCount = 1,
    progressMode = false,
    instant = false
}) {
    hideDialogue(dom);
    const isBottom = anchor === 'bottom';
    dom.narrationWrap.classList.add('active');
    dom.narrationWrap.classList.toggle('anchor-bottom', isBottom);
    dom.narrationCover.classList.toggle('anchor-bottom', isBottom);
    const isLeft = String(hAlign || '').toLowerCase() === 'left';
    dom.narrationWrap.classList.toggle('align-left', isLeft);
    dom.narrationText.classList.toggle('align-left', isLeft || progressMode);
    dom.narrationText.style.marginLeft = isLeft && posX ? `${Number(posX)}px` : '';
    dom.narrationText.style.fontSize = fontSize != null ? `${fontSize}px` : '';
    dom.narrationText.style.visibility = fontSize === 0 ? 'hidden' : '';
    if (isBottom) {
        const fs = fontSize != null ? fontSize : 27;
        const ls = lineSpace != null ? lineSpace : 13;
        const lm = lineMargin != null ? lineMargin : 14;
        const n = Math.max(1, Number(lineCount) || 1);
        // Native StoryNarrationUnit::motionIn: coverHeight = 2*m_lineMargin + m_fontSize*N + m_lineSpace*(N-1).
        const coverH = Math.max(0, 2 * lm + fs * n + ls * (n - 1));
        const viewH = window.VIEWPORT?.viewH || HOME16_H;
        const padV = Math.max(4, Math.round(lm - fs * 0.075));
        dom.narrationWrap.style.minHeight = `${Math.round(coverH)}px`;
        dom.narrationWrap.style.padding = `${padV}px 16px`;
        dom.narrationText.style.gap = `${Math.max(4, Math.round(ls - fs * 0.15))}px`;
        dom.narrationCover.style.height = `${Math.min(100, (coverH / viewH) * 100)}%`;
    } else {
        dom.narrationWrap.style.minHeight = '';
        dom.narrationWrap.style.padding = '';
        dom.narrationCover.style.height = '';
        dom.narrationText.style.gap = lineSpace != null ? `${Math.max(8, Math.round(lineSpace))}px` : '';
    }
    dom.narrationText.style.padding = lineMargin != null && isLeft ? `0 ${Number(lineMargin)}px 0 0` : '';
    setNarrationCover(dom, coverOpacity, { instant });
}

export async function hideNarrationLayer(dom, { instant = false, signal = null } = {}) {
    const hasVisual = dom.narrationWrap.classList.contains('active')
        || dom.narrationBg.childElementCount > 0
        || dom.narrationBg.style.opacity === '1';
    if (!hasVisual) return;
    if (instant) {
        dom.narrationText.textContent = '';
        dom.narrationText.classList.remove('fading-out', 'align-left');
        dom.narrationText.style.marginLeft = '';
        dom.narrationText.style.padding = '';
        dom.narrationText.style.visibility = '';
        setNarrationBg(dom, '', null, '', { instant: true });
        setNarrationCover(dom, 0, { instant: true });
        dom.narrationCover.classList.remove('anchor-bottom');
        dom.narrationCover.style.height = '';
        dom.narrationWrap.classList.remove('active', 'anchor-bottom', 'align-left');
        dom.narrationWrap.style.minHeight = '';
        dom.narrationWrap.style.padding = '';
        return;
    }
    dom.narrationText.classList.add('fading-out');
    dom.narrationBg.style.transitionDuration = `${NARRATION_FADE_MS}ms`;
    dom.narrationBg.style.opacity = '0';
    setNarrationCover(dom, 0, { instant: false });
    await waitMs(NARRATION_FADE_MS, signal);
    dom.narrationText.textContent = '';
    dom.narrationText.classList.remove('fading-out', 'align-left');
    dom.narrationText.style.marginLeft = '';
    dom.narrationText.style.padding = '';
    dom.narrationText.style.visibility = '';
    dom.narrationBg.textContent = '';
    dom.narrationCover.classList.remove('anchor-bottom');
    dom.narrationCover.style.height = '';
    dom.narrationWrap.classList.remove('active', 'anchor-bottom', 'align-left');
    dom.narrationWrap.style.minHeight = '';
    dom.narrationWrap.style.padding = '';
}

export function applyFnarrationCover(dom, state, assets, resourceBase, { instant = false } = {}) {
    // Native StoryFreeNarrationUnit: m_bgCover is the positioned (coverW x coverH) box itself,
    // not a full-screen curtain; keep legacy fnarrationCover transparent.
    dom.fnarrationCover.style.transitionDuration = '0ms';
    dom.fnarrationCover.style.backgroundImage = '';
    dom.fnarrationCover.style.backgroundColor = 'rgba(0, 0, 0, 0)';

    dom.fnarrationBox.style.transitionDuration = instant ? '0ms' : `${NARRATION_FADE_MS}ms`;
    void dom.fnarrationBox.offsetWidth;
    if (state.coverBg) {
        const coverKey = String(state.coverBg).trim();
        const preloaded = assets?.bgs?.get(coverKey) || assets?.items?.get(coverKey);
        const rel = coverKey.replace(/^\/+/, '').replace(/^resource\//i, '');
        const url = preloaded?.src || `${resourceBase}/${rel}`;
        dom.fnarrationBox.style.backgroundImage = `url("${url}")`;
    } else {
        dom.fnarrationBox.style.backgroundImage = '';
    }
    const alpha = Math.max(0, Math.min(1, Number(state.coverOpacity ?? 0) / 255));
    const coverCol = resolveStoryColor(state.coverColor) || '#000000';
    if (coverCol.startsWith('#') && coverCol.length === 7) {
        const r = parseInt(coverCol.slice(1, 3), 16);
        const g = parseInt(coverCol.slice(3, 5), 16);
        const b = parseInt(coverCol.slice(5, 7), 16);
        dom.fnarrationBox.style.backgroundColor = `rgba(${r}, ${g}, ${b}, ${alpha})`;
    } else {
        dom.fnarrationBox.style.backgroundColor = `rgba(0, 0, 0, ${alpha})`;
    }
}

export function showFnarrationLayer(dom, state, assets, resourceBase, { progressMode = false, instant = false } = {}) {
    hideDialogue(dom);
    const viewH = window.VIEWPORT?.viewH || HOME16_H;
    const coverW = Number(state.width) > 0 ? Number(state.width) : WORLD_W;
    const coverH = Number(state.height) > 0 ? Number(state.height) : viewH;
    const offX = Number(state.x || 0);
    const offY = Number(state.y || 0);
    const leftPx = (WORLD_W - coverW) * 0.5 + offX;
    let topPx;
    if (state.anchor === 'top') {
        topPx = -offY;
    } else if (state.anchor === 'bottom') {
        topPx = viewH - coverH - offY;
    } else {
        topPx = (viewH - coverH) * 0.5 - offY;
    }

    dom.fnarrationBox.style.left = `${leftPx}px`;
    dom.fnarrationBox.style.top = `${topPx}px`;
    dom.fnarrationBox.style.width = `${coverW}px`;
    dom.fnarrationBox.style.height = `${coverH}px`;

    // Native StoryFreeNarrationUnit applies scale = 0.9f to all narration labels.
    const baseFs = Number(state.fontSize) > 0 ? Number(state.fontSize) : 22;
    const scaledFs = baseFs * 0.9;
    dom.fnarrationText.classList.toggle('progress-mode', progressMode);
    dom.fnarrationText.classList.toggle('align-left', state.hAlignment === 'left');
    dom.fnarrationText.classList.toggle('align-right', state.hAlignment === 'right');
    dom.fnarrationText.style.fontSize = `${scaledFs.toFixed(2)}px`;
    if (progressMode) {
        const ls = state.lineSpace != null ? Number(state.lineSpace) : 20;
        const lh = (baseFs + Math.max(0, ls - 8)) * 0.9;
        dom.fnarrationText.style.lineHeight = `${lh.toFixed(2)}px`;
        dom.fnarrationText.style.gap = '0px';
        dom.fnarrationText.style.width = '100%';
    } else {
        const ls = state.lineSpace != null ? Number(state.lineSpace) : 24;
        const lineBoxH = scaledFs * 1.25;
        const step = (baseFs + ls) * 0.9;
        dom.fnarrationText.style.lineHeight = `${lineBoxH.toFixed(2)}px`;
        dom.fnarrationText.style.gap = `${Math.max(0, step - lineBoxH).toFixed(2)}px`;
        dom.fnarrationText.style.width = `${WORLD_W}px`;
    }
    dom.fnarrationText.style.transform = state.posX ? `translateX(${Number(state.posX)}px)` : '';

    const txtCol = resolveStoryColor(state.textColorRGB || state.textColor) || '#ffffff';
    dom.fnarrationText.style.color = txtCol;

    const outCol = resolveStoryColor(state.outlineColor) || '#000000';
    const ow = Number(state.outlineWeight ?? 0);
    if (ow > 0) {
        dom.fnarrationText.style.webkitTextStroke = `${(ow * 2 * 0.9).toFixed(2)}px ${outCol}`;
        dom.fnarrationText.style.paintOrder = 'stroke fill';
        dom.fnarrationText.style.textShadow = 'none';
    } else {
        dom.fnarrationText.style.webkitTextStroke = '';
        dom.fnarrationText.style.paintOrder = '';
        dom.fnarrationText.style.textShadow = 'none';
    }
    applyFnarrationCover(dom, state, assets, resourceBase, { instant });
    dom.fnarrationBox.classList.add('visible');
}

export async function hideFnarrationLayer(dom, { instant = false, signal = null } = {}) {
    const hasVisual = dom.fnarrationBox.classList.contains('visible')
        || dom.fnarrationText.childElementCount > 0;
    if (!hasVisual) return;
    if (instant) {
        dom.fnarrationText.textContent = '';
        dom.fnarrationText.classList.remove('fading-out', 'progress-mode', 'align-left', 'align-right');
        dom.fnarrationBox.style.transitionDuration = '0ms';
        dom.fnarrationBox.classList.remove('visible');
        dom.fnarrationBox.style.backgroundImage = '';
        dom.fnarrationBox.style.backgroundColor = 'rgba(0, 0, 0, 0)';
        return;
    }
    dom.fnarrationText.classList.add('fading-out');
    dom.fnarrationBox.style.transitionDuration = `${NARRATION_FADE_MS}ms`;
    dom.fnarrationBox.classList.remove('visible');
    await waitMs(NARRATION_FADE_MS, signal);
    dom.fnarrationText.textContent = '';
    dom.fnarrationText.classList.remove('fading-out', 'progress-mode', 'align-left', 'align-right');
    dom.fnarrationBox.style.backgroundImage = '';
    dom.fnarrationBox.style.backgroundColor = 'rgba(0, 0, 0, 0)';
}

export function prepareDialogueBox(dom, { position, speaker, isShout }) {
    hideNarrationLayer(dom, { instant: true });
    hideAvDialogue(dom);
    const hasName = Boolean(speaker && !isShout);
    dom.speechBox.className = 'storySpeechBox visible';
    if (isShout) {
        dom.speechBox.classList.add('style-shout');
        void dom.speechBox.offsetWidth;
        dom.speechBox.classList.add('shout-shaking');
    } else {
        dom.speechBox.classList.add(`pos-${position}`);
        dom.speechBox.classList.add(hasName ? 'has-name' : 'no-name');
    }
    dom.speakerName.textContent = speaker || '';
    dom.speechText.textContent = '';
    dom.nextIndicator.classList.remove('visible');
}
