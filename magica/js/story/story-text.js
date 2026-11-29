// magica/js/story/story-text.js — Magia Record ADV text tag parser & typewriter helper.

import { getPlayerName } from '../popups.js';

const COLOR_TAG_MAP = {
    textblack: '#222222',
    textwhite: '#ffffff',
    textred: '#e53935',
    textblue: '#3f7be0',
    textgreen: '#38a169',
    textyellow: '#e6c229',
    textpink: '#e85d9e',
    textpurple: '#8e5ce6',
    textorange: '#ef8633',
    textgray: '#888888',
    textgrey: '#888888',
    textcyan: '#29b6f6',
    textgold: '#d4af37'
};

const DIRECTIVE_TAGS = new Set([
    'flasheffect',
    'bgeffect',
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
    'turneffect'
]);

/**
 * Parse a Magia Record ADV string into `{ tokens, directives }`:
 *   - `tokens`: flat array of `{ type: 'br' }` and `{ type: 'char', text: string, color: string | null }`
 *   - `directives`: `{ atTokenIndex: number, tag: string, value: string }[]`
 *
 * Handles:
 *   - `@` newline delimiters
 *   - `[textColor:content]` inline color tags (e.g. `[textBlack:...]`, `[textRed:...]`)
 *   - `[name]` / `[playerName]` player name substitution
 *   - `[freeze:N]` / inline audio & effect directives stripped cleanly from display text
 */
export function parseStoryTextWithDirectives(rawText) {
    if (!rawText || typeof rawText !== 'string') return { tokens: [], directives: [] };

    // Replace player name tags if present
    const playerName = getPlayerName();
    const src = rawText
        .replace(/\[(?:playerName|name)\]/gi, playerName)
        .replace(/\[freeze:[^\]]*\]/gi, '');

    const tokens = [];
    const directives = [];

    const pushPlain = (str, color) => {
        for (const ch of str) {
            if (ch === '@' || ch === '\n') {
                tokens.push({ type: 'br' });
            } else {
                tokens.push({ type: 'char', text: ch, color });
            }
        }
    };

    // Match `[tagName:innerText]` (non-greedy)
    const tagRe = /\[([a-zA-Z0-9_]+):([^\]]*)\]/g;
    let lastIndex = 0;
    let match;

    while ((match = tagRe.exec(src)) !== null) {
        if (match.index > lastIndex) {
            pushPlain(src.slice(lastIndex, match.index), null);
        }
        const tagKey = match[1].toLowerCase();
        const inner = match[2];
        if (COLOR_TAG_MAP[tagKey]) {
            pushPlain(inner, COLOR_TAG_MAP[tagKey]);
        } else if (DIRECTIVE_TAGS.has(tagKey)) {
            directives.push({
                atTokenIndex: tokens.length,
                tag: tagKey,
                value: inner.trim()
            });
        } else {
            // Unknown tag: keep inner text rather than dropping dialogue
            pushPlain(inner, null);
        }
        lastIndex = tagRe.lastIndex;
    }

    if (lastIndex < src.length) {
        pushPlain(src.slice(lastIndex), null);
    }

    return { tokens, directives };
}

export function parseStoryTextTokens(rawText) {
    return parseStoryTextWithDirectives(rawText).tokens;
}

/**
 * Render the first `visibleCount` tokens into `containerEl` (groups consecutive
 * same-color characters into spans for minimal DOM nodes).
 */
export function renderStoryTokens(containerEl, tokens, visibleCount = tokens.length) {
    containerEl.textContent = '';
    const limit = Math.min(visibleCount, tokens.length);
    let currentSpan = null;
    let currentColor = undefined;

    for (let i = 0; i < limit; i++) {
        const tok = tokens[i];
        if (tok.type === 'br') {
            containerEl.appendChild(document.createElement('br'));
            currentSpan = null;
            currentColor = undefined;
            continue;
        }
        if (tok.color !== currentColor || !currentSpan) {
            currentColor = tok.color;
            if (tok.color) {
                currentSpan = document.createElement('span');
                currentSpan.style.color = tok.color;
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
 * Create a cancellable typewriter controller for a target element.
 * Returns `{ promise, finishNow, cancel, isFinished }`.
 */
export function startTypewriter(containerEl, rawText, { charsPerSec = 48, onDirective = null } = {}) {
    const { tokens, directives } = parseStoryTextWithDirectives(rawText);
    const total = tokens.length;
    let nextDirectiveIdx = 0;

    const flushDirectivesUpTo = (limit) => {
        if (!onDirective || directives.length === 0) return;
        while (nextDirectiveIdx < directives.length && directives[nextDirectiveIdx].atTokenIndex <= limit) {
            try {
                onDirective(directives[nextDirectiveIdx]);
            } catch {}
            nextDirectiveIdx++;
        }
    };

    if (total === 0) {
        containerEl.textContent = '';
        flushDirectivesUpTo(0);
        return {
            promise: Promise.resolve(),
            finishNow: () => {},
            cancel: () => {},
            isFinished: () => true
        };
    }

    let finished = false;
    let cancelled = false;
    let rafId = 0;
    let startTime = 0;
    let lastCount = -1;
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
        if (!cancelled) {
            renderStoryTokens(containerEl, tokens, total);
            flushDirectivesUpTo(total);
        }
        resolveDone?.();
    };

    const tick = (now) => {
        if (finished || cancelled) return;
        if (!startTime) startTime = now;
        const elapsedSec = (now - startTime) / 1000;
        const count = Math.min(total, Math.max(1, Math.floor(elapsedSec * charsPerSec) + 1));
        if (count !== lastCount) {
            lastCount = count;
            renderStoryTokens(containerEl, tokens, count);
            flushDirectivesUpTo(count);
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
export function startNarrationReveal(containerEl, rawText, { lineDelayMs = 900, lineAnimMs = 680, onDirective = null } = {}) {
    const { tokens, directives } = parseStoryTextWithDirectives(rawText);
    if (onDirective && directives.length > 0) {
        for (const d of directives) {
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
