// magica/js/story/story-credits.js — Lazy-loaded translation credits lookup.
// Data lives in assets/storyCredits.json (compiled from the master translation
// spreadsheet and deduplicated against storyCatalog groups).

import { repoUrl } from '../paths.js';

const CREDITS_URL = repoUrl('assets/storyCredits.json');
const STORY_ID_RE = /^([^-_]+)(?:-[^_]*)?(?:_(.+))?$/;

let creditsData = null;
let creditsPromise = null;

export function ensureStoryCreditsLoaded() {
    if (creditsData) return Promise.resolve(creditsData);
    if (!creditsPromise) {
        creditsPromise = fetch(CREDITS_URL)
            .then((resp) => (resp.ok ? resp.json() : null))
            .then((data) => {
                creditsData = (data && typeof data === 'object' && !Array.isArray(data)) ? data : {};
                return creditsData;
            })
            .catch(() => {
                creditsData = {};
                return creditsData;
            });
    }
    return creditsPromise;
}

export function getStoryCredits(storyId) {
    if (!creditsData) return '';
    const id = String(storyId || '').trim().replace(/\.json$/i, '').split('/').pop();
    if (!id) return '';
    if (Object.hasOwn(creditsData, id)) return creditsData[id].join('\n');
    const match = STORY_ID_RE.exec(id);
    if (!match) return '';
    const base = match[1];
    const secret = match[2] || '';
    const group = secret ? `${base}_${secret}` : base;
    if (Object.hasOwn(creditsData, group)) return creditsData[group].join('\n');
    if (Object.hasOwn(creditsData, base)) return creditsData[base].join('\n');
    return '';
}
