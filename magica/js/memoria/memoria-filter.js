// magica/js/memoria/memoria-filter.js — Shared Memoria sort/filter state, comparator, filter/bulk-select/rename/caution popups.

import { getRankNumber } from './memoria-store.js';

const MEMORY_KEY = 'SortFilterMemoryList';

export const MEMORIA_SORT_MODES = Object.freeze([
    { key: 'get', label: 'Date' },
    { key: 'rank', label: 'Rarity' },
    { key: 'level', label: 'Level' },
    { key: 'hp', label: 'HP' },
    { key: 'atk', label: 'ATK' },
    { key: 'def', label: 'DEF' },
    { key: 'lb', label: 'Ascension' },
]);

export const MEMORIA_SIZE_MODES = Object.freeze(['', 'smaller', 'smallest']);

const GROUP_FULL_COUNTS = Object.freeze({
    ranks: 4,
    types: 2,
    compose: 3,
    effects: 6,
});

function createDefaultPref() {
    return {
        sortKey: 'get',
        asc: false,
        sizeIdx: 0,
        ranks: [],       // ['RANK_1'..'RANK_4']
        lock: 'ALL',     // 'ALL' | 'LOCKED' | 'UNLOCKED'
        types: [],       // ['ABILITY', 'SKILL']
        compose: [],     // ['LV_MAX', 'LB_MAX', 'ETC']
        effects: [],     // ['HEAL', 'BUFF', 'ANTI', 'EFFECT', 'BADSTATUS', 'ETC']
    };
}

export function loadMemoriaSortPref(bucketKey) {
    const def = createDefaultPref();
    try {
        const raw = localStorage.getItem(MEMORY_KEY);
        if (!raw) return def;
        const map = JSON.parse(raw);
        const saved = map?.[bucketKey];
        if (!saved || typeof saved !== 'object') return def;
        return {
            sortKey: MEMORIA_SORT_MODES.some((m) => m.key === saved.sortKey) ? saved.sortKey : def.sortKey,
            asc: Boolean(saved.asc),
            sizeIdx: [0, 1, 2].includes(saved.sizeIdx) ? saved.sizeIdx : 0,
            ranks: Array.isArray(saved.ranks) ? saved.ranks : [],
            lock: ['ALL', 'LOCKED', 'UNLOCKED'].includes(saved.lock) ? saved.lock : 'ALL',
            types: Array.isArray(saved.types) ? saved.types : [],
            compose: Array.isArray(saved.compose) ? saved.compose : [],
            effects: Array.isArray(saved.effects) ? saved.effects : [],
        };
    } catch {
        return def;
    }
}

export function saveMemoriaSortPref(bucketKey, pref) {
    try {
        const raw = localStorage.getItem(MEMORY_KEY);
        const map = raw ? JSON.parse(raw) : {};
        map[bucketKey] = {
            sortKey: pref.sortKey,
            asc: Boolean(pref.asc),
            sizeIdx: pref.sizeIdx | 0,
            ranks: [...(pref.ranks || [])],
            lock: pref.lock || 'ALL',
            types: [...(pref.types || [])],
            compose: [...(pref.compose || [])],
            effects: [...(pref.effects || [])],
        };
        localStorage.setItem(MEMORY_KEY, JSON.stringify(map));
    } catch {}
}

export function isMemoriaFilterActive(pref) {
    return (pref.ranks?.length > 0)
        || (pref.lock && pref.lock !== 'ALL')
        || (pref.types?.length > 0)
        || (pref.compose?.length > 0)
        || (pref.effects?.length > 0);
}

/**
 * Exact JP MemoriaSortUtil filter matching:
 * - compose (`LV_MAX` / `LB_MAX` / `ETC`):
 *   - `LV_MAX` alone => lvMax && !lbMax
 *   - `LB_MAX` alone => !lvMax && lbMax
 *   - `LV_MAX` + `LB_MAX` => lvMax && lbMax
 *   - `ETC` => !lvMax && !lbMax (OR'd when combined with LV_MAX or LB_MAX)
 */
