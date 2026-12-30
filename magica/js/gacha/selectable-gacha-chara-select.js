// magica/js/gacha/selectable-gacha-chara-select.js — Selectable Fate Weave Magical Girl selector
// Mirrors official SelectableGachaCharaSelect.js verbatim.

import { magicaUrl, repoUrl } from '../paths.js';
import { getImageNativeBase } from '../engine/bg.js';
import { markDragScroll, isDragScrollActive } from '../engine/common-events.js';
import { showMiniChara, hideMiniChara } from '../engine/mini-chara.js';
import { resolveSoundNativeBase, getVoiceVolume, getHcaRuntime } from '../engine/audio.js';
import {
    loadGachaCatalog,
    getAllSelectableCards,
    getSelectedPickupCardId,
    setSelectedPickupCardId,
} from './gacha-store.js';

const VOICE_IDS = Object.freeze([42, 43, 51, 52]);

const TYPE_LABEL_EN = Object.freeze({
    BALANCE: 'Balance',
    ATTACK: 'Attack',
    DEFENSE: 'Defense',
    MAGIA: 'Magia',
    HEAL: 'Heal',
    SUPPORT: 'Support',
    ULTIMATE: 'Ultimate',
    CIRCLE_MAGIA: 'Infinite Magia',
    CIRCLE_SUPPORT: 'Infinite Support',
    EXCEED: 'Exceed',
    AKUMA: 'Devil',
    ARUTEMETTO: 'Ultimate',
    INFINITE: 'Infinite',
    MUGENDAI: 'Infinite',
    MYSTIC: 'Mystic',
    DEVIL: 'Devil',
    LASTCONNECT: 'Last Connect',
});

let active = false;
let boundOnce = false;
let scheduleId = 2052;
let showType = 'charaDetail'; // 'charaDetail' | 'charaParameter'
let selectedCard = null;
let nativeBase = '';
let charaDetailMap = null;
let charaDetailPromise = null;
let charaSerifMap = null;
let charaSerifPromise = null;
let voiceTimer = null;
let voiceCtx = null;
let voiceSource = null;
let selectVoiceToken = 0;
let dragMoved = false;

function getRoot() {
    return document.getElementById('SelectableGachaCharaSelect');
}

async function loadCharaDetailCatalog() {
    if (charaDetailMap) return charaDetailMap;
    if (!charaDetailPromise) {
        charaDetailPromise = fetch(repoUrl('assets/charaDetailCatalog.json'))
            .then((r) => (r.ok ? r.json() : {}))
            .then((data) => {
                charaDetailMap = data || {};
                return charaDetailMap;
            })
            .catch(() => ({}));
    }
    return charaDetailPromise;
}

async function loadCharaSerifMap() {
    if (charaSerifMap) return charaSerifMap;
    if (!charaSerifPromise) {
        charaSerifPromise = fetch(repoUrl('assets/charaQuestCatalog.json'))
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                const map = new Map();
                for (const c of data?.chara || []) {
                    const msg = c?.messages?.['6'] || Object.values(c?.messages || {})[0];
                    if (c?.charaId && msg) map.set(Number(c.charaId), String(msg));
                }
                charaSerifMap = map;
                return map;
            })
            .catch(() => new Map());
    }
    return charaSerifPromise;
}

function formatSerif(msg) {
    if (!msg) return '';
    const cleaned = msg.replace(/[@＠]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!cleaned) return '';
    return /[\u3040-\u30ff\u4e00-\u9fff]/.test(cleaned) ? `「${cleaned}」` : `"${cleaned}"`;
}

function stopSelectVoice() {
    selectVoiceToken += 1;
    if (voiceTimer) {
        clearTimeout(voiceTimer);
        voiceTimer = null;
    }
    if (voiceSource) {
        try { voiceSource.onended = null; } catch {}
        try { voiceSource.stop(); } catch {}
        try { voiceSource.disconnect(); } catch {}
        voiceSource = null;
    }
}

