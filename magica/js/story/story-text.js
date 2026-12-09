// magica/js/story/story-text.js — Magia Record ADV text tag parser & typewriter helper.

import { getPlayerName } from '../popups.js';

const COLOR_TAG_MAP = {
    textblack: '#000000',
    textwhite: '#ffffff',
    textred: '#fc5283',
    textblue: '#6f59a3',
    textyellow: '#ffa800',
    textgreen: '#38a169',
    textpink: '#e85d9e',
    textpurple: '#8e5ce6',
    textorange: '#ef8633',
    textgray: '#888888',
    textgrey: '#888888',
    textcyan: '#29b6f6',
    textgold: '#d4af37',
    // Scene 0 / character colors (exact Color3B values from libmadomagi_native.so @ 0x008acfd8)
    textmabayu: '#ccff33',
    textmadoka: '#fb99ca',
    texthomura: '#c4c4fe',
    textmami: '#ffe380',
    textsayaka: '#8ee0fa',
    textkyoko: '#fe8f75',
    textnagisa: '#e8c4f9'
};

export const STORY_LOG_ALLOWED_COLORS = new Set([
    COLOR_TAG_MAP.textred,
    COLOR_TAG_MAP.textyellow,
    COLOR_TAG_MAP.textblue
]);

const DIRECTIVE_TAGS = new Set([
    'flasheffect',
    'bgeffect',
    'bheffect',
    'se',
    'bgm',
    'chara',
    'bg',
    'voice',
    'voicefull',
    'voicefullauto',
    'voicefullstop',
    'voicestop',
    'surround',
    'item',
    'jingle',
    'turneffect',
    'wait',
    'freeze',
    'fontsize',
    'name',
    'live2dname',
    'eyeclose',
    'curse'
]);

/**
 * Resolve a Magia Record story color keyword (e.g. `textMabayu`, `textBlack`),
 * 9-digit RGB string (`"255255255"`), or CSS color (`#hex` / `rgb(...)`).
 */
export function resolveStoryColor(colorNameOrRgb) {
    if (colorNameOrRgb == null) return null;
    const raw = String(colorNameOrRgb).trim();
    if (!raw) return null;
    const lower = raw.toLowerCase();
    if (COLOR_TAG_MAP[lower]) return COLOR_TAG_MAP[lower];
    const m9 = raw.match(/^(\d{3})(\d{3})(\d{3})$/);
    if (m9) {
        const r = Math.min(255, Number(m9[1]));
        const g = Math.min(255, Number(m9[2]));
        const b = Math.min(255, Number(m9[3]));
        return `rgb(${r}, ${g}, ${b})`;
    }
    const mComma = raw.match(/^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/);
    if (mComma) {
        const r = Math.min(255, Number(mComma[1]));
        const g = Math.min(255, Number(mComma[2]));
        const b = Math.min(255, Number(mComma[3]));
        return `rgb(${r}, ${g}, ${b})`;
    }
    if (/^#([0-9a-f]{3,8})$/i.test(raw) || /^rgba?\(/i.test(raw)) {
        return raw;
    }
    return null;
}

/**
 * Parse a Magia Record ADV string into `{ tokens, directives }`:
 *   - `tokens`: flat array of `{ type: 'br' }` and `{ type: 'char', text: string, color: string | null }`
 *   - `directives`: `{ atTokenIndex: number, tag: string, value: string }[]`
 *
 * Handles:
 *   - `@` / `＠`, actual line endings, and escaped `\\n` / `\\r\\n` newlines
 *   - `[textColor:content]` inline color tags (e.g. `[textBlack:...]`, `[textRed:...]`)
 *   - `[name]` / `[playerName]` player name substitution
 *   - `[freeze:N]` / inline audio & effect directives stripped cleanly from display text
 */