export function matchesMemoriaFilter(item, pref) {
    if (pref.ranks?.length > 0 && !pref.ranks.includes(item.piece?.rank)) return false;
    if (pref.lock === 'LOCKED' && !item.protect) return false;
    if (pref.lock === 'UNLOCKED' && item.protect) return false;
    if (pref.types?.length > 0) {
        const pt = item.piece?.pieceType === 'SKILL' ? 'SKILL' : 'ABILITY';
        if (!pref.types.includes(pt)) return false;
    }
    if (pref.compose?.length > 0) {
        const isLvMax = item.level >= item.maxLevel;
        const isLbMax = item.lbCount >= 4;
        const hasLv = pref.compose.includes('LV_MAX');
        const hasLb = pref.compose.includes('LB_MAX');
        const hasEtc = pref.compose.includes('ETC');

        let composeOk = false;
        if (hasLv && hasLb) {
            composeOk = (isLvMax && isLbMax) || (hasEtc && !isLvMax && !isLbMax);
        } else if (hasLv) {
            composeOk = (isLvMax && !isLbMax) || (hasEtc && !isLvMax && !isLbMax);
        } else if (hasLb) {
            composeOk = (!isLvMax && isLbMax) || (hasEtc && !isLvMax && !isLbMax);
        } else if (hasEtc) {
            composeOk = !isLvMax && !isLbMax;
        }
        if (!composeOk) return false;
    }
    if (pref.effects?.length > 0) {
        const effs = item.effectTypes || ['ETC'];
        if (!pref.effects.some((e) => effs.includes(e))) return false;
    }
    return true;
}

export function sortMemoriaList(list, pref) {
    const dir = pref.asc ? 1 : -1;
    const key = pref.sortKey || 'get';
    return [...list].sort((a, b) => {
        let diff = 0;
        if (key === 'rank') diff = getRankNumber(a.piece?.rank) - getRankNumber(b.piece?.rank);
        else if (key === 'level') diff = a.level - b.level;
        else if (key === 'hp') diff = a.hp - b.hp;
        else if (key === 'atk') diff = a.attack - b.attack;
        else if (key === 'def') diff = a.defense - b.defense;
        else if (key === 'lb') diff = a.lbCount - b.lbCount;
        else if (key === 'get') diff = (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0);

        if (diff !== 0) return diff * dir;
        if (a.pieceId !== b.pieceId) return (a.pieceId - b.pieceId) * dir;
        if (key !== 'get') {
            const dDiff = (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0);
            if (dDiff !== 0) return dDiff * dir;
        }
        return String(a.id).localeCompare(String(b.id)) * dir;
    });
}

export function formatMemoriaDispParam(item, sortKey) {
    switch (sortKey) {
        case 'hp': return `HP ${item.hp}`;
        case 'atk': return `ATK ${item.attack}`;
        case 'def': return `DEF ${item.defense}`;
        case 'get': {
            const parts = String(item.createdAt || '').slice(0, 10).split('/');
            return parts.length === 3 ? `${parts[1]}/${parts[2]}/${parts[0]}` : '';
        }
        default: return '';
    }
}

export function getSortLabel(sortKey) {
    return MEMORIA_SORT_MODES.find((m) => m.key === sortKey)?.label || 'Date';
}

// --- Popup utilities scoped inside #popupArea ---

const MEMORIA_POPUP_INNER_SELECTOR = [
    '#memoriaSortFilterPop .popupInner',
    '.archiveMoveSelectPop .popupInner',
    '.saleSelectPop .popupInner',
    '.archiveSelectPop .popupInner',
    '.memoriaConfirmPop .popupInner',
    '.sellCautionPop .popupInner',
    '.setNameChangePop .popupInner',
].join(', ');

function syncMemoriaPopupAreaBounds() {
    const area = document.getElementById('popupArea');
    if (!area) return;
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (camera && vp) {
        const scale = camera.scale?.x ?? 1;
        area.style.left = `${camera.x}px`;
        area.style.top = `${camera.y}px`;
        area.style.width = `${vp.viewW * scale}px`;
        area.style.height = `${vp.viewH * scale}px`;
    }
    area.querySelectorAll(MEMORIA_POPUP_INNER_SELECTOR).forEach((inner) => {
        scaleMemoriaPopupInner(inner);
    });
}

try {
    window.addEventListener('mrv2:viewportChange', syncMemoriaPopupAreaBounds);
} catch {}

export function ensureMemoriaPopupArea() {
    let area = document.getElementById('popupArea');
    if (!area) {
        area = document.createElement('div');
        area.id = 'popupArea';
        const curtain = document.createElement('div');
        curtain.id = 'popupCurtain';
        area.appendChild(curtain);
        document.body.appendChild(area);
    } else if (!area.querySelector('#popupCurtain')) {
        const curtain = document.createElement('div');
        curtain.id = 'popupCurtain';
        area.prepend(curtain);
    }
    syncMemoriaPopupAreaBounds();
    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    return { area, curtain };
}

