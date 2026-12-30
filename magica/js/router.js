// magica/js/router.js — Hash router for the Magia Record SPA (/magica/index.html)

import { loadViewTemplate } from './view-loader.js';
import { magicaUrl } from './paths.js';
import {
    initGlobalMenuForPage,
    collapseSideMenuForTransition,
    configureGlobalMenuForMyPage
} from './home-menu.js';
import { hasActiveStageModels } from './engine/l2d-stage.js';
import { enterMyPage, leaveMyPage } from './mypage.js';
import { enterBackgroundSet, leaveBackgroundSet } from './background-set.js';
import { enterCharaTop, leaveCharaTop } from './chara-top.js';
import { enterCameraTop, leaveCameraTop } from './camera-top.js';
import { enterConfigTop, leaveConfigTop } from './config-top.js';
import { enterItemListTop, leaveItemListTop } from './item-list-top.js';
import { enterShopTop, leaveShopTop } from './shop-top.js';
import { enterFormationTop, leaveFormationTop } from './formation/formation-top.js';
import { enterDeckFormation, leaveDeckFormation, handleDeckFormationBack } from './formation/deck-formation.js';
import { enterMemoriaEquip, leaveMemoriaEquip, handleMemoriaEquipBack, getMemoriaEquipBackHash, enterMemoriaSetEquip, leaveMemoriaSetEquip, getMemoriaSetEquipBackHash } from './formation/memoria-equip.js';
import { enterMemoriaTop, leaveMemoriaTop } from './memoria/memoria-top.js';
import { enterMemoriaList, leaveMemoriaList } from './memoria/memoria-list.js';
import { enterPieceArchive, leavePieceArchive, getPieceArchiveBackHash } from './memoria/piece-archive.js';
import { enterMemoriaSetList, leaveMemoriaSetList } from './memoria/memoria-set-list.js';
import { enterMemoriaCompose, leaveMemoriaCompose, handleMemoriaComposeBack, getMemoriaComposeBackHash } from './memoria/memoria-compose.js';
import { enterGachaTop, leaveGachaTop } from './gacha/gacha-top.js';
import { enterGachaAnimation, leaveGachaAnimation } from './gacha/gacha-animation.js';
import { enterGachaResult, leaveGachaResult } from './gacha/gacha-result.js';
import { enterSelectableGachaCharaSelect, leaveSelectableGachaCharaSelect } from './gacha/selectable-gacha-chara-select.js';
import { enterGachaHistory, leaveGachaHistory } from './gacha/gacha-history.js';
import { enterPresentList, leavePresentList } from './present-list.js';
import { enterMissionTop, leaveMissionTop } from './mission/mission-top.js';
import { enterDoppelMissionTop, leaveDoppelMissionTop } from './mission/doppel-mission-top.js';
import { enterPanelMissionTop, leavePanelMissionTop } from './mission/panel-mission-top.js';
import { enterCollectionTop, leaveCollectionTop } from './collection-top.js';
import { enterStoryCollection, leaveStoryCollection } from './story-collection.js';
import { enterDoppelCollection, leaveDoppelCollection } from './doppel-collection.js';
import { enterEnemyCollection, leaveEnemyCollection } from './enemy-collection.js';
import { enterMemoriaCollection, leaveMemoriaCollection } from './memoria-collection.js';
import {
    enterMagiRepo,
    leaveMagiRepo,
    enterMagiRepoDetail,
    leaveMagiRepoDetail,
    handleMagiRepoDetailBack
} from './magirepo.js';
import { enterMainQuest, leaveMainQuest, getQuestBackRouteForSection } from './main-quest.js';
import { enterSubQuest, leaveSubQuest } from './sub-quest.js';
import { enterCharaQuest, leaveCharaQuest, handleCharaQuestBack } from './chara-quest.js';
import { enterEventQuest, leaveEventQuest } from './event-quest.js';
import { enterPuellaHistoriaTop, leavePuellaHistoriaTop } from './puella-historia-top.js';
import { enterPuellaHistoriaSingleRaid, leavePuellaHistoriaSingleRaid } from './puella-historia-singleraid.js';
import { enterMainQuestBranch, leaveMainQuestBranch } from './main-quest-branch.js';
import { enterMainQuestSingleRaid, leaveMainQuestSingleRaid } from './main-quest-singleraid.js';
import { enterQuestBattleSelect, leaveQuestBattleSelect } from './quest-battle-select.js';
import { enterScene0Top, leaveScene0Top } from './scene0-top.js';
import {
    enterScene0StoryBefore,
    leaveScene0StoryBefore,
    enterScene0StoryAfter,
    leaveScene0StoryAfter,
    handleScene0StoryAfterBack
} from './scene0-story.js';
import { enterScene0SideStory, leaveScene0SideStory } from './scene0-side.js';
import { enterScene0Battle, leaveScene0Battle, handleScene0BattleBack } from './scene0-battle.js';
import { enterCharaCollection, leaveCharaCollection } from './chara-collection.js';
import { enterCharaCollectionDetail, leaveCharaCollectionDetail } from './chara-collection-detail.js';

const OPENED_FROM_ROOT_INDEX = (() => {
    try {
        const navigation = performance.getEntriesByType('navigation')[0];
        if (navigation?.type === 'reload') return false;
        if (!document.referrer) return false;
        const referrer = new URL(document.referrer);
        if (referrer.origin !== window.location.origin) return false;
        const path = referrer.pathname.replace(/\/+$/, '');
        return !path.endsWith('/magica/index.html') && (path === '' || path.endsWith('/index.html'));
    } catch {
        return false;
    }
})();

let routeGeneration = 0;
let activeRouteKey = null;
let activeRouteHash = '';
let pendingTeardown = null;
let collectionEntrySource = OPENED_FROM_ROOT_INDEX ? 'index' : 'archive';
let storyEntrySource = 'archive';
let memoriaEntrySource = 'archive';
let doppelEntrySource = 'archive';
let enemyEntrySource = 'archive';
let magiRepoEntrySource = 'story';

function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function setGlobalBackDisabled(disabled) {
    const globalBackBtn = document.getElementById('globalBackBtn');
    if (globalBackBtn) globalBackBtn.classList.toggle('off', Boolean(disabled));
}

async function playPageFadeIn(el, generation) {
    if (!el) return;
    el.classList.remove('page-fadein');
    el.style.display = 'block';
    void el.offsetWidth;
    el.classList.add('page-fadein');
    await waitMs(260);
    el.classList.remove('page-fadein');
    if (generation !== routeGeneration) return;
}

function flushPendingTeardown() {
    if (pendingTeardown) {
        const fn = pendingTeardown;
        pendingTeardown = null;
        try { fn(); } catch {}
    }
}

function isQuestFamilyRoute(routeKey) {
    return routeKey === 'MainQuest'
        || routeKey === 'SubQuest'
        || routeKey === 'CharaQuest'
        || routeKey === 'EventQuest'
        || routeKey === 'PuellaHistoriaTop'
        || routeKey === 'PuellaHistoriaSingleRaid'
        || routeKey === 'MainQuestBranch'
        || routeKey === 'MainQuestSingleRaid'
        || routeKey === 'QuestBattleSelect';
}