export function parseStoryTextWithDirectives(rawText) {
    if (!rawText || typeof rawText !== 'string') return { tokens: [], directives: [] };

    // Replace player name tags (both bracketed `[userName]` and bare `userName`)
    const playerName = getPlayerName();
    const src = rawText
        .replace(/\[(?:playerName|userName|name)\]/gi, playerName)
        .replace(/userName/g, playerName);

    const tokens = [];
    const directives = [];
    let currentFontSize = null;

    const pushPlain = (str, color, fontSize = currentFontSize) => {
        for (let i = 0; i < str.length; i++) {
            const ch = str[i];
            if (ch === '@' || ch === '＠' || ch === '\n' || ch === '\r') {
                if (ch === '\r' && str[i + 1] === '\n') i++;
                tokens.push({ type: 'br' });
            } else if (ch === '\\' && (str[i + 1] === 'n' || (str[i + 1] === 'r' && str[i + 2] === '\\' && str[i + 3] === 'n'))) {
                i += str[i + 1] === 'n' ? 1 : 3;
                tokens.push({ type: 'br' });
            } else {
                tokens.push({ type: 'char', text: ch, color, fontSize });
            }
        }
    };

    // Match `[tagName:innerText]` (non-greedy)
    const tagRe = /\[([a-zA-Z0-9_]+):([^\]]*)\]/g;
    let lastIndex = 0;
    let match;

    while ((match = tagRe.exec(src)) !== null) {
        if (match.index > lastIndex) {
            pushPlain(src.slice(lastIndex, match.index), null, currentFontSize);
        }
        const rawTagKey = match[1].toLowerCase();
        const tagKey = (rawTagKey === 'bheffect' || rawTagKey === 'bgeffct')
            ? 'bgeffect'
            : (rawTagKey === 'freeze' ? 'wait' : rawTagKey);
        const inner = match[2];
        if (COLOR_TAG_MAP[tagKey]) {
            pushPlain(inner, COLOR_TAG_MAP[tagKey], currentFontSize);
        } else if (tagKey === 'fontsize') {
            const parsedSize = Number(inner.trim());
            currentFontSize = Number.isFinite(parsedSize) && parsedSize > 0 ? parsedSize : null;
        } else if (DIRECTIVE_TAGS.has(tagKey) || /^chara\d+$/i.test(tagKey) || /^sprite_\d+$/i.test(tagKey)) {
            if (tagKey === 'wait' || !/^chara\d+|^sprite_/i.test(tagKey)) {
                directives.push({
                    atTokenIndex: tokens.length,
                    tag: tagKey,
                    value: inner.trim()
                });
            }
        } else {
            // Unknown tag: keep inner text rather than dropping dialogue
            pushPlain(inner, null, currentFontSize);
        }
        lastIndex = tagRe.lastIndex;
    }

    if (lastIndex < src.length) {
        pushPlain(src.slice(lastIndex), null, currentFontSize);
    }

    return { tokens, directives };
}

export function parseStoryTextTokens(rawText) {
    return parseStoryTextWithDirectives(rawText).tokens;
}

/**
 * Render the first `visibleCount` tokens into `containerEl` (groups consecutive
 * same-style characters into spans for minimal DOM nodes).
 */
export function renderStoryTokens(containerEl, tokens, visibleCount = tokens.length, { allowedColors = null } = {}) {
    containerEl.textContent = '';
    const limit = Math.min(visibleCount, tokens.length);
    let currentSpan = null;
    let currentColor = undefined;
    let currentFontSize = undefined;

    for (let i = 0; i < limit; i++) {
        const tok = tokens[i];
        if (tok.type === 'br') {
            containerEl.appendChild(document.createElement('br'));
            currentSpan = null;
            currentColor = undefined;
            currentFontSize = undefined;
            continue;
        }
        const rawColor = tok.color || null;
        const tokColor = (allowedColors && rawColor && !allowedColors.has(rawColor)) ? null : rawColor;
        const tokFontSize = tok.fontSize || null;
        if (tokColor !== currentColor || tokFontSize !== currentFontSize || !currentSpan) {
            currentColor = tokColor;
            currentFontSize = tokFontSize;
            if (tokColor || tokFontSize) {
                currentSpan = document.createElement('span');
                if (tokColor) currentSpan.style.color = tokColor;
                if (tokFontSize) currentSpan.style.fontSize = `${tokFontSize}px`;
                containerEl.appendChild(currentSpan);
            } else {
                currentSpan = document.createTextNode('');
                containerEl.appendChild(currentSpan);
            }
        }
        if (currentSpan.nodeType === Node.TEXT_NODE) {
            currentSpan.nodeValue += tok.text;
        } else {
            currentSpan.textContent += tok.text;
        }
    }
}