export function scaleMemoriaPopupInner(inner) {
    if (!inner) return;
    const scale = window.cameraContainer?.scale?.x || 1;
    inner.style.transformOrigin = 'center center';
    inner.style.transform = `scale(${scale})`;
}

function bindFilterPopupInteractions(el, draft, { onApply, onClose }) {
    const syncUi = () => {
        el.querySelectorAll('.filterList').forEach((li) => {
            const group = li.dataset.group;
            const mode = li.dataset.mode;
            li.querySelectorAll('.filterBtn').forEach((btn) => {
                const val = btn.dataset.filter;
                if (mode === 'single') {
                    btn.classList.toggle('current', draft[group] === val);
                } else if (val === 'ALL') {
                    btn.classList.toggle('current', draft[group].length === 0);
                } else {
                    btn.classList.toggle('current', draft[group].includes(val));
                }
            });
        });
    };
    syncUi();

    el.addEventListener('click', (e) => {
        if (e.target.closest('.popupCloseBtn')) {
            e.preventDefault();
            onClose();
            return;
        }
        if (e.target.closest('#cardSortBtnsArea .sort')) {
            e.preventDefault();
            onClose();
            onApply?.(draft);
            return;
        }
        const btn = e.target.closest('.filterBtn[data-filter]');
        if (!btn) return;
        e.preventDefault();
        const li = btn.closest('.filterList');
        const group = li?.dataset.group;
        const mode = li?.dataset.mode;
        const val = btn.dataset.filter;
        if (!group) return;

        if (mode === 'single') {
            draft[group] = (val === 'ALL' || draft[group] === val) ? 'ALL' : val;
        } else if (val === 'ALL') {
            draft[group] = [];
        } else {
            const idx = draft[group].indexOf(val);
            if (idx >= 0) draft[group].splice(idx, 1);
            else draft[group].push(val);
            // JP checkBoxFilter2: selecting all individual options auto-collapses back to ALL
            const fullCount = GROUP_FULL_COUNTS[group];
            if (fullCount && draft[group].length >= fullCount) {
                draft[group] = [];
            }
        }
        syncUi();
    });
}

