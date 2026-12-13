import './style.css';
import * as THREE from 'three';
import { computeAdsPresentation } from './core/adsAlignment.ts';
import { CameraRig } from './core/cameraRig.ts';
import { DynamicAimController } from './core/dynamicAim.ts';
import { FeelDirector } from './core/feelDirector.ts';
import {
  AdaptiveResolutionGovernor,
  computeFrameStep,
  tryArmHitstop,
} from './core/framePacer.ts';
import {
  formatBestTime,
  loadCareerStats,
  recordEndlessRun,
  recordSoloRun,
  saveCareerStats,
} from './core/careerStats.ts';
import {
  EndlessModeController,
  type EndlessModifierId,
} from './core/endlessMode.ts';
import { SetpieceDirector } from './core/setpieceDirector.ts';
import type { SafeRuntimeState } from './core/safePuzzles.ts';
import { HudTelemetry } from './core/hudTelemetry.ts';
import { buildBuckshotSpreadRays } from './core/shotgunBallistics.ts';
import { SimSnapshot } from './core/simSnapshot.ts';
import { getEnemyArchetype } from './core/enemyArchetypes.ts';
import { shouldShowRotatePrompt } from './core/mobileViewport.ts';
import {
  EXTRACTION_GATE_X,
  EXTRACTION_GATE_Z,
  ScareDirector,
  formatExtractionCountdown,
  pickAmbushSpawnPoints,
  type ScareCommand,
} from './core/scareDirector.ts';
import { ASYLUM_NAV_NODES } from './core/zombieNavigation.ts';
import {
  CRAFT_RECIPES,
  UPGRADE_DEFS,
  SurvivalCraftingState,
  computeEnemySalvageDrop,
  type CraftRecipeId,
  type UpgradeId,
} from './core/survivalCrafting.ts';
import {
  ARC_TRAP_RADIUS,
  computeBossHudState,
} from './core/bossEncounter.ts';
import { evaluateSurvivalDebrief } from './core/survivalDebrief.ts';
import { getWeaponProfile, type WeaponId } from './core/weaponProfiles.ts';
import { AssetStore } from './engine/assets.ts';
import { WarehouseAudioEngine } from './engine/audio.ts';
import { BodycamPostPipeline } from './engine/bodycamPost.ts';
import { SharedFxLight } from './engine/fxLightPool.ts';
import { PRESET_CONFIGS, type GraphicsPreset } from './engine/presets.ts';
import { createUnifiedRenderer } from './engine/renderer.ts';
import { initWasmSimulation } from './engine/wasmBridge.ts';
import type { WebGpuBodycamPostPipeline } from './engine/webgpuBodycamPost.ts';
import { BallisticsFxManager } from './game/ballisticsFx.ts';
import { ExplosionManager } from './game/explosionManager.ts';
import { TacticalInput, type InputCallbacks } from './game/input.ts';
import { MobileTouchControls } from './game/mobileControls.ts';
import { RifleViewmodel } from './game/rifleViewmodel.ts';
import {
  loadSettings,
  saveSettings,
  type PlayerSettings,
} from './game/settings.ts';
import { ArcTrapManager } from './horror/arcTrapManager.ts';
import { AsylumMap } from './horror/asylumMap.ts';
import { buildAsylumWorld } from './horror/asylumWorld.ts';
import { BloodFxManager } from './horror/bloodFx.ts';
import { EnjoymentWorldManager } from './horror/enjoymentWorldManager.ts';
import { SalvageManager } from './horror/salvageManager.ts';
import { StoryManager } from './horror/storyManager.ts';
import { ZombieManager } from './horror/zombieManager.ts';