/**
 * Render all `@`-separated lines into `containerEl` as flex-column `.storyProgressLine`
 * blocks with tokens beyond `visibleCount` hidden via `visibility: hidden`, so the full
 * multi-line block height is reserved from character 0 and never shifts vertically mid-turn.
 */
function renderStoryTokensReserved(containerEl, tokens, visibleCount = tokens.length) {
    containerEl.textContent = '';
    const limit = Math.min(visibleCount, tokens.length);

    let lineEl = document.createElement('div');
    lineEl.className = 'storyProgressLine';
    containerEl.appendChild(lineEl);

    let lineHasChars = false;
    let currentSpan = null;
    let currentColor = undefined;
    let currentFontSize = undefined;
    let currentHidden = undefined;

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok.type === 'br') {
            if (!lineHasChars) lineEl.innerHTML = '&nbsp;';
            lineEl = document.createElement('div');
            lineEl.className = 'storyProgressLine';
            containerEl.appendChild(lineEl);
            lineHasChars = false;
            currentSpan = null;
            currentColor = undefined;
            currentFontSize = undefined;
            currentHidden = undefined;
            continue;
        }
        lineHasChars = true;
        const tokColor = tok.color || null;
        const tokFontSize = tok.fontSize || null;
        const tokHidden = i >= limit;
        if (tokColor !== currentColor || tokFontSize !== currentFontSize || tokHidden !== currentHidden || !currentSpan) {
            currentColor = tokColor;
            currentFontSize = tokFontSize;
            currentHidden = tokHidden;
            if (tokColor || tokFontSize || tokHidden) {
                currentSpan = document.createElement('span');
                if (tokColor) currentSpan.style.color = tokColor;
                if (tokFontSize) currentSpan.style.fontSize = `${tokFontSize}px`;
                if (tokHidden) currentSpan.style.visibility = 'hidden';
                lineEl.appendChild(currentSpan);
            } else {
                currentSpan = document.createTextNode('');
                lineEl.appendChild(currentSpan);
            }
        }
        if (currentSpan.nodeType === Node.TEXT_NODE) {
            currentSpan.nodeValue += tok.text;
        } else {
            currentSpan.textContent += tok.text;
        }
    }
    if (!lineHasChars) lineEl.innerHTML = '&nbsp;';
}

/**
 * Create a cancellable typewriter controller for a target element.
 * Supports inline `[wait:N]` pauses and `[fontSize:N]` spans while preserving directive order.
 * Returns `{ promise, finishNow, cancel, isFinished }`.
 */