export function openMemoriaFilterPopup(pref, onApply) {
    const { area, curtain } = ensureMemoriaPopupArea();
    const existing = document.getElementById('memoriaSortFilterPop');
    if (existing) existing.remove();

    const draft = {
        ranks: [...(pref.ranks || [])],
        lock: pref.lock || 'ALL',
        types: [...(pref.types || [])],
        compose: [...(pref.compose || [])],
        effects: [...(pref.effects || [])],
    };

    const el = document.createElement('div');
    el.id = 'memoriaSortFilterPop';
    el.className = 'popupContent open';
    el.innerHTML = `
      <div class="popupInner">
        <span class="closeDefault se_cancel popupCloseBtn TE"></span>
        <p class="popupTitle">Filter</p>
        <div class="popupTextArea">
          <div id="sortfilter" class="memoria">
            <p class="filterText">Only the selected fields will be displayed.</p>
            <ul id="filterListWrap">
              <li id="filterRankList" class="filterList" data-group="ranks" data-mode="multi">
                <div class="filterBar">
                  <p>Rarity</p>
                  <span class="filterBtn se_tabs ALL" data-filter="ALL"><span class="checkBox"></span>View All</span>
                </div>
                <div class="flexBox">
                  <span class="filterBtn se_tabs" data-filter="RANK_1"><span class="checkBox"></span><span class="star"></span>1</span>
                  <span class="filterBtn se_tabs" data-filter="RANK_2"><span class="checkBox"></span><span class="star"></span>2</span>
                  <span class="filterBtn se_tabs" data-filter="RANK_3"><span class="checkBox"></span><span class="star"></span>3</span>
                  <span class="filterBtn se_tabs" data-filter="RANK_4"><span class="checkBox"></span><span class="star"></span>4</span>
                </div>
              </li>
              <li id="filterLockList" class="filterList" data-group="lock" data-mode="single">
                <div class="filterBar">
                  <p>Lock</p>
                  <span class="filterBtn se_tabs ALL" data-filter="ALL"><span class="checkBox"></span>View All</span>
                </div>
                <div class="flexBox">
                  <span class="filterBtn se_tabs" data-filter="LOCKED"><span class="checkBox"></span>Locked</span>
                  <span class="filterBtn se_tabs" data-filter="UNLOCKED"><span class="checkBox"></span>Not Locked</span>
                </div>
              </li>
              <li id="filterAttList" class="filterList" data-group="types" data-mode="multi">
                <div class="filterBar">
                  <p>Type</p>
                  <span class="filterBtn se_tabs ALL" data-filter="ALL"><span class="checkBox"></span>View All</span>
                </div>
                <div class="flexBox">
                  <span class="filterBtn se_tabs" data-filter="ABILITY"><span class="checkBox"></span>Ability</span>
                  <span class="filterBtn se_tabs" data-filter="SKILL"><span class="checkBox"></span>Skill</span>
                </div>
              </li>
              <li id="filterComposeList" class="filterList" data-group="compose" data-mode="multi">
                <div class="filterBar">
                  <p>Enhancement Status</p>
                  <span class="filterBtn se_tabs ALL" data-filter="ALL"><span class="checkBox"></span>View All</span>
                </div>
                <div class="flexBox">
                  <span class="filterBtn se_tabs" data-filter="LV_MAX"><span class="checkBox"></span>Lv MAX</span>
                  <span class="filterBtn se_tabs" data-filter="LB_MAX"><span class="checkBox"></span>Ascended</span>
                  <span class="filterBtn se_tabs" data-filter="ETC"><span class="checkBox"></span>Other</span>
                </div>
              </li>
              <li id="filterEffectList" class="filterList" data-group="effects" data-mode="multi">
                <div class="filterBar">
                  <p>Effect</p>
                  <span class="filterBtn se_tabs ALL" data-filter="ALL"><span class="checkBox"></span>View All</span>
                </div>
                <div class="flexBox">
                  <span class="filterBtn se_tabs" data-filter="HEAL"><span class="checkBox"></span>Heal/Cure</span>
                  <span class="filterBtn se_tabs" data-filter="BUFF"><span class="checkBox"></span>Buff</span>
                  <span class="filterBtn se_tabs" data-filter="ANTI"><span class="checkBox"></span>Debuff</span>
                  <span class="filterBtn se_tabs" data-filter="EFFECT"><span class="checkBox"></span>Passive</span>
                  <span class="filterBtn se_tabs" data-filter="BADSTATUS"><span class="checkBox"></span>Ailments</span>
                  <span class="filterBtn se_tabs" data-filter="ETC"><span class="checkBox"></span>Other</span>
                </div>
              </li>
            </ul>
            <div id="cardSortBtnsArea">
              <span class="btn TE b_pink se_decide sort"><span class="b_screen"></span>Show</span>
            </div>
          </div>
        </div>
      </div>
    `;
    area.appendChild(el);
    scaleMemoriaPopupInner(el.querySelector('.popupInner'));

    const close = () => {
        el.remove();
        if (!area.querySelector('.popupContent.open') && curtain) curtain.classList.remove('show');
    };
    bindFilterPopupInteractions(el, draft, { onApply, onClose: close });
}

/**
 * JP Bulk Select popup (`bulkSelectPopupView.html`) used in PieceArchive to select
 * all matching visible unequipped Memoria in one click.
 */