async function playSelectVoice(charaId) {
    stopSelectVoice();
    if (!charaId || !active) return;
    const token = selectVoiceToken;
    const vid = VOICE_IDS[Math.floor(Math.random() * VOICE_IDS.length)];
    try {
        const base = await resolveSoundNativeBase();
        if (!active || token !== selectVoiceToken) return;
        const resp = await fetch(`${base}/voice/vo_char_${charaId}_00_${vid}_hca.hca`);
        if (!resp.ok || !active || token !== selectVoiceToken) return;
        const rawBytes = new Uint8Array(await resp.arrayBuffer());
        if (!active || token !== selectVoiceToken) return;
        const { worker, hcaModule } = await getHcaRuntime();
        if (!worker || !hcaModule || !active || token !== selectVoiceToken) return;
        const info = new hcaModule.HCAInfo(rawBytes.slice(0));
        const decrypted = info.cipher === 0
            ? rawBytes
            : await worker.decrypt(rawBytes.slice(0), 0x01395C51, 0);
        if (!active || token !== selectVoiceToken) return;
        const wav = await worker.decode(decrypted.slice(0), 16);
        if (!wav || !active || token !== selectVoiceToken) return;
        const wavBuffer = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
        if (!voiceCtx) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            voiceCtx = new Ctx();
        }
        if (voiceCtx.state === 'suspended') {
            await voiceCtx.resume().catch(() => {});
            if (!active || token !== selectVoiceToken) return;
        }
        const audioBuf = await voiceCtx.decodeAudioData(wavBuffer);
        if (!active || token !== selectVoiceToken) return;
        const src = voiceCtx.createBufferSource();
        const gain = voiceCtx.createGain();
        gain.gain.value = getVoiceVolume();
        src.buffer = audioBuf;
        src.connect(gain);
        gain.connect(voiceCtx.destination);
        src.start(0);
        voiceSource = src;
        src.onended = () => {
            if (voiceSource === src) voiceSource = null;
        };
    } catch {
        // Missing voice fails softly
    }
}

function showSelectedMiniChara(card) {
    if (!card || !card.miniCharaNo) {
        hideMiniChara();
        return;
    }
    // Original SelectableGachaCharaSelect.js: x = 285, y = bodyHeight/2 + 95, fade = 0.3, animeList = ['reaction', 'stance']
    showMiniChara(`${card.miniCharaNo}00`, {
        x: 285,
        yOffset: 95,
        scale: 1.0,
        fade: true,
        showUnitMarker: true,
        animation: ['reaction', 'stance'],
        standPose: 'stance',
    }).catch(() => {});
}