export function startTypewriter(containerEl, rawText, { charsPerSec = 50, onDirective = null, reserveLayout = false } = {}) {
    const renderFn = reserveLayout ? renderStoryTokensReserved : renderStoryTokens;
    const { tokens, directives } = parseStoryTextWithDirectives(rawText);
    const total = tokens.length;
    let nextDirectiveIdx = 0;
    let pausedUntilMs = 0;
    let totalPausedMs = 0;
    let waitTimer = 0;

    const flushAllDirectivesImmediate = () => {
        if (waitTimer) {
            clearTimeout(waitTimer);
            waitTimer = 0;
        }
        if (!onDirective) {
            nextDirectiveIdx = directives.length;
            return;
        }
        while (nextDirectiveIdx < directives.length) {
            const d = directives[nextDirectiveIdx++];
            if (d.tag === 'wait') continue;
            try {
                onDirective(d);
            } catch {}
        }
    };

    // Process directives up to `limit`; if a `wait` directive is reached, pause typing + subsequent
    // directives (even at the same `atTokenIndex`) until the wait finishes. Returns `true` if paused.
    const processDirectivesUpTo = (limit, nowMs, onWaitResume) => {
        while (nextDirectiveIdx < directives.length && directives[nextDirectiveIdx].atTokenIndex <= limit) {
            const d = directives[nextDirectiveIdx++];
            if (d.tag === 'wait') {
                const waitSec = Number(d.value);
                if (Number.isFinite(waitSec) && waitSec > 0) {
                    const waitMs = Math.round(waitSec * 1000);
                    pausedUntilMs = nowMs + waitMs;
                    totalPausedMs += waitMs;
                    if (onWaitResume) {
                        waitTimer = setTimeout(() => {
                            waitTimer = 0;
                            onWaitResume();
                        }, waitMs);
                    }
                    return true;
                }
                continue;
            }
            if (onDirective) {
                try {
                    onDirective(d);
                } catch {}
            }
        }
        return false;
    };

    if (total === 0) {
        containerEl.textContent = '';
        if (directives.length === 0) {
            return {
                promise: Promise.resolve(),
                finishNow: () => {},
                cancel: () => {},
                isFinished: () => true
            };
        }
    }

    let finished = false;
    let cancelled = false;
    let rafId = 0;
    let startTime = 0;
    let lastCount = total === 0 ? 0 : -1;
    let resolveDone = null;

    const promise = new Promise((resolve) => {
        resolveDone = resolve;
    });

    const complete = () => {
        if (finished) return;
        finished = true;
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = 0;
        }
        if (waitTimer) {
            clearTimeout(waitTimer);
            waitTimer = 0;
        }
        if (!cancelled) {
            renderFn(containerEl, tokens, total);
            flushAllDirectivesImmediate();
        }
        resolveDone?.();
    };

    const NATIVE_CMD_FRAME_MS = 1000 / 30;
    const tick = (now) => {
        if (finished || cancelled) return;

        if (pausedUntilMs > 0) {
            if (now < pausedUntilMs) {
                rafId = requestAnimationFrame(tick);
                return;
            }
            pausedUntilMs = 0;
        }

        // Native StoryDataParseJson splits leading inline directives (atTokenIndex === 0)
        // into separate StoryTurnQueueBase commands dispatched 1 per 30fps frame BEFORE textAdd.
        if (nextDirectiveIdx < directives.length && directives[nextDirectiveIdx].atTokenIndex === 0) {
            const d = directives[nextDirectiveIdx++];
            if (d.tag === 'wait') {
                const waitSec = Number(d.value);
                if (Number.isFinite(waitSec) && waitSec > 0) {
                    const waitMs = Math.round(waitSec * 1000);
                    pausedUntilMs = now + waitMs;
                    if (total === 0) {
                        waitTimer = setTimeout(() => {
                            waitTimer = 0;
                            if (!finished && !cancelled) rafId = requestAnimationFrame(tick);
                        }, waitMs);
                        return;
                    }
                    rafId = requestAnimationFrame(tick);
                    return;
                }
            } else {
                if (onDirective) {
                    try {
                        onDirective(d);
                    } catch {}
                }
                pausedUntilMs = now + NATIVE_CMD_FRAME_MS;
                rafId = requestAnimationFrame(tick);
                return;
            }
        }

        if (!startTime) startTime = now;

        const activeElapsedSec = Math.max(0, (now - startTime - totalPausedMs) / 1000);
        const count = total === 0
            ? 0
            : Math.min(total, Math.max(1, Math.floor(activeElapsedSec * charsPerSec) + 1));

        if (count !== lastCount) {
            lastCount = count;
            renderFn(containerEl, tokens, count);
        }

        const pausedByWait = processDirectivesUpTo(count, now, total === 0 ? () => {
            if (!finished && !cancelled) rafId = requestAnimationFrame(tick);
        } : null);

        if (pausedByWait) {
            if (total > 0) {
                rafId = requestAnimationFrame(tick);
            }
            return;
        }

        if (count >= total) {
            complete();
            return;
        }
        rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return {
        promise,
        finishNow: complete,
        cancel: () => {
            cancelled = true;
            complete();
        },
        isFinished: () => finished
    };
}