export function openMemoriaBulkSelectPopup(onApply) {
    const { area, curtain } = ensureMemoriaPopupArea();
    const existing = document.getElementById('memoriaSortFilterPop');
    if (existing) existing.remove();

    const draft = {
        ranks: [],
        lock: 'ALL',
        types: [],
        compose: [],
        effects: [],
    };

    const el = document.createElement('div');
    el.id = 'memoriaSortFilterPop';
    el.className = 'popupContent open';
    el.innerHTML = `
      <div class="popupInner">
        <span class="closeDefault se_cancel popupCloseBtn TE"></span>
        <p class="popupTitle">Bulk Select</p>
        <div class="popupTextArea">
          <div id="sortfilter" class="memoria bulkSelect">
            <p class="filterText">Only Memoria matching the checked fields will be selected.</p>
            <ul id="filterListWrap">
              <li id="filterRankList" class="filterList" data-group="ranks" data-mode="multi">
                <div class="filterBar">
                  <p>Rarity</p>
                  <span class="filterBtn se_tabs ALL" data-filter="ALL"><span class="checkBox"></span>Select All</span>
                </div>
                <div class="flexBox">
                  <span class="filterBtn se_tabs" data-filter="RANK_1"><span class="checkBox"></span><span class="star"></span>1</span>
                  <span class="filterBtn se_tabs" data-filter="RANK_2"><span class="checkBox"></span><span class="star"></span>2</span>
                  <span class="filterBtn se_tabs" data-filter="RANK_3"><span class="checkBox"></span><span class="star"></span>3</span>
                  <span class="filterBtn se_tabs" data-filter="RANK_4"><span class="checkBox"></span><span class="star"></span>4</span>
                </div>
              </li>
              <li id="filterLockList" class="filterList" data-group="lock" data-mode="single">
                <div class="filterBar">
                  <p>Lock</p>
                  <span class="filterBtn se_tabs ALL" data-filter="ALL"><span class="checkBox"></span>Select All</span>
                </div>
                <div class="flexBox">
                  <span class="filterBtn se_tabs" data-filter="LOCKED"><span class="checkBox"></span>Locked</span>
                  <span class="filterBtn se_tabs" data-filter="UNLOCKED"><span class="checkBox"></span>Not Locked</span>
                </div>
              </li>
              <li id="filterAttList" class="filterList" data-group="types" data-mode="multi">
                <div class="filterBar">
                  <p>Type</p>
                  <span class="filterBtn se_tabs ALL" data-filter="ALL"><span class="checkBox"></span>Select All</span>
                </div>
                <div class="flexBox">
                  <span class="filterBtn se_tabs" data-filter="ABILITY"><span class="checkBox"></span>Ability</span>
                  <span class="filterBtn se_tabs" data-filter="SKILL"><span class="checkBox"></span>Skill</span>
                </div>
              </li>
              <li id="filterComposeList" class="filterList" data-group="compose" data-mode="multi">
                <div class="filterBar">
                  <p>Enhancement Status</p>
                  <span class="filterBtn se_tabs ALL" data-filter="ALL"><span class="checkBox"></span>Select All</span>
                </div>
                <div class="flexBox">
                  <span class="filterBtn se_tabs" data-filter="LV_MAX"><span class="checkBox"></span>Lv MAX</span>
                  <span class="filterBtn se_tabs" data-filter="LB_MAX"><span class="checkBox"></span>Ascended</span>
                  <span class="filterBtn se_tabs" data-filter="ETC"><span class="checkBox"></span>Other</span>
                </div>
              </li>
            </ul>
            <div id="cardSortBtnsArea">
              <span class="btn TE b_pink se_decide sort"><span class="b_screen"></span>Select</span>
            </div>
          </div>
        </div>
      </div>
    `;
    area.appendChild(el);
    scaleMemoriaPopupInner(el.querySelector('.popupInner'));

    const close = () => {
        el.remove();
        if (!area.querySelector('.popupContent.open') && curtain) curtain.classList.remove('show');
    };
    bindFilterPopupInteractions(el, draft, { onApply, onClose: close });
}

/**
 * JP Vault Name Change popup (`#SetNameChangeTemp` / `.setNameChangePop`).
 */
export function openVaultRenamePopup({ setNum, currentName, onSave }) {
    const { area, curtain } = ensureMemoriaPopupArea();
    const defaultName = `Vault ${setNum}`;
    const initVal = String(currentName || defaultName).slice(0, 10);

    const el = document.createElement('div');
    el.className = 'popupContent open typeC setNameChangePop';
    el.innerHTML = `
      <div class="popupInner">
        <span class="closeDefault se_cancel popupCloseBtn TE"></span>
        <p id="popupInfoDetailTitle" class="popupTitle">Enter Vault Name</p>
        <div class="popupTextArea">
          <p class="text">Enter a name for this Vault.</p>
          <div class="inputWrap">
            <input id="commentInput" class="commonInput" type="text" maxlength="10" value="" />
            <div id="defaultNameBtn" class="sb_gold_02 TE se_tabs">Default</div>
            <p class="commentNotis c_red">Emojis cannot be used.</p>
            <div class="textCount c_gold"><span id="textCount" class="c_gold">${initVal.length}</span>/10</div>
            <div class="btn b_pink se_decide TE" id="commentDecide"><span class="b_screen"></span>OK</div>
          </div>
        </div>
      </div>
    `;
    area.appendChild(el);
    scaleMemoriaPopupInner(el.querySelector('.popupInner'));

    const input = el.querySelector('#commentInput');
    const countEl = el.querySelector('#textCount');
    if (input) {
        input.value = initVal;
        setTimeout(() => input.focus(), 50);
        input.addEventListener('input', () => {
            if (input.value.length > 10) input.value = input.value.slice(0, 10);
            if (countEl) countEl.textContent = String(input.value.length);
        });
    }

    const close = () => {
        el.remove();
        if (!area.querySelector('.popupContent.open') && curtain) curtain.classList.remove('show');
    };

    el.addEventListener('click', (e) => {
        if (e.target.closest('.popupCloseBtn')) {
            e.preventDefault();
            close();
            return;
        }
        if (e.target.closest('#defaultNameBtn')) {
            e.preventDefault();
            if (input) {
                input.value = defaultName;
                if (countEl) countEl.textContent = String(defaultName.length);
            }
            return;
        }
        if (e.target.closest('#commentDecide')) {
            e.preventDefault();
            const val = (input?.value || '').trim().slice(0, 10) || defaultName;
            close();
            onSave?.(val);
        }
    });
}