function formatTimer(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

function formatClock(elapsed: number): string {
  const baseSec = 2 * 3600 + 14 * 60 + Math.floor(elapsed);
  const h = Math.floor((baseSec / 3600) % 24);
  const m = Math.floor((baseSec / 60) % 60);
  const s = baseSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

async function boot(): Promise<void> {
  const bootScreen = document.getElementById('boot-screen')!;
  const bootStatus = document.getElementById('boot-status')!;
  const bootPct = document.getElementById('boot-pct')!;
  const bootBar = document.getElementById('boot-progress')!;
  const bootTip = document.getElementById('boot-tip')!;

  const survivalTips = [
    '“Body shots barely slow the afflicted. Sever their knees to cripple them, or steady your breath for a calm cranial shot.”',
    '“Stand still before firing — your sights tighten to pinpoint precision. Sprinting opens your spread and drains your breath.”',
    '“Fuel barrels stationed at ward chokepoints can erase a horde with a single Makarov round.”',
    '“Restore Breakers A in Isolation Ward B and B in the Surgery Wing to unseal the North Morgue.”',
  ];

  const setBootProgress = (stepIdx: number, pct: number, label: string) => {
    bootStatus.textContent = label;
    bootPct.textContent = `${Math.round(pct)}%`;
    bootBar.style.width = `${pct}%`;
    bootTip.textContent = survivalTips[stepIdx % survivalTips.length];
  };

  let settings: PlayerSettings = loadSettings();
  let careerStats = loadCareerStats();

  const canvas = document.getElementById('viewport') as HTMLCanvasElement;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    settings.baseFov,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.05,
    180
  );
  camera.rotation.order = 'YXZ';
  scene.add(camera);

  setBootProgress(0, 12, 'THREADING EVIDENCE REEL 04');
  const unified = await createUnifiedRenderer(canvas, settings.preset);
  camera.far = unified.isMobileGpu ? 110 : 140;
  camera.updateProjectionMatrix();
  let activePreset = PRESET_CONFIGS[settings.preset];
  const resGovernor = new AdaptiveResolutionGovernor({
    minScale: unified.isMobileGpu ? 0.68 : 0.74,
    slowFrameMs: unified.isMobileGpu ? 24.0 : 25.0,
    fastFrameMs: 17.2,
    downHoldSec: 1.4,
    upHoldSec: 2.5,
  });

  let glPost: BodycamPostPipeline | null = null;
  let gpuPost: WebGpuBodycamPostPipeline | null = null;
  if (unified.webglRenderer) {
    glPost = new BodycamPostPipeline(unified.webglRenderer, unified.isMobileGpu);
  } else if (unified.webgpuRenderer) {
    const { WebGpuBodycamPostPipeline: GpuPostCtor } = await import(
      './engine/webgpuBodycamPost.ts'
    );
    gpuPost = new GpuPostCtor(unified.webgpuRenderer, scene, camera);
  }

  setBootProgress(1, 24, 'CALIBRATING BODYCAM OPTICS');
  const [wasmRes, bloodFx] = await Promise.all([
    initWasmSimulation(),
    BloodFxManager.create(scene),
  ]);
  if (!wasmRes.engine) {
    bootStatus.textContent = `TAPE CORE ERROR (${wasmRes.status.toUpperCase()})`;
    return;
  }
  const sim = wasmRes.engine;
  const wasmMemory = wasmRes.memory;
  const feelDirector = new FeelDirector();

  setBootProgress(2, 46, 'UNSEALING ST. JUDE PERIMETER');
  const assets = new AssetStore(unified.maxAnisotropy);
  const fxLight = new SharedFxLight(scene);
  const salvage = new SalvageManager(scene);
  const arcTraps = new ArcTrapManager(scene, fxLight);
  const [world, zombies, viewmodel] = await Promise.all([
    buildAsylumWorld(scene, sim, assets, bloodFx, unified.isMobileGpu),
    ZombieManager.create(scene, assets),
    RifleViewmodel.create(scene, assets, unified.isMobileGpu),
  ]);
  const enjoyment = new EnjoymentWorldManager(scene, sim, fxLight);

  setBootProgress(3, 72, 'RECOVERING WARD EVIDENCE');
  const [story, explosions] = await Promise.all([
    StoryManager.create(scene, assets, world.morgueDoorColliderId),
    ExplosionManager.create(scene, assets, world.barrelSpawns, fxLight),
  ]);
  zombies.syncWithSim(sim);
  const ballistics = new BallisticsFxManager(scene);
  scene.add(viewmodel.rootPivot);
  const audio = new WarehouseAudioEngine();

  // Default firearm & initial spawn inside south arrival road facing iron gate
  sim.set_difficulty?.(settings.difficulty);
  sim.set_player_pose(0, 0, 64, 0);
  sim.set_weapon_kind(settings.weaponKind);
  viewmodel.setWeaponKind(settings.weaponKind, true);
  viewmodel.setFlashlightQuality(activePreset.flashlightShadows, activePreset.shadowMapSize);
  viewmodel.toggleFlashlight(true);

  const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

  if (!unified.isSoftwareGl) {
    setBootProgress(4, 84, 'DEVELOPING EXPOSURE PLATES');
    world.setWarmupVisible(true);
    zombies.setWarmupVisible(true);
    explosions.setWarmupVisible(true);
    ballistics.setWarmupVisible(true);
    bloodFx.setWarmupVisible(true);
    story.setWarmupVisible(true);
    viewmodel.setWarmupVisible(true);
    await nextFrame();
    await unified.precompile(scene, camera);
    glPost?.precompile();

    setBootProgress(4, 93, 'SYNCHRONIZING 02:14 SIGNAL');
    camera.position.set(0, 2.2, 56);
    camera.lookAt(0, 1.8, 10);
    for (let w = 0; w < 2; w++) {
      await nextFrame();
      if (activePreset.postFx && glPost) {
        glPost.render(scene, camera, 0, 0, 0, 0, 0, 0, 0, settings.distortion, 0);
      } else if (activePreset.postFx && gpuPost) {
        gpuPost.render(scene, camera, 0, 0, 0, 0, 0, 0, 0, settings.distortion, 0);
      } else {
        unified.render(scene, camera);
      }
    }

    world.setWarmupVisible(false);
    zombies.setWarmupVisible(false);
    explosions.setWarmupVisible(false);
    ballistics.setWarmupVisible(false);
    bloodFx.setWarmupVisible(false);
    story.setWarmupVisible(false);
    viewmodel.setWarmupVisible(false);
    await nextFrame();
  }

  setBootProgress(4, 100, 'SIGNAL LOCKED — ST. JUDE GATE');

  // DOM References
  const deployScreen = document.getElementById('deploy-screen')!;
  const deployBtn = document.getElementById('deploy-btn')!;
  const deployBtnLabel = document.getElementById('deploy-btn-label')!;
  const restartMenuBtn = document.getElementById('restart-menu-btn')!;
  const modeToggleBtn = document.getElementById('mode-toggle-btn')!;
  const modeValEl = document.getElementById('mode-val')!;
  const difficultyToggleBtn = document.getElementById('difficulty-toggle-btn')!;
  const difficultyValEl = document.getElementById('difficulty-val')!;
  const difficultyDescEl = document.getElementById('difficulty-desc')!;
  const menuPresetValEl = document.getElementById('menu-preset-val')!;
  const bestTimeVal = document.getElementById('best-time-val')!;
  const bestEndlessVal = document.getElementById('best-endless-val')!;
  const hud = document.getElementById('hud')!;
  const hudDiffTag = document.getElementById('hud-diff-tag')!;
  const holdoutBannerEl = document.getElementById('hud-holdout-banner')!;
  const holdoutKickerEl = document.getElementById('holdout-kicker')!;
  const holdoutFillEl = document.getElementById('holdout-fill')!;
  const holdoutTimerEl = document.getElementById('holdout-timer')!;
  const endlessBarEl = document.getElementById('hud-endless-bar')!;
  const endlessWaveEl = document.getElementById('endless-wave')!;
  const endlessRemEl = document.getElementById('endless-rem')!;
  const endlessScoreEl = document.getElementById('endless-score')!;
  const endlessComboEl = document.getElementById('endless-combo')!;
  const hudIncendiaryEl = document.getElementById('hud-incendiary')!;
  const hudIncendiaryLabelEl = document.getElementById('hud-incendiary-label')!;
  const hudIncendiaryCntEl = document.getElementById('hud-incendiary-cnt')!;
  const safeModalEl = document.getElementById('safe-modal')!;
  const safeTitleEl = document.getElementById('safe-title')!;
  const safeLocationEl = document.getElementById('safe-location')!;
  const safeClueTextEl = document.getElementById('safe-clue-text')!;
  const safeDisplayEl = document.getElementById('safe-display')!;
  const safeFeedbackEl = document.getElementById('safe-feedback')!;
  const safeCloseBtn = document.getElementById('safe-close-btn')!;
  const safeClearBtn = document.getElementById('safe-clear-btn')!;
  const safeSubmitBtn = document.getElementById('safe-submit-btn')!;
  const hurtVignette = document.getElementById('hud-hurt-vignette')!;
  const dirHitEl = document.getElementById('hud-dir-hit')!;
  const zoneEl = document.getElementById('hud-zone')!;
  const objEl = document.getElementById('hud-objective')!;
  const brkA = document.getElementById('brk-a')!;
  const brkB = document.getElementById('brk-b')!;
  const brkC = document.getElementById('brk-c')!;
  const tapesEl = document.getElementById('hud-tapes')!;
  const clockEl = document.getElementById('hud-clock')!;
  const fpsEl = document.getElementById('hud-fps')!;
  const extractionBannerEl = document.getElementById('hud-extraction-banner')!;
  const extTimerEl = document.getElementById('ext-timer')!;
  const extDistEl = document.getElementById('ext-dist')!;
  const stealthEyeEl = document.getElementById('hud-stealth-eye')!;
  const stealthEyeLabel = document.getElementById('stealth-eye-label')!;
  const adsVignetteEl = document.getElementById('ads-vignette')!;
  const adsReticleEl = document.getElementById('ads-reticle')!;
  const crosshair = document.getElementById('crosshair')!;
  const grenadeWarnEl = document.getElementById('hud-grenade-warn')!;
  const grenadeWarnArrow = document.getElementById('grenade-warn-arrow')!;
  const grenadeWarnDist = document.getElementById('grenade-warn-dist')!;
  const takedownEl = document.getElementById('hud-takedown')!;
  const interactEl = document.getElementById('hud-interact')!;
  const toastEl = document.getElementById('hud-toast')!;
  const subtitleBox = document.getElementById('hud-subtitle')!;
  const subSpeaker = document.getElementById('sub-speaker')!;
  const subText = document.getElementById('sub-text')!;
  const hpNumEl = document.getElementById('hud-hp')!;
  const hpFillEl = document.getElementById('hp-fill')!;
  const hpGhostEl = document.getElementById('hp-ghost')!;
  const staminaFillEl = document.getElementById('stamina-fill')!;
  const syringesEl = document.getElementById('hud-syringes')!;
  const grenadesEl = document.getElementById('hud-grenades')!;
  const scrapEl = document.getElementById('hud-scrap')!;
  const actionStatusEl = document.getElementById('hud-action-status')!;
  const weaponEl = document.getElementById('hud-weapon')!;
  const weaponRoleEl = document.getElementById('hud-weapon-role')!;
  const slotEls = [
    document.getElementById('slot-0')!,
    document.getElementById('slot-1')!,
    document.getElementById('slot-2')!,
    document.getElementById('slot-3')!,
  ];
  const rcTop = document.getElementById('rc-top')!;
  const rcBot = document.getElementById('rc-bot')!;
  const rcLeft = document.getElementById('rc-left')!;
  const rcRight = document.getElementById('rc-right')!;
  const rsLeft = document.getElementById('rs-left')!;
  const rsRight = document.getElementById('rs-right')!;
  const rsBot = document.getElementById('rs-bot')!;
  const rgArcTr = document.getElementById('rg-arc-tr')!;
  const rgArcBr = document.getElementById('rg-arc-br')!;
  const rgArcBl = document.getElementById('rg-arc-bl')!;
  const rgArcTl = document.getElementById('rg-arc-tl')!;
  const rgTickT = document.getElementById('rg-tick-t')!;
  const rgTickB = document.getElementById('rg-tick-b')!;
  const rgTickL = document.getElementById('rg-tick-l')!;
  const rgTickR = document.getElementById('rg-tick-r')!;

  const ammoCurEl = document.getElementById('ammo-cur')!;
  const ammoResEl = document.getElementById('ammo-res')!;
  const flashlightEl = document.getElementById('hud-flashlight')!;
  const batteryEl = document.getElementById('hud-battery')!;
  const letterTop = document.getElementById('letterbox-top')!;
  const letterBottom = document.getElementById('letterbox-bottom')!;

  const journalOverlay = document.getElementById('journal-overlay')!;
  const journalEntries = document.getElementById('journal-entries')!;
  const kitOverlay = document.getElementById('kit-overlay')!;
  const kitScrapVal = document.getElementById('kit-scrap-val')!;
  const kitCloseBtn = document.getElementById('kit-close-btn')!;
  const kitCraftList = document.getElementById('kit-craft-list')!;
  const kitUpgradeList = document.getElementById('kit-upgrade-list')!;
  const deathScreen = document.getElementById('death-screen')!;
  const deathKicker = document.getElementById('death-kicker')!;
  const deathTitle = document.getElementById('death-title')!;
  const deathTime = document.getElementById('death-time')!;
  const deathKills = document.getElementById('death-kills')!;
  const deathTapes = document.getElementById('death-tapes')!;
  const deathRetryBtn = document.getElementById('death-retry-btn')!;

  const debriefScreen = document.getElementById('debrief-screen')!;
  const debriefRankEl = document.getElementById('debrief-rank')!;
  const debriefRankTitleEl = document.getElementById('debrief-rank-title')!;
  const debriefBossEl = document.getElementById('debrief-boss')!;
  const debriefTime = document.getElementById('debrief-time')!;
  const debriefKills = document.getElementById('debrief-kills')!;
  const debriefHeadshots = document.getElementById('debrief-headshots')!;
  const debriefTapes = document.getElementById('debrief-tapes')!;
  const debriefReplayBtn = document.getElementById('debrief-replay-btn')!;
  const debriefMenuBtn = document.getElementById('debrief-menu-btn')!;
  const bossBarEl = document.getElementById('hud-boss-bar')!;
  const bossNameEl = document.getElementById('boss-name')!;
  const bossSubtitleEl = document.getElementById('boss-subtitle')!;
  const bossHpGhostEl = document.getElementById('boss-hp-ghost')!;
  const bossHpFillEl = document.getElementById('boss-hp-fill')!;

  const blueprint = new AsylumMap();
  const snap = new SimSnapshot();
  const camRig = new CameraRig(settings.baseFov);
  const dynamicAim = new DynamicAimController();
  const hudTelemetry = new HudTelemetry();
  const scareDirector = new ScareDirector();
  const crafting = new SurvivalCraftingState();
  const setpieces = new SetpieceDirector();
  const endless = new EndlessModeController();
  let selectedMode: 'story' | 'endless' = 'story';
  let activeSafeModal: SafeRuntimeState | null = null;
  let safeInputCode = '';

  const arcPath = (r: number, startDeg: number, endDeg: number) => {
    const a0 = (startDeg * Math.PI) / 180;
    const a1 = (endDeg * Math.PI) / 180;
    const x0 = (Math.cos(a0) * r).toFixed(1);
    const y0 = (Math.sin(a0) * r).toFixed(1);
    const x1 = (Math.cos(a1) * r).toFixed(1);
    const y1 = (Math.sin(a1) * r).toFixed(1);
    return `M ${x0} ${y0} A ${r.toFixed(1)} ${r.toFixed(1)} 0 0 1 ${x1} ${y1}`;
  };

  let lastReticleMode = '';
  let lastReticleGap = -1;
  let lastReticleFocused = false;
  let lastReticleUnsteady = false;

  const updateDynamicReticleDom = (
    mode: 'carbine' | 'sidearm' | 'shotgun',
    gapPx: number,
    focused: boolean,
    unsteady: boolean
  ) => {
    const roundedGap = Math.round(gapPx * 2) * 0.5;
    if (
      mode === lastReticleMode &&
      roundedGap === lastReticleGap &&
      focused === lastReticleFocused &&
      unsteady === lastReticleUnsteady
    ) {
      return;
    }
    if (mode !== lastReticleMode) {
      crosshair.classList.toggle('mode-carbine', mode === 'carbine');
      crosshair.classList.toggle('mode-sidearm', mode === 'sidearm');
      crosshair.classList.toggle('mode-shotgun', mode === 'shotgun');
      crosshair.dataset.mode = mode;
      lastReticleMode = mode;
    }
    if (focused !== lastReticleFocused) {
      crosshair.classList.toggle('focused', focused);
      lastReticleFocused = focused;
    }
    if (unsteady !== lastReticleUnsteady) {
      crosshair.classList.toggle('unsteady', unsteady);
      lastReticleUnsteady = unsteady;
    }
    if (roundedGap !== lastReticleGap) {
      lastReticleGap = roundedGap;
      crosshair.dataset.gap = roundedGap.toFixed(1);
    }

    if (mode === 'carbine') {
      const g = Math.max(5, Math.min(46, roundedGap));
      const len = 9.5;
      rcTop.setAttribute('y1', (-g).toFixed(1));
      rcTop.setAttribute('y2', (-(g + len)).toFixed(1));
      rcBot.setAttribute('y1', g.toFixed(1));
      rcBot.setAttribute('y2', (g + len).toFixed(1));
      rcLeft.setAttribute('x1', (-g).toFixed(1));
      rcLeft.setAttribute('x2', (-(g + len)).toFixed(1));
      rcRight.setAttribute('x1', g.toFixed(1));
      rcRight.setAttribute('x2', (g + len).toFixed(1));
    } else if (mode === 'sidearm') {
      const g = Math.max(4, Math.min(34, roundedGap));
      const len = 7.5;
      rsLeft.setAttribute('x1', (-g).toFixed(1));
      rsLeft.setAttribute('x2', (-(g + len)).toFixed(1));
      rsRight.setAttribute('x1', g.toFixed(1));
      rsRight.setAttribute('x2', (g + len).toFixed(1));
      rsBot.setAttribute('y1', g.toFixed(1));
      rsBot.setAttribute('y2', (g + len).toFixed(1));
    } else {
      const r = Math.max(18, Math.min(58, roundedGap));
      const tick = 5.5;
      rgArcTr.setAttribute('d', arcPath(r, -74, -16));
      rgArcBr.setAttribute('d', arcPath(r, 16, 74));
      rgArcBl.setAttribute('d', arcPath(r, 106, 164));
      rgArcTl.setAttribute('d', arcPath(r, 196, 254));
      rgTickT.setAttribute('y1', (-r).toFixed(1));
      rgTickT.setAttribute('y2', (-(r + tick)).toFixed(1));
      rgTickB.setAttribute('y1', r.toFixed(1));
      rgTickB.setAttribute('y2', (r + tick).toFixed(1));
      rgTickL.setAttribute('x1', (-r).toFixed(1));
      rgTickL.setAttribute('x2', (-(r + tick)).toFixed(1));
      rgTickR.setAttribute('x1', r.toFixed(1));
      rgTickR.setAttribute('x2', (r + tick).toFixed(1));
    }
  };

  bestTimeVal.textContent = formatBestTime(careerStats.bestSoloClearSec);
  bestEndlessVal.textContent = `W${careerStats.bestEndlessWave} · ${careerStats.bestEndlessScore}`;
  letterTop.classList.toggle('hidden', !settings.letterbox);
  letterBottom.classList.toggle('hidden', !settings.letterbox);

  const urlParams = new URLSearchParams(window.location.search);
  const forceAdsPreview = urlParams.get('ads') === '1';
  const forceEndlessParam = urlParams.get('mode') === 'endless';
  const forceSafePreview = urlParams.get('safe') === '1';
  if (forceEndlessParam) {
    selectedMode = 'endless';
  }
  const forcePostFx = urlParams.get('forcepost') === '1';
  const forceBootPreview = urlParams.get('view') === 'boot';
  const forceMobileParam = urlParams.get('mobile') === '1' || urlParams.get('touch') === '1';
  if (forceMobileParam) {
    settings.touchControls = true;
    settings.letterbox = false;
  }
  let virtualPlaying = !forceBootPreview && urlParams.get('autostart') === '1';
  let hasEnteredOnce = virtualPlaying;
  let chapterOver = false;
  let journalOpen = false;
  let kitOpen = false;
  let bossDefeated = false;
  let bossHpGhost = 100;
  let toastTimer = 0;
  let bloodDropsOverlay = 0;
  let prevGrenadeCount = sim.grenade_count();
  let lastCrouch = false;
  let runElapsed = 0;
  let lastZoneName = '';
  let hitConfirmTimer = 0;
  let dirHitTimer = 0;
  let hitstopTimer = 0;
  let hitstopCooldown = 0;
  let hpGhostValue = 100;
  const tmpHitPos = new THREE.Vector3();
  const tmpSpreadPos = new THREE.Vector3();
  document.body.dataset.state = virtualPlaying ? 'playing' : 'title';

  const triggerHitMarker = (killed: boolean, zone: 'head' | 'body' | 'legs') => {
    crosshair.classList.remove('hit-body', 'hit-head', 'hit-kill');
    crosshair.classList.add(killed ? 'hit-kill' : zone === 'head' ? 'hit-head' : 'hit-body');
    hitConfirmTimer = 0.13;
  };

  const showToast = (msg: string, sec = 3.2) => {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    toastTimer = sec;
  };

  const renderJournal = () => {
    journalEntries.innerHTML = story.tapes
      .map((t) => {
        if (!t.collected) {
          return `<div class="journal-item locked">
            <div class="journal-title">${t.title} — [UNRECOVERED]</div>
            <div class="journal-speaker">SECTOR: ${t.location.toUpperCase()}</div>
            <div class="journal-text">Locate this field cassette inside the compound to decrypt recording.</div>
          </div>`;
        }
        return `<div class="journal-item">
          <div class="journal-title">${t.title}</div>
          <div class="journal-speaker">${t.speaker} // ${t.location}</div>
          <div class="journal-text">${t.transcript}</div>
        </div>`;
      })
      .join('');
  };

  const setJournalOpen = (open: boolean) => {
    journalOpen = open;
    journalOverlay.classList.toggle('hidden', !open);
    if (open) {
      kitOpen = false;
      kitOverlay.classList.add('hidden');
      renderJournal();
      input.releaseLock();
    }
  };

  const renderKitModal = () => {
    kitScrapVal.textContent = String(crafting.scrap);
    kitCraftList.innerHTML = CRAFT_RECIPES.map((r) => {
      const can = crafting.canCraft(r.id);
      return `<div class="kit-card">
        <div class="kit-card-info">
          <div class="kit-card-name">${r.label}</div>
          <div class="kit-card-desc">${r.detail}</div>
        </div>
        <button class="kit-action-btn mono" data-craft="${r.id}" type="button"${can ? '' : ' disabled'}>CRAFT (${r.cost})</button>
      </div>`;
    }).join('');

    kitUpgradeList.innerHTML = UPGRADE_DEFS.map((u) => {
      const tier = crafting.tiers[u.id];
      const nextCost = crafting.getNextUpgradeCost(u.id);
      const can = crafting.canUpgrade(u.id);
      const isMax = nextCost === null;
      const desc = isMax
        ? `MAXED · ${u.tierEffects[u.maxTier - 1]}`
        : `TIER ${tier + 1}: ${u.tierEffects[tier]}`;
      const pips = Array.from({ length: u.maxTier }, (_, idx) =>
        `<span class="kit-pip${idx < tier ? ' filled' : ''}"></span>`
      ).join('');
      return `<div class="kit-card${isMax ? ' maxed' : ''}">
        <div class="kit-card-info">
          <div class="kit-card-meta mono">${u.slotTag}</div>
          <div class="kit-card-name">${u.label}</div>
          <div class="kit-card-desc">${desc}</div>
          <div class="kit-pips">${pips}</div>
        </div>
        <button class="kit-action-btn mono${isMax ? ' maxed' : ''}" data-upgrade="${u.id}" type="button"${!can ? ' disabled' : ''}>${isMax ? 'MAXED' : `INSTALL (${nextCost})`}</button>
      </div>`;
    }).join('');
  };

  const setKitOpen = (open: boolean) => {
    kitOpen = open;
    kitOverlay.classList.toggle('hidden', !open);
    if (open) {
      journalOpen = false;
      journalOverlay.classList.add('hidden');
      renderKitModal();
      input.releaseLock();
    }
  };

  kitCraftList.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-craft]');
    if (!btn || btn.disabled) return;
    const id = btn.dataset.craft as CraftRecipeId;
    const crafted = crafting.tryCraft(id);
    if (!crafted) return;
    if (id === 'craft_syringe') {
      sim.set_armor_plates(Math.min(6, sim.armor_plates() + crafted.amount));
    } else if (id === 'craft_frag') {
      sim.add_ammo_and_bombs(0, crafted.amount);
    } else if (id === 'craft_ammo_556') {
      sim.add_weapon_ammo(0, crafted.amount);
    } else if (id === 'craft_ammo_12g') {
      sim.add_weapon_ammo(2, crafted.amount);
    } else if (id === 'craft_dragons_breath') {
      sim.add_incendiary_shells?.(crafted.amount);
      sim.set_incendiary_mode?.(true);
    } else if (id === 'craft_ammo_357') {
      sim.add_weapon_ammo(3, crafted.amount);
    }
    audio.playCraftComplete(false);
    showToast(`CRAFTED ${crafted.label}`, 2.2);
    renderKitModal();
  });

  kitUpgradeList.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-upgrade]');
    if (!btn || btn.disabled) return;
    const id = btn.dataset.upgrade as UpgradeId;
    const res = crafting.tryUpgrade(id);
    if (!res) return;
    sim.set_upgrade_tiers?.(
      crafting.tiers.carbine_comp,
      crafting.tiers.sidearm_hp,
      crafting.tiers.shotgun_choke,
      crafting.tiers.trauma_kit
    );
    audio.playCraftComplete(true);
    showToast(`${res.def.label} — TIER ${res.newTier} INSTALLED`, 2.6);
    renderKitModal();
  });

  kitCloseBtn.addEventListener('click', () => {
    setKitOpen(false);
    if (!virtualPlaying && !settings.touchControls) input.requestLock();
  });

  kitOverlay.addEventListener('click', (e) => {
    if (e.target === kitOverlay) {
      setKitOpen(false);
      if (!virtualPlaying && !settings.touchControls) input.requestLock();
    }
  });

  // ── Safe Combination Keypad Modal Controller ──
  const updateSafeDisplay = () => {
    const padded = safeInputCode.padEnd(3, '_');
    safeDisplayEl.textContent = `${padded[0]} ${padded[1]} ${padded[2]}`;
  };

  const closeSafeModal = (relock = true) => {
    activeSafeModal = null;
    safeInputCode = '';
    safeModalEl.classList.add('hidden');
    document.body.classList.remove('safe-modal-open');
    if (relock && !virtualPlaying && !settings.touchControls && !chapterOver) {
      input.requestLock();
    }
  };

  const openSafeModal = (safe: SafeRuntimeState) => {
    activeSafeModal = safe;
    safeInputCode = '';
    safeTitleEl.textContent = safe.label;
    safeLocationEl.textContent = `${safe.location.toUpperCase()} · ENTER 3-DIGIT CODE`;
    safeClueTextEl.textContent = safe.clueFound
      ? `${safe.clueTitle}: ${safe.clueHint}`
      : 'No combination memo recovered yet. Check clipboards near desks or listen to recovered cassettes.';
    safeFeedbackEl.textContent = 'AWAITING COMBINATION';
    safeFeedbackEl.className = 'safe-feedback';
    updateSafeDisplay();
    safeModalEl.classList.remove('hidden');
    document.body.classList.add('safe-modal-open');
    input.releaseLock();
  };

  const submitSafeCode = () => {
    if (!activeSafeModal) return;
    const res = enjoyment.safes.trySubmitCode(activeSafeModal.id, safeInputCode);
    if (res.ok && res.safe) {
      const rw = res.safe.reward;
      audio.playSafeUnlock();
      safeFeedbackEl.textContent = `UNLOCKED — ${rw.summary}`;
      safeFeedbackEl.className = 'safe-feedback ok';
      if (rw.unlockMagnum) {
        sim.set_magnum_unlocked?.(true);
        sim.set_weapon_kind(3);
        viewmodel.setWeaponKind(3);
      }
      if (rw.magnumAmmo) sim.add_weapon_ammo(3, rw.magnumAmmo);
      if (rw.ammo556) sim.add_weapon_ammo(0, rw.ammo556);
      if (rw.incendiaryShells) {
        sim.add_incendiary_shells?.(rw.incendiaryShells);
        sim.set_incendiary_mode?.(true);
      }
      if (rw.syringes) sim.set_armor_plates(Math.min(6, sim.armor_plates() + rw.syringes));
      if (rw.frags) sim.add_ammo_and_bombs(0, rw.frags);
      if (rw.scrap) crafting.addScrap(rw.scrap);
      showToast(`SAFE OPENED — ${rw.summary}`, 4.2);
      window.setTimeout(() => closeSafeModal(true), 650);
    } else {
      audio.playSafeBeep(false);
      safeFeedbackEl.textContent = 'INVALID COMBINATION — TRY AGAIN';
      safeFeedbackEl.className = 'safe-feedback error';
      safeInputCode = '';
      updateSafeDisplay();
    }
  };

  safeModalEl.querySelectorAll<HTMLButtonElement>('[data-digit]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!activeSafeModal || safeInputCode.length >= 3) return;
      safeInputCode += btn.dataset.digit ?? '';
      audio.playSafeBeep(true);
      updateSafeDisplay();
    });
  });
  safeClearBtn.addEventListener('click', () => {
    safeInputCode = '';
    audio.playSafeBeep(true);
    safeFeedbackEl.textContent = 'CLEARED';
    safeFeedbackEl.className = 'safe-feedback';
    updateSafeDisplay();
  });
  safeSubmitBtn.addEventListener('click', submitSafeCode);
  safeCloseBtn.addEventListener('click', () => closeSafeModal(true));
  safeModalEl.addEventListener('click', (e) => {
    if (e.target === safeModalEl) closeSafeModal(true);
  });
  window.addEventListener('keydown', (e) => {
    if (!activeSafeModal) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      closeSafeModal(true);
    } else if (e.code === 'Backspace') {
      e.preventDefault();
      safeInputCode = safeInputCode.slice(0, -1);
      updateSafeDisplay();
    } else if (e.code === 'Enter') {
      e.preventDefault();
      submitSafeCode();
    } else if (e.key >= '0' && e.key <= '9' && safeInputCode.length < 3) {
      e.preventDefault();
      safeInputCode += e.key;
      audio.playSafeBeep(true);
      updateSafeDisplay();
    }
  });

  const restartChapter = (keepPaused = false) => {
    chapterOver = false;
    runElapsed = 0;
    bloodDropsOverlay = 0;
    lastCrouch = false;
    lastZoneName = '';
    deathScreen.classList.add('hidden');
    deathKicker.textContent = 'SIGNAL SEVERED';
    deathTitle.textContent = 'YOU ARE DEAD';
    debriefScreen.classList.add('hidden');
    extractionBannerEl.classList.add('hidden');
    extractionBannerEl.classList.remove('urgent');
    scareDirector.reset();
    crafting.reset();
    salvage.reset();
    arcTraps.reset();
    closeSafeModal(false);
    setpieces.reset(endless.hasModifier('blackout'));
    holdoutBannerEl.classList.add('hidden');
    bossDefeated = false;
    bossHpGhost = 100;
    bossBarEl.classList.add('hidden');
    bossBarEl.classList.remove('enraged', 'stunned');
    document.body.classList.remove('boss-active');
    world.setExtractionAlert(false);
    blueprint.setOpen(false);
    setJournalOpen(false);
    setKitOpen(false);

    sim.set_difficulty?.(settings.difficulty);
    sim.reset();
    // MUST run after sim.reset() so open security shutters (main atrium entrance, Ward B, Surgery)
    // stay disabled after sim.reset() resets collider flags.
    enjoyment.reset(sim);
    sim.set_sidearm_only_mode?.(endless.hasModifier('sidearm_only'));
    sim.set_glass_cannon_mode?.(endless.hasModifier('glass_cannon'));
    hpGhostValue = 100;
    hitstopTimer = 0;
    hitstopCooldown = 0;

    if (selectedMode === 'endless') {
      sim.set_magnum_unlocked?.(true);
      sim.add_incendiary_shells?.(4);
      sim.add_weapon_ammo(3, 12);
      const startW = endless.hasModifier('sidearm_only') ? 3 : settings.weaponKind;
      sim.set_weapon_kind(startW);
      viewmodel.setWeaponKind(startW, true);
      sim.set_player_pose(0, 0, -4.0, 0);
      world.spawnEnemies(sim);
      story.reset(sim, audio);
      story.completeMorgueHoldout(sim);
      sim.clear_active_bots_to_dormant?.();
      endless.start();
      endlessBarEl.classList.remove('hidden');
      brkA.parentElement?.classList.add('hidden');
    } else {
      endless.stop();
      endlessBarEl.classList.add('hidden');
      brkA.parentElement?.classList.remove('hidden');
      const startW = endless.hasModifier('sidearm_only')
        ? 1
        : settings.weaponKind === 3
          ? 0
          : settings.weaponKind;
      sim.set_weapon_kind(startW);
      viewmodel.setWeaponKind(startW, true);
      sim.set_player_pose(0, 0, 64, 0);
      world.spawnEnemies(sim);
      story.reset(sim, audio);
    }

    zombies.syncWithSim(sim);
    bloodFx.resetRuntime();
    ballistics.reset();
    explosions.reset();
    fxLight.reset();
    viewmodel.toggleFlashlight(true);

    prevGrenadeCount = sim.grenade_count();
    sim.start_mission();

    if (!keepPaused) {
      deployScreen.classList.add('hidden');
      hud.classList.remove('hidden');
      document.body.dataset.state = 'playing';
      if (settings.touchControls) {
        virtualPlaying = true;
        input.setVirtualLock(true);
      } else {
        input.requestLock();
      }
    } else {
      virtualPlaying = false;
      input.setVirtualLock(false);
      document.body.dataset.state = 'title';
    }
  };

  const syncDifficultyUi = () => {
    const isNightmare = settings.difficulty === 'nightmare';
    const isEndless = selectedMode === 'endless';
    modeValEl.textContent = isEndless ? 'WARD SURVIVAL' : 'STORY';
    difficultyValEl.textContent = isNightmare ? 'NIGHTMARE' : 'SURVIVAL';
    difficultyValEl.classList.toggle('nightmare', isNightmare);
    hudDiffTag.classList.toggle('hidden', !isNightmare);
    difficultyDescEl.textContent = isEndless
      ? 'Endless Ward Survival — Escalating infected waves, 1x–5x kill combo multiplier, .357 Magnum & Dragon’s Breath unlocked, Subject Zero every 4th wave.'
      : isNightmare
        ? 'Nightmare Protocol — Afflicted stalk faster, strike 35% harder, and medical & ammunition reserves are strictly rationed.'
        : 'No rescue team answered the 02:14 distress signal. Restore Breakers A & B to unseal the North Morgue, power the generator yard, and survive back to extraction.';
  };

  const applySettings = (next: PlayerSettings) => {
    settings = next;
    saveSettings(settings);
    sim.set_difficulty?.(settings.difficulty);
    syncDifficultyUi();
    mobileControls.setEnabled(settings.touchControls);
    input.setSensitivity(settings.sensitivity, settings.adsMult);
    input.setInputPrefs({
      adsToggle: settings.adsToggle,
      crouchToggle: settings.crouchToggle,
      invertY: settings.invertY,
    });
    audio.setMobileMode(settings.touchControls || unified.isMobileGpu);
    audio.setVolumes(settings.masterVol, settings.sfxVol, settings.ambienceVol);
    letterTop.classList.toggle('hidden', !settings.letterbox);
    letterBottom.classList.toggle('hidden', !settings.letterbox);
    applyPreset(settings.preset);
  };

  const applyPreset = (preset: GraphicsPreset) => {
    settings.preset = preset;
    resGovernor.reset();
    activePreset = unified.applyPreset(preset);
    if (forcePostFx && preset !== 'Fast') {
      activePreset = { ...activePreset, postFx: true };
    }
    const w = Math.max(1, Math.round(canvas.clientWidth || window.innerWidth));
    const h = Math.max(1, Math.round(canvas.clientHeight || window.innerHeight));
    const dpr = unified.getPixelRatio();
    glPost?.setMsaaSamples(unified.isMobileGpu ? 0 : preset === 'Photoreal' ? 4 : 2);
    glPost?.resize(w, h, dpr);
    gpuPost?.resize(w, h, dpr);
    viewmodel.setFlashlightQuality(activePreset.flashlightShadows, activePreset.shadowMapSize);
    document.querySelectorAll<HTMLElement>('.preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === preset);
    });
    menuPresetValEl.textContent = preset.toUpperCase();
  };

  const fireShot = () => {
    if (chapterOver || (!input.isLocked() && !virtualPlaying)) return;
    const prevShots = sim.shots_fired();
    const fireCode = sim.fire();
    if (fireCode === 3) {
      return;
    }
    if (sim.shots_fired() === prevShots) {
      return;
    }

    const kind = sim.weapon_kind() as WeaponId;
    if (sim.last_shot_incendiary?.()) {
      enjoyment.notifyIncendiaryFired();
    }
    const liveSpreadRad = dynamicAim.getCurrentSpreadRad();
    dynamicAim.onShot(kind);
    audio.playGunshot(kind);
    if (kind === 2) {
      viewmodel.triggerPump();
    } else {
      const ej = viewmodel.getEjectionWorldTransform();
      ballistics.spawnShellCasing(ej.pos, ej.right, ej.up, ej.forward, false);
    }

    const muzzlePos = viewmodel.getMuzzleWorldPosition();
    const hx = sim.last_hit_x();
    const hy = sim.last_hit_y();
    const hz = sim.last_hit_z();
    const nx = sim.last_hit_nx();
    const ny = sim.last_hit_ny();
    const nz = sim.last_hit_nz();

    tmpHitPos.set(hx, hy, hz);
    if (kind === 2) {
      const dist = Math.max(3, Math.min(28, tmpHitPos.distanceTo(muzzlePos)));
      const pelletRays = buildBuckshotSpreadRays(
        sim.aim_dir_x(),
        sim.aim_dir_y(),
        sim.aim_dir_z(),
        sim.shots_fired(),
        snap.adsBlend,
        getWeaponProfile(2).pelletCount,
        liveSpreadRad
      );
      for (const pr of pelletRays) {
        tmpSpreadPos.set(
          muzzlePos.x + pr.dx * dist,
          muzzlePos.y + pr.dy * dist,
          muzzlePos.z + pr.dz * dist
        );
        ballistics.spawnTracer(muzzlePos, tmpSpreadPos);
      }
    } else {
      ballistics.spawnTracer(muzzlePos, tmpHitPos);
    }

    // Phase 5: Shootable High-Voltage Arc Relay Traps (electrocute & stun Subject Zero + nearby infected!)
    const hitRelay = arcTraps.tryShootRelay(
      snap.camX,
      snap.camY,
      snap.camZ,
      sim.aim_dir_x(),
      sim.aim_dir_y(),
      sim.aim_dir_z(),
      42.0
    );
    if (hitRelay) {
      const shockedCount = sim.apply_arc_shock?.(hitRelay.x, hitRelay.z, ARC_TRAP_RADIUS) ?? 0;
      const shockedTargets: { x: number; y: number; z: number }[] = [];
      const bCount = sim.bot_count();
      for (let bi = 0; bi < bCount; bi++) {
        if (sim.bot_state(bi) === 4) continue;
        const bx = sim.bot_x(bi);
        const bz = sim.bot_z(bi);
        if (Math.hypot(bx - hitRelay.x, bz - hitRelay.z) <= ARC_TRAP_RADIUS) {
          shockedTargets.push({ x: bx, y: sim.bot_y(bi), z: bz });
        }
      }
      arcTraps.spawnShockBolts(hitRelay.x, hitRelay.y, hitRelay.z, shockedTargets);
      audio.playArcTrapZap(hitRelay.x, hitRelay.y + 0.5, hitRelay.z);
      camRig.addTrauma(0.28);
      if (shockedCount > 0) {
        triggerHitMarker(false, 'head');
        showToast(
          `${hitRelay.label} DISCHARGED — ${shockedCount} ELECTRO-STUNNED (2X CRIT!)`,
          2.8
        );
      } else {
        showToast(`${hitRelay.label} DISCHARGED — RECHARGING (18S)`, 2.0);
      }
    }

    // System 1: Shootable Overhead Fluorescent Tubes (create stealth darkness pools)
    const hitLight = enjoyment.traps.tryShootLight(
      snap.camX,
      snap.camY,
      snap.camZ,
      sim.aim_dir_x(),
      sim.aim_dir_y(),
      sim.aim_dir_z(),
      36.0
    );
    if (hitLight) {
      const lIdx = enjoyment.traps.lights.indexOf(hitLight);
      enjoyment.syncLightShattered(lIdx);
      audio.playGlassShatter(hitLight.x, hitLight.y, hitLight.z);
      showToast('FLUORESCENT SHATTERED — DARKNESS STEALTH COVER', 2.0);
    }

    // System 1: Breakable Ward Observation Glass Panes
    const hitGlass = enjoyment.traps.tryShootGlass(
      snap.camX,
      snap.camY,
      snap.camZ,
      sim.aim_dir_x(),
      sim.aim_dir_y(),
      sim.aim_dir_z(),
      38.0
    );
    if (hitGlass) {
      const gIdx = enjoyment.traps.glasses.indexOf(hitGlass);
      enjoyment.syncGlassBroken(gIdx, sim);
      audio.playGlassShatter(hitGlass.x, hitGlass.y, hitGlass.z);
      showToast(`${hitGlass.label} SHATTERED — FLANK ROUTE OPEN!`, 2.2);
    }

    // System 4: Dragon's Breath 12G Incendiary Shot ignites floor Oil Slicks!
    const wasIncendiary = Boolean(sim.last_shot_incendiary?.());
    if (wasIncendiary) {
      const litOils = enjoyment.oils.tryIgniteByRay(
        snap.camX,
        snap.camY,
        snap.camZ,
        sim.aim_dir_x(),
        sim.aim_dir_y(),
        sim.aim_dir_z(),
        28.0
      );
      for (const litOil of litOils) {
        audio.playFireIgnite(litOil.x, 0.4, litOil.z);
        showToast(`${litOil.label} IGNITED!`, 2.2);
      }
    }

    const zoneNum = sim.last_hit_zone();
    if (zoneNum > 0) {
      const zone = zoneNum === 2 ? 'head' : zoneNum === 3 ? 'legs' : 'body';
      const crippled = sim.last_hit_crippled();
      const killed = sim.last_hit_killed();
      triggerHitMarker(killed, zone);
      // Tactile combat hitstop with cooldown gating so rapid fire never chains into slow motion
      if (killed || crippled || (kind === 2 && zone === 'head')) {
        const armed = tryArmHitstop(killed ? 0.026 : 0.018, hitstopTimer, hitstopCooldown);
        hitstopTimer = armed.hitstopTimer;
        hitstopCooldown = armed.hitstopCooldown;
        sim.add_fov_impulse(kind === 2 ? 2.6 : 1.6);
        camRig.addTrauma(kind === 2 ? 0.22 : 0.14);
      }
      bloodFx.spawnArterialBurst(
        hx,
        hy,
        hz,
        sim.aim_dir_x(),
        sim.aim_dir_y(),
        sim.aim_dir_z(),
        zone,
        crippled
      );
      audio.playFleshImpact(zone, crippled, hx, hy, hz);
      if (crippled) showToast('LEGS CRIPPLED — MOVEMENT SLOWED', 1.8);
    } else if (sim.last_hit_is_world()) {
      ballistics.spawnSurfaceImpact(hx, hy, hz, nx, ny, nz, 'concrete');
      if (kind === 2) {
        const dist = Math.max(2, tmpHitPos.distanceTo(muzzlePos));
        const pelletSpread = Math.min(0.65, dist * 0.036);
        for (let p = 0; p < 4; p++) {
          const jx = (Math.random() - 0.5) * pelletSpread;
          const jy = (Math.random() - 0.5) * pelletSpread;
          const jz = (Math.random() - 0.5) * pelletSpread;
          // Project jitter roughly onto hit surface tangent plane
          const dotN = jx * nx + jy * ny + jz * nz;
          ballistics.spawnSurfaceImpact(
            hx + jx - dotN * nx,
            hy + jy - dotN * ny,
            hz + jz - dotN * nz,
            nx,
            ny,
            nz,
            'concrete'
          );
        }
      }
      audio.playSurfaceImpact('concrete', hx, hy, hz);
    }
  };

  const tryExecuteStealthTakedown = (): boolean => {
    const tdCode = sim.try_stealth_takedown?.() ?? 0;
    if (tdCode <= 0) return false;
    audio.playStealthTakedown();
    const hx = sim.last_hit_x();
    const hy = sim.last_hit_y();
    const hz = sim.last_hit_z();
    triggerHitMarker(tdCode === 1, 'head');
    audio.playFleshImpact('head', false, hx, hy, hz);
    bloodFx.spawnArterialBurst(
      hx,
      hy,
      hz,
      sim.aim_dir_x(),
      sim.aim_dir_y(),
      sim.aim_dir_z(),
      'head',
      false
    );
    camRig.addTrauma(0.28);
    showToast(
      tdCode === 1
        ? 'SILENT TAKEDOWN — ZERO NOISE'
        : 'BRUTE AMBUSH STRIKE — HEAVY STAGGER!',
      2.1
    );
    return true;
  };

  const tryExecuteCombatFinisher = (): boolean => {
    const fCode = sim.try_combat_finisher?.() ?? 0;
    if (fCode <= 0) return false;
    audio.playFinisherCrunch();
    const hx = sim.last_hit_x();
    const hy = sim.last_hit_y();
    const hz = sim.last_hit_z();
    triggerHitMarker(fCode === 1, 'head');
    bloodFx.spawnArterialBurst(
      hx,
      hy,
      hz,
      sim.aim_dir_x(),
      sim.aim_dir_y(),
      sim.aim_dir_z(),
      'head',
      false
    );
    camRig.addTrauma(0.36);
    crafting.addScrap(1);
    if (fCode === 1 && endless.active) {
      endless.recordKill(0, false, true);
    }
    showToast(
      fCode === 1
        ? 'BRUTAL FINISHER — AMMO SAVED (+1 SALVAGE)'
        : 'CRITICAL FINISHER ON SUBJECT ZERO!',
      2.4
    );
    return true;
  };

  const executeScareCommands = (cmds: ScareCommand[]) => {
    for (const cmd of cmds) {
      if (cmd.type === 'blackout') {
        world.triggerBlackout(cmd.durationSec);
        audio.playPowerBlackout();
        camRig.addTrauma(cmd.reason === 'breaker' ? 0.34 : 0.14);
      } else if (cmd.type === 'phantom_audio') {
        const ang = snap.camYaw + cmd.offsetAngleRad;
        const sx = snap.camX - Math.sin(ang) * cmd.dist;
        const sz = snap.camZ - Math.cos(ang) * cmd.dist;
        audio.playPhantomScare(cmd.kind, sx, snap.camY, sz);
      } else if (cmd.type === 'flashlight_sputter') {
        audio.playFlashlightClick();
      } else if (cmd.type === 'klaxon_pulse') {
        audio.playExtractionKlaxon();
      } else if (cmd.type === 'ambush_wave') {
        const pts = pickAmbushSpawnPoints(
          cmd.anchorX,
          cmd.anchorZ,
          cmd.biasTargetX,
          cmd.biasTargetZ,
          ASYLUM_NAV_NODES,
          cmd.kinds.length
        );
        let deployed = 0;
        for (let i = 0; i < Math.min(pts.length, cmd.kinds.length); i++) {
          const pt = pts[i];
          const faceYaw = Math.atan2(snap.camX - pt.x, snap.camZ - pt.z);
          if (sim.deploy_ambush_bot?.(cmd.kinds[i], pt.x, 0, pt.z, faceYaw)) {
            deployed++;
          }
        }
        sim.alert_enemies_in_radius(snap.camX, 0, snap.camZ, 48.0);
        if (deployed > 0) {
          audio.playHorrorSting();
        }
      } else if (cmd.type === 'extraction_failed') {
        chapterOver = true;
        virtualPlaying = false;
        world.setExtractionAlert(false);
        extractionBannerEl.classList.add('hidden');
        document.body.dataset.state = 'gameover';
        input.releaseLock();
        deathKicker.textContent = 'PERIMETER SEALED';
        deathTitle.textContent = 'CONTAINMENT LOCKDOWN';
        deathTime.textContent = formatTimer(runElapsed);
        deathKills.textContent = String(sim.kills());
        deathTapes.textContent = `${story.collectedTapeCount()} / ${story.tapes.length}`;
        deathScreen.classList.remove('hidden');
      }
    }
  };

  const inputCallbacks: InputCallbacks = {
    onFire: fireShot,
    onReload: () => {
      sim.reload();
    },
    onInteract: () => {
      if (chapterOver || !input.isLocked()) return;
      // Priority 1: Brutal Stagger Finisher on crippled/staggered/stunned/burning infected
      if ((sim.finisher_target_kind?.() ?? -1) >= 0) {
        if (tryExecuteCombatFinisher()) {
          input.suppressRightLean(260);
          return;
        }
      }
      // Priority 2: Silent Stealth Backstab Takedown
      if ((sim.stealth_takedown_target_kind?.() ?? -1) >= 0) {
        if (tryExecuteStealthTakedown()) {
          input.suppressRightLean(260);
          return;
        }
      }
      // Priority 3: Slam-Shut Security Shutter Switch
      const shutter = enjoyment.traps.tryActivateShutter(snap.camX, snap.camZ);
      if (shutter) {
        const sIdx = enjoyment.traps.shutters.indexOf(shutter);
        enjoyment.syncShutterState(sIdx, sim);
        audio.playShutterSlam(shutter.x, 1.8, shutter.z, false);
        camRig.addTrauma(0.24);
        input.suppressRightLean(260);
        showToast(`${shutter.label} SLAMMED SHUT — 14S LOCKDOWN`, 2.6);
        return;
      }
      // Priority 4: Combination Supply Safe Keypad
      const nearSafePrompt = enjoyment.safes.getNearestSafePrompt(snap.camX, snap.camZ);
      if (nearSafePrompt) {
        input.suppressRightLean(260);
        openSafeModal(nearSafePrompt.safe);
        return;
      }
      const res = story.tryInteract(
        snap.camX,
        snap.camZ,
        sim,
        audio,
        settings.voiceSynth
      );
      if (res.kind !== 'none') {
        input.suppressRightLean(260);
        showToast(`${res.headline} — ${res.detail}`, 3.8);
        if (res.kind === 'tape' && res.tape) {
          const clueSafe = enjoyment.safes.revealClueForTape(res.tape.id);
          if (clueSafe) {
            showToast(`SAFE CLUE LOGGED: ${clueSafe.label} (${clueSafe.code})`, 3.2);
          }
        }
        if (res.powerSurge) {
          world.triggerPowerSurge();
          camRig.addTrauma(0.24);
          audio.playHorrorSting();
        }
        if (res.kind === 'breaker' && res.breakerKey) {
          if (res.breakerKey === 'A') {
            setpieces.triggerBreakerABlackout();
            world.triggerBlackout(7.5);
            audio.playThunderBlackout();
            showToast('POWER SURGE BLACKOUT — 7.5S TOTAL DARKNESS!', 3.2);
          }
          if (res.morgueHoldoutStart) {
            setpieces.triggerMorgueHoldout();
          }
          const scareCmds = scareDirector.onBreakerActivated(
            res.breakerKey,
            snap.camX,
            snap.camZ,
            settings.difficulty === 'nightmare'
          );
          if (res.breakerKey === 'C') {
            world.setExtractionAlert(true);
          }
          executeScareCommands(scareCmds);
        }
      }
      if (res.kind === 'extract') {
        chapterOver = true;
        scareDirector.reset();
        world.setExtractionAlert(false);
        extractionBannerEl.classList.add('hidden');
        input.releaseLock();
        careerStats = recordSoloRun(careerStats, {
          cleared: true,
          elapsedSec: runElapsed,
          kills: sim.kills(),
          headshots: sim.headshots(),
          breaches: story.activatedBreakerCount(),
          maxStreak: sim.kills(),
        });
        saveCareerStats(careerStats);
        const debrief = evaluateSurvivalDebrief({
          extracted: true,
          elapsedSec: runElapsed,
          kills: sim.kills(),
          headshots: sim.headshots(),
          tapesRecovered: story.collectedTapeCount(),
          totalTapes: story.tapes.length,
          bossDefeated,
          nightmareMode: settings.difficulty === 'nightmare',
        });
        debriefRankEl.textContent = debrief.rank;
        debriefRankEl.className = `debrief-rank-stamp${debrief.rank === 'A' ? ' rank-a' : debrief.rank === 'C' || debrief.rank === 'D' ? ' rank-low' : ''}`;
        debriefRankTitleEl.textContent = `${debrief.title} · ${debrief.accuracyTag}`;
        debriefBossEl.textContent = bossDefeated ? 'NEUTRALIZED (+220)' : 'EVADED';
        bestTimeVal.textContent = formatBestTime(careerStats.bestSoloClearSec);
        debriefTime.textContent = formatTimer(runElapsed);
        debriefKills.textContent = String(sim.kills());
        debriefHeadshots.textContent = String(sim.headshots());
        debriefTapes.textContent = `${story.collectedTapeCount()} / ${story.tapes.length}`;
        debriefScreen.classList.remove('hidden');
      }
    },
    onToggleFlashlight: () => {
      viewmodel.toggleFlashlight();
      audio.playFlashlightClick();
    },
    onToggleMapExpand: () => {
      if (!chapterOver && hasEnteredOnce) {
        blueprint.toggle();
      }
    },
    onToggleJournal: () => {
      if (!chapterOver && (hasEnteredOnce || virtualPlaying)) {
        setJournalOpen(!journalOpen);
      }
    },
    onToggleKit: () => {
      if (!chapterOver && (hasEnteredOnce || virtualPlaying)) {
        setKitOpen(!kitOpen);
      }
    },
    onArmorPlate: () => {
      if (sim.start_armor_plate()) {
        audio.playSyringeInject();
      }
    },
    onThrowGrenade: () => {
      if (sim.throw_grenade()) {
        viewmodel.triggerGrenadeAnim();
        audio.playGrenadePin();
      }
    },
    onMelee: () => {
      if (tryExecuteCombatFinisher()) return;
      if (tryExecuteStealthTakedown()) return;
      const mCode = sim.trigger_melee();
      if (mCode === 3) return;
      audio.playMeleeSwing();
      if (mCode === 1) {
        audio.playMeleeHit();
        const hx = sim.last_hit_x();
        const hy = sim.last_hit_y();
        const hz = sim.last_hit_z();
        const zoneNum = sim.last_hit_zone();
        const zone = zoneNum === 2 ? 'head' : zoneNum === 3 ? 'legs' : 'body';
        const crippled = sim.last_hit_crippled();
        triggerHitMarker(sim.last_hit_killed(), zone);
        audio.playFleshImpact(zone, crippled, hx, hy, hz);
        bloodFx.spawnArterialBurst(
          hx,
          hy,
          hz,
          sim.aim_dir_x(),
          sim.aim_dir_y(),
          sim.aim_dir_z(),
          zone,
          crippled
        );
      } else if (mCode === 2) {
        audio.playMeleeHit();
      }
    },
    onQuickTurn: () => {
      if (chapterOver || (!input.isLocked() && !virtualPlaying)) return;
      sim.trigger_quick_turn?.();
      audio.playWeaponSwitch();
    },
    onToggleIncendiary: () => {
      if (chapterOver || (!input.isLocked() && !virtualPlaying)) return;
      const shells = sim.incendiary_shells?.() ?? 0;
      if (shells <= 0) {
        showToast("NO DRAGON'S BREATH SHELLS — CRAFT IN [B] FIELD KIT OR OPEN WARD B SAFE", 2.4);
        return;
      }
      const next = !sim.is_incendiary_active?.();
      sim.set_incendiary_mode?.(next);
      audio.playWeaponSwitch();
      showToast(
        next ? `DRAGON'S BREATH 12G LOADED (${shells} SHELLS)` : 'STANDARD 00 BUCKSHOT LOADED',
        2.0
      );
    },
    onInspect: () => {
      viewmodel.triggerInspect();
    },
    onSwitchWeapon: (kind) => {
      if (kind === 3 && !sim.is_magnum_unlocked?.()) {
        showToast('.357 MAGNUM LOCKED — CRACK ADMINISTRATION SAFE IN FOYER', 2.4);
        return;
      }
      if (endless.hasModifier('sidearm_only') && kind !== 1 && kind !== 3) {
        showToast('SIDEARM ONLY MODIFIER ACTIVE — PM [2] & MAGNUM [4] ONLY', 2.0);
        return;
      }
      if (sim.weapon_kind() !== kind) audio.playWeaponSwitch();
      sim.set_weapon_kind(kind);
      viewmodel.setWeaponKind(kind);
      settings.weaponKind = kind;
      saveSettings(settings);
    },
    onCycleWeapon: (delta) => {
      const unlocked: (0 | 1 | 2 | 3)[] = endless.hasModifier('sidearm_only')
        ? sim.is_magnum_unlocked?.()
          ? [1, 3]
          : [1]
        : sim.is_magnum_unlocked?.()
          ? [0, 1, 2, 3]
          : [0, 1, 2];
      const cur = sim.weapon_kind() as 0 | 1 | 2 | 3;
      const idx = Math.max(0, unlocked.indexOf(cur));
      const next = unlocked[(idx + delta + unlocked.length) % unlocked.length];
      if (sim.weapon_kind() !== next) audio.playWeaponSwitch();
      sim.set_weapon_kind(next);
      viewmodel.setWeaponKind(next);
      settings.weaponKind = next;
      saveSettings(settings);
    },
    onRestart: () => {
      if (hasEnteredOnce) restartChapter(false);
    },
    onUnstuck: () => {
      if (chapterOver || !hasEnteredOnce) return;
      const recovered = sim.unstuck_player?.();
      if (recovered) {
        showToast(`POSITION RECOVERED — ${recovered.toUpperCase()}`, 2.6);
      }
    },
    onPreset: (p) => applyPreset(p),
    onLockChange: (locked) => {
      if (locked) {
        virtualPlaying = false;
        deployScreen.classList.add('hidden');
        hud.classList.remove('hidden');
        setJournalOpen(false);
        setKitOpen(false);
        document.body.dataset.state = 'playing';
      } else if (!chapterOver && !journalOpen && !kitOpen && !activeSafeModal && !virtualPlaying) {
        deployBtnLabel.textContent = hasEnteredOnce ? 'RESUME NIGHTMARE' : 'ENTER THE COMPOUND';
        restartMenuBtn.classList.toggle('hidden', !hasEnteredOnce);
        deployScreen.classList.remove('hidden');
        document.body.dataset.state = hasEnteredOnce ? 'paused' : 'title';
      }
    },
  };

  const input = new TacticalInput(canvas, inputCallbacks);

  const pauseToMenu = () => {
    virtualPlaying = false;
    input.setVirtualLock(false);
    input.releaseLock();
    mobileControls.resetAll();
    deployBtnLabel.textContent = hasEnteredOnce ? 'RESUME NIGHTMARE' : 'ENTER THE COMPOUND';
    restartMenuBtn.classList.toggle('hidden', !hasEnteredOnce);
    deployScreen.classList.remove('hidden');
    document.body.dataset.state = hasEnteredOnce ? 'paused' : 'title';
  };

  // Mobile Auto-Fullscreen + Landscape Orientation Lock (Video-Mode Immersion)
  const rotateGateEl = document.getElementById('mobile-rotate-gate');
  const rotateEnterBtn = document.getElementById('rotate-enter-btn');
  const rotateDismissBtn = document.getElementById('rotate-dismiss-btn');
  let rotateGateDismissed = false;
  let lastViewportW = 0;
  let lastViewportH = 0;

  const enterMobileFullscreenAndLandscape = async (): Promise<void> => {
    try {
      const rootEl = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void> | void;
      };
      if (!document.fullscreenElement) {
        if (typeof rootEl.requestFullscreen === 'function') {
          await rootEl.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
        } else if (typeof rootEl.webkitRequestFullscreen === 'function') {
          await rootEl.webkitRequestFullscreen();
        }
      }
    } catch {
      // Browsers without Fullscreen API (e.g. iOS Safari) degrade gracefully
    }
    try {
      const orient = screen.orientation as ScreenOrientation & {
        lock?: (o: string) => Promise<void>;
      };
      if (orient && typeof orient.lock === 'function') {
        await orient.lock('landscape');
      }
    } catch {
      // Orientation lock requires fullscreen on Android Chrome; ignore if unsupported
    }
  };

  const toggleMobileFullscreen = async (): Promise<void> => {
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // Ignore
      }
    } else {
      await enterMobileFullscreenAndLandscape();
    }
  };

  let lastDeviceDpr = window.devicePixelRatio || 1;
  const syncViewportSize = (force = false) => {
    const vv = window.visualViewport;
    const rawW = canvas.clientWidth || (vv ? vv.width : window.innerWidth);
    const rawH = canvas.clientHeight || (vv ? vv.height : window.innerHeight);
    const w = Math.max(1, Math.round(rawW));
    const h = Math.max(1, Math.round(rawH));
    const liveDpr = window.devicePixelRatio || 1;

    // Update Portrait-to-Landscape gate visibility cleanly
    if (rotateGateEl) {
      const showRotate = shouldShowRotatePrompt(
        settings.touchControls,
        w,
        h,
        rotateGateDismissed
      );
      rotateGateEl.classList.toggle('hidden', !showRotate);
    }

    if (
      !force &&
      Math.abs(w - lastViewportW) < 2 &&
      Math.abs(h - lastViewportH) < 2 &&
      Math.abs(liveDpr - lastDeviceDpr) < 0.02
    ) {
      return;
    }
    lastViewportW = w;
    lastViewportH = h;
    lastDeviceDpr = liveDpr;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    unified.resize(w, h);
    const dpr = unified.getPixelRatio();
    glPost?.resize(w, h, dpr);
    gpuPost?.resize(w, h, dpr);
  };
  if (typeof ResizeObserver !== 'undefined') {
    const canvasResizeObserver = new ResizeObserver(() => syncViewportSize());
    canvasResizeObserver.observe(canvas);
  }

  rotateEnterBtn?.addEventListener('click', () => {
    audio.ensureRunning();
    void enterMobileFullscreenAndLandscape().finally(() => {
      syncViewportSize(true);
    });
  });
  rotateDismissBtn?.addEventListener('click', () => {
    audio.ensureRunning();
    rotateGateDismissed = true;
    rotateGateEl?.classList.add('hidden');
    void enterMobileFullscreenAndLandscape();
  });

  const mobileControls = new MobileTouchControls(input, {
    onReload: () => inputCallbacks.onReload(),
    onInteract: () => inputCallbacks.onInteract(),
    onToggleFlashlight: () => inputCallbacks.onToggleFlashlight(),
    onToggleMap: () => inputCallbacks.onToggleMapExpand(),
    onToggleKit: () => inputCallbacks.onToggleKit(),
    onHeal: () => inputCallbacks.onArmorPlate(),
    onGrenade: () => inputCallbacks.onThrowGrenade(),
    onMelee: () => inputCallbacks.onMelee(),
    onQuickTurn: () => inputCallbacks.onQuickTurn(),
    onSwitchWeapon: (kind) => inputCallbacks.onSwitchWeapon(kind),
    onPause: pauseToMenu,
    onToggleFullscreen: () => {
      void toggleMobileFullscreen();
    },
  });

  applySettings(settings);
  syncViewportSize(true);

  // Evil Within Theatrical Vertical Menu & Slide-In Drawers
  let activeDrawer: string | null = null;
  const setActiveDrawer = (name: string | null) => {
    activeDrawer = activeDrawer === name ? null : name;
    document.querySelectorAll<HTMLElement>('.ew-drawer').forEach((d) => {
      d.classList.toggle('hidden', d.id !== `drawer-${activeDrawer}`);
    });
    document.querySelectorAll<HTMLElement>('.menu-drawer-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.drawer === activeDrawer);
    });
  };

  document.querySelectorAll<HTMLButtonElement>('.menu-drawer-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      setActiveDrawer(btn.dataset.drawer ?? null);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-close-drawer]').forEach((btn) => {
    btn.addEventListener('click', () => setActiveDrawer(null));
  });

  modeToggleBtn.addEventListener('click', () => {
    selectedMode = selectedMode === 'story' ? 'endless' : 'story';
    syncDifficultyUi();
  });

  document.querySelectorAll<HTMLButtonElement>('.mod-toggle').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.mod as EndlessModifierId;
      const next = !endless.hasModifier(id);
      endless.setModifier(id, next);
      btn.classList.toggle('active', next);
    });
  });

  difficultyToggleBtn.addEventListener('click', () => {
    const nextDiff = settings.difficulty === 'survival' ? 'nightmare' : 'survival';
    applySettings({ ...settings, difficulty: nextDiff });
    if (!hasEnteredOnce) {
      sim.reset();
    }
  });

  const bindRange = (id: string, valId: string, fmt: (v: number) => string, key: keyof PlayerSettings, initial: number) => {
    const el = document.getElementById(id) as HTMLInputElement;
    const valEl = document.getElementById(valId)!;
    el.value = String(initial);
    valEl.textContent = fmt(initial);
    el.addEventListener('input', () => {
      const n = Number(el.value);
      valEl.textContent = fmt(n);
      applySettings({ ...settings, [key]: n });
    });
  };
  bindRange('set-sens', 'val-sens', (v) => v.toFixed(2), 'sensitivity', settings.sensitivity);
  bindRange('set-ads', 'val-ads', (v) => v.toFixed(2), 'adsMult', settings.adsMult);
  bindRange('set-fov', 'val-fov', (v) => `${Math.round(v)}°`, 'baseFov', settings.baseFov);
  bindRange(
    'set-motion',
    'val-motion',
    (v) => `${Math.round(v * 100)}%`,
    'cameraMotion',
    settings.cameraMotion
  );
  bindRange('set-distort', 'val-distort', (v) => `${Math.round(v * 100)}%`, 'distortion', settings.distortion);
  bindRange('set-master', 'val-master', (v) => `${Math.round(v * 100)}%`, 'masterVol', settings.masterVol);
  bindRange('set-amb', 'val-amb', (v) => `${Math.round(v * 100)}%`, 'ambienceVol', settings.ambienceVol);

  const bindCheck = (id: string, key: keyof PlayerSettings, initial: boolean) => {
    const el = document.getElementById(id) as HTMLInputElement;
    el.checked = initial;
    el.addEventListener('change', () => {
      applySettings({ ...settings, [key]: el.checked });
    });
  };
  bindCheck('set-grain', 'grain', settings.grain);
  bindCheck('set-letterbox', 'letterbox', settings.letterbox);
  bindCheck('set-voice', 'voiceSynth', settings.voiceSynth);
  bindCheck('set-invert', 'invertY', settings.invertY);
  bindCheck('set-touch', 'touchControls', settings.touchControls);

  document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyPreset(btn.dataset.preset as GraphicsPreset);
      saveSettings(settings);
    });
  });

  const startOrResumeGame = async () => {
    // Unlock Web Audio synchronously FIRST inside the click gesture (before fullscreen/orientation lock)
    audio.ensureRunning();
    setActiveDrawer(null);
    deployBtn.blur();
    if (settings.touchControls) {
      void enterMobileFullscreenAndLandscape();
    }
    await audio.unlockAndPrewarm();
    if (!hasEnteredOnce) {
      hasEnteredOnce = true;
      restartChapter(false);
      return;
    }
    deployScreen.classList.add('hidden');
    hud.classList.remove('hidden');
    document.body.dataset.state = 'playing';
    if (settings.touchControls) {
      virtualPlaying = true;
      input.setVirtualLock(true);
      syncViewportSize(true);
    } else {
      input.requestLock();
    }
  };

  deployBtn.addEventListener('click', startOrResumeGame);

  // Title-to-Start keyboard handshake: Enter/Space starts from title screen; Escape closes drawers
  window.addEventListener('keydown', (e) => {
    if (document.body.dataset.state === 'title' && !deployScreen.classList.contains('hidden')) {
      if (e.code === 'Escape' && activeDrawer) {
        setActiveDrawer(null);
      } else if ((e.code === 'Enter' || e.code === 'Space') && !activeDrawer && !forceBootPreview) {
        const activeTag = (document.activeElement?.tagName ?? '').toLowerCase();
        if (activeTag !== 'input' && activeTag !== 'button') {
          e.preventDefault();
          void startOrResumeGame();
        }
      }
    }
  });

  restartMenuBtn.addEventListener('click', async () => {
    setActiveDrawer(null);
    await audio.unlockAndPrewarm();
    hasEnteredOnce = true;
    restartChapter(false);
  });

  deathRetryBtn.addEventListener('click', async () => {
    await audio.unlockAndPrewarm();
    restartChapter(false);
  });

  debriefReplayBtn.addEventListener('click', async () => {
    await audio.unlockAndPrewarm();
    restartChapter(false);
  });

  debriefMenuBtn.addEventListener('click', () => {
    debriefScreen.classList.add('hidden');
    hasEnteredOnce = false;
    virtualPlaying = false;
    restartChapter(true);
    deployBtnLabel.textContent = 'ENTER THE COMPOUND';
    restartMenuBtn.classList.add('hidden');
    deployScreen.classList.remove('hidden');
  });

  journalOverlay.addEventListener('click', (e) => {
    if (e.target === journalOverlay) {
      setJournalOpen(false);
      input.requestLock();
    }
  });

  const scheduleViewportSync = () => {
    syncViewportSize(true);
    window.setTimeout(() => syncViewportSize(true), 120);
    window.setTimeout(() => syncViewportSize(true), 320);
  };
  window.addEventListener('resize', scheduleViewportSync);
  window.addEventListener('orientationchange', scheduleViewportSync);
  document.addEventListener('fullscreenchange', scheduleViewportSync);
  window.visualViewport?.addEventListener('resize', () => syncViewportSize(false));

  // Global non-blocking audio unlock & auto-resume on ANY user gesture, tab return, or fullscreen transition
  const resumeAudioOnGesture = () => {
    audio.ensureRunning();
  };
  window.addEventListener('pointerdown', resumeAudioOnGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', resumeAudioOnGesture, { capture: true, passive: true });
  window.addEventListener('keydown', resumeAudioOnGesture, { capture: true, passive: true });
  window.addEventListener('click', resumeAudioOnGesture, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      audio.ensureRunning();
    }
  });
  document.addEventListener('fullscreenchange', () => {
    audio.ensureRunning();
  });

  // Lazy fullscreen handshake on first touch inside gameplay if URL bar reappeared
  window.addEventListener(
    'pointerdown',
    (e) => {
      if (
        settings.touchControls &&
        virtualPlaying &&
        !document.fullscreenElement &&
        e.pointerType === 'touch'
      ) {
        void enterMobileFullscreenAndLandscape();
      }
    },
    { passive: true }
  );

  // Reveal Live Iron Gate Title Screen smoothly (or jump straight in with ?autostart=1)
  const spawnPreset = urlParams.get('preset');
  if (spawnPreset === 'Fast' || spawnPreset === 'High' || spawnPreset === 'Photoreal') {
    applyPreset(spawnPreset);
  }
  if (forceBootPreview) {
    // Hold the Evil Within Loading Screen cleanly at 68% for visual inspection (?view=boot)
    setBootProgress(2, 68, 'UNSEALING ST. JUDE ARCHIVE');
    bootScreen.classList.remove('hidden', 'fade-out');
    deployScreen.classList.add('hidden');
    hud.classList.add('hidden');
  } else if (virtualPlaying) {
    bootScreen.classList.add('hidden');
    deployScreen.classList.add('hidden');
    hud.classList.remove('hidden');
    input.setVirtualLock(true);
    if (selectedMode === 'endless') {
      restartChapter(false);
    } else {
      sim.start_mission();
    }
    const spawnWeapon = urlParams.get('weapon');
    if (spawnWeapon === '0' || spawnWeapon === '1' || spawnWeapon === '2' || spawnWeapon === '3') {
      const wk = Number(spawnWeapon) as 0 | 1 | 2 | 3;
      if (wk === 3) {
        sim.set_magnum_unlocked?.(true);
        sim.add_weapon_ammo(3, 12);
      }
      sim.set_weapon_kind(wk);
      viewmodel.setWeaponKind(wk, true);
      dynamicAim.reset(wk);
    }
    const spawnPose = urlParams.get('pose');
    if (spawnPose === 'courtyard') {
      sim.set_player_pose(7.8, 0, 15.5, 0.04);
    } else if (spawnPose === 'foyer') {
      sim.set_player_pose(0.0, 0, -2.5, 0.0);
    } else if (spawnPose === 'wardb') {
      sim.set_player_pose(18.8, 0, -11.9, -Math.PI / 2);
    } else if (spawnPose === 'stealth') {
      sim.set_player_pose(0.0, 0, -22.65, Math.PI);
    } else if (spawnPose === 'extraction') {
      story.unlockForExtractionPose(sim);
      sim.set_player_pose(0.0, 0, -65.4, 0.0);
    } else if (spawnPose === 'boss') {
      story.unlockForExtractionPose(sim);
      sim.set_player_pose(0.0, 0, -35.8, 0.0);
    }
    if (forceSafePreview) {
      enjoyment.safes.safes[0].clueFound = true;
      openSafeModal(enjoyment.safes.safes[0]);
    }
  } else {
    bootScreen.classList.add('fade-out');
    setTimeout(() => {
      bootScreen.classList.add('hidden');
      deployScreen.classList.remove('hidden');
    }, 450);
  }

  let prevMs = performance.now();
  let fpsTimer = 0;
  let fpsFrames = 0;
  let elapsedSec = 0;
  let viewportSyncTimer = 0;
  let diagSyncTimer = 0.25;
  let frameCounter = 0;
  let lastAimRayDist = 45;

  // Dirty-checked DOM helpers to avoid touching layout/style/text nodes at 60–120 Hz when unchanged
  const textCache = new WeakMap<Element, string>();
  const setText = (el: Element, value: string) => {
    if (textCache.get(el) !== value) {
      textCache.set(el, value);
      el.textContent = value;
    }
  };
  const widthCache = new WeakMap<HTMLElement, string>();
  const setWidth = (el: HTMLElement, value: string) => {
    if (widthCache.get(el) !== value) {
      widthCache.set(el, value);
      el.style.width = value;
    }
  };
  const opacityCache = new WeakMap<HTMLElement, string>();
  const setOpacity = (el: HTMLElement, value: string) => {
    if (opacityCache.get(el) !== value) {
      opacityCache.set(el, value);
      el.style.opacity = value;
    }
  };
  const dataCache: Record<string, string> = Object.create(null);
  const setBodyData = (key: string, value: string) => {
    if (dataCache[key] !== value) {
      dataCache[key] = value;
      document.body.dataset[key] = value;
    }
  };
  let lastAdsScaleStr = '';
  let lastAdsStyle = '';

  const scheduleSoftwareNext = (cb: () => void) => {
    const gl = unified.webglRenderer?.getContext() as WebGL2RenderingContext | undefined;
    if (!gl || typeof gl.fenceSync !== 'function') {
      window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        window.setTimeout(cb, 80);
      }
    };
    window.setTimeout(poll, 5);
  };

  const tick = (nowMs: number) => {
    if (document.hidden) {
      prevMs = nowMs;
      if (unified.isSoftwareGl) {
        scheduleSoftwareNext(() => tick(performance.now()));
      } else {
        requestAnimationFrame(tick);
      }
      return;
    }
    const rawDeltaSec = (nowMs - prevMs) / 1000;
    prevMs = nowMs;
    const step = computeFrameStep(rawDeltaSec, hitstopTimer, hitstopCooldown);
    const dt = step.dt;
    const simDt = step.simDt;
    hitstopTimer = step.nextHitstopTimer;
    hitstopCooldown = step.nextHitstopCooldown;
    elapsedSec += dt;
    frameCounter++;

    // Timer-gated safety net for mobile URL-bar collapse (event listeners handle instant resizes without per-frame layout reflow!)
    viewportSyncTimer += dt;
    if (viewportSyncTimer >= 0.6) {
      viewportSyncTimer = 0;
      syncViewportSize(false);
    }

    fpsFrames++;
    fpsTimer += dt;
    if (fpsTimer >= 0.4) {
      setText(fpsEl, `${Math.round(fpsFrames / fpsTimer)} FPS`);
      fpsFrames = 0;
      fpsTimer = 0;
    }

    const playingActive =
      (input.isLocked() || virtualPlaying) && !chapterOver && !journalOpen && !kitOpen && !activeSafeModal;

    // Adaptive resolution scaling: gently scales render resolution under sustained GPU load on desktop & mobile
    if (
      playingActive &&
      !unified.isSoftwareGl &&
      resGovernor.sample(rawDeltaSec * 1000)
    ) {
      unified.setResolutionScale(resGovernor.getScale());
      const dpr = unified.getPixelRatio();
      const w = lastViewportW || window.innerWidth;
      const h = lastViewportH || window.innerHeight;
      glPost?.resize(w, h, dpr);
      gpuPost?.resize(w, h, dpr);
    }

    if (playingActive) {
      runElapsed += dt;
      const inp = input.consumeFrameInput();
      lastCrouch = inp.crouch;
      sim.set_input(
        inp.forward,
        inp.strafe,
        inp.sprint,
        inp.crouch,
        inp.jump,
        inp.ads || forceAdsPreview,
        inp.lean,
        inp.dyaw,
        inp.dpitch
      );
      if (input.isTriggerHeld() && sim.weapon_kind() === 0) {
        fireShot();
      }
      sim.set_flashlight_on?.(viewmodel.isFlashlightEnabled());
      sim.step(simDt);
      if (sim.take_auto_reload()) {
        audio.playReload(sim.weapon_kind());
      }
      if (sim.take_exhausted_trigger?.()) {
        audio.playExhaustedBreath();
      }
      if (sim.take_spot_sting?.()) {
        audio.playHorrorSting();
        // Spatialize the spotting infected's feral alert shriek from the nearest active bot
        let bestDist = Infinity;
        let sx = snap.camX - Math.sin(snap.camYaw) * 6;
        let sz = snap.camZ - Math.cos(snap.camYaw) * 6;
        let sKind = 0;
        const bCount = sim.bot_count();
        for (let i = 0; i < bCount; i++) {
          if (sim.bot_hp(i) <= 0) continue;
          const bx = sim.bot_x(i);
          const bz = sim.bot_z(i);
          const d = Math.hypot(bx - snap.camX, bz - snap.camZ);
          if (d < bestDist) {
            bestDist = d;
            sx = bx;
            sz = bz;
            sKind = sim.bot_kind(i);
          }
        }
        audio.playZombieSpotScream(sx, 1.5, sz, sKind);
      }
    }

    snap.update(sim);
    if (forceAdsPreview) {
      snap.setAdsBlendOverride(1);
    }

    // Consume archetype special combat cues (Brute bull-rush/wall-stun, Howler shriek/interrupt)
    let cueCode = sim.pop_special_cue?.() ?? 0;
    while (cueCode > 0) {
      const cx = sim.last_cue_x?.() ?? snap.camX;
      const cy = sim.last_cue_y?.() ?? snap.camY;
      const cz = sim.last_cue_z?.() ?? snap.camZ;
      if (cueCode === 1) {
        audio.playBruteChargeRoar(cx, cy, cz, false);
        const brokenByBrute = enjoyment.traps.shatterGlassInRadius(cx, cz, 3.6);
        for (const bg of brokenByBrute) {
          enjoyment.syncGlassBroken(enjoyment.traps.glasses.indexOf(bg), sim);
          audio.playGlassShatter(bg.x, bg.y, bg.z);
        }
        showToast('WARDEN BRUTE CHARGING — EVADE!', 2.2);
      } else if (cueCode === 2) {
        audio.playBruteChargeRoar(cx, cy, cz, true);
        showToast('BRUTE WALL-STUNNED — CRITICAL WINDOW!', 2.4);
      } else if (cueCode === 3) {
        audio.playHowlerShriek(cx, cy, cz, true);
        showToast('HOWLER SHRIEKING — HEADSHOT TO INTERRUPT!', 2.1);
      } else if (cueCode === 4) {
        audio.playHowlerShriek(cx, cy, cz, false);
        showToast('BIO-SHRIEK — NEARBY INFECTED ALERTED!', 2.5);
      } else if (cueCode === 5) {
        audio.playHowlerInterrupt(cx, cy, cz);
        triggerHitMarker(false, 'head');
        showToast('HOWLER SHRIEK INTERRUPTED!', 2.0);
      } else if (cueCode === 6) {
        audio.playBossPhaseRoar(cx, cy, cz);
        camRig.addTrauma(0.45);
        showToast('SUBJECT ZERO ENRAGED — PHASE II OVERDRIVE!', 3.2);
      } else if (cueCode === 7) {
        audio.playBossSlam(cx, cy, cz);
        camRig.addTrauma(0.42);
        showToast('MORGUE WARDEN CLEAVER SLAM!', 2.0);
      }
      cueCode = sim.pop_special_cue?.() ?? 0;
    }

    // Trigger barrel/grenade explosions from WASM (also shatters nearby glass & ignites oil slicks!)
    while (sim.pop_explosion()) {
      const ex = sim.last_exp_x();
      const ey = sim.last_exp_y();
      const ez = sim.last_exp_z();
      const er = sim.last_exp_radius();
      explosions.spawnExplosion(ex, ey, ez, er);
      audio.playExplosion(Math.hypot(ex - snap.camX, ez - snap.camZ), ex, ey, ez);
      const brokenGlass = enjoyment.traps.shatterGlassInRadius(ex, ez, er + 1.4);
      for (const bg of brokenGlass) {
        enjoyment.syncGlassBroken(enjoyment.traps.glasses.indexOf(bg), sim);
        audio.playGlassShatter(bg.x, bg.y, bg.z);
      }
      const litOils = enjoyment.oils.igniteAtPoint(ex, ez, er + 1.4);
      for (const lo of litOils) {
        audio.playFireIgnite(lo.x, 0.4, lo.z);
      }
    }
    if (sim.take_grenade_bounce()) {
      audio.playGrenadeBounce();
    }
    prevGrenadeCount = sim.grenade_count();
    if (sim.take_plate_completed()) {
      showToast('EPINEPHRINE INJECTED (+45 VITALS)', 1.8);
    }

    // Consume deterministic Rust/WASM events via FeelDirector (no JS nearest-bot guessing)
    feelDirector.processFrame(
      sim,
      wasmMemory,
      snap.camYaw,
      snap.camX,
      snap.camY,
      snap.camZ,
      snap.adsBlend,
      {
        addCameraTrauma: (amt) => camRig.addTrauma(amt),
        addLandingDip: (mag) => camRig.addLandingDip(mag),
        triggerViewmodelShot: (kind, ads) =>
          viewmodel.triggerShotImpulse(kind, ads, Boolean(sim.last_shot_incendiary?.())),
        triggerViewmodelDryFire: () => viewmodel.triggerDryFire(),
        triggerViewmodelHurtShove: (sideDot, mag) => viewmodel.triggerHurtShove(sideDot, mag),
        onDryFire: () => audio.playDryFire(),
        onReload: (ev) => {
          viewmodel.triggerReloadAnim(ev.id);
          audio.playReload(ev.id);
        },
        onShot: () => {
          // Pump-action foley & weapon-specific gunshots are layered inside audio.playGunshot(kind)
        },
        onFootstep: (ev) => {
          if (!playingActive) return;
          const outdoor = snap.camZ > 22 || Math.abs(snap.camX) > 26;
          audio.playFootstep(ev.mag * 5.45, ev.id === 1, outdoor ? 'sand' : 'stone');
        },
        onLand: (ev) => {
          if (!playingActive) return;
          const outdoor = snap.camZ > 22 || Math.abs(snap.camX) > 26;
          audio.playFootstep(4.6 + ev.mag * 2.0, false, outdoor ? 'sand' : 'stone');
        },
        onPlayerHurt: (ev) => {
          audio.playPlayerHurt(ev.mag);
          bloodDropsOverlay = Math.min(1.0, bloodDropsOverlay + 0.55 * ev.mag);
          // ev.dx/ev.dz point away from attacker; negate to point toward attacker
          const toAtkX = -ev.dx;
          const toAtkZ = -ev.dz;
          const dotFwd = toAtkX * -Math.sin(snap.camYaw) + toAtkZ * -Math.cos(snap.camYaw);
          const dotRight = toAtkX * Math.cos(snap.camYaw) + toAtkZ * -Math.sin(snap.camYaw);
          const dirCls =
            Math.abs(dotRight) >= Math.abs(dotFwd)
              ? dotRight > 0
                ? 'dir-right'
                : 'dir-left'
              : dotFwd > 0
                ? 'dir-top'
                : 'dir-bottom';
          dirHitEl.className = `dir-hit ${dirCls}`;
          dirHitTimer = 0.38;
        },
        onBotHit: (ev) => {
          zombies.handleBotHit(ev);
        },
        onBotCrippled: (ev) => {
          zombies.handleBotCrippled(ev);
        },
        onBotKilled: (ev) => {
          zombies.handleBotKilled(ev, bloodFx);
          const killedKind = sim.bot_kind(ev.id | 0);
          audio.playZombieDeathScream(ev.x, ev.y, ev.z, killedKind, ev.zone === 2);
          const dropAmt = computeEnemySalvageDrop(killedKind, ev.zone === 2, ev.mag >= 1.2);
          salvage.spawnDrop(ev.x, ev.z, dropAmt);
          if (endless.active) {
            const ek = endless.recordKill(killedKind, ev.zone === 2, false);
            if (ek.combo >= 3) {
              showToast(`${ek.combo}x COMBO · +${ek.pointsAwarded} PTS`, 1.4);
            }
          }
          if (killedKind === 4) {
            bossDefeated = true;
            camRig.addTrauma(0.42);
            showToast('SUBJECT ZERO NEUTRALIZED! (+8 SALVAGE JACKPOT)', 3.6);
          }
        },
        onBotAttackStart: (ev) => {
          zombies.handleBotAttackStart(ev);
          const atkKind = sim.bot_kind(ev.id | 0);
          if (playingActive) audio.playZombieAttack(ev.x, ev.y, ev.z, atkKind, false);
        },
      }
    );

    bloodDropsOverlay = Math.max(0, bloodDropsOverlay - dt * 0.28);
    if (hitConfirmTimer > 0) {
      hitConfirmTimer = Math.max(0, hitConfirmTimer - dt);
      if (hitConfirmTimer <= 0) {
        crosshair.classList.remove('hit-body', 'hit-head', 'hit-kill');
      }
    }
    if (dirHitTimer > 0) {
      dirHitTimer = Math.max(0, dirHitTimer - dt);
      if (dirHitTimer <= 0) {
        dirHitEl.className = 'dir-hit';
      }
    }

    // Death check
    if (playingActive && snap.playerHp <= 0) {
      chapterOver = true;
      virtualPlaying = false;
      document.body.dataset.state = 'gameover';
      input.releaseLock();
      if (endless.active) {
        careerStats = recordEndlessRun(careerStats, {
          wave: endless.wave,
          score: endless.score,
          kills: sim.kills(),
          headshots: sim.headshots(),
          maxCombo: endless.maxCombo,
        });
        saveCareerStats(careerStats);
        bestEndlessVal.textContent = `W${careerStats.bestEndlessWave} · ${careerStats.bestEndlessScore}`;
        deathKicker.textContent = `WARD SURVIVAL · WAVE ${endless.wave}`;
        deathTitle.textContent = `SCORE ${endless.score}`;
      }
      deathTime.textContent = formatTimer(runElapsed);
      deathKills.textContent = String(sim.kills());
      deathTapes.textContent = endless.active
        ? `MAX ${endless.maxCombo}x COMBO`
        : `${story.collectedTapeCount()} / ${story.tapes.length}`;
      deathScreen.classList.remove('hidden');
    }

    // Phase 3 Scare Director, Setpiece Director (Blackouts / Holdout / Phantoms), and Endless Ward Survival tick
    if (playingActive) {
      const playerIndoors =
        (Math.abs(snap.camX) < 56 && snap.camZ <= 2 && snap.camZ >= -28) ||
        (Math.abs(snap.camX) < 17 && snap.camZ < -28 && snap.camZ >= -52);

      // Stealth darkness multiplier from shattered overhead tubes & blackouts
      const darkMult = enjoyment.traps.getDarknessStealthMultiplier(
        snap.camX,
        snap.camZ,
        setpieces.isBlackoutActive()
      );
      sim.set_stealth_darkness_mult?.(darkMult);

      // Safe clue plaque auto-discovery on proximity
      const foundClue = enjoyment.safes.checkClueProximity(snap.camX, snap.camZ);
      if (foundClue) {
        audio.playSafeBeep(true);
        showToast(`CLUE FOUND: ${foundClue.clueTitle} — ${foundClue.clueHint}`, 4.2);
      }

      // Setpiece Director update (Breaker A blackout, 20s Morgue bulkhead holdout, corridor phantoms)
      const spEvents = setpieces.update({
        dt,
        playerX: snap.camX,
        playerZ: snap.camZ,
        camDirX: -Math.sin(snap.camYaw),
        camDirZ: -Math.cos(snap.camYaw),
        flashlightOn: viewmodel.isFlashlightEnabled(),
        adsBlend: snap.adsBlend,
        allowPhantoms: playerIndoors && !endless.active,
      });
      for (const se of spEvents) {
        if (se.type === 'holdout_wave') {
          const pts = pickAmbushSpawnPoints(snap.camX, snap.camZ, 0, -22, ASYLUM_NAV_NODES, se.spawnCount);
          for (let i = 0; i < pts.length; i++) {
            const k = (i % 3 === 0 ? 1 : 0) as 0 | 1;
            const fy = Math.atan2(snap.camX - pts[i].x, snap.camZ - pts[i].z);
            sim.deploy_ambush_bot?.(k, pts[i].x, 0, pts[i].z, fy);
          }
          sim.alert_enemies_in_radius(snap.camX, 0, snap.camZ, 50.0);
          audio.playHorrorSting();
          showToast(`HOLDOUT WAVE ${se.waveIndex} — DEFEND UNTIL BULKHEAD OPENS!`, 2.6);
        } else if (se.type === 'holdout_complete') {
          story.completeMorgueHoldout(sim, audio);
          showToast('NORTH MORGUE BULKHEAD UNSEALED — BREACH NORTH WING!', 3.6);
        } else if (se.type === 'phantom_vanish') {
          audio.playPhantomWhisper(se.x, 1.5, se.z);
        }
      }

      // Endless Ward Survival wave & supply crate orchestration
      if (endless.active) {
        const endRes = endless.update(dt, sim.active_bot_count(), snap.camX, snap.camZ);
        if (endRes.waveClearedBonus > 0) {
          showToast(`WAVE ${endless.wave} CLEARED! +${endRes.waveClearedBonus} PTS`, 2.8);
        }
        if (endRes.supplySpawned) {
          audio.playSupplyDropBeacon();
          showToast(`EMERGENCY DROP: ${endless.supplyDrop.label}`, 3.2);
        }
        if (endRes.spawnWave) {
          for (const en of endRes.spawnWave.enemies) {
            const fy = Math.atan2(snap.camX - en.x, snap.camZ - en.z);
            sim.deploy_ambush_bot?.(en.kind, en.x, 0, en.z, fy);
          }
          sim.alert_enemies_in_radius(snap.camX, 0, snap.camZ, 68.0);
          audio.playHorrorSting();
          showToast(
            endRes.spawnWave.isBossWave
              ? `WAVE ${endRes.spawnWave.wave} — SUBJECT ZERO INBOUND!`
              : `WAVE ${endRes.spawnWave.wave} — ${endRes.spawnWave.enemies.length} HOSTILES INBOUND`,
            2.8
          );
        }
        if (endless.tryCollectSupplyDrop(snap.camX, snap.camZ)) {
          sim.add_weapon_ammo(0, 30);
          sim.add_weapon_ammo(1, 24);
          sim.add_weapon_ammo(2, 10);
          sim.add_weapon_ammo(3, 12);
          sim.add_incendiary_shells?.(4);
          sim.set_armor_plates(Math.min(6, sim.armor_plates() + 1));
          sim.add_ammo_and_bombs(0, 1);
          crafting.addScrap(2);
          audio.playSupplyDropBeacon();
          showToast("SUPPLY CRATE SECURED — FULL AMMO, +4 DRAGON'S BREATH, +1 SYRINGE!", 3.2);
        }
      } else {
        const scareCmds = scareDirector.update({
          dt,
          playerHp: snap.playerHp,
          flashlightBattery: story.battery,
          flashlightOn: viewmodel.isFlashlightEnabled(),
          indoors: playerIndoors,
          stealthState: sim.stealth_state?.() ?? 0,
          nearestThreatDist: sim.nearest_alert_bot_dist?.() ?? 999,
          playerX: snap.camX,
          playerZ: snap.camZ,
          isNightmare: settings.difficulty === 'nightmare',
          extracted: story.extracted,
        });
        if (scareCmds.length > 0) {
          executeScareCommands(scareCmds);
        }
      }
    }

    // Flashlight battery drain & EMI sputter
    const batFactor = playingActive
      ? story.update(dt, elapsedSec, viewmodel.isFlashlightEnabled())
      : 1.0;
    viewmodel.setFlashlightBatteryFactor(
      batFactor * scareDirector.getFlashlightEmiFactor(elapsedSec)
    );

    // Camera & World updates
    const { showViewmodel } = camRig.update({
      camera,
      snap,
      dt,
      elapsedSec,
      baseFov: settings.baseFov,
      cameraMotion: settings.cameraMotion,
      isLocked: playingActive,
      matchEnded: chapterOver,
      isCountdown: false,
      weaponKind: sim.weapon_kind(),
    });

    const mobileFast = (unified.isMobileGpu || settings.touchControls) && activePreset.id === 'Fast';
    const camFwdX = -Math.sin(snap.camYaw);
    const camFwdZ = -Math.cos(snap.camYaw);
    const maxShadowCasters =
      activePreset.id === 'Photoreal' ? 4 : activePreset.id === 'High' && !mobileFast ? 2 : 0;

    world.update(
      dt,
      elapsedSec,
      camera.position,
      {
        a: story.breakers[0].activated,
        b: story.breakers[1].activated,
        c: story.breakers[2].activated,
      },
      story.morgueDoorOpen,
      mobileFast,
      activePreset.overheadShadows,
      setpieces.permanentBlackout,
      setpieces.getHoldoutDoorProgress()
    );
    fxLight.beginFrame();
    const enjoyRes = enjoyment.update(
      dt,
      elapsedSec,
      sim,
      setpieces.phantom,
      endless.supplyDrop,
      setpieces.isBlackoutActive()
    );
    for (const sIdx of enjoyRes.openedShutters) {
      const sh = enjoyment.traps.shutters[sIdx];
      if (sh) audio.playShutterSlam(sh.x, 1.8, sh.z, true);
    }

    zombies.update(
      sim,
      bloodFx,
      dt,
      elapsedSec,
      {
        onZombieAttack: (zx, zy, zz, kind) => {
          if (playingActive) audio.playZombieAttack(zx, zy, zz, kind, false);
        },
        onZombieFootstep: (zx, zy, zz) => {
          audio.playRemoteFootstep(zx, zy, zz, false, false);
        },
        onZombieGroan: (zx, zy, zz, kind) => {
          audio.playZombieGroan(zx, zy, zz, kind, false);
        },
      },
      mobileFast,
      camFwdX,
      camFwdZ,
      maxShadowCasters
    );

    bloodFx.update(dt);
    arcTraps.update(dt, elapsedSec, snap.camX, snap.camZ);
    if (playingActive) {
      salvage.update(dt, elapsedSec, snap.camX, snap.camZ, (amount) => {
        crafting.addScrap(amount);
        audio.playSalvagePickup();
        showToast(`+${amount} SALVAGE PARTS (${crafting.scrap} TOTAL · [B] KIT)`, 2.0);
      });
    }
    ballistics.update(dt, {
      onCasingBounce: (cx, cy, cz, intensity) => {
        audio.playCasingBounce(cx, cy, cz, intensity);
      },
      onMagBounce: (mx, my, mz) => {
        audio.playMagDrop(mx, my, mz);
      },
    });
    explosions.update(sim, dt);
    fxLight.commit();

    viewmodel.setVisible(showViewmodel);
    if (showViewmodel) {
      viewmodel.setAmmoLockState(snap.ammo, snap.isReloading);
      const currentWKind = sim.weapon_kind();
      if (currentWKind === 0) {
        if ((frameCounter & 1) === 0) {
          lastAimRayDist = sim.raycast_aim_distance();
        }
      } else {
        lastAimRayDist = 45;
      }
      viewmodel.update({
        camera,
        dt,
        deadzoneYaw: snap.deadzoneYaw,
        deadzonePitch: snap.deadzonePitch,
        kickback: snap.recoilKickback,
        recoilRoll: snap.recoilRoll,
        walkPhase: snap.walkPhase,
        breathPhase: snap.breathPhase,
        playerSpeed: snap.playerSpeed,
        adsBlend: snap.adsBlend,
        tacSprintBlend: snap.tacSprintBlend,
        slideBlend: snap.slideBlend,
        vaultBlend: snap.vaultBlend,
        hurtRoll: snap.hurtRoll,
        landingImpulse: snap.landingImpulse,
        reloadProgress: snap.reloadProgress,
        isReloading: snap.isReloading,
        plateProgress: snap.plateProgress,
        isPlating: snap.isPlating,
        meleeProgress: snap.meleeProgress,
        drawProgress: snap.drawProgress,
        wallObstruction: snap.wallObstruction,
        muzzleFlash: snap.muzzleFlash,
        aimRayDistance: lastAimRayDist,
        camYaw: snap.camYaw,
        camPitch: snap.camPitch,
        postFxActive: activePreset.postFx,
        onDropMagazine: (mPos) => {
          ballistics.spawnDroppedMag(mPos);
          audio.playMagDrop(mPos.x, mPos.y, mPos.z);
        },
        onPumpEjectShell: () => {
          const ej = viewmodel.getEjectionWorldTransform();
          ballistics.spawnShellCasing(ej.pos, ej.right, ej.up, ej.forward, true);
        },
      });
    }

    const nearestThreat = playingActive ? (sim.nearest_alert_bot_dist?.() ?? 999) : 999;
    const isExhausted = playingActive ? Boolean(sim.is_exhausted?.()) : false;
    const threatProx = nearestThreat < 8 ? Math.max(0, 1 - nearestThreat / 8) : 0;
    audio.updateListener(camera);
    const tinnitusAmt = playingActive ? (sim.tinnitus?.() ?? 0) : 0;
    audio.updateSuppressionFilter(snap.suppression, tinnitusAmt, dt);
    audio.updateHorrorTension(nearestThreat, isExhausted, dt);
    audio.updateHeartbeat(snap.playerHp / 100.0, dt, threatProx, isExhausted);

    // HUD Refresh (dirty-checked DOM writes so unchanged telemetry costs zero browser recalcs)
    if (playingActive) {
      const currentZone = world.getZoneName(snap.camX, snap.camZ);
      setText(zoneEl, currentZone);
      if (currentZone !== lastZoneName) {
        lastZoneName = currentZone;
        if (!endless.active) {
          story.onEnterZone(currentZone);
        }
      }
      if (!endless.active) {
        setText(objEl, story.getObjectiveText());
      }
      brkA.classList.toggle('on', story.breakers[0].activated);
      brkB.classList.toggle('on', story.breakers[1].activated);
      brkC.classList.toggle('on', story.breakers[2].activated);
      setText(tapesEl, `TAPES ${story.collectedTapeCount()}/${story.tapes.length}`);
      setText(clockEl, formatClock(runElapsed));

      const maxHpVal = sim.player_max_hp?.() ?? 100;
      const hpVal = Math.max(0, Math.round(snap.playerHp));
      const hpPct = Math.min(100, (hpVal / Math.max(1, maxHpVal)) * 100);
      setText(hpNumEl, String(hpVal));
      setWidth(hpFillEl, `${hpPct.toFixed(1)}%`);
      if (hpPct < hpGhostValue) {
        hpGhostValue = Math.max(hpPct, hpGhostValue - dt * 18);
      } else {
        hpGhostValue = hpPct;
      }
      setWidth(hpGhostEl, `${hpGhostValue.toFixed(1)}%`);

      const stamRatio = sim.stamina ? sim.stamina() : 1.0;
      setWidth(staminaFillEl, `${Math.round(stamRatio * 100)}%`);
      staminaFillEl.classList.toggle('exhausted', isExhausted);

      const hurtOp = Math.min(
        0.95,
        snap.damageFlash * 0.85 + Math.max(0, 1 - snap.playerHp / 45) * 0.45
      ).toFixed(2);
      setOpacity(hurtVignette, hurtOp);

      setText(syringesEl, `[V] SYRINGE x${snap.armorPlates}`);
      setText(grenadesEl, `[G] FRAG x${prevGrenadeCount}`);
      if (snap.isPlating) {
        setText(actionStatusEl, `INJECTING ${Math.round(snap.plateProgress * 100)}%`);
        actionStatusEl.classList.remove('hidden');
      } else if (snap.isReloading) {
        setText(actionStatusEl, `RELOADING ${Math.round(snap.reloadProgress * 100)}%`);
        actionStatusEl.classList.remove('hidden');
      } else {
        actionStatusEl.classList.add('hidden');
      }

      const wKind = sim.weapon_kind() as WeaponId;
      const wProf = getWeaponProfile(wKind);
      const magnumUnlocked = Boolean(sim.is_magnum_unlocked?.());
      setText(weaponEl, wProf.name);
      setText(weaponRoleEl, wProf.roleTag);
      slotEls[3]?.classList.toggle('hidden', !magnumUnlocked);
      for (let i = 0; i < 4; i++) {
        slotEls[i]?.classList.toggle('active', i === wKind);
      }
      setText(ammoCurEl, String(snap.ammo));
      setText(ammoResEl, String(snap.reserveAmmo));
      const incShells = sim.incendiary_shells?.() ?? 0;
      const incOn = Boolean(sim.is_incendiary_active?.());
      const showInc = incShells > 0 || (wKind === 2 && incOn);
      hudIncendiaryEl.classList.toggle('hidden', !showInc);
      hudIncendiaryEl.classList.toggle('active', incOn && incShells > 0);
      if (showInc) {
        setText(hudIncendiaryLabelEl, incOn ? "[H] DRAGON'S BREATH ACTIVE" : "[H] DRAGON'S BREATH");
        setText(hudIncendiaryCntEl, String(incShells));
      }
      setText(flashlightEl, viewmodel.isFlashlightEnabled() ? '[F] LAMP ON' : '[F] LAMP OFF');
      setText(batteryEl, `${Math.round(story.battery)}%`);

      // Update AAA Dynamic Aim Bar & couple real accuracy dispersion into the 128Hz sim
      const aimSnap = dynamicAim.update({
        weaponKind: wKind,
        speed: snap.playerSpeed,
        sprintBlend: snap.tacSprintBlend,
        crouchBlend: sim.crouch_blend ? sim.crouch_blend() : lastCrouch ? 1 : 0,
        adsBlend: snap.adsBlend,
        grounded: sim.is_grounded ? sim.is_grounded() : true,
        dt,
      });
      sim.set_dynamic_spread?.(aimSnap.spreadRad);
      updateDynamicReticleDom(aimSnap.reticle, aimSnap.reticleGapPx, aimSnap.isFocused, aimSnap.isUnsteady);
      const adsPres = computeAdsPresentation(wKind, snap.adsBlend);
      setOpacity(crosshair, adsPres.hipCrosshairOpacity.toFixed(2));
      setOpacity(adsReticleEl, adsPres.adsReticleOpacity.toFixed(2));
      const scaleStr = (0.9 + adsPres.adsReticleOpacity * 0.1).toFixed(2);
      if (scaleStr !== lastAdsScaleStr) {
        lastAdsScaleStr = scaleStr;
        adsReticleEl.style.transform = `translate(-50%, -50%) scale(${scaleStr})`;
      }
      if (adsPres.reticleStyle !== lastAdsStyle) {
        lastAdsStyle = adsPres.reticleStyle;
        adsReticleEl.classList.toggle('style-reflex', adsPres.reticleStyle === 'reflex');
        adsReticleEl.classList.toggle('style-tritium', adsPres.reticleStyle === 'tritium');
        adsReticleEl.classList.toggle('style-bead', adsPres.reticleStyle === 'bead');
      }
      setOpacity(adsVignetteEl, adsPres.vignetteOpacity.toFixed(2));
      setBodyData('adsBlend', snap.adsBlend.toFixed(2));
      setBodyData('adsStyle', adsPres.reticleStyle);

      // Stealth Eye HUD Indicator (appears cleanly when crouching or when an infected senses you)
      const crouchVal = sim.crouch_blend ? sim.crouch_blend() : lastCrouch ? 1 : 0;
      const sState = sim.stealth_state?.() ?? 0;
      const showStealthEye = crouchVal > 0.35 || sState === 1;
      stealthEyeEl.classList.toggle('hidden', !showStealthEye);
      if (showStealthEye) {
        stealthEyeEl.classList.toggle('state-hidden', sState === 0);
        stealthEyeEl.classList.toggle('state-caution', sState === 1);
        stealthEyeEl.classList.toggle('state-spotted', sState === 2);
        setText(stealthEyeLabel, sState === 2 ? 'SPOTTED' : sState === 1 ? 'CAUTION' : 'HIDDEN');
      }

      // Brutal Finisher & Silent Backstab Takedown contextual prompt
      const finKind = sim.finisher_target_kind?.() ?? -1;
      const tdKind = sim.stealth_takedown_target_kind?.() ?? -1;
      let takedownPrompt = '';
      if (finKind >= 0) {
        const arch = getEnemyArchetype(finKind);
        takedownPrompt = `[T] / [E] BRUTAL FINISHER — ${arch.name}`;
      } else if (tdKind >= 0) {
        const arch = getEnemyArchetype(tdKind);
        takedownPrompt = arch.stealthOneShot
          ? `[T] / [E] SILENT TAKEDOWN — ${arch.name}`
          : `[T] / [E] AMBUSH STRIKE — ${arch.name}`;
      }
      takedownEl.classList.toggle('hidden', !takedownPrompt || settings.touchControls);
      if (takedownPrompt) setText(takedownEl, takedownPrompt);

      const prompt =
        enjoyment.traps.getNearestShutterPrompt(snap.camX, snap.camZ)?.prompt ||
        enjoyment.safes.getNearestSafePrompt(snap.camX, snap.camZ)?.prompt ||
        (endless.active ? null : story.getPrompt(snap.camX, snap.camZ));
      interactEl.classList.toggle('hidden', !prompt || Boolean(takedownPrompt) || settings.touchControls);
      if (prompt) setText(interactEl, prompt);

      // Live grenade proximity & directional chevron warning (within 7.6m danger zone)
      const activeFrags = sim.active_grenade_count();
      let nearFragDist = 999;
      let nearFragDx = 0;
      let nearFragDz = 0;
      let nearFragFuse = 1;
      for (let gi = 0; gi < activeFrags; gi++) {
        const dx = sim.grenade_x(gi) - snap.camX;
        const dz = sim.grenade_z(gi) - snap.camZ;
        const d = Math.hypot(dx, dz);
        if (d < nearFragDist) {
          nearFragDist = d;
          nearFragDx = dx;
          nearFragDz = dz;
          nearFragFuse = sim.grenade_fuse_ratio?.(gi) ?? 0.5;
        }
      }
      if (nearFragDist <= 7.6) {
        grenadeWarnEl.classList.remove('hidden');
        grenadeWarnEl.classList.toggle(
          'urgent',
          nearFragFuse < 0.48 || (nearFragFuse < 0.72 && nearFragDist < 2.8)
        );
        setText(grenadeWarnDist, `${nearFragDist.toFixed(1)}M`);
        // Forward in world is (-sin(yaw), -cos(yaw)), right is (cos(yaw), -sin(yaw))
        const fwdX = -Math.sin(snap.camYaw);
        const fwdZ = -Math.cos(snap.camYaw);
        const rightX = Math.cos(snap.camYaw);
        const rightZ = -Math.sin(snap.camYaw);
        const relForward = nearFragDx * fwdX + nearFragDz * fwdZ;
        const relRight = nearFragDx * rightX + nearFragDz * rightZ;
        const angleDeg = (Math.atan2(relRight, relForward) * 180) / Math.PI;
        grenadeWarnArrow.style.transform = `rotate(${angleDeg.toFixed(1)}deg)`;
      } else {
        grenadeWarnEl.classList.add('hidden');
      }

      setText(scrapEl, `[B] KIT · ${crafting.scrap} SCRAP`);
      setBodyData('scrap', String(crafting.scrap));
      if (settings.touchControls) {
        mobileControls.syncHud({
          weaponKind: wKind,
          syringes: snap.armorPlates,
          grenades: prevGrenadeCount,
          flashlightOn: viewmodel.isFlashlightEnabled(),
          interactPrompt: takedownPrompt || prompt,
          scrap: crafting.scrap,
          canAffordKit: crafting.hasAffordableAction(),
          magnumUnlocked,
        });
      }

      // Holdout Banner & Endless Ward Survival HUD Bar
      if (setpieces.holdoutActive && !chapterOver) {
        holdoutBannerEl.classList.remove('hidden');
        setText(holdoutKickerEl, 'HYDRAULIC BULKHEAD OVERRIDE — HOLD POSITION');
        setWidth(holdoutFillEl, `${(setpieces.getHoldoutDoorProgress() * 100).toFixed(1)}%`);
        setText(holdoutTimerEl, `${setpieces.holdoutRemainingSec.toFixed(1)}s`);
      } else {
        holdoutBannerEl.classList.add('hidden');
      }

      if (endless.active && !chapterOver) {
        endlessBarEl.classList.remove('hidden');
        setText(endlessWaveEl, String(Math.max(1, endless.wave)));
        setText(
          endlessRemEl,
          endless.waveActive ? String(sim.active_bot_count()) : `NEXT ${Math.ceil(endless.intermissionSec)}S`
        );
        setText(endlessScoreEl, String(endless.score));
        setText(endlessComboEl, `${endless.combo}x`);
        setText(
          objEl,
          endless.supplyDrop.active
            ? `SUPPLY DROP READY: ${endless.supplyDrop.label}`
            : `WARD SURVIVAL — WAVE ${Math.max(1, endless.wave)} · MULTIPLIER ${endless.getModifierScoreMultiplier()}x`
        );
      } else {
        endlessBarEl.classList.add('hidden');
      }

      if (scareDirector.extractionActive && !story.extracted && !chapterOver && !endless.active) {
        extractionBannerEl.classList.remove('hidden');
        extractionBannerEl.classList.toggle('urgent', scareDirector.extractionRemainingSec <= 20.0);
        setText(extTimerEl, formatExtractionCountdown(scareDirector.extractionRemainingSec));
        const gateDist = Math.round(
          Math.hypot(snap.camX - EXTRACTION_GATE_X, snap.camZ - EXTRACTION_GATE_Z)
        );
        setText(extDistEl, `${gateDist}M SOUTH`);
      } else {
        extractionBannerEl.classList.add('hidden');
      }
      // Phase 5: Climactic North Morgue Boss Health Bar (Subject Zero)
      const bossIdx = sim.boss_index?.() ?? -1;
      const bossHp = sim.boss_hp?.() ?? 0;
      const bossMax = sim.boss_max_hp?.() ?? 1150;
      const bossHud = computeBossHudState({
        alive: bossIdx >= 0 && sim.bot_state(bossIdx) !== 4,
        engaged: Boolean(sim.boss_engaged?.()),
        hp: bossHp,
        maxHp: bossMax,
        stunned: Boolean(sim.boss_stunned?.()),
      });
      const bossActive = bossHud.visible && !chapterOver;
      bossBarEl.classList.toggle('hidden', !bossActive);
      document.body.classList.toggle('boss-active', bossActive);
      if (bossHud.visible) {
        setText(bossNameEl, bossHud.name);
        setText(bossSubtitleEl, bossHud.subtitle);
        bossBarEl.classList.toggle('enraged', bossHud.isEnraged);
        bossBarEl.classList.toggle('stunned', bossHud.isStunned);
        const bPct = bossHud.hpRatio * 100;
        setWidth(bossHpFillEl, `${bPct.toFixed(1)}%`);
        if (bPct < bossHpGhost) {
          bossHpGhost = Math.max(bPct, bossHpGhost - dt * 22);
        } else {
          bossHpGhost = bPct;
        }
        setWidth(bossHpGhostEl, `${bossHpGhost.toFixed(1)}%`);
      }

      diagSyncTimer += dt;
      if (diagSyncTimer >= 0.25) {
        diagSyncTimer = 0;
        setBodyData('bossHp', String(Math.round(bossHp)));
        setBodyData('bossPhase', String(bossHud.phase));
        setBodyData('bossStunned', bossHud.isStunned ? '1' : '0');
        setBodyData('armedRelays', String(arcTraps.getArmedCount()));
        setBodyData('extraction', scareDirector.extractionActive ? 'active' : 'off');
        setBodyData('activeBots', String(sim.active_bot_count()));
        const audioDiag = audio.getDiagnostics();
        setBodyData('audioState', audioDiag.state);
        setBodyData('audioCutoff', String(audioDiag.cutoffHz));
        setBodyData('loadedSamples', String(audioDiag.loadedSampleCount));
      }

      if (toastTimer > 0) {
        toastTimer = Math.max(0, toastTimer - dt);
        if (toastTimer <= 0) toastEl.classList.add('hidden');
      }

      if (story.activeTape) {
        subtitleBox.classList.remove('hidden');
        setText(subSpeaker, `${story.activeTape.title.toUpperCase()} — ${story.activeTape.speaker.toUpperCase()}`);
        setText(subText, story.activeTape.transcript);
      } else if (story.activeDispatch) {
        subtitleBox.classList.remove('hidden');
        setText(subSpeaker, `${story.activeDispatch.title} — ${story.activeDispatch.speaker}`);
        setText(subText, story.activeDispatch.text);
      } else {
        subtitleBox.classList.add('hidden');
      }

      hudTelemetry.update({
        crouched: lastCrouch,
        slideBlend: snap.slideBlend,
        vaultBlend: snap.vaultBlend,
        wallObstruction: snap.wallObstruction,
        suppression: snap.suppression,
        ammo: snap.ammo,
        magCap: wProf.magSize,
        isReloading: snap.isReloading,
      });

      blueprint.render(snap.camX, snap.camZ, snap.camYaw, story);
    }

    // Final Render Pass
    const lowHpFactor = Math.max(0, 1 - snap.playerHp / 42);
    if (activePreset.postFx && glPost) {
      glPost.render(
        scene,
        camera,
        elapsedSec,
        snap.exposureSpike,
        snap.damageFlash,
        0,
        snap.suppression,
        lowHpFactor,
        bloodDropsOverlay,
        settings.distortion,
        settings.grain ? 1.0 : 0.0
      );
    } else if (activePreset.postFx && gpuPost) {
      gpuPost.render(
        scene,
        camera,
        elapsedSec,
        snap.exposureSpike,
        snap.damageFlash,
        0,
        snap.suppression,
        lowHpFactor,
        bloodDropsOverlay,
        settings.distortion,
        settings.grain ? 1.0 : 0.0
      );
    } else {
      unified.setExposure(0.86 + snap.exposureSpike * 0.55);
      unified.render(scene, camera);
    }

    if (unified.isSoftwareGl) {
      scheduleSoftwareNext(() => tick(performance.now()));
    } else {
      requestAnimationFrame(tick);
    }
  };

  requestAnimationFrame(tick);
}

boot().catch((err: unknown) => {
  console.error('CRIMSON WARD boot failed:', err);
  const el = document.getElementById('boot-status');
  if (el) {
    const msg = err instanceof Error ? err.message : String(err);
    el.textContent = `BOOT ERROR: ${msg}`;
  }
});