function renderSelectedChara(card) {
    const root = getRoot();
    if (!root || !card) return;
    selectedCard = card;

    const detail = (charaDetailMap && charaDetailMap[String(card.charaId)]) || null;
    const cardEntry = detail?.cards?.find((c) => c.cardId === card.cardId) || detail?.cards?.[0] || null;

    const rankNum = Number(String(card.rank || 'RANK_4').split('_')[1]) || 4;
    const rareEl = root.querySelector('#rare');
    if (rareEl) {
        rareEl.className = card.rank || 'RANK_4';
        rareEl.innerHTML = '<span></span>'.repeat(rankNum);
    }

    const cvEl = root.querySelector('#cv');
    if (cvEl) cvEl.textContent = detail?.voiceActor ? `CV: ${detail.voiceActor}` : '';

    const attEl = root.querySelector('.attribute .type_f');
    if (attEl) attEl.className = `type_f ${card.attributeId || 'VOID'}`;

    const nameEl = root.querySelector('#name');
    if (nameEl) nameEl.textContent = card.name || detail?.name || '';

    const titleEl = root.querySelector('#title');
    if (titleEl) titleEl.textContent = card.title || '';

    const serifEl = root.querySelector('#serif');
    if (serifEl) {
        const rawMsg = charaSerifMap ? charaSerifMap.get(Number(card.charaId)) : '';
        serifEl.textContent = formatSerif(rawMsg);
    }

    const textEl = root.querySelector('#text');
    if (textEl) {
        const desc = (detail?.description || '').replace(/＠/g, '');
        textEl.textContent = desc;
    }

    // Parameter tab
    const hpVal = root.querySelector('#charaParameter .hp .value');
    const atkVal = root.querySelector('#charaParameter .atk .value');
    const defVal = root.querySelector('#charaParameter .def .value');
    const typeVal = root.querySelector('#charaParameter .type .value');
    if (hpVal) hpVal.textContent = cardEntry?.hp != null ? String(cardEntry.hp) : '-';
    if (atkVal) atkVal.textContent = cardEntry?.attack != null ? String(cardEntry.attack) : '-';
    if (defVal) defVal.textContent = cardEntry?.defense != null ? String(cardEntry.defense) : '-';
    if (typeVal) {
        const rawType = detail?.initialType || '';
        typeVal.textContent = TYPE_LABEL_EN[rawType] || rawType || '-';
    }

    const cmdList = root.querySelector('#charaParameter .commandList');
    if (cmdList) {
        const cmds = cardEntry?.commands || [];
        cmdList.innerHTML = cmds.map((c) => `<li class="${c}"></li>`).join('');
    }

    const connTitle = root.querySelector('#charaParameter .connect .title');
    const connDetail = root.querySelector('#charaParameter .connect .detail');
    if (connTitle) connTitle.textContent = cardEntry?.cardSkill?.name || '-';
    if (connDetail) connDetail.textContent = cardEntry?.cardSkill?.shortDescription || '';

    const magTitle = root.querySelector('#charaParameter .magia .title');
    const magDetail = root.querySelector('#charaParameter .magia .detail');
    if (magTitle) magTitle.textContent = cardEntry?.cardMagia?.name || '-';
    if (magDetail) magDetail.textContent = cardEntry?.cardMagia?.shortDescription || '';

    const imgEl = root.querySelector('#charaImg img');
    if (imgEl) {
        imgEl.src = `${nativeBase}/card/image/card_${card.cardId}_l.png`;
        imgEl.alt = card.name || '';
    }

    syncShowType();
}

function syncShowType() {
    const root = getRoot();
    if (!root) return;
    const detailEl = root.querySelector('#charaDetail');
    const imgWrapEl = root.querySelector('#charaImg');
    const paramEl = root.querySelector('#charaParameter');

    if (showType === 'charaParameter') {
        detailEl?.classList.remove('show');
        imgWrapEl?.classList.remove('show');
        paramEl?.classList.add('show');
        showSelectedMiniChara(selectedCard);
    } else {
        detailEl?.classList.add('show');
        imgWrapEl?.classList.add('show');
        paramEl?.classList.remove('show');
        hideMiniChara();
    }
}

function bindEventsOnce() {
    if (boundOnce) return;
    const root = getRoot();
    if (!root) return;
    boundOnce = true;

    root.querySelector('.detailChangeBtn')?.addEventListener('click', () => {
        showType = showType === 'charaDetail' ? 'charaParameter' : 'charaDetail';
        syncShowType();
    });

    root.querySelector('.voiceBtn')?.addEventListener('click', () => {
        if (selectedCard) playSelectVoice(selectedCard.charaId);
    });

    root.querySelector('#mainBtn')?.addEventListener('click', () => {
        if (!selectedCard) return;
        stopSelectVoice();
        setSelectedPickupCardId(scheduleId, selectedCard.cardId);
        window.location.hash = `#/GachaTop/${scheduleId}`;
    });

    // Horizontal drag scroll for #charaListScrollWrap
    const scrollWrap = root.querySelector('#charaListScrollWrap');
    if (scrollWrap) {
        let dragging = false;
        let startX = 0;
        let startLeft = 0;
        scrollWrap.addEventListener('pointerdown', (e) => {
            dragging = true;
            dragMoved = false;
            startX = e.clientX;
            startLeft = scrollWrap.scrollLeft;
            scrollWrap.classList.add('dragging');
        });
        window.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const scale = window.cameraContainer?.scale?.x || 1;
            const dx = (e.clientX - startX) / scale;
            if (Math.abs(dx) > 6) {
                dragMoved = true;
                markDragScroll();
            }
            scrollWrap.scrollLeft = startLeft - dx;
        });
        const stopDrag = () => {
            if (!dragging) return;
            dragging = false;
            if (dragMoved) markDragScroll();
            scrollWrap.classList.remove('dragging');
        };
        window.addEventListener('pointerup', stopDrag);
        window.addEventListener('pointercancel', stopDrag);
    }
}