export function openMemoriaConfirmPopup({
    title = 'Confirm',
    html = '',
    decideText = 'OK',
    decideSe = 'se_decide',
    cancelText = 'Cancel',
    extraClass = 'memoriaConfirmPop',
    onDecide = null,
    onClose = null,
} = {}) {
    const { area, curtain } = ensureMemoriaPopupArea();
    const el = document.createElement('div');
    el.className = `popupContent open typeC ${extraClass}`;
    const btnRow = decideText
        ? `<td><span class="cancelBtn se_cancel popupCloseBtn btn b_white TE"><span class="b_screen"></span>${cancelText}</span></td>
           <td><span class="decideBtn ${decideSe} btn b_pink TE"><span class="b_screen"></span>${decideText}</span></td>`
        : `<td><span class="cancelBtn se_cancel popupCloseBtn btn b_white TE"><span class="b_screen"></span>${cancelText}</span></td>`;
    el.innerHTML = `
      <div class="popupInner">
        <span class="closeDefault se_cancel popupCloseBtn TE"></span>
        <p class="popupTitle common_title">${title}</p>
        <div class="popupTextArea"><div class="popupTextInner">${html}</div></div>
        <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
          <tr>${btnRow}</tr>
        </table>
      </div>
    `;
    area.appendChild(el);
    scaleMemoriaPopupInner(el.querySelector('.popupInner'));

    const close = () => {
        el.remove();
        if (!area.querySelector('.popupContent.open') && curtain) curtain.classList.remove('show');
        onClose?.();
    };

    el.addEventListener('click', (e) => {
        if (e.target.closest('.popupCloseBtn')) {
            e.preventDefault();
            close();
            return;
        }
        if (e.target.closest('.decideBtn')) {
            e.preventDefault();
            close();
            onDecide?.();
        }
    });
}

const EQUIP_DECK_LABELS = Object.freeze({
    quest: 'Quest Teams',
    support: 'Support Team',
    arena: 'Mirrors Team',
    pieceSet: 'Memoria Set',
});

/**
 * Exact 2-step "Equipped Memoria" unequip caution popup used by Sell, Vault, and Compose material select.
 */
export function openEquippedCautionPopup({ reasonLine, equipDeck = [], onUnequip }) {
    const badges = (equipDeck || [])
        .map((k) => EQUIP_DECK_LABELS[k] || k)
        .map((lbl) => `<span class="c_purple">${lbl}</span>`)
        .join('');

    openMemoriaConfirmPopup({
        title: 'Equipped Memoria',
        extraClass: 'sellCautionPop',
        html: `${reasonLine}<br>This Memoria will be unequipped from all Teams.
               <dl class="common_dl"><dt>Equipped</dt><dd>${badges || '<span class="c_purple">Team</span>'}</dd></dl>`,
        decideText: 'OK',
        cancelText: 'Cancel',
        onDecide: () => {
            openMemoriaConfirmPopup({
                title: 'Equipped Memoria',
                extraClass: 'sellCautionPop',
                html: 'This Memoria will be unequipped from all Teams.<br>Are you sure?',
                decideText: 'Remove',
                cancelText: 'Cancel',
                onDecide: () => onUnequip?.(),
            });
        },
    });
}