/**
 * Split parsed story tokens into an array of per-line token arrays (split on `br`).
 */
export function splitStoryTokenLines(tokens) {
    const lines = [[]];
    for (const tok of tokens) {
        if (tok.type === 'br') {
            lines.push([]);
        } else {
            lines[lines.length - 1].push(tok);
        }
    }
    return lines;
}

/**
 * Magia Record narration reveal: renders each `@`-separated line as its own block
 * (so multi-line vertical layout never shifts) and staggers each line fading in while
 * sliding upward from a slight downward offset.
 * Returns `{ promise, finishNow, cancel, isFinished }`.
 */
export function startNarrationReveal(containerEl, rawText, { lineDelayMs = 900, lineAnimMs = 700, onDirective = null } = {}) {
    const { tokens, directives } = parseStoryTextWithDirectives(rawText);
    if (onDirective && directives.length > 0) {
        for (const d of directives) {
            if (d.tag === 'wait') continue;
            try {
                onDirective(d);
            } catch {}
        }
    }
    const lines = splitStoryTokenLines(tokens);

    containerEl.textContent = '';
    containerEl.classList.remove('fading-out');

    if (lines.length === 0 || (lines.length === 1 && lines[0].length === 0)) {
        return {
            promise: Promise.resolve(),
            finishNow: () => {},
            cancel: () => {},
            isFinished: () => true
        };
    }

    const lineEls = lines.map((lineTokens) => {
        const div = document.createElement('div');
        div.className = 'storyNarrationLine';
        if (lineTokens.length === 0) {
            div.innerHTML = '&nbsp;';
        } else {
            renderStoryTokens(div, lineTokens, lineTokens.length);
        }
        containerEl.appendChild(div);
        return div;
    });

    // Force initial layout so CSS transitions from translateY(14px) / opacity: 0 trigger reliably
    void containerEl.offsetWidth;

    let finished = false;
    let cancelled = false;
    let resolveDone = null;
    const timers = [];

    const promise = new Promise((resolve) => {
        resolveDone = resolve;
    });

    const clearAllTimers = () => {
        while (timers.length > 0) {
            clearTimeout(timers.pop());
        }
    };

    const finishNow = () => {
        if (finished) return;
        finished = true;
        clearAllTimers();
        if (!cancelled) {
            for (const el of lineEls) {
                el.classList.add('instant', 'shown');
            }
        }
        resolveDone?.();
    };

    // Stagger each line sliding up + fading in
    lineEls.forEach((el, idx) => {
        const delay = idx === 0 ? 16 : idx * lineDelayMs;
        timers.push(setTimeout(() => {
            if (finished || cancelled) return;
            el.classList.add('shown');
        }, delay));
    });

    const totalMs = (lineEls.length - 1) * lineDelayMs + lineAnimMs + 20;
    timers.push(setTimeout(() => {
        if (finished) return;
        finished = true;
        clearAllTimers();
        resolveDone?.();
    }, totalMs));

    return {
        promise,
        finishNow,
        cancel: () => {
            cancelled = true;
            finished = true;
            clearAllTimers();
            resolveDone?.();
        },
        isFinished: () => finished
    };
}