export async function enterSelectableGachaCharaSelect({ initialScheduleId = 2052 } = {}) {
    active = true;
    scheduleId = Number(initialScheduleId) || 2052;
    showType = 'charaDetail';
    bindEventsOnce();

    const [catalog, , , base] = await Promise.all([
        loadGachaCatalog(),
        loadCharaDetailCatalog(),
        loadCharaSerifMap(),
        getImageNativeBase(),
    ]);
    if (!active) return;
    nativeBase = base;

    const allCards = getAllSelectableCards(catalog);
    const currentId = getSelectedPickupCardId(scheduleId);

    const root = getRoot();
    const listEl = root?.querySelector('#charaListElms');
    if (!listEl) return;

    listEl.innerHTML = '';
    const frag = document.createDocumentFragment();
    let initialLi = null;

    allCards.forEach((card) => {
        const li = document.createElement('li');
        li.className = `userCharaIcon se_decide ${card.attributeId || 'VOID'} ${card.rank || 'RANK_4'}`;
        const att = `att_${String(card.attributeId || 'void').toLowerCase()}`;
        const star = `star_${String(card.rank || 'RANK_4').toLowerCase()}`;
        const frame = `frame_${String(card.rank || 'RANK_4').toLowerCase()}`;
        const bg = `bg_${String(card.attributeId || 'void').toLowerCase()}`;

        li.innerHTML = `
            <span class="att" style="background-image:url('${magicaUrl(`resource/image_native/card/frame/${att}.png`)}')"></span>
            <span class="star" style="background-image:url('${magicaUrl(`resource/image_native/card/frame/${star}.png`)}')"></span>
            <span class="rank" style="background-image:url('${magicaUrl(`resource/image_native/card/frame/${frame}.png`)}')"></span>
            <img src="${magicaUrl(`resource/image_native/card/image/card_${card.cardId}_f.png`)}" loading="lazy" alt="">
            <span class="bg" style="background-image:url('${magicaUrl(`resource/image_native/card/frame/${bg}.png`)}')"></span>
        `;

        li.addEventListener('click', () => {
            if (dragMoved || isDragScrollActive()) return;
            listEl.querySelector('.select')?.classList.remove('select');
            li.classList.add('select');
            renderSelectedChara(card);
            stopSelectVoice();
            voiceTimer = setTimeout(() => playSelectVoice(card.charaId), 500);
        });

        if (card.cardId === currentId) initialLi = li;
        frag.appendChild(li);
    });

    listEl.appendChild(frag);

    const initialCard = allCards.find((c) => c.cardId === currentId) || allCards[0];
    const targetLi = initialLi || listEl.firstElementChild;
    if (targetLi) {
        targetLi.classList.add('select');
        targetLi.scrollIntoView({ inline: 'center', block: 'nearest' });
    }
    if (initialCard) {
        renderSelectedChara(initialCard);
        voiceTimer = setTimeout(() => playSelectVoice(initialCard.charaId), 500);
    }
}

export function leaveSelectableGachaCharaSelect() {
    active = false;
    stopSelectVoice();
    hideMiniChara();
}