function resolveRouteKey(hash) {
    if (hash.startsWith('#/BackgroundSet')) return 'BackgroundSet';
    if (hash.startsWith('#/CharaListTop')) return 'CharaListTop';
    if (hash.startsWith('#/CameraTop')) return 'CameraTop';
    if (hash.startsWith('#/ConfigTop')) return 'ConfigTop';
    if (hash.startsWith('#/ItemListTop')) return 'ItemListTop';
    if (hash.startsWith('#/ShopTop')) return 'ShopTop';
    if (hash.startsWith('#/FormationTop')) return 'FormationTop';
    if (hash.startsWith('#/DeckFormation')) return 'DeckFormation';
    if (hash.startsWith('#/MemoriaSetEquip')) return 'MemoriaSetEquip';
    if (hash.startsWith('#/MemoriaSetList')) return 'MemoriaSetList';
    if (hash.startsWith('#/MemoriaEquip')) return 'MemoriaEquip';
    if (hash.startsWith('#/MemoriaCompose')) return 'MemoriaCompose';
    if (hash.startsWith('#/MemoriaList')) return 'MemoriaList';
    if (hash.startsWith('#/PieceArchive')) return 'PieceArchive';
    if (hash.startsWith('#/MemoriaTop')) return 'MemoriaTop';
    if (hash.startsWith('#/SelectableGachaCharaSelect')) return 'SelectableGachaCharaSelect';
    if (hash.startsWith('#/GachaHistory')) return 'GachaHistory';
    if (hash.startsWith('#/PresentList') || hash.startsWith('#/PresentHistory')) return 'PresentList';
    if (hash.startsWith('#/DoppelMissionTop')) return 'DoppelMissionTop';
    if (hash.startsWith('#/PanelMissionTop')) return 'PanelMissionTop';
    if (hash.startsWith('#/MissionTop')) return 'MissionTop';
    if (hash.startsWith('#/GachaAnimation')) return 'GachaAnimation';
    if (hash.startsWith('#/GachaResult')) return 'GachaResult';
    if (hash.startsWith('#/GachaTop')) return 'GachaTop';
    if (hash.startsWith('#/CollectionTop')) return 'CollectionTop';
    if (hash.startsWith('#/StoryCollection') || hash.startsWith('#/StoryPlayer')) return 'StoryCollection';
    if (hash.startsWith('#/MagiRepoDetail')) return 'MagiRepoDetail';
    if (hash.startsWith('#/MagiRepo')) return 'MagiRepo';
    if (hash.startsWith('#/PieceCollection') || hash.startsWith('#/MemoriaCollection')) return 'MemoriaCollection';
    if (hash.startsWith('#/DoppelCollection')) return 'DoppelCollection';
    if (hash.startsWith('#/EnemyCollection')) return 'EnemyCollection';
    if (hash.startsWith('#/QuestBattleSelect')) return 'QuestBattleSelect';
    if (hash.startsWith('#/PuellaHistoriaSingleRaid')) return 'PuellaHistoriaSingleRaid';
    if (hash.startsWith('#/PuellaHistoriaTop')) return 'PuellaHistoriaTop';
    if (hash.startsWith('#/MainQuestBranch')) return 'MainQuestBranch';
    if (hash.startsWith('#/MainQuestSingleRaid')) return 'MainQuestSingleRaid';
    if (hash.startsWith('#/SubQuest')) return 'SubQuest';
    if (hash.startsWith('#/CharaQuest')) return 'CharaQuest';
    if (hash.startsWith('#/EventQuest')) return 'EventQuest';
    if (hash.startsWith('#/Scene0StorySelectBeforeFilm1')) return 'Scene0StorySelectBeforeFilm1';
    if (hash.startsWith('#/Scene0StorySelectAfterFilm1')) return 'Scene0StorySelectAfterFilm1';
    if (hash.startsWith('#/Scene0SideStorySelect')) return 'Scene0SideStorySelect';
    if (hash.startsWith('#/Scene0BattleSelect')) return 'Scene0BattleSelect';
    if (hash.startsWith('#/Scene0Top')) return 'Scene0Top';
    if (hash.startsWith('#/MainQuest')) return 'MainQuest';
    if (hash.startsWith('#/CharaCollectionDetail')) return 'CharaCollectionDetail';
    if (hash.startsWith('#/CharaCollection')) return 'CharaCollection';
    return 'MyPage';
}

function isHomeFamilyRoute(routeKey) {
    return routeKey === 'MyPage'
        || routeKey === 'BackgroundSet'
        || routeKey === 'CharaListTop'
        || routeKey === 'CameraTop'
        || routeKey === 'ConfigTop'
        || routeKey === 'ItemListTop';
}

async function loadRouteTemplate(relPath, generation, ...hiddenIds) {
    const mounted = await loadViewTemplate(magicaUrl(relPath), 'ui-layer');
    if (mounted) {
        for (const id of hiddenIds) {
            const el = document.getElementById(id);
            if (!el) continue;
            if (id === 'globalMenu' || id === 'sideMenu') el.style.visibility = 'hidden';
            else el.style.display = 'none';
        }
    }
    return generation === routeGeneration;
}

