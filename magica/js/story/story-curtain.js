// magica/js/story/story-curtain.js — Story turnChangeIn/turnChangeOut curtain & faction logo transitions.

import { waitMs } from './story-utils.js';

export const DEFAULT_FADE_MS = 400;
const ROLL_FADE_MS = 400;
const FAST_FADE_MS = 200;

export function clearCurtainLogos(dom) {
    if (!dom) return;
    if (dom.curtainLogoStage) {
        dom.curtainLogoStage.innerHTML = '';
    }
    dom.activeCurtainLogo = null;
}

function createCurtainLogoWrap(logoUrl) {
    const wrap = document.createElement('div');
    wrap.className = 'storyCurtainLogoWrap';
    const img = document.createElement('img');
    img.className = 'storyCurtainLogo';
    img.alt = '';
    img.draggable = false;
    img.src = logoUrl;
    wrap.appendChild(img);
    return wrap;
}

export async function runCurtainTransition(dom, kind, customTimeSec, direction, { assets = null, resourceBase = '', effectsManager = null, signal = null } = {}) {
    if (!kind || signal?.aborted) return;
    const raw = String(kind).trim();
    const lower = raw.toLowerCase();
    const isWhite = lower.includes('white');
    const isFast = lower.includes('fast');
    const isRoll = lower.includes('roll');
    const isFilm = lower.includes('film');
    const logoMatch = raw.match(/logo_([a-z0-9]+)/i);
    const faction = logoMatch ? logoMatch[1].toLowerCase() : null;

    const durationMs = Number.isFinite(Number(customTimeSec)) && Number(customTimeSec) >= 0
        ? Math.round(Number(customTimeSec) * 1000)
        : (isFast ? FAST_FADE_MS : (isRoll ? ROLL_FADE_MS : DEFAULT_FADE_MS));

    dom.curtain.classList.toggle('white', isWhite);

    if (isFilm && effectsManager) {
        void effectsManager.playFilmCutTransition({ signal });
    }

    const preloadedLogo = faction ? assets?.logos?.get(faction) : null;
    const logoUrl = faction
        ? (preloadedLogo?.src || (resourceBase ? `${resourceBase}/image_native/effect/story/logo_${faction}.png` : ''))
        : '';

    // Native StoryTurnChangeUnit faction logo transitions (`rollInLogo_*`, `rollOutLogo_*`, `fadeInLogo_*`, `fadeOutLogo_*`):
    // Logos render at native 1.0 scale centered in 1024xviewH, clipped right-to-left while staying visually fixed.
    if (faction && logoUrl && dom.curtainLogoStage) {
        if (isRoll && direction === 'in') {
            clearCurtainLogos(dom);
            const logoWrap = createCurtainLogoWrap(logoUrl);
            logoWrap.style.opacity = '1';
            logoWrap.style.transition = 'none';
            logoWrap.style.clipPath = 'inset(0% 0% 0% 100%)';
            dom.curtainLogoStage.appendChild(logoWrap);
            dom.activeCurtainLogo = logoWrap;

            dom.curtain.classList.add('roll-mode');
            dom.curtain.style.clipPath = '';
            dom.curtain.style.transitionProperty = 'none';
            dom.curtain.style.transitionDuration = '0ms';
            dom.curtain.style.opacity = '1';
            dom.curtain.style.transform = 'translateX(100%)';
            void dom.curtain.offsetWidth;
            void logoWrap.offsetWidth;

            dom.curtain.style.transitionProperty = 'transform';
            dom.curtain.style.transitionDuration = `${durationMs}ms`;
            dom.curtain.style.transitionTimingFunction = 'linear';
            dom.curtain.style.transform = 'translateX(0%)';

            logoWrap.style.transition = `clip-path ${durationMs}ms linear`;
            logoWrap.style.clipPath = 'inset(0% 0% 0% 0%)';
            await waitMs(durationMs, signal);
            if (signal?.aborted) return;
            // Native setEffectRollInLogo built-in holdDelay = 0.2s
            await waitMs(200, signal);
            return;
        }

        if (isRoll && direction === 'out') {
            // Phase 1: 1.0s simultaneous right-to-left split wipe from previous logo (if any) into new logo
            const oldLogo = dom.activeCurtainLogo;
            const newLogo = createCurtainLogoWrap(logoUrl);
            newLogo.style.opacity = '1';
            newLogo.style.transition = 'none';
            newLogo.style.clipPath = 'inset(0% 0% 0% 100%)';
            dom.curtainLogoStage.appendChild(newLogo);
            dom.activeCurtainLogo = newLogo;

            dom.curtain.classList.add('roll-mode');
            dom.curtain.style.clipPath = '';
            dom.curtain.style.transitionProperty = 'none';
            dom.curtain.style.transitionDuration = '0ms';
            dom.curtain.style.opacity = '1';
            dom.curtain.style.transform = 'translateX(0%)';
            void newLogo.offsetWidth;

            if (oldLogo) {
                oldLogo.style.transition = 'none';
                oldLogo.style.clipPath = 'inset(0% 0% 0% 0%)';
                void oldLogo.offsetWidth;
                oldLogo.style.transition = 'clip-path 1000ms linear';
                oldLogo.style.clipPath = 'inset(0% 100% 0% 0%)';
            }
            newLogo.style.transition = 'clip-path 1000ms linear';
            newLogo.style.clipPath = 'inset(0% 0% 0% 0%)';
            await waitMs(1000, signal);
            if (oldLogo && oldLogo.parentNode) oldLogo.parentNode.removeChild(oldLogo);
            if (signal?.aborted) return;

            // Phase 2: Native setEffectRollOutLogo built-in holdDelay = 0.8s
            await waitMs(800, signal);
            if (signal?.aborted) return;

            // Phase 3: Roll out new logo + curtain together right-to-left
            dom.curtain.style.transitionProperty = 'transform';
            dom.curtain.style.transitionDuration = `${durationMs}ms`;
            dom.curtain.style.transitionTimingFunction = 'linear';
            dom.curtain.style.transform = 'translateX(-100%)';

            newLogo.style.transition = `clip-path ${durationMs}ms linear`;
            newLogo.style.clipPath = 'inset(0% 100% 0% 0%)';
            await waitMs(durationMs, signal);

            dom.curtain.style.transitionProperty = 'none';
            dom.curtain.style.transitionDuration = '0ms';
            dom.curtain.style.opacity = '0';
            dom.curtain.style.transform = '';
            dom.curtain.classList.remove('roll-mode');
            clearCurtainLogos(dom);
            return;
        }

        if (!isRoll && direction === 'in') {
            clearCurtainLogos(dom);
            dom.curtain.classList.remove('roll-mode');
            dom.curtain.style.transform = '';
            dom.curtain.style.clipPath = '';
            dom.curtain.style.transitionProperty = 'opacity';
            dom.curtain.style.transitionDuration = `${durationMs}ms`;
            dom.curtain.style.transitionTimingFunction = 'linear';
            void dom.curtain.offsetWidth;
            dom.curtain.style.opacity = '1';
            await waitMs(durationMs, signal);
            if (signal?.aborted) return;

            const logoWrap = createCurtainLogoWrap(logoUrl);
            logoWrap.style.opacity = '0';
            logoWrap.style.transition = 'none';
            dom.curtainLogoStage.appendChild(logoWrap);
            dom.activeCurtainLogo = logoWrap;
            void logoWrap.offsetWidth;
            logoWrap.style.transition = 'opacity 400ms linear';
            logoWrap.style.opacity = '1';
            await waitMs(400, signal);
            if (signal?.aborted) return;
            await waitMs(200, signal);
            return;
        }

        if (!isRoll && direction === 'out') {
            // Native setEffectFadeOutLogo: fade out previous logo (if any) & fade in new logo (0.4s) -> hold 1.0s -> fade out logo (0.4s) -> fade out curtain
            const oldLogo = dom.activeCurtainLogo;
            const newLogo = createCurtainLogoWrap(logoUrl);
            newLogo.style.opacity = '0';
            newLogo.style.transition = 'none';
            dom.curtainLogoStage.appendChild(newLogo);
            dom.activeCurtainLogo = newLogo;
            void newLogo.offsetWidth;

            if (oldLogo) {
                oldLogo.style.transition = 'opacity 400ms linear';
                oldLogo.style.opacity = '0';
            }
            newLogo.style.transition = 'opacity 400ms linear';
            newLogo.style.opacity = '1';
            await waitMs(400, signal);
            if (oldLogo && oldLogo.parentNode) oldLogo.parentNode.removeChild(oldLogo);
            if (signal?.aborted) return;

            await waitMs(1000, signal);
            if (signal?.aborted) return;

            newLogo.style.transition = 'opacity 400ms linear';
            newLogo.style.opacity = '0';
            await waitMs(400, signal);
            clearCurtainLogos(dom);
            if (signal?.aborted) return;

            dom.curtain.classList.remove('roll-mode');
            dom.curtain.style.transform = '';
            dom.curtain.style.clipPath = '';
            dom.curtain.style.transitionProperty = 'opacity';
            dom.curtain.style.transitionDuration = `${durationMs}ms`;
            dom.curtain.style.transitionTimingFunction = 'linear';
            void dom.curtain.offsetWidth;
            dom.curtain.style.opacity = '0';
            await waitMs(durationMs, signal);
            return;
        }
    } else if (direction === 'in') {
        clearCurtainLogos(dom);
    }

    if (isRoll) {
        dom.curtain.classList.add('roll-mode');
        dom.curtain.style.clipPath = '';
        dom.curtain.style.transitionProperty = 'none';
        dom.curtain.style.transitionDuration = '0ms';
        dom.curtain.style.opacity = '1';
        dom.curtain.style.transform = direction === 'in' ? 'translateX(100%)' : 'translateX(0%)';
        void dom.curtain.offsetWidth;
        dom.curtain.style.transitionProperty = 'transform';
        dom.curtain.style.transitionDuration = `${durationMs}ms`;
        dom.curtain.style.transitionTimingFunction = 'linear';
        dom.curtain.style.transform = direction === 'in' ? 'translateX(0%)' : 'translateX(-100%)';
        await waitMs(durationMs, signal);
        if (direction === 'out') {
            dom.curtain.style.transitionProperty = 'none';
            dom.curtain.style.transitionDuration = '0ms';
            dom.curtain.style.opacity = '0';
            dom.curtain.style.transform = '';
            dom.curtain.classList.remove('roll-mode');
        }
    } else {
        dom.curtain.classList.remove('roll-mode');
        dom.curtain.style.transform = '';
        dom.curtain.style.clipPath = '';
        dom.curtain.style.transitionProperty = 'opacity';
        dom.curtain.style.transitionDuration = `${durationMs}ms`;
        dom.curtain.style.transitionTimingFunction = 'linear';
        void dom.curtain.offsetWidth;
        dom.curtain.style.opacity = direction === 'in' ? '1' : '0';
        await waitMs(durationMs, signal);
    }

    if (direction === 'out') {
        clearCurtainLogos(dom);
    }
}