function setupBackBtn() {
    const handleBack = (e) => {
        if (e) e.preventDefault();
        const globalBackBtn = document.getElementById('globalBackBtn');
        if (globalBackBtn?.classList.contains('off')) return;
        const currentHash = window.location.hash;
        if (currentHash.startsWith('#/CharaCollectionDetail')) {
            window.location.hash = '#/CharaCollection';
        } else if (currentHash.startsWith('#/CharaCollection')) {
            if (collectionEntrySource === 'archive') {
                window.location.hash = '#/CollectionTop';
            } else if (collectionEntrySource === 'index') {
                window.location.href = '../index.html';
            } else {
                window.location.hash = '#/MyPage';
            }
        } else if (currentHash.startsWith('#/StoryCollection')) {
            if (storyEntrySource === 'archive') {
                window.location.hash = '#/CollectionTop';
            } else if (storyEntrySource && storyEntrySource.startsWith('#/')) {
                window.location.hash = storyEntrySource;
            } else {
                window.location.hash = '#/MyPage';
            }
        } else if (currentHash.startsWith('#/MagiRepoDetail')) {
            if (handleMagiRepoDetailBack()) return;
            window.location.hash = '#/MagiRepo';
        } else if (currentHash.startsWith('#/MagiRepo')) {
            window.location.hash = magiRepoEntrySource === 'story' ? '#/StoryCollection' : '#/MyPage';
        } else if (currentHash.startsWith('#/PieceCollection') || currentHash.startsWith('#/MemoriaCollection')) {
            window.location.hash = memoriaEntrySource === 'archive' ? '#/CollectionTop' : '#/MyPage';
        } else if (currentHash.startsWith('#/DoppelCollection')) {
            window.location.hash = doppelEntrySource === 'archive' ? '#/CollectionTop' : '#/MyPage';
        } else if (currentHash.startsWith('#/EnemyCollection')) {
            window.location.hash = enemyEntrySource === 'archive' ? '#/CollectionTop' : '#/MyPage';
        } else if (currentHash.startsWith('#/QuestBattleSelect')) {
            const secMatch = currentHash.match(/^#\/QuestBattleSelect\/(\d+)/);
            const secId = Number(secMatch?.[1] || 0);
            window.location.hash = getQuestBackRouteForSection(secId);
        } else if (currentHash.startsWith('#/PuellaHistoriaSingleRaid')) {
            window.location.hash = '#/PuellaHistoriaTop';
        } else if (currentHash.startsWith('#/PuellaHistoriaTop')) {
            window.location.hash = '#/MainQuest';
        } else if (currentHash.startsWith('#/MainQuestBranch') || currentHash.startsWith('#/MainQuestSingleRaid')) {
            window.location.hash = '#/MainQuest';
        } else if (currentHash.startsWith('#/CharaQuest')) {
            if (handleCharaQuestBack()) return;
            window.location.hash = '#/MyPage';
        } else if (currentHash.startsWith('#/Scene0StorySelectAfterFilm1')) {
            if (handleScene0StoryAfterBack()) return;
            window.location.hash = '#/Scene0Top';
        } else if (currentHash.startsWith('#/Scene0BattleSelect')) {
            if (handleScene0BattleBack()) return;
            window.location.hash = '#/Scene0Top';
        } else if (currentHash.startsWith('#/Scene0StorySelectBeforeFilm1') || currentHash.startsWith('#/Scene0SideStorySelect')) {
            window.location.hash = '#/Scene0Top';
        } else if (currentHash.startsWith('#/Scene0Top')) {
            window.location.hash = '#/MyPage';
        } else if (currentHash.startsWith('#/MainQuest') || currentHash.startsWith('#/SubQuest') || currentHash.startsWith('#/EventQuest')) {
            window.location.hash = '#/MyPage';
        } else if (currentHash.startsWith('#/CollectionTop')) {
            window.location.hash = '#/MyPage';
        } else if (currentHash.startsWith('#/MemoriaSetEquip')) {
            window.location.hash = getMemoriaSetEquipBackHash();
        } else if (currentHash.startsWith('#/MemoriaEquip')) {
            if (handleMemoriaEquipBack()) return;
            window.location.hash = getMemoriaEquipBackHash();
        } else if (currentHash.startsWith('#/DeckFormation')) {
            if (handleDeckFormationBack()) return;
            window.location.hash = '#/FormationTop';
        } else if (currentHash.startsWith('#/FormationTop') || currentHash.startsWith('#/MemoriaTop')) {
            window.location.hash = '#/MyPage';
        } else if (currentHash.startsWith('#/MemoriaCompose')) {
            if (handleMemoriaComposeBack()) return;
            window.location.hash = getMemoriaComposeBackHash();
        } else if (currentHash.startsWith('#/PieceArchive')) {
            window.location.hash = getPieceArchiveBackHash();
        } else if (currentHash.startsWith('#/MemoriaList') || currentHash.startsWith('#/MemoriaSetList')) {
            window.location.hash = '#/MemoriaTop';
        } else if (currentHash.startsWith('#/DoppelMissionTop')) {
            window.location.hash = '#/MissionTop/DOPPELMISSION';
        } else if (currentHash.startsWith('#/PanelMissionTop')) {
            window.location.hash = '#/MissionTop/PANELMISSION';
        } else if (currentHash.startsWith('#/MissionTop')) {
            window.location.hash = '#/MyPage';
        } else if (currentHash.startsWith('#/ConfigTop') || currentHash.startsWith('#/ItemListTop') || currentHash.startsWith('#/ShopTop') || currentHash.startsWith('#/GachaTop') || currentHash.startsWith('#/PresentList') || currentHash.startsWith('#/PresentHistory')) {
            window.location.hash = '#/MyPage';
        } else if (currentHash.startsWith('#/GachaResult') || currentHash.startsWith('#/SelectableGachaCharaSelect') || currentHash.startsWith('#/GachaHistory')) {
            window.location.hash = '#/GachaTop';
        } else if (currentHash.startsWith('#/BackgroundSet')) {
            const q = currentHash.split('?')[1];
            window.location.hash = q ? `#/MyPage?${q}` : '#/MyPage';
        } else if (currentHash.startsWith('#/CharaListTop')) {
            window.location.hash = '#/MyPage';
        } else {
            window.location.hash = '#/MyPage';
        }
    };

    const globalBackBtn = document.getElementById('globalBackBtn');
    const backBtn = document.getElementById('backBtn');
    if (globalBackBtn) globalBackBtn.onclick = handleBack;
    if (backBtn) backBtn.onclick = handleBack;
}

function hideAllViews() {
    const ids = ['CharaCollection', 'StoryCollection', 'MagiRepo', 'MagiRepoDetail', 'MemoriaCollection', 'DoppelCollection', 'EnemyCollection', 'CollectionTop', 'ConfigTop', 'userItemList', 'ShopTop', 'FormationTop', 'DeckFormation', 'MemoriaEquip', 'MemoriaSetEquip', 'MemoriaTop', 'UserMemoriaList', 'PieceArchive', 'MemoriaSetList', 'MemoriaComposeTop', 'GachaTop', 'GachaResult', 'GachaHistory', 'PresentScreen', 'MissionList', 'DoppelMissionTop', 'panelMissionTop', 'SelectableGachaCharaSelect', 'cardDetail', 'MyPage', 'BackgroundSet', 'CharaTop', 'CameraTop', 'QuestMap', 'SubQuest', 'CharaQuest', 'EventQuest', 'PuellaHistoriaTop', 'PuellaHistoriaSingleRaid', 'MainQuestBranch', 'MainQuestSingleRaid', 'QuestBattleSelect', 'Scene0Top', 'Scene0StorySelectBeforeFilm1', 'Scene0StorySelectAfterFilm1', 'Scene0SideStorySelect', 'Scene0BattleSelect'];
    for (const id of ids) {
        const el = document.getElementById(id);
        if (el) {
            el.classList.remove('page-fadein');
            el.style.display = 'none';
        }
    }
}

function leaveRouteByKey(leavingRouteKey, nextRouteKey) {
    switch (leavingRouteKey) {
        case 'MyPage':
            leaveMyPage({ keepHomeCache: isHomeFamilyRoute(nextRouteKey), keepStage: true });
            break;
        case 'BackgroundSet':
            leaveBackgroundSet({ keepStage: true });
            break;
        case 'CharaListTop':
            leaveCharaTop();
            break;
        case 'CameraTop':
            leaveCameraTop({ keepStage: true });
            break;
        case 'ConfigTop':
            leaveConfigTop();
            break;
        case 'ItemListTop':
            leaveItemListTop();
            break;
        case 'ShopTop':
            leaveShopTop({ keepStage: false });
            break;
        case 'FormationTop':
            leaveFormationTop();
            break;
        case 'DeckFormation':
            leaveDeckFormation();
            break;
        case 'MemoriaEquip':
            leaveMemoriaEquip();
            break;
        case 'MemoriaSetEquip':
            leaveMemoriaSetEquip();
            break;
        case 'MemoriaTop':
            leaveMemoriaTop();
            break;
        case 'MemoriaList':
            leaveMemoriaList();
            break;
        case 'PieceArchive':
            leavePieceArchive();
            break;
        case 'MemoriaSetList':
            leaveMemoriaSetList();
            break;
        case 'MemoriaCompose':
            leaveMemoriaCompose();
            break;
        case 'GachaTop':
            leaveGachaTop();
            break;
        case 'GachaAnimation':
            leaveGachaAnimation();
            break;
        case 'GachaResult':
            leaveGachaResult();
            break;
        case 'SelectableGachaCharaSelect':
            leaveSelectableGachaCharaSelect();
            break;
        case 'GachaHistory':
            leaveGachaHistory();
            break;
        case 'PresentList':
            leavePresentList();
            break;
        case 'MissionTop':
            leaveMissionTop();
            break;
        case 'DoppelMissionTop':
            leaveDoppelMissionTop();
            break;
        case 'PanelMissionTop':
            leavePanelMissionTop();
            break;
        case 'CollectionTop':
            leaveCollectionTop({ keepStage: true });
            break;
        case 'StoryCollection':
            leaveStoryCollection();
            break;
        case 'MagiRepo':
            leaveMagiRepo();
            break;
        case 'MagiRepoDetail':
            leaveMagiRepoDetail();
            break;
        case 'MemoriaCollection':
            leaveMemoriaCollection();
            break;
        case 'DoppelCollection':
            leaveDoppelCollection();
            break;
        case 'EnemyCollection':
            leaveEnemyCollection();
            break;
        case 'MainQuest':
            leaveMainQuest();
            break;
        case 'SubQuest':
            leaveSubQuest();
            break;
        case 'CharaQuest':
            leaveCharaQuest();
            break;
        case 'EventQuest':
            leaveEventQuest();
            break;
        case 'PuellaHistoriaTop':
            leavePuellaHistoriaTop();
            break;
        case 'PuellaHistoriaSingleRaid':
            leavePuellaHistoriaSingleRaid();
            break;
        case 'MainQuestBranch':
            leaveMainQuestBranch();
            break;
        case 'MainQuestSingleRaid':
            leaveMainQuestSingleRaid();
            break;
        case 'QuestBattleSelect':
            leaveQuestBattleSelect();
            break;
        case 'Scene0Top':
            leaveScene0Top();
            break;
        case 'Scene0StorySelectBeforeFilm1':
            leaveScene0StoryBefore();
            break;
        case 'Scene0StorySelectAfterFilm1':
            leaveScene0StoryAfter();
            break;
        case 'Scene0SideStorySelect':
            leaveScene0SideStory();
            break;
        case 'Scene0BattleSelect':
            leaveScene0Battle();
            break;
        case 'CharaCollection':
            leaveCharaCollection();
            break;
        case 'CharaCollectionDetail':
            leaveCharaCollectionDetail({ keepStage: nextRouteKey !== 'CharaCollection' });
            break;
        default:
            break;
    }
    if (!isHomeFamilyRoute(nextRouteKey) && leavingRouteKey !== 'MyPage' && isHomeFamilyRoute(leavingRouteKey)) {
        // Clear any cached MyPage state when leaving the Home family entirely.
        leaveMyPage({ keepHomeCache: false, keepStage: true });
    }
}

export async function handleRoute() {
    const generation = ++routeGeneration;
    const rawHash = window.location.hash;
    const hash = (!rawHash || rawHash === '#' || rawHash === '#/') ? '#/MyPage' : rawHash;
    const uiLayer = document.getElementById('ui-layer');
    if (!uiLayer) return;

    const prevRouteKey = activeRouteKey;
    const prevRouteHash = activeRouteHash;
    const nextRouteKey = resolveRouteKey(hash);
    if (nextRouteKey === 'CharaCollection') {
        if (prevRouteKey === 'CollectionTop') {
            collectionEntrySource = 'archive';
        } else if (prevRouteKey === null && OPENED_FROM_ROOT_INDEX) {
            collectionEntrySource = 'index';
        } else if (prevRouteKey !== 'CharaCollectionDetail') {
            collectionEntrySource = 'archive';
        }
    }
    if (nextRouteKey === 'StoryCollection') {
        if (prevRouteKey === 'CollectionTop') {
            storyEntrySource = 'archive';
        } else if (prevRouteKey === 'QuestBattleSelect') {
            storyEntrySource = prevRouteHash && prevRouteHash.startsWith('#/QuestBattleSelect')
                ? prevRouteHash
                : '#/PuellaHistoriaTop';
        } else if (prevRouteKey !== 'MagiRepo') {
            storyEntrySource = 'archive';
        }
    }
    if (nextRouteKey === 'MagiRepo') {
        if (prevRouteKey === 'StoryCollection') {
            magiRepoEntrySource = 'story';
        } else if (prevRouteKey !== 'MagiRepoDetail') {
            magiRepoEntrySource = 'story';
        }
    }
    if (nextRouteKey === 'MemoriaCollection') {
        memoriaEntrySource = 'archive';
    }
    if (nextRouteKey === 'DoppelCollection') {
        doppelEntrySource = 'archive';
    }
    if (nextRouteKey === 'EnemyCollection') {
        enemyEntrySource = 'archive';
    }
    const hadLive2d = hasActiveStageModels();
    const isArchiveToHome = prevRouteKey === 'CollectionTop' && nextRouteKey === 'MyPage';
    const isArchiveToCharaCollection = prevRouteKey === 'CollectionTop' && nextRouteKey === 'CharaCollection';
    const isArchiveToStoryCollection = prevRouteKey === 'CollectionTop' && nextRouteKey === 'StoryCollection';
    const isArchiveToMemoriaCollection = prevRouteKey === 'CollectionTop' && nextRouteKey === 'MemoriaCollection';
    const isArchiveToDoppelCollection = prevRouteKey === 'CollectionTop' && nextRouteKey === 'DoppelCollection';
    const isArchiveToEnemyCollection = prevRouteKey === 'CollectionTop' && nextRouteKey === 'EnemyCollection';
    const isCharaCollectionDetailNav =
        (prevRouteKey === 'CharaCollection' && nextRouteKey === 'CharaCollectionDetail')
        || (prevRouteKey === 'CharaCollectionDetail' && nextRouteKey === 'CharaCollection');

    // Phase 1: flush any prior deferred teardown, hide outgoing page UI immediately,
    // and dim/disable #globalBackBtn during the transition (matching native tapBlock).
    flushPendingTeardown();
    const deferOutgoingTeardown = isQuestFamilyRoute(nextRouteKey) && (
        (prevRouteKey === 'MyPage' && (nextRouteKey === 'MainQuest' || nextRouteKey === 'SubQuest' || nextRouteKey === 'CharaQuest' || nextRouteKey === 'EventQuest' || nextRouteKey === 'PuellaHistoriaTop'))
        || prevRouteKey === 'SubQuest'
        || prevRouteKey === 'CharaQuest'
        || prevRouteKey === 'EventQuest'
        || prevRouteKey === 'PuellaHistoriaTop'
        || prevRouteKey === 'PuellaHistoriaSingleRaid'
        || prevRouteKey === 'MainQuestBranch'
        || prevRouteKey === 'MainQuestSingleRaid'
        || prevRouteKey === 'QuestBattleSelect'
    );
    const releaseOutgoing = () => {
        flushPendingTeardown();
    };
    if (deferOutgoingTeardown) {
        const outgoingKey = prevRouteKey;
        pendingTeardown = () => leaveRouteByKey(outgoingKey, nextRouteKey);
    } else {
        leaveRouteByKey(prevRouteKey, nextRouteKey);
    }
    hideAllViews();
    activeRouteKey = nextRouteKey;
    activeRouteHash = hash;
    if (prevRouteKey !== null) {
        collapseSideMenuForTransition();
    }

    if (isCharaCollectionDetailNav) {
        document.body.classList.remove('connecting');
    } else {
        setGlobalBackDisabled(true);
        if (!isArchiveToHome && !isArchiveToCharaCollection && !isArchiveToStoryCollection
            && !isArchiveToMemoriaCollection && !isArchiveToDoppelCollection && !isArchiveToEnemyCollection) {
            document.body.classList.add('connecting');
        }
    }
    uiLayer.classList.add('route-transitioning');

    try {
        if (nextRouteKey === 'MyPage') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MyPage')) {
                if (!await loadRouteTemplate('template/base/MyPage.html', generation, 'MyPage')) return;
            }

            await enterMyPage({
                hasStageToUnload: hadLive2d,
                fromCollectionTop: isArchiveToHome,
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    const myPageEl = document.getElementById('MyPage');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (globalBackBtn) globalBackBtn.style.display = 'none';
                    configureGlobalMenuForMyPage();
                    if (myPageEl) {
                        myPageEl.style.display = 'block';
                        myPageEl.style.visibility = 'hidden';
                    }
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'BackgroundSet') {
            if (!document.getElementById('BackgroundSet')) {
                if (!await loadRouteTemplate('template/user/BackgroundSet.html', generation, 'BackgroundSet')) return;
            }

            await enterBackgroundSet({
                hadLive2d,
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    const bgSetEl = document.getElementById('BackgroundSet');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const sideMenuEl = document.getElementById('sideMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'none';
                    if (sideMenuEl) sideMenuEl.style.visibility = 'hidden';
                    if (bgSetEl) bgSetEl.style.display = 'block';
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'CharaListTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('CharaTop')) {
                if (!await loadRouteTemplate('template/chara/CharaTop.html', generation, 'CharaTop')) return;
            }

            const urlParams = new URLSearchParams(hash.split('?')[1] || '');
            const pathMatch = hash.match(/^#\/CharaListTop\/(\d{4})\b/);
            const rawId = urlParams.get('id') || (pathMatch ? pathMatch[1] : '');
            const initialCharaId = /^\d{4}$/.test(rawId) ? Number(rawId) : undefined;

            await enterCharaTop({
                initialCharaId,
                hadLive2d,
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const charaTopEl = document.getElementById('CharaTop');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage();
                    if (charaTopEl) charaTopEl.style.display = 'block';
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'CameraTop') {
            if (!document.getElementById('CameraTop')) {
                if (!await loadRouteTemplate('template/camera/CameraTop.html', generation, 'CameraTop')) return;
            }

            const urlParams = new URLSearchParams(hash.split('?')[1] || '');
            const rawId = urlParams.get('id') || '';
            const initialCharaId = /^\d{4}$/.test(rawId) ? Number(rawId) : undefined;

            await enterCameraTop({
                initialCharaId,
                hadLive2d,
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    const cameraTopEl = document.getElementById('CameraTop');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const sideMenuEl = document.getElementById('sideMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'none';
                    if (sideMenuEl) sideMenuEl.style.visibility = 'hidden';
                    if (globalBackBtn) globalBackBtn.style.display = 'none';
                    if (cameraTopEl) cameraTopEl.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'ConfigTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('ConfigTop')) {
                if (!await loadRouteTemplate('template/config/ConfigTop.html', generation, 'ConfigTop')) return;
            }

            await enterConfigTop({
                hadLive2d,
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const configTopEl = document.getElementById('ConfigTop');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (configTopEl) configTopEl.style.display = 'block';
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'ItemListTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('userItemList')) {
                if (!await loadRouteTemplate('template/item/ItemListTop.html', generation, 'userItemList')) return;
            }

            const tabMatch = hash.match(/^#\/ItemListTop\/(item|gem|sticker)\b/i);
            const initialTab = tabMatch ? tabMatch[1].toLowerCase() : 'item';

            await enterItemListTop({
                initialTab,
                hadLive2d,
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const itemListEl = document.getElementById('userItemList');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (itemListEl) {
                        playPageFadeIn(itemListEl, generation);
                    }
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'ShopTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('ShopTop')) {
                if (!await loadRouteTemplate('template/shop/ShopTop.html', generation, 'ShopTop')) return;
            }

            const shopMatch = hash.match(/^#\/ShopTop\/(\d+)/);
            const initialShopId = shopMatch ? Number(shopMatch[1]) : null;

            await enterShopTop({
                initialShopId,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setGlobalBackDisabled(true);
                    setupBackBtn();
                },
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    const shopTopEl = document.getElementById('ShopTop');
                    if (shopTopEl) {
                        playPageFadeIn(shopTopEl, generation);
                    }
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                }
            });
        } else if (nextRouteKey === 'GachaTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('GachaTop')) {
                if (!await loadRouteTemplate('template/gacha/GachaTop.html', generation, 'GachaTop')) return;
            }

            const gachaMatch = hash.match(/^#\/GachaTop\/(\d+)/);
            const initialScheduleId = gachaMatch ? Number(gachaMatch[1]) : null;

            await enterGachaTop({
                initialScheduleId,
                hadLive2d,
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const gachaTopEl = document.getElementById('GachaTop');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (gachaTopEl) playPageFadeIn(gachaTopEl, generation);
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'GachaAnimation') {
            const homeMenuEl = document.getElementById('globalMenu');
            const globalBackBtn = document.getElementById('globalBackBtn');
            if (homeMenuEl) homeMenuEl.style.display = 'none';
            if (globalBackBtn) globalBackBtn.style.display = 'none';
            document.body.classList.remove('connecting');
            uiLayer.classList.remove('route-transitioning');
            await enterGachaAnimation();
        } else if (nextRouteKey === 'SelectableGachaCharaSelect') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('SelectableGachaCharaSelect')) {
                if (!await loadRouteTemplate('template/gacha/SelectableGachaCharaSelect.html', generation, 'SelectableGachaCharaSelect')) return;
            }
            const selMatch = hash.match(/^#\/SelectableGachaCharaSelect\/(\d+)/);
            const initialScheduleId = selMatch ? Number(selMatch[1]) : 2052;
            const homeMenuEl = document.getElementById('globalMenu');
            const globalBackBtn = document.getElementById('globalBackBtn');
            if (homeMenuEl) homeMenuEl.style.display = 'block';
            initGlobalMenuForPage({ showHelp: false, showMenu: false });
            if (globalBackBtn) globalBackBtn.style.display = 'none';
            await enterSelectableGachaCharaSelect({ initialScheduleId });
            if (generation !== routeGeneration) return;
            document.body.classList.remove('connecting');
            const selEl = document.getElementById('SelectableGachaCharaSelect');
            if (selEl) playPageFadeIn(selEl, generation);
            uiLayer.classList.remove('route-transitioning');
        } else if (nextRouteKey === 'GachaHistory') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('GachaHistory')) {
                if (!await loadRouteTemplate('template/present/GachaHistory.html', generation, 'GachaHistory')) return;
            }
            const homeMenuEl = document.getElementById('globalMenu');
            const globalBackBtn = document.getElementById('globalBackBtn');
            if (homeMenuEl) homeMenuEl.style.display = 'block';
            initGlobalMenuForPage({ showHelp: false });
            if (globalBackBtn) globalBackBtn.style.display = 'block';
            setupBackBtn();
            await enterGachaHistory();
            if (generation !== routeGeneration) return;
            document.body.classList.remove('connecting');
            const histEl = document.getElementById('GachaHistory');
            if (histEl) playPageFadeIn(histEl, generation);
            uiLayer.classList.remove('route-transitioning');
        } else if (nextRouteKey === 'PresentList') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('PresentScreen')) {
                if (!await loadRouteTemplate('template/present/PresentList.html', generation, 'PresentScreen')) return;
            }
            const homeMenuEl = document.getElementById('globalMenu');
            const globalBackBtn = document.getElementById('globalBackBtn');
            if (homeMenuEl) homeMenuEl.style.display = 'block';
            initGlobalMenuForPage({ showHelp: false });
            if (globalBackBtn) globalBackBtn.style.display = 'block';
            setupBackBtn();
            const initialTab = hash.startsWith('#/PresentHistory') ? 'history' : 'list';
            await enterPresentList({ tab: initialTab });
            if (generation !== routeGeneration) return;
            document.body.classList.remove('connecting');
            const presEl = document.getElementById('PresentScreen');
            if (presEl) playPageFadeIn(presEl, generation);
            uiLayer.classList.remove('route-transitioning');
        } else if (nextRouteKey === 'GachaResult') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('GachaResult')) {
                if (!await loadRouteTemplate('template/gacha/GachaResult.html', generation, 'GachaResult')) return;
            }
            const homeMenuEl = document.getElementById('globalMenu');
            const globalBackBtn = document.getElementById('globalBackBtn');
            if (homeMenuEl) homeMenuEl.style.display = 'none';
            if (globalBackBtn) globalBackBtn.style.display = 'none';
            setupBackBtn();
            await enterGachaResult();
            if (generation !== routeGeneration) return;
            document.body.classList.remove('connecting');
            const gachaResEl = document.getElementById('GachaResult');
            if (gachaResEl) playPageFadeIn(gachaResEl, generation);
            uiLayer.classList.remove('route-transitioning');
        } else if (nextRouteKey === 'CollectionTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('CollectionTop')) {
                if (!await loadRouteTemplate('template/collection/CollectionTop.html', generation, 'CollectionTop')) return;
            }

            await enterCollectionTop({
                hadLive2d,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setGlobalBackDisabled(true);
                    setupBackBtn();
                },
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    const collectionTopEl = document.getElementById('CollectionTop');
                    if (collectionTopEl) collectionTopEl.style.display = 'block';
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                }
            });
        } else if (nextRouteKey === 'StoryCollection') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('StoryCollection')) {
                if (!await loadRouteTemplate('template/collection/StoryCollection.html', generation, 'StoryCollection')) return;
            }

            await enterStoryCollection({
                hadLive2d,
                fromCollectionTop: isArchiveToStoryCollection,
                fromMagiRepo: prevRouteKey === 'MagiRepo',
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const storyCollectionEl = document.getElementById('StoryCollection');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (storyCollectionEl) storyCollectionEl.style.display = 'block';
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'MemoriaCollection') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MemoriaCollection')) {
                if (!await loadRouteTemplate('template/collection/MemoriaCollection.html', generation, 'MemoriaCollection')) return;
            }

            await enterMemoriaCollection({
                hadLive2d,
                fromCollectionTop: isArchiveToMemoriaCollection,
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const memoriaEl = document.getElementById('MemoriaCollection');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (memoriaEl) memoriaEl.style.display = 'block';
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'DoppelCollection') {
            if (!document.getElementById('DoppelCollection')) {
                if (!await loadRouteTemplate('template/collection/DoppelCollection.html', generation, 'DoppelCollection')) return;
            }

            await enterDoppelCollection({
                hadLive2d,
                fromCollectionTop: isArchiveToDoppelCollection,
                onBackToHub: () => {
                    window.location.hash = doppelEntrySource === 'archive' ? '#/CollectionTop' : '#/MyPage';
                },
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const doppelEl = document.getElementById('DoppelCollection');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const sideMenuEl = document.getElementById('sideMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'none';
                    if (sideMenuEl) sideMenuEl.style.visibility = 'hidden';
                    if (globalBackBtn) globalBackBtn.style.display = 'none';
                    if (doppelEl) doppelEl.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'EnemyCollection') {
            if (!document.getElementById('EnemyCollection')) {
                if (!await loadRouteTemplate('template/collection/EnemyCollection.html', generation, 'EnemyCollection')) return;
            }

            await enterEnemyCollection({
                hadLive2d,
                fromCollectionTop: isArchiveToEnemyCollection,
                onBackToHub: () => {
                    window.location.hash = enemyEntrySource === 'archive' ? '#/CollectionTop' : '#/MyPage';
                },
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const enemyEl = document.getElementById('EnemyCollection');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const sideMenuEl = document.getElementById('sideMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'none';
                    if (sideMenuEl) sideMenuEl.style.visibility = 'hidden';
                    if (globalBackBtn) globalBackBtn.style.display = 'none';
                    if (enemyEl) enemyEl.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'MainQuest') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('QuestMap')) {
                if (!await loadRouteTemplate('template/quest/MainQuest.html', generation, 'QuestMap')) return;
            }

            await enterMainQuest({
                fromRoute: prevRouteKey,
                releaseOutgoing,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setGlobalBackDisabled(true);
                    setupBackBtn();
                },
                onReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const questMapEl = document.getElementById('QuestMap');
                    await playPageFadeIn(questMapEl, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                }
            });
        } else if (nextRouteKey === 'SubQuest') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('SubQuest')) {
                if (!await loadRouteTemplate('template/quest/SubQuest.html', generation, 'SubQuest')) return;
            }

            await enterSubQuest({
                fromRoute: prevRouteKey,
                releaseOutgoing,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setGlobalBackDisabled(true);
                    setupBackBtn();
                },
                onReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const subQuestEl = document.getElementById('SubQuest');
                    await playPageFadeIn(subQuestEl, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                }
            });
        } else if (nextRouteKey === 'CharaQuest') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('CharaQuest')) {
                if (!await loadRouteTemplate('template/quest/CharaQuest.html', generation, 'CharaQuest')) return;
            }

            await enterCharaQuest({
                fromRoute: prevRouteKey,
                releaseOutgoing,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setGlobalBackDisabled(true);
                    setupBackBtn();
                },
                onReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const charaQuestEl = document.getElementById('CharaQuest');
                    await playPageFadeIn(charaQuestEl, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                }
            });
        } else if (nextRouteKey === 'EventQuest') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('EventQuest')) {
                if (!await loadRouteTemplate('template/quest/EventQuest.html', generation, 'EventQuest')) return;
            }

            await enterEventQuest({
                fromRoute: prevRouteKey,
                releaseOutgoing,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setGlobalBackDisabled(true);
                    setupBackBtn();
                },
                onReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const eventQuestEl = document.getElementById('EventQuest');
                    await playPageFadeIn(eventQuestEl, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                }
            });
        } else if (nextRouteKey === 'PuellaHistoriaTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('PuellaHistoriaTop')) {
                if (!await loadRouteTemplate('template/quest/PuellaHistoriaTop.html', generation, 'PuellaHistoriaTop')) return;
            }

            await enterPuellaHistoriaTop({
                fromRoute: prevRouteKey,
                releaseOutgoing,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setGlobalBackDisabled(true);
                    setupBackBtn();
                },
                onReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const phEl = document.getElementById('PuellaHistoriaTop');
                    await playPageFadeIn(phEl, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                }
            });
        } else if (nextRouteKey === 'PuellaHistoriaSingleRaid') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('PuellaHistoriaSingleRaid')) {
                if (!await loadRouteTemplate('template/quest/PuellaHistoriaSingleRaid.html', generation, 'PuellaHistoriaSingleRaid')) return;
            }

            await enterPuellaHistoriaSingleRaid({
                fromRoute: prevRouteKey,
                releaseOutgoing,
                onRevealChrome: async () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const phRaidEl = document.getElementById('PuellaHistoriaSingleRaid');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setGlobalBackDisabled(true);
                    setupBackBtn();
                    await playPageFadeIn(phRaidEl, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                }
            });
        } else if (nextRouteKey === 'MainQuestBranch') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MainQuestBranch')) {
                if (!await loadRouteTemplate('template/quest/MainQuestBranch.html', generation, 'MainQuestBranch')) return;
            }

            await enterMainQuestBranch({
                routeHash: hash,
                fromRoute: prevRouteKey,
                releaseOutgoing,
                onRevealChrome: async () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const branchEl = document.getElementById('MainQuestBranch');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setGlobalBackDisabled(true);
                    setupBackBtn();
                    await playPageFadeIn(branchEl, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                }
            });
        } else if (nextRouteKey === 'MainQuestSingleRaid') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MainQuestSingleRaid')) {
                if (!await loadRouteTemplate('template/quest/MainQuestSingleRaid.html', generation, 'MainQuestSingleRaid')) return;
            }

            await enterMainQuestSingleRaid({
                routeHash: hash,
                fromRoute: prevRouteKey,
                releaseOutgoing,
                onRevealChrome: async () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const raidEl = document.getElementById('MainQuestSingleRaid');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setGlobalBackDisabled(true);
                    setupBackBtn();
                    await playPageFadeIn(raidEl, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                }
            });
        } else if (nextRouteKey === 'QuestBattleSelect') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('QuestBattleSelect')) {
                if (!await loadRouteTemplate('template/quest/QuestBattleSelect.html', generation, 'QuestBattleSelect')) return;
            }

            const pathMatch = hash.match(/^#\/QuestBattleSelect\/(\d+)/);
            const urlParams = new URLSearchParams(hash.split('?')[1] || '');
            const sectionId = Number(pathMatch?.[1] || urlParams.get('sectionId') || 0);

            await enterQuestBattleSelect({
                sectionId,
                fromRoute: prevRouteKey,
                releaseOutgoing,
                onConnectingDone: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setGlobalBackDisabled(true);
                    setupBackBtn();
                },
                onReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const battleSelectEl = document.getElementById('QuestBattleSelect');
                    await playPageFadeIn(battleSelectEl, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                }
            });
        } else if (nextRouteKey === 'Scene0Top'
            || nextRouteKey === 'Scene0StorySelectBeforeFilm1'
            || nextRouteKey === 'Scene0StorySelectAfterFilm1'
            || nextRouteKey === 'Scene0SideStorySelect'
            || nextRouteKey === 'Scene0BattleSelect') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }

            const scene0RouteMap = {
                Scene0Top: {
                    tpl: 'template/quest/scene0/Scene0Top.html',
                    id: 'Scene0Top',
                    enter: enterScene0Top,
                },
                Scene0StorySelectBeforeFilm1: {
                    tpl: 'template/quest/scene0/Scene0StoryBefore.html',
                    id: 'Scene0StorySelectBeforeFilm1',
                    enter: enterScene0StoryBefore,
                },
                Scene0StorySelectAfterFilm1: {
                    tpl: 'template/quest/scene0/Scene0StoryAfter.html',
                    id: 'Scene0StorySelectAfterFilm1',
                    enter: enterScene0StoryAfter,
                },
                Scene0SideStorySelect: {
                    tpl: 'template/quest/scene0/Scene0SideStory.html',
                    id: 'Scene0SideStorySelect',
                    enter: enterScene0SideStory,
                },
                Scene0BattleSelect: {
                    tpl: 'template/quest/scene0/Scene0Battle.html',
                    id: 'Scene0BattleSelect',
                    enter: enterScene0Battle,
                },
            };
            const cfg = scene0RouteMap[nextRouteKey];
            if (!document.getElementById(cfg.id)) {
                if (!await loadRouteTemplate(cfg.tpl, generation, cfg.id)) return;
            }

            const viewEl = document.getElementById(cfg.id);
            const homeMenuEl = document.getElementById('globalMenu');
            const globalBackBtn = document.getElementById('globalBackBtn');

            const onReveal = async () => {
                if (generation !== routeGeneration) return;
                document.body.classList.remove('connecting');
                if (homeMenuEl) homeMenuEl.style.display = 'block';
                initGlobalMenuForPage({ showHelp: false });
                if (globalBackBtn) globalBackBtn.style.display = 'block';
                setGlobalBackDisabled(true);
                setupBackBtn();
                await playPageFadeIn(viewEl, generation);
                if (generation !== routeGeneration) return;
                uiLayer.classList.remove('route-transitioning');
                setGlobalBackDisabled(false);
            };

            await cfg.enter({ onReveal });
        } else if (nextRouteKey === 'FormationTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('FormationTop')) {
                if (!await loadRouteTemplate('template/formation/FormationTop.html', generation, 'FormationTop')) return;
            }

            await enterFormationTop({
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const el = document.getElementById('FormationTop');
                    setGlobalBackDisabled(true);
                    await playPageFadeIn(el, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                },
            });
        } else if (nextRouteKey === 'DeckFormation') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('DeckFormation')) {
                if (!await loadRouteTemplate('template/formation/DeckFormation.html', generation, 'DeckFormation')) return;
            }

            const catMatch = hash.match(/^#\/DeckFormation\/([a-zA-Z0-9_-]+)/);
            const category = (catMatch?.[1] || 'quest').toLowerCase();

            await enterDeckFormation({
                category,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    // Matches GlobalMenuView.pagePerHandler: hide #status on DeckFormation
                    document.querySelector('#globalMenu #status')?.classList.add('noneDisp');
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const el = document.getElementById('DeckFormation');
                    setGlobalBackDisabled(true);
                    await playPageFadeIn(el, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                },
            });
        } else if (nextRouteKey === 'MemoriaEquip') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MemoriaEquip')) {
                if (!await loadRouteTemplate('template/formation/MemoriaEquip.html', generation, 'MemoriaEquip')) return;
            }

            await enterMemoriaEquip({
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const el = document.getElementById('MemoriaEquip');
                    setGlobalBackDisabled(true);
                    await playPageFadeIn(el, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                },
            });
        } else if (nextRouteKey === 'MemoriaSetEquip') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MemoriaSetEquip')) {
                if (!await loadRouteTemplate('template/formation/MemoriaSetEquip.html', generation, 'MemoriaSetEquip')) return;
            }

            await enterMemoriaSetEquip({
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const el = document.getElementById('MemoriaSetEquip');
                    setGlobalBackDisabled(true);
                    await playPageFadeIn(el, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                },
            });
        } else if (nextRouteKey === 'MemoriaTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MemoriaTop')) {
                if (!await loadRouteTemplate('template/memoria/MemoriaTop.html', generation, 'MemoriaTop')) return;
            }

            await enterMemoriaTop({
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const el = document.getElementById('MemoriaTop');
                    setGlobalBackDisabled(true);
                    await playPageFadeIn(el, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                },
            });
        } else if (nextRouteKey === 'MemoriaList') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('UserMemoriaList')) {
                if (!await loadRouteTemplate('template/memoria/UserMemoriaList.html', generation, 'UserMemoriaList')) return;
            }

            const modeMatch = hash.match(/^#\/MemoriaList\/([a-zA-Z0-9_-]+)/);
            const listMode = modeMatch?.[1] || 'list';

            await enterMemoriaList({
                mode: listMode,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const el = document.getElementById('UserMemoriaList');
                    setGlobalBackDisabled(true);
                    await playPageFadeIn(el, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                },
            });
        } else if (nextRouteKey === 'PieceArchive') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('PieceArchive')) {
                if (!await loadRouteTemplate('template/memoria/PieceArchive.html', generation, 'PieceArchive')) return;
            }

            const archMatch = hash.match(/^#\/PieceArchive\/([a-zA-Z0-9_-]+)/);
            const archMode = archMatch?.[1] || 'normal';

            await enterPieceArchive({
                mode: archMode,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const el = document.getElementById('PieceArchive');
                    setGlobalBackDisabled(true);
                    await playPageFadeIn(el, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                },
            });
        } else if (nextRouteKey === 'MemoriaSetList') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MemoriaSetList')) {
                if (!await loadRouteTemplate('template/memoria/MemoriaSetList.html', generation, 'MemoriaSetList')) return;
            }

            await enterMemoriaSetList({
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const el = document.getElementById('MemoriaSetList');
                    setGlobalBackDisabled(true);
                    await playPageFadeIn(el, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                },
            });
        } else if (nextRouteKey === 'MemoriaCompose') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MemoriaComposeTop')) {
                if (!await loadRouteTemplate('template/memoria/MemoriaComposeTop.html', generation, 'MemoriaComposeTop')) return;
            }

            const compMatch = hash.match(/^#\/MemoriaCompose\/([a-zA-Z0-9_-]+)/);
            const compMode = (compMatch?.[1] || 'compose').toLowerCase();

            await enterMemoriaCompose({
                mode: compMode,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: async () => {
                    if (generation !== routeGeneration) return;
                    const el = document.getElementById('MemoriaComposeTop');
                    setGlobalBackDisabled(true);
                    await playPageFadeIn(el, generation);
                    if (generation !== routeGeneration) return;
                    uiLayer.classList.remove('route-transitioning');
                    setGlobalBackDisabled(false);
                },
            });
        } else if (nextRouteKey === 'MagiRepo') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MagiRepo')) {
                if (!await loadRouteTemplate('template/collection/MagiRepo.html', generation, 'MagiRepo')) return;
            }

            await enterMagiRepo({
                hadLive2d,
                fromDetail: prevRouteKey === 'MagiRepoDetail',
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const magiRepoEl = document.getElementById('MagiRepo');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (magiRepoEl) magiRepoEl.style.display = 'block';
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'MagiRepoDetail') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MagiRepoDetail')) {
                if (!await loadRouteTemplate('template/collection/MagiRepoDetail.html', generation, 'MagiRepoDetail')) return;
            }

            const detailMatch = hash.match(/^#\/MagiRepoDetail\/(\d+)\/(\d+)/);
            const part = Number(detailMatch?.[1]) || 1;
            const number = Number(detailMatch?.[2]) || 1;

            await enterMagiRepoDetail({
                part,
                number,
                hadLive2d,
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const detailEl = document.getElementById('MagiRepoDetail');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (detailEl) detailEl.style.display = 'block';
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'MissionTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('MissionList')) {
                if (!await loadRouteTemplate('template/mission/MissionTop.html', generation, 'MissionList')) return;
            }

            const dispMatch = hash.match(/^#\/MissionTop\/([^?#]+)/);
            const dispId = dispMatch ? decodeURIComponent(dispMatch[1]) : null;

            await enterMissionTop({
                dispId,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const missionEl = document.getElementById('MissionList');
                    if (missionEl) playPageFadeIn(missionEl, generation);
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'DoppelMissionTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('DoppelMissionTop')) {
                if (!await loadRouteTemplate('template/mission/DoppelMissionTop.html', generation, 'DoppelMissionTop')) return;
            }

            const charaMatch = hash.match(/^#\/DoppelMissionTop\/(\d+)/);
            const charaId = Number(charaMatch?.[1] || 1001);

            await enterDoppelMissionTop({
                charaId,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const doppelEl = document.getElementById('DoppelMissionTop');
                    if (doppelEl) playPageFadeIn(doppelEl, generation);
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'PanelMissionTop') {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('panelMissionTop')) {
                if (!await loadRouteTemplate('template/mission/PanelMissionTop.html', generation, 'panelMissionTop')) return;
            }

            const panelMatch = hash.match(/^#\/PanelMissionTop\/(\d+)/);
            const panelId = Number(panelMatch?.[1] || 68);

            await enterPanelMissionTop({
                panelId,
                onReadyChrome: () => {
                    if (generation !== routeGeneration) return;
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: true });
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                },
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    const panelEl = document.getElementById('panelMissionTop');
                    if (panelEl) playPageFadeIn(panelEl, generation);
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else if (nextRouteKey === 'CharaCollectionDetail') {
            if (!document.getElementById('cardDetail')) {
                if (!await loadRouteTemplate('template/collection/CharaCollectionDetail.html', generation, 'cardDetail')) return;
            }

            const urlParams = new URLSearchParams(hash.split('?')[1] || '');
            const charaId = Number(urlParams.get('id')) || 1001;

            await enterCharaCollectionDetail({
                charaId,
                hadLive2d,
                fromCollection: prevRouteKey === 'CharaCollection',
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    const charaDetailEl = document.getElementById('cardDetail');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const sideMenuEl = document.getElementById('sideMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'none';
                    if (sideMenuEl) sideMenuEl.style.visibility = 'hidden';
                    if (charaDetailEl) charaDetailEl.style.display = 'block';
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        } else {
            if (!document.getElementById('globalMenu')) {
                if (!await loadRouteTemplate('template/base/GlobalMenu.html', generation, 'globalMenu', 'sideMenu')) return;
            }
            if (!document.getElementById('CharaCollection')) {
                if (!await loadRouteTemplate('template/collection/CharaCollection.html', generation, 'CharaCollection')) return;
            }

            await enterCharaCollection({
                hadLive2d: prevRouteKey === 'CharaCollectionDetail' ? false : hadLive2d,
                fromCollectionTop: isArchiveToCharaCollection,
                fromDetail: prevRouteKey === 'CharaCollectionDetail',
                onBeforeReveal: () => {
                    if (generation !== routeGeneration) return;
                    document.body.classList.remove('connecting');
                    const charaCollectionEl = document.getElementById('CharaCollection');
                    const homeMenuEl = document.getElementById('globalMenu');
                    const globalBackBtn = document.getElementById('globalBackBtn');
                    if (homeMenuEl) homeMenuEl.style.display = 'block';
                    initGlobalMenuForPage({ showHelp: false });
                    if (charaCollectionEl) charaCollectionEl.style.display = 'block';
                    if (globalBackBtn) globalBackBtn.style.display = 'block';
                    setupBackBtn();
                    uiLayer.classList.remove('route-transitioning');
                }
            });
        }
    } finally {
        if (generation === routeGeneration) {
            flushPendingTeardown();
            uiLayer.classList.remove('route-transitioning');
            setGlobalBackDisabled(false);
        }
    }
}

export function initRouter() {
    window.addEventListener('hashchange', () => {
        handleRoute().catch((e) => console.error('[router] Route change failed:', e));
    });
    return handleRoute();
}
