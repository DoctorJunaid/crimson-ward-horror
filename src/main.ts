import './style.css';
import * as THREE from 'three';
import { AssetStore } from './engine/assets.ts';
import { WarehouseAudioEngine } from './engine/audio.ts';
import { BodycamPostPipeline } from './engine/bodycamPost.ts';
import { CameraRig } from './core/cameraRig.ts';
import {
  formatBestTime,
  loadCareerStats,
  recordPvpMatch,
  recordSoloRun,
  saveCareerStats,
} from './core/careerStats.ts';
import { HudTelemetry } from './core/hudTelemetry.ts';
import { SimSnapshot } from './core/simSnapshot.ts';
import {
  PRESET_CONFIGS,
  type GraphicsPreset,
} from './engine/presets.ts';
import { createUnifiedRenderer } from './engine/renderer.ts';
import { initWasmSimulation } from './engine/wasmBridge.ts';
import type { WebGpuBodycamPostPipeline } from './engine/webgpuBodycamPost.ts';
import { BallisticsFxManager, type SurfaceKind } from './game/ballisticsFx.ts';
import { BotManager } from './game/botManager.ts';
import { DestructibleManager } from './game/destructibleManager.ts';
import { ExplosionManager } from './game/explosionManager.ts';
import { TacticalInput } from './game/input.ts';
import { LiveMap } from './game/liveMap.ts';
import { LivingWorldManager } from './game/livingWorld.ts';
import { PhysicsPropManager } from './game/physicsPropManager.ts';
import { RemotePlayerManager } from './game/remotePlayerManager.ts';
import { RifleViewmodel } from './game/rifleViewmodel.ts';
import {
  getDefaultSettings,
  loadSettings,
  sanitizeCallsign,
  saveSettings,
  type PlayerSettings,
} from './game/settings.ts';
import { buildWarehouseLevel } from './game/warehouseLayout.ts';
import {
  LanClient,
  type GameMode,
  type PlayerStatsRow,
  type TeamId,
} from './net/lanClient.ts';

function createDustTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255, 245, 225, 0.95)');
  grad.addColorStop(0.4, 'rgba(255, 245, 225, 0.35)');
  grad.addColorStop(1, 'rgba(255, 245, 225, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function formatMissionTime(sec: number): string {
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(1).padStart(4, '0')}`;
}

function formatAxonDate(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function zoneLabelAt(x: number, z: number): string {
  if (Math.abs(x) < 4.8 && Math.abs(z) < 4.8) return 'KILLHOUSE';
  if (x < -11.5) return 'WEST GEN';
  if (x > 11.5) return 'EAST RACK';
  if (z > 10.5) return 'ALPHA BASE';
  if (z < -10.5) return 'BRAVO BASE';
  return 'MID ATRIUM';
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for LAN HTTP URLs
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  return ok;
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('viewport') as HTMLCanvasElement;
  const bootScreen = document.getElementById('boot-screen')!;
  const bootStatus = document.getElementById('boot-status')!;
  const bootPct = document.getElementById('boot-pct')!;
  const bootProgress = document.getElementById('boot-progress')!;
  const bootTip = document.getElementById('boot-tip')!;
  const telRows = Array.from(document.querySelectorAll<HTMLElement>('#telemetry-list .tel-row'));

  const crosshairEl = document.getElementById('crosshair')!;
  const dmgPopupsEl = document.getElementById('dmg-popups')!;
  const hitmarkerEl = document.getElementById('hitmarker')!;
  const damageArcWrap = document.getElementById('damage-arc-wrap')!;
  const rampageBanner = document.getElementById('rampage-banner')!;
  const countdownOverlay = document.getElementById('countdown-overlay')!;
  const countdownNum = document.getElementById('countdown-num')!;
  const respawnOverlay = document.getElementById('respawn-overlay')!;
  const respawnNum = document.getElementById('respawn-num')!;

  const deployScreen = document.getElementById('deploy-screen')!;
  const deployBtn = document.getElementById('deploy-btn')!;
  const lobbyModePill = document.getElementById('lobby-mode-pill')!;
  const lobbyPing = document.getElementById('lobby-ping')!;
  const lobbyLanUrl = document.getElementById('lobby-lan-url')!;
  const copyLanBtn = document.getElementById('copy-lan-btn')!;
  const callsignInput = document.getElementById('callsign-input') as HTMLInputElement;

  const scorecardScreen = document.getElementById('scorecard-screen')!;
  const scoreTag = document.getElementById('score-tag')!;
  const scoreTitle = document.getElementById('score-title')!;
  const scoreRank = document.getElementById('score-rank')!;
  const scoreTime = document.getElementById('score-time')!;
  const scoreKills = document.getElementById('score-kills')!;
  const scoreBreaches = document.getElementById('score-breaches')!;
  const scoreAcc = document.getElementById('score-acc')!;
  const scoreHs = document.getElementById('score-hs')!;
  const copyReportBtn = document.getElementById('copy-report-btn')!;
  const restartBtn = document.getElementById('restart-btn')!;

  const hud = document.getElementById('hud')!;
  const hudClock = document.getElementById('hud-clock')!;
  const hudFps = document.getElementById('hud-fps')!;
  const hudNet = document.getElementById('hud-net')!;
  const hudBackend = document.getElementById('hud-backend')!;
  const hudWasm = document.getElementById('hud-wasm')!;
  const hudTimestamp = document.getElementById('hud-timestamp')!;
  const hudHp = document.getElementById('hud-hp')!;
  const hpBarFill = document.getElementById('hp-bar-fill')!;
  const hudArmor = document.getElementById('hud-armor')!;
  const hudPlates = document.getElementById('hud-plates')!;
  const plateBarFill = document.getElementById('plate-bar-fill')!;
  const armorSegs = [
    document.getElementById('armor-seg-0')!,
    document.getElementById('armor-seg-1')!,
    document.getElementById('armor-seg-2')!,
  ];
  const hudBotsPill = document.getElementById('hud-bots-pill')!;
  const hudBots = document.getElementById('hud-bots')!;
  const hudFrags = document.getElementById('hud-frags')!;
  const hudBreaches = document.getElementById('hud-breaches')!;
  const hudHe = document.getElementById('hud-he')!;
  const hudHell = document.getElementById('hud-hell')!;
  const hudHellPill = document.getElementById('hud-hell-pill')!;
  const hudAmmo = document.getElementById('hud-ammo')!;
  const hudReserve = document.getElementById('hud-reserve')!;

  const tdmScoreboard = document.getElementById('tdm-scoreboard')!;
  const tdmAlphaName = document.getElementById('tdm-alpha-name')!;
  const tdmBravoName = document.getElementById('tdm-bravo-name')!;
  const tdmAlphaScore = document.getElementById('tdm-alpha-score')!;
  const tdmBravoScore = document.getElementById('tdm-bravo-score')!;
  const tdmAlphaFill = document.getElementById('tdm-alpha-fill')!;
  const tdmBravoFill = document.getElementById('tdm-bravo-fill')!;
  const killfeedEl = document.getElementById('killfeed')!;

  const liveMapWrap = document.getElementById('live-map-wrap')!;
  const liveMapCanvas = document.getElementById('live-map-canvas') as HTMLCanvasElement;
  const liveMapZone = document.getElementById('live-map-zone')!;

  const presetButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>('.preset-btn')
  );
  const lobbyTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.lobby-tab'));
  const tabPanes = {
    play: document.getElementById('tab-play')!,
    loadout: document.getElementById('tab-loadout')!,
    settings: document.getElementById('tab-settings')!,
  };
  const weaponCards = Array.from(document.querySelectorAll<HTMLButtonElement>('.weapon-card'));
  const weaponChips = Array.from(document.querySelectorAll<HTMLElement>('#weapon-slots .ws-chip'));
  const goal40Btn = document.getElementById('goal-40-btn')!;
  const goal100Btn = document.getElementById('goal-100-btn')!;
  const tdmGoalText = document.getElementById('tdm-goal-text')!;
  const scoreboardOverlay = document.getElementById('scoreboard-overlay')!;
  const scoreboardTbody = document.getElementById('scoreboard-tbody')!;
  const sbGoalLabel = document.getElementById('sb-goal-label')!;
  const killcamBadge = document.getElementById('killcam-badge')!;

  const setSens = document.getElementById('set-sens') as HTMLInputElement;
  const setAds = document.getElementById('set-ads') as HTMLInputElement;
  const setFov = document.getElementById('set-fov') as HTMLInputElement;
  const setDistort = document.getElementById('set-distort') as HTMLInputElement;
  const setMaster = document.getElementById('set-master') as HTMLInputElement;
  const setSfx = document.getElementById('set-sfx') as HTMLInputElement;
  const setAmbience = document.getElementById('set-ambience') as HTMLInputElement;
  const setGrain = document.getElementById('set-grain') as HTMLInputElement;
  const setAdsToggle = document.getElementById('set-ads-toggle') as HTMLInputElement;
  const setCrouchToggle = document.getElementById('set-crouch-toggle') as HTMLInputElement;
  const setInvertY = document.getElementById('set-invert-y') as HTMLInputElement;
  const resetSettingsBtn = document.getElementById('reset-settings-btn')!;

  const careerKills = document.getElementById('career-kills')!;
  const careerClears = document.getElementById('career-clears')!;
  const careerBest = document.getElementById('career-best')!;
  const careerPvp = document.getElementById('career-pvp')!;

  const valSens = document.getElementById('val-sens')!;
  const valAds = document.getElementById('val-ads')!;
  const valFov = document.getElementById('val-fov')!;
  const valDistort = document.getElementById('val-distort')!;
  const valMaster = document.getElementById('val-master')!;
  const valSfx = document.getElementById('val-sfx')!;
  const valAmbience = document.getElementById('val-ambience')!;

  const BOOT_TIPS = [
    'TIP: FRIEND JOINS SAME WI-FI URL -> AUTO 1v1 FIRST TO 100 TDM',
    'TIP: PRESS M TO EXPAND LIVE MAP SHOWING REAL-TIME BREACHES & PING',
    'TIP: SHOOT OR BOMB CENTRAL KILLHOUSE WALLS TO CREATE FLANK LINES',
    'TIP: SOLO WARMUP RUNS AUTOMATICALLY WHILE WAITING FOR RIVAL',
    'TIP: HOLD Q / E TO LEAN CORNERS WITHOUT EXPOSING YOUR BODY',
  ];
  let tipIndex = 0;
  const tipTimer = window.setInterval(() => {
    tipIndex = (tipIndex + 1) % BOOT_TIPS.length;
    bootTip.textContent = BOOT_TIPS[tipIndex];
  }, 2000);

  const setBoot = (label: string, pct: number, activeStep: number) => {
    bootStatus.textContent = label;
    bootPct.textContent = `${pct}%`;
    bootProgress.style.width = `${pct}%`;
    for (let i = 0; i < telRows.length; i++) {
      const row = telRows[i];
      const tag = row.querySelector('.tel-tag');
      row.classList.remove('active', 'done');
      if (i < activeStep) {
        row.classList.add('done');
        if (tag) tag.textContent = '[OK]';
      } else if (i === activeStep) {
        row.classList.add('active');
        if (tag) tag.textContent = '[RUN]';
      } else {
        if (tag) tag.textContent = '[WAIT]';
      }
    }
  };

  const settings: PlayerSettings = loadSettings();
  let activePreset: GraphicsPreset = settings.preset;
  setBoot('INITIALIZING RENDERER...', 12, 0);
  const renderer = await createUnifiedRenderer(canvas, activePreset);
  const assets = new AssetStore(renderer.maxAnisotropy);
  const audio = new WarehouseAudioEngine();
  audio.setVolumes(settings.masterVol, settings.sfxVol, settings.ambienceVol);

  setBoot('BOOTING 128HZ RUST/WASM CORE...', 26, 1);
  const wasm = await initWasmSimulation();
  if (!wasm.engine) {
    throw new Error('WASM simulation engine failed to load. Run npm run build:wasm.');
  }
  const sim = wasm.engine;
  const snap = new SimSnapshot();
  snap.update(sim);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9cb4c9);
  scene.fog = new THREE.FogExp2(0xb8c5d0, 0.012);

  const camera = new THREE.PerspectiveCamera(
    78,
    window.innerWidth / window.innerHeight,
    0.05,
    140
  );
  camera.rotation.order = 'YXZ';

  let postPipeline: BodycamPostPipeline | WebGpuBodycamPostPipeline | null = null;
  if (renderer.webglRenderer) {
    postPipeline = new BodycamPostPipeline(renderer.webglRenderer);
  } else if (renderer.webgpuRenderer) {
    const { WebGpuBodycamPostPipeline: WebGpuPostCtor } = await import(
      './engine/webgpuBodycamPost.ts'
    );
    postPipeline = new WebGpuPostCtor(renderer.webgpuRenderer, scene, camera);
  }

  setBoot('BUILDING 48x36M DAYLIGHT COMPOUND...', 46, 2);
  const [envTex, level, rifle, ammoBoxProto] = await Promise.all([
    assets.loadHdri('/assets/hdri/burnt_warehouse_1k.hdr'),
    buildWarehouseLevel(scene, assets),
    RifleViewmodel.create(scene, assets),
    assets.loadProp('ammo_box.glb').catch(() => null),
  ]);

  setBoot('LOADING DESTRUCTIBLES, PROPS & OPERATORS...', 72, 3);
  const [botManager, explosionManager, physicsProps, destructibleManager, remotePlayer] =
    await Promise.all([
      BotManager.create(scene, assets, level.botSpawns),
      ExplosionManager.create(scene, assets, level.barrelSpawns),
      PhysicsPropManager.create(scene, assets, level.dynamicPropSpawns),
      DestructibleManager.create(scene, assets, level.destructibleSpawns, level.wallMats),
      RemotePlayerManager.create(scene, assets),
    ]);
  const ballistics = new BallisticsFxManager(scene);
  const livingWorld = new LivingWorldManager(scene, ammoBoxProto);

  const liveMap = new LiveMap(liveMapCanvas, {
    arenaHalfX: level.arenaHalfX,
    arenaHalfZ: level.arenaHalfZ,
    pillars: level.pillars,
    skylights: level.skylights,
    destructibles: destructibleManager.getEntriesMeta(),
  });

  scene.environment = envTex;
  scene.add(rifle.rootPivot);

  // Sync static colliders, destructibles, explosive barrels, physics props & solo bots into WASM
  sim.clear_colliders();
  for (const col of level.colliders) {
    sim.add_collider(
      col.min[0],
      col.min[1],
      col.min[2],
      col.max[0],
      col.max[1],
      col.max[2]
    );
  }
  sim.clear_destructibles();
  for (const d of destructibleManager.registeredDefs) {
    sim.add_destructible(
      d.kindId,
      d.min[0],
      d.min[1],
      d.min[2],
      d.max[0],
      d.max[1],
      d.max[2],
      d.maxHp,
      d.blocksMovement
    );
  }
  sim.clear_barrels();
  for (const [bx, by, bz] of level.barrelSpawns) {
    sim.add_barrel(bx, by, bz);
  }
  sim.clear_props();
  for (const p of physicsProps.registeredDefs) {
    sim.add_prop(p.x, p.y, p.z, p.hx, p.hy, p.hz, p.mass);
  }
  sim.clear_bots();
  for (const b of level.botSpawns) {
    sim.add_bot(b.pos[0], b.pos[1], b.pos[2], b.peek[0], b.peek[1], b.yaw);
  }
  sim.reset();
  sim.set_weapon_kind(settings.weaponKind);
  rifle.setWeaponKind(settings.weaponKind);
  sim.set_hell_mode(true);

  const syncHellHud = (enabled: boolean) => {
    hudHell.textContent = enabled ? 'ON' : 'OFF';
    hudHellPill.classList.toggle('hell-active', enabled);
  };
  syncHellHud(sim.hell_mode());

  // Floating sunlit dust motes spread across 46m x 34m compound
  const maxDust = PRESET_CONFIGS.Photoreal.dustCount;
  const dustPositions = new Float32Array(maxDust * 3);
  for (let i = 0; i < maxDust; i++) {
    dustPositions[i * 3] = (Math.random() - 0.5) * 46;
    dustPositions[i * 3 + 1] = 0.25 + Math.random() * 5.4;
    dustPositions[i * 3 + 2] = (Math.random() - 0.5) * 34;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPositions, 3));
  const dustMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uMap: { value: createDustTexture() },
      uPixelRatio: { value: renderer.getPixelRatio() },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPixelRatio;
      void main() {
        vec3 p = position;
        p.y = 0.25 + mod(p.y - 0.25 + uTime * 0.04, 5.4);
        p.x += sin(uTime * 0.45 + p.z) * 0.08;
        vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = clamp((14.0 * uPixelRatio) / max(0.5, -mvPos.z), 1.5, 18.0);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      void main() {
        vec4 tex = texture2D(uMap, gl_PointCoord);
        gl_FragColor = vec4(1.0, 0.96, 0.88, tex.a * 0.24);
      }
    `,
  });
  scene.add(new THREE.Points(dustGeo, dustMat));

  const applyPreset = (preset: GraphicsPreset) => {
    activePreset = preset;
    const cfg = renderer.applyPreset(preset);
    scene.environmentIntensity = cfg.envIntensity;
    rifle.setFlashlightQuality(cfg.flashlightShadows, cfg.shadowMapSize);
    level.updateLights(0, cfg.overheadShadows, cfg.shadowMapSize);
    dustGeo.setDrawRange(0, cfg.dustCount);
    dustMat.uniforms.uPixelRatio.value = renderer.getPixelRatio();
    postPipeline?.resize(window.innerWidth, window.innerHeight, renderer.getPixelRatio());

    for (const btn of presetButtons) {
      btn.classList.toggle('active', btn.dataset.preset === preset);
    }
  };
  applyPreset(activePreset);

  camera.position.set(sim.cam_x(), sim.cam_y(), sim.cam_z());
  camera.rotation.set(sim.cam_pitch(), sim.cam_yaw(), 0);

  setBoot('PRE-COMPILING GPU SHADERS...', 88, 4);
  explosionManager.setWarmupVisible(true);
  ballistics.setWarmupVisible(true);
  botManager.setWarmupVisible(true);
  destructibleManager.setWarmupVisible(true);
  remotePlayer.setWarmupVisible(true);
  await renderer.precompile(scene, camera);
  explosionManager.setWarmupVisible(false);
  ballistics.setWarmupVisible(false);
  botManager.setWarmupVisible(false);
  destructibleManager.setWarmupVisible(false);
  remotePlayer.setWarmupVisible(false);

  hudBackend.textContent = renderer.backendName.toUpperCase();
  hudWasm.textContent = '128HZ LIVE';
  setBoot('ALL SYSTEMS NOMINAL', 100, 5);
  window.clearInterval(tipTimer);
  bootScreen.classList.add('hidden');
  deployScreen.classList.remove('hidden');
  hud.classList.remove('hidden');

  // Shared gameplay + LAN PvP state
  let gameMode: GameMode = 'solo_warmup';
  let myTeam: TeamId = 'alpha';
  let localCallsign = settings.callsign;
  callsignInput.value = settings.callsign;
  let playerCount = 1;
  let targetScoreGoal = settings.matchGoal;
  let localAlive = true;
  let respawnCountdownSec = 0;
  let tdmScores = { alpha: 0, bravo: 0 };
  let latestRoster: PlayerStatsRow[] = [];
  let matchEnded = false;
  let finalKillSlowMoTimer = 0;
  let lastReportText = '';
  let maxRunStreak = 0;
  let pvpKillStreak = 0;
  let career = loadCareerStats();

  const renderCareerStrip = () => {
    careerKills.textContent = String(career.totalKills);
    careerClears.textContent = String(career.soloClears);
    careerBest.textContent = formatBestTime(career.bestSoloClearSec);
    careerPvp.textContent = `${career.pvpWins} / ${career.pvpMatches}`;
  };
  renderCareerStrip();
  let shockwaveRipple = 0;
  let bloodDropsTimer = 0;
  let hitmarkerTimer = 0;
  let hitstopTimer = 0;
  const cameraRig = new CameraRig(settings.baseFov);
  const hudTelemetry = new HudTelemetry();
  let damageArcTimer = 0;
  let bannerTimer = 0;
  let killStreak = 0;
  let killStreakTimer = 0;
  let mapExpanded = false;
  let lastAttackerX = 0;
  let lastAttackerZ = 0;
  let prevHpSample = sim.player_hp();
  let prevKillCount = 0;
  const rivalPosTmp = new THREE.Vector3();

  const prevBarrelState: number[] = [];
  for (let i = 0; i < sim.barrel_count(); i++) {
    prevBarrelState.push(sim.barrel_state(i));
  }
  const remoteDetonatedBarrels = new Set<number>();

  const muzzleTmp = new THREE.Vector3();
  const hitTmp = new THREE.Vector3();
  const camOriginTmp = new THREE.Vector3();
  const aimDirTmp = new THREE.Vector3();
  const projTmp = new THREE.Vector3();

  const showBanner = (text: string, duration = 1.15) => {
    rampageBanner.textContent = text;
    rampageBanner.classList.add('active');
    bannerTimer = duration;
  };

  const triggerHitmarker = (crit: boolean, armor = false) => {
    hitmarkerEl.classList.toggle('crit', crit);
    hitmarkerEl.classList.toggle('armor', armor && !crit);
    hitmarkerEl.classList.add('active');
    hitmarkerTimer = crit ? 0.17 : 0.12;
  };

  const spawnDamagePopup = (
    wx: number,
    wy: number,
    wz: number,
    text: string,
    kind: 'armor' | 'flesh' | 'crit' | 'crack'
  ) => {
    projTmp.set(wx, wy, wz).project(camera);
    if (projTmp.z > 1) return;
    const sx = (projTmp.x * 0.5 + 0.5) * window.innerWidth + (Math.random() - 0.5) * 20;
    const sy = (-projTmp.y * 0.5 + 0.5) * window.innerHeight - 10;
    const el = document.createElement('div');
    el.className = `dmg-pop ${kind}`;
    el.textContent = text;
    el.style.left = `${sx.toFixed(0)}px`;
    el.style.top = `${sy.toFixed(0)}px`;
    dmgPopupsEl.appendChild(el);
    window.setTimeout(() => el.remove(), 740);
  };

  const pushKillfeed = (text: string) => {
    const row = document.createElement('div');
    row.className = 'kf-row';
    row.textContent = text;
    killfeedEl.prepend(row);
    while (killfeedEl.children.length > 5) {
      killfeedEl.lastElementChild?.remove();
    }
    window.setTimeout(() => row.remove(), 4800);
  };

  const destKindToSurface = (destId: number): SurfaceKind => {
    const meta = destructibleManager.getEntriesMeta()[destId];
    if (!meta) return 'concrete';
    if (meta.kind === 'brick_wall') return 'brick';
    if (meta.kind === 'crate') return 'wood';
    if (meta.kind === 'shelf' || meta.kind === 'light_stand') return 'metal';
    return 'concrete';
  };

  const renderScoreboardTable = () => {
    sbGoalLabel.textContent = isPvpActive() ? `TDM // ${targetScoreGoal}` : 'SOLO PRACTICE';
    const rows =
      latestRoster.length > 0
        ? latestRoster
        : [
            {
              id: 1,
              team: myTeam,
              callsign: localCallsign,
              kills: sim.kills(),
              deaths: 0,
              headshots: sim.headshots(),
              breaches: sim.breaches_count(),
              hp: Math.round(sim.player_hp()),
              alive: localAlive,
            },
          ];
    scoreboardTbody.innerHTML = rows
      .map(
        (r) =>
          `<tr>
            <td><strong>${r.callsign}</strong></td>
            <td style="color:${r.team === 'alpha' ? '#5ce1e6' : '#e84a3c'}">${r.team.toUpperCase()}</td>
            <td>${r.kills}</td>
            <td>${r.deaths}</td>
            <td>${r.headshots}</td>
            <td>${r.breaches}</td>
            <td>${r.alive ? `${r.hp}` : 'KIA'}</td>
          </tr>`
      )
      .join('');
  };

  const updateTdmScoreboard = (roster: PlayerStatsRow[] = []) => {
    latestRoster = roster;
    tdmGoalText.textContent = `TDM // ${targetScoreGoal}`;
    tdmAlphaScore.textContent = String(tdmScores.alpha);
    tdmBravoScore.textContent = String(tdmScores.bravo);
    tdmAlphaFill.style.width = `${Math.min(100, (tdmScores.alpha / targetScoreGoal) * 100)}%`;
    tdmBravoFill.style.width = `${Math.min(100, (tdmScores.bravo / targetScoreGoal) * 100)}%`;

    for (const p of roster) {
      if (p.team === 'alpha') tdmAlphaName.textContent = p.callsign;
      else if (p.team === 'bravo') tdmBravoName.textContent = p.callsign;
    }
    if (!scoreboardOverlay.classList.contains('hidden')) {
      renderScoreboardTable();
    }
  };

  const switchWeapon = (kind: 0 | 1 | 2) => {
    settings.weaponKind = kind;
    saveSettings(settings);
    if (sim.set_weapon_kind(kind)) {
      audio.playFlashlightClick();
    }
    rifle.setWeaponKind(kind);
    for (const c of weaponCards) {
      c.classList.toggle('active', Number(c.dataset.weapon) === kind);
    }
    for (const chip of weaponChips) {
      chip.classList.toggle('active', Number(chip.dataset.w) === kind);
    }
  };
  switchWeapon(settings.weaponKind);

  const updateNetStatusUi = (connected: boolean, rtt: number) => {
    const pingText = connected ? `${rtt}ms` : 'OFFLINE';
    lobbyPing.textContent = connected ? `LAN ${pingText}` : 'RECONNECTING...';
    if (gameMode === '1v1_tdm' || gameMode === '1v1_countdown') {
      hudNet.textContent = `LAN 1v1 TDM • ${pingText}`;
      lobbyModePill.textContent = '2 / 2 1v1 TDM READY';
    } else {
      hudNet.textContent = `LAN ${playerCount}/2 SOLO • ${pingText}`;
      lobbyModePill.textContent = `SOLO WARMUP (${playerCount} / 2)`;
    }
  };

  const isPvpActive = () => gameMode === '1v1_tdm' || gameMode === '1v1_countdown';

  const triggerFire = () => {
    if (matchEnded || gameMode === '1v1_countdown' || !localAlive) return;

    // In 1v1 TDM, raycast against rival AABB BEFORE sim.fire advances recoil
    let rivalHit: { zone: 'head' | 'body'; dist: number; point: THREE.Vector3 } | null = null;
    if (gameMode === '1v1_tdm') {
      camOriginTmp.set(sim.cam_x(), sim.cam_y(), sim.cam_z());
      aimDirTmp.set(sim.aim_dir_x(), sim.aim_dir_y(), sim.aim_dir_z());
      const worldDist = sim.raycast_world_only_distance();
      const cand = remotePlayer.raycastHit(camOriginTmp, aimDirTmp);
      if (cand && cand.dist < worldDist) {
        rivalHit = cand;
      }
    }

    const res = sim.fire();
    if (res === 3) {
      audio.playDryFire();
      return;
    }
    const flash = sim.muzzle_flash();
    if (flash > 0.9) {
      const wKind = sim.weapon_kind();
      audio.playGunshot(wKind);
      if (wKind === 2) rifle.triggerPump();

      const ej = rifle.getEjectionWorldTransform();
      ballistics.spawnShellCasing(ej.pos, ej.right, ej.up, ej.forward);

      const weaponNames = ['MK18 5.56', 'MP7 PDW', 'M870 BREACHER'];
      rifle.getMuzzleWorldPosition(muzzleTmp);
      if (rivalHit) {
        hitTmp.copy(rivalHit.point);
        ballistics.spawnTracer(muzzleTmp, hitTmp);
        botManager.spawnImpactSparks(hitTmp.x, hitTmp.y, hitTmp.z, rivalHit.zone === 'head');
        remotePlayer.triggerFlinch(rivalHit.zone === 'head');
        lanClient.sendHitClaim(
          rivalHit.zone,
          weaponNames[wKind] ?? 'MK18 5.56',
          hitTmp.x,
          hitTmp.y,
          hitTmp.z,
          wKind
        );
      } else {
        hitTmp.set(sim.last_hit_x(), sim.last_hit_y(), sim.last_hit_z());
        ballistics.spawnTracer(muzzleTmp, hitTmp);

        if (sim.last_hit_is_world()) {
          const dId = sim.last_hit_dest_id();
          const surf: SurfaceKind = dId >= 0 ? destKindToSurface(dId) : 'concrete';
          ballistics.spawnSurfaceImpact(
            hitTmp.x,
            hitTmp.y,
            hitTmp.z,
            sim.last_hit_nx(),
            sim.last_hit_ny(),
            sim.last_hit_nz(),
            surf
          );
          audio.playSurfaceImpact(surf, hitTmp.x, hitTmp.y, hitTmp.z, false);
        } else if (res === 1 || res === 2) {
          ballistics.spawnSurfaceImpact(hitTmp.x, hitTmp.y, hitTmp.z, 0, 0.2, 0, 'flesh');
        }
        botManager.spawnImpactSparks(hitTmp.x, hitTmp.y, hitTmp.z, res === 2);

        if (res === 2 || res === 7) {
          audio.playHeadshotDink();
          triggerHitmarker(true);
        } else if (res === 1 || res === 6) {
          if (res === 1) audio.playBodyHit();
          triggerHitmarker(false);
        }
      }

      if (isPvpActive()) {
        lanClient.sendFire(
          muzzleTmp.x,
          muzzleTmp.y,
          muzzleTmp.z,
          hitTmp.x,
          hitTmp.y,
          hitTmp.z
        );
      }
    }
  };

  const resetBarrelsLocalState = () => {
    explosionManager.reset();
    remoteDetonatedBarrels.clear();
    for (let i = 0; i < sim.barrel_count(); i++) {
      prevBarrelState[i] = sim.barrel_state(i);
    }
  };

  // Connect LAN WebSocket Client
  const lanClient = new LanClient({
    onStatusChange: (connected, rtt) => {
      updateNetStatusUi(connected, rtt);
    },
    onWelcome: (w) => {
      gameMode = w.mode;
      myTeam = w.team;
      if (settings.callsign && settings.callsign !== 'OP-01') {
        localCallsign = settings.callsign;
        callsignInput.value = localCallsign;
        lanClient.sendSetName(localCallsign);
      } else {
        localCallsign = w.callsign;
        callsignInput.value = w.callsign;
      }
      playerCount = w.playerCount;
      targetScoreGoal = w.targetScore === 100 ? 100 : 40;
      goal40Btn.classList.toggle('active', targetScoreGoal === 40);
      goal100Btn.classList.toggle('active', targetScoreGoal === 100);
      lobbyLanUrl.textContent = w.lanUrls[0] || window.location.origin;

      for (const bid of w.breachedIds) {
        sim.force_breach_destructible(bid, 0, 0, 1);
      }
      if (w.pickupStates) {
        livingWorld.setPickupStates(w.pickupStates);
      }
      updateTdmScoreboard(w.roster);
      updateNetStatusUi(true, lanClient.getRtt());
    },
    onRoster: (count, roster) => {
      playerCount = count;
      updateTdmScoreboard(roster);
      updateNetStatusUi(lanClient.isConnected(), lanClient.getRtt());
    },
    onModeChange: (msg) => {
      gameMode = msg.mode;
      playerCount = msg.playerCount ?? 2;
      if (msg.scores) tdmScores = { ...msg.scores };

      if (msg.mode === '1v1_countdown') {
        if (msg.targetScore) targetScoreGoal = msg.targetScore === 100 ? 100 : 40;
        level.setBlackout(false);
        matchEnded = false;
        localAlive = true;
        maxRunStreak = 0;
        pvpKillStreak = 0;
        cameraRig.stopKillcam();
        killcamBadge.classList.add('hidden');
        rifle.rootPivot.visible = true;
        respawnCountdownSec = 0;
        respawnOverlay.classList.add('hidden');
        scorecardScreen.classList.add('hidden');
        killfeedEl.innerHTML = '';

        if (msg.team) myTeam = msg.team;
        botManager.setAllVisible(false);
        sim.set_pvp_mode(true);
        sim.restore_all_destructibles();
        destructibleManager.reset();
        livingWorld.reset();
        if (msg.pickupStates) livingWorld.setPickupStates(msg.pickupStates);
        resetBarrelsLocalState();
        ballistics.reset();

        if (msg.spawn) {
          sim.set_player_pose(msg.spawn[0], msg.spawn[1], msg.spawn[2], msg.spawn[3]);
        }
        for (let i = 0; i < sim.barrel_count(); i++) {
          sim.respawn_barrel(i);
          prevBarrelState[i] = 0;
        }
        prevHpSample = sim.player_hp();

        if (msg.rival) {
          remotePlayer.setActive(true, msg.rival.team);
          remotePlayer.snapTo(msg.rival.x, msg.rival.y, msg.rival.z, msg.rival.yaw);
        }

        tdmScoreboard.classList.remove('hidden');
        hudBotsPill.classList.add('hidden');
        hudHellPill.classList.add('hidden');
        hudHe.textContent = 'OFF';
        updateTdmScoreboard(msg.roster);
        showBanner('2/2 OPERATORS CONNECTED — 1v1 TDM STARTING', 2.0);
      } else if (msg.mode === '1v1_tdm') {
        tdmScoreboard.classList.remove('hidden');
        countdownOverlay.classList.add('hidden');
        updateTdmScoreboard(msg.roster);
        audio.playRadioChirp();
        showBanner(`1v1 TDM LIVE // FIRST TO ${targetScoreGoal} KILLS`, 1.6);
      } else if (msg.mode === 'solo_warmup') {
        level.setBlackout(false);
        matchEnded = false;
        localAlive = true;
        maxRunStreak = 0;
        pvpKillStreak = 0;
        cameraRig.stopKillcam();
        killcamBadge.classList.add('hidden');
        rifle.rootPivot.visible = true;
        respawnCountdownSec = 0;
        respawnOverlay.classList.add('hidden');
        countdownOverlay.classList.add('hidden');
        scorecardScreen.classList.add('hidden');
        tdmScoreboard.classList.add('hidden');
        hudBotsPill.classList.remove('hidden');
        hudHellPill.classList.remove('hidden');
        remotePlayer.setActive(false);

        sim.set_pvp_mode(false);
        sim.reset();
        sim.set_hell_mode(true);
        destructibleManager.reset();
        livingWorld.reset();
        resetBarrelsLocalState();
        ballistics.reset();
        botManager.setAllVisible(true);
        syncHellHud(sim.hell_mode());
        hudHe.textContent = sim.he_rounds_enabled() ? 'ON' : 'OFF';
        prevHpSample = sim.player_hp();

        if (msg.reason === 'rival_left') {
          showBanner('RIVAL DISCONNECTED — SOLO WARMUP ACTIVE', 1.8);
        }
      }
      updateNetStatusUi(lanClient.isConnected(), lanClient.getRtt());
    },
    onCountdown: (seconds) => {
      if (seconds > 0) {
        countdownOverlay.classList.remove('hidden');
        countdownNum.textContent = String(seconds);
        audio.playCountdownBeep(false);
      } else {
        countdownNum.textContent = 'ENGAGE!';
        audio.playCountdownBeep(true);
        window.setTimeout(() => countdownOverlay.classList.add('hidden'), 650);
      }
    },
    onRivalPose: (p) => {
      remotePlayer.pushSnapshot(
        p.x,
        p.y,
        p.z,
        p.yaw,
        p.pitch,
        p.crouch,
        p.speed,
        p.lean ?? 0,
        p.weaponKind ?? 0
      );
    },
    onRivalFire: (f) => {
      remotePlayer.triggerFire();
      muzzleTmp.set(f.ox, f.oy, f.oz);
      hitTmp.set(f.hx, f.hy, f.hz);
      ballistics.spawnTracer(muzzleTmp, hitTmp);

      const dist = Math.hypot(f.px - snap.camX, f.pz - snap.camZ);
      const occluded = !sim.has_los(snap.camX, snap.camY, snap.camZ, f.px, f.oy, f.pz);
      audio.playBotGunshot(dist, f.px, f.oy, f.pz, occluded);
      if (dist < 14 && Math.random() < 0.5) {
        sim.add_suppression(0.28);
        audio.playBulletWhiz();
      }
      liveMap.addRadarPing(f.px, f.pz, '#ff5347', 4.8, 1.15);
    },
    onRivalGrenade: (x, y, z, vx, vy, vz) => {
      sim.spawn_remote_grenade(x, y, z, vx, vy, vz);
      audio.playGrenadePin();
    },
    onExplosion: (x, y, z, radius, isMicro) => {
      const dist = Math.hypot(x - snap.camX, z - snap.camZ);
      const occluded = !sim.has_los(snap.camX, snap.camY, snap.camZ, x, y, z);
      if (isMicro) {
        explosionManager.spawnMicroExplosion(x, y, z, radius);
        audio.playMicroExplosion(dist, x, y, z, occluded);
      } else {
        explosionManager.spawnExplosion(x, y, z, radius);
        audio.playExplosion(dist, x, y, z, occluded);
        ballistics.spawnScorchMark(x, 0.016, z, radius);
        liveMap.addRadarPing(x, z, '#ff9838', 7.2, 1.4);
      }
    },
    onHitConfirm: (h) => {
      triggerHitmarker(h.headshot || h.armorBroken, h.armorHit);
      ballistics.spawnSurfaceImpact(h.hitX, h.hitY, h.hitZ, 0, 0.25, 0, h.armorHit ? 'armor' : 'flesh');
      if (h.armorBroken) {
        audio.playArmorBreak();
        hitstopTimer = 0.035;
        spawnDamagePopup(h.hitX, h.hitY + 0.16, h.hitZ, 'ARMOR CRACKED!', 'crack');
        showBanner('RIVAL ARMOR CRACKED!', 0.9);
      } else if (h.headshot) {
        audio.playHeadshotDink();
        spawnDamagePopup(h.hitX, h.hitY + 0.12, h.hitZ, `-${h.damage} HS`, 'crit');
      } else if (h.armorHit) {
        audio.playArmorHit();
        spawnDamagePopup(h.hitX, h.hitY + 0.08, h.hitZ, `-${h.damage}`, 'armor');
      } else {
        audio.playBodyHit();
        spawnDamagePopup(h.hitX, h.hitY + 0.08, h.hitZ, `-${h.damage}`, 'flesh');
      }
    },
    onHitShielded: () => {
      showBanner('TARGET SPAWN SHIELDED', 0.65);
    },
    onDamage: (d) => {
      lastAttackerX = d.attackerX;
      lastAttackerZ = d.attackerZ;
      bloodDropsTimer = Math.min(1.0, bloodDropsTimer + (d.headshot ? 0.9 : 0.45));
      sim.set_player_armor(d.armor);
      sim.set_player_hp(d.hp);
      const kickPitch = d.headshot ? 0.085 : 0.042;
      const kickYaw = (Math.random() - 0.5) * (d.headshot ? 0.075 : 0.04);
      sim.apply_aim_punch(kickPitch, kickYaw, d.knockX, 0.0, d.knockZ, d.armorHit);
      sim.add_fov_impulse(d.headshot ? -2.6 : -1.2);
      if (d.armorBroken) {
        audio.playArmorBreak();
        showBanner('VEST CRACKED — PRESS [V] TO PLATE', 1.25);
      } else if (d.armorHit) {
        audio.playArmorHit();
      }
    },
    onVitalsSync: (hp, armor, plates) => {
      sim.set_player_hp(hp);
      sim.set_player_armor(armor);
      sim.set_armor_plates(plates);
      prevHpSample = hp;
    },
    onPickupTaken: (pk) => {
      livingWorld.setPickupActive(pk.id, false);
      if (pk.playerId === lanClient.playerId) {
        audio.playPickup();
        sim.set_player_hp(pk.hp);
        sim.set_player_armor(pk.armor);
        sim.set_armor_plates(pk.plates);
        prevHpSample = pk.hp;
        if (pk.refillAmmo || pk.extraBombs > 0) {
          sim.add_ammo_and_bombs(pk.refillAmmo ? 120 : 0, pk.extraBombs);
        }
        const label =
          pk.kind === 'armor'
            ? '+100 ARMOR + 1 PLATE'
            : pk.kind === 'medkit'
              ? '+95 HP MED STIM'
              : 'MUNITIONS +2 BOMBS';
        showBanner(label, 1.1);
      }
    },
    onPickupRespawn: (id) => {
      livingWorld.setPickupActive(id, true);
    },
    onKill: (k) => {
      tdmScores = { ...k.scores };
      updateTdmScoreboard(k.roster);
      pushKillfeed(
        `${k.killerName} [${k.headshot ? 'HS' : k.weapon}] ${k.victimName}`
      );

      if (k.killerId === lanClient.playerId) {
        pvpKillStreak += 1;
        maxRunStreak = Math.max(maxRunStreak, pvpKillStreak);
        audio.playKillConfirm();
        if (k.headshot) hitstopTimer = 0.038;
        if (k.callout) {
          audio.playAnnouncerSting(k.callout !== 'HEADSHOT ELIMINATION');
          showBanner(`${k.callout} (${tdmScores[myTeam]}/${targetScoreGoal})`, 1.35);
        } else {
          showBanner(`ELIMINATED (${tdmScores[myTeam]}/${targetScoreGoal})`, 1.0);
        }
      } else if (k.victimId === lanClient.playerId) {
        pvpKillStreak = 0;
        localAlive = false;
        sim.set_player_hp(0);
        sim.set_player_armor(0);
        respawnCountdownSec = k.respawnMs / 1000;
        if (cameraRig.startKillcam()) {
          killcamBadge.classList.remove('hidden');
          rifle.rootPivot.visible = false;
        }
        respawnOverlay.classList.remove('hidden');
        respawnNum.textContent = `${respawnCountdownSec.toFixed(1)}s`;
      }

      if (k.victimId !== lanClient.playerId) {
        remotePlayer.markDead();
      }
    },
    onRespawn: (r) => {
      if (r.playerId === lanClient.playerId) {
        localAlive = true;
        cameraRig.stopKillcam();
        killcamBadge.classList.add('hidden');
        rifle.rootPivot.visible = true;
        respawnCountdownSec = 0;
        respawnOverlay.classList.add('hidden');
        sim.set_player_pose(r.x, r.y, r.z, r.yaw);
        sim.set_player_hp(r.hp);
        sim.set_player_armor(r.armor ?? 150);
        sim.set_armor_plates(r.plates ?? 2);
        sim.refill_loadout();
        prevHpSample = r.hp;
        showBanner('SPAWN SHIELD ACTIVE (1.5S)', 1.1);
      } else {
        remotePlayer.snapTo(r.x, r.y, r.z, r.yaw);
      }
    },
    onRemoteBreach: (id, ix, iy, iz) => {
      if (sim.force_breach_destructible(id, ix, iy, iz)) {
        // Breach event pops on next animate frame & triggers rubble/audio/radar ping
      }
    },
    onRemoteBarrelDetonate: (id) => {
      remoteDetonatedBarrels.add(id);
      sim.force_detonate_barrel(id);
    },
    onRemoteBarrelRespawn: (id) => {
      remoteDetonatedBarrels.delete(id);
      sim.respawn_barrel(id);
      explosionManager.resetBarrel(id);
      prevBarrelState[id] = 0;
    },
    onMatchOver: (m) => {
      gameMode = 'match_over';
      matchEnded = true;
      tdmScores = { ...m.scores };
      updateTdmScoreboard(m.roster);
      input.releaseLock();
      respawnOverlay.classList.add('hidden');
      countdownOverlay.classList.add('hidden');

      const won = m.winnerTeam === myTeam;
      const myRow = m.roster.find((r) => r.id === lanClient.playerId);
      career = recordPvpMatch(career, {
        won,
        kills: myRow ? myRow.kills : 0,
        headshots: myRow ? myRow.headshots : 0,
        breaches: sim.breaches_count(),
        maxStreak: maxRunStreak,
      });
      saveCareerStats(career);
      renderCareerStrip();

      scoreTag.textContent = 'AXON BODY 4 // 1v1 TDM FINAL DEBRIEF';
      scoreTitle.textContent = won ? 'VICTORY — 100 KILLS REACHED' : `${m.winnerName} WINS MATCH`;
      scoreRank.textContent = won ? 'WIN' : 'LOSS';
      scoreTime.textContent = `A ${m.scores.alpha} - ${m.scores.bravo} B`;
      scoreKills.textContent = myRow ? `${myRow.kills}K / ${myRow.deaths}D` : '0K / 0D';
      scoreBreaches.textContent = String(sim.breaches_count());
      scoreAcc.textContent = `${sim.shots_fired() > 0 ? Math.round((sim.shots_hit() / sim.shots_fired()) * 100) : 0}%`;
      scoreHs.textContent = myRow && myRow.kills > 0 ? `${Math.round((myRow.headshots / myRow.kills) * 100)}%` : '0%';
      restartBtn.textContent = 'REMATCH 1v1 [K]';

      lastReportText = [
        `AXON-04 // 1v1 LAN TDM [${won ? 'VICTORY' : 'DEFEAT'}]`,
        `SCORE: ALPHA ${m.scores.alpha} - ${m.scores.bravo} BRAVO`,
        `CALLSIGN: ${localCallsign} | K/D: ${scoreKills.textContent} | BREACHES: ${scoreBreaches.textContent}`,
      ].join('\n');

      scorecardScreen.classList.remove('hidden');
    },
    onBlackout: (active) => {
      level.setBlackout(active);
      audio.playRadioChirp();
      if (active) {
        if (!rifle.isFlashlightEnabled()) rifle.toggleFlashlight(true);
        showBanner('POWER GRID BLACKOUT // TACTICAL FLASHLIGHTS ENGAGED', 2.4);
      } else {
        showBanner('WAREHOUSE AUXILIARY POWER RESTORED', 1.6);
      }
    },
    onLobbyFull: (message) => {
      deployBtn.textContent = message.toUpperCase();
      deployBtn.setAttribute('disabled', 'true');
    },
  });

  copyLanBtn.addEventListener('click', async () => {
    const ok = await copyTextSafe(lobbyLanUrl.textContent || window.location.origin);
    copyLanBtn.textContent = ok ? 'COPIED!' : 'SELECT & CTRL+C';
    window.setTimeout(() => {
      copyLanBtn.textContent = 'COPY JOIN URL';
    }, 1500);
  });

  callsignInput.addEventListener('change', () => {
    const clean = sanitizeCallsign(callsignInput.value);
    callsignInput.value = clean;
    localCallsign = clean;
    settings.callsign = clean;
    saveSettings(settings);
    lanClient.sendSetName(localCallsign);
  });

  const restartMatch = () => {
    if (gameMode === 'match_over') {
      lanClient.sendRematch();
      return;
    }
    if (isPvpActive()) {
      // K disabled from self-resetting ongoing PvP match
      return;
    }
    matchEnded = false;
    finalKillSlowMoTimer = 0;
    shockwaveRipple = 0;
    hitmarkerTimer = 0;
    damageArcTimer = 0;
    bannerTimer = 0;
    killStreak = 0;
    maxRunStreak = 0;
    killStreakTimer = 0;
    hitmarkerEl.classList.remove('active', 'crit');
    damageArcWrap.classList.remove('active');
    rampageBanner.classList.remove('active');
    scorecardScreen.classList.add('hidden');
    deployScreen.classList.add('hidden');
    destructibleManager.reset();
    resetBarrelsLocalState();
    ballistics.reset();
    sim.reset();
    syncHellHud(sim.hell_mode());
    prevHpSample = sim.player_hp();
    prevKillCount = 0;
    input.requestLock();
  };

  const input = new TacticalInput(canvas, {
    onFire: triggerFire,
    onReload() {
      if (sim.reload()) {
        audio.playReload();
      }
    },
    onToggleFlashlight() {
      rifle.toggleFlashlight();
      audio.playFlashlightClick();
    },
    onToggleHeRounds() {
      if (isPvpActive()) return;
      const enabled = sim.toggle_he_rounds();
      hudHe.textContent = enabled ? 'ON' : 'OFF';
      audio.playFlashlightClick();
    },
    onToggleHellMode() {
      if (isPvpActive()) return;
      const enabled = sim.toggle_hell_mode();
      syncHellHud(enabled);
      audio.playFlashlightClick();
      showBanner(enabled ? 'HELL MODE ENGAGED // CLUSTER BREACH HE' : 'TACTICAL MODE RESTORED', 1.3);
    },
    onToggleMapExpand() {
      mapExpanded = !mapExpanded;
      liveMapWrap.classList.toggle('expanded', mapExpanded);
    },
    onArmorPlate() {
      if (!matchEnded && localAlive && sim.start_armor_plate()) {
        audio.playArmorPlate();
        showBanner('INSERTING BALLISTIC PLATE...', 1.0);
      }
    },
    onThrowGrenade() {
      if (!matchEnded && localAlive && gameMode !== '1v1_countdown' && sim.throw_grenade()) {
        rifle.triggerGrenadeAnim();
        audio.playGrenadePin();
        if (isPvpActive()) {
          lanClient.sendGrenadeThrow(
            sim.last_thrown_x(),
            sim.last_thrown_y(),
            sim.last_thrown_z(),
            sim.last_thrown_vx(),
            sim.last_thrown_vy(),
            sim.last_thrown_vz()
          );
        }
      }
    },
    onMelee() {
      if (matchEnded || !localAlive || gameMode === '1v1_countdown') return;
      const mCode = sim.trigger_melee();
      if (mCode !== 3) {
        audio.playMeleeSwing();
        if (mCode === 1 || mCode === 2) {
          audio.playMeleeHit();
          if (mCode === 1) triggerHitmarker(true);
        }
      }
    },
    onInspect() {
      if (!matchEnded && localAlive) {
        rifle.triggerInspect();
      }
    },
    onSwitchWeapon(kind) {
      if (!matchEnded && localAlive) {
        switchWeapon(kind);
      }
    },
    onCycleWeapon(delta) {
      if (!matchEnded && localAlive) {
        const next = ((sim.weapon_kind() + delta + 3) % 3) as 0 | 1 | 2;
        switchWeapon(next);
      }
    },
    onScoreboardToggle(visible) {
      if (visible) {
        renderScoreboardTable();
        scoreboardOverlay.classList.remove('hidden');
      } else {
        scoreboardOverlay.classList.add('hidden');
      }
    },
    onRestart: restartMatch,
    onPreset(preset) {
      settings.preset = preset;
      saveSettings(settings);
      applyPreset(preset);
    },
    onLockChange(locked) {
      if (!locked && !matchEnded) {
        deployScreen.classList.remove('hidden');
      } else if (locked) {
        deployScreen.classList.add('hidden');
      }
    },
  });

  const setCheckboxLabel = (el: HTMLInputElement, checked: boolean) => {
    el.checked = checked;
    const tag = el.nextElementSibling;
    if (tag) tag.textContent = checked ? 'ON' : 'OFF';
  };

  const populateSettingsUi = () => {
    setSens.value = String(settings.sensitivity);
    setAds.value = String(settings.adsMult);
    setFov.value = String(settings.baseFov);
    setDistort.value = String(settings.distortion);
    setMaster.value = String(settings.masterVol);
    setSfx.value = String(settings.sfxVol);
    setAmbience.value = String(settings.ambienceVol);
    setCheckboxLabel(setGrain, settings.grain);
    setCheckboxLabel(setAdsToggle, settings.adsToggle);
    setCheckboxLabel(setCrouchToggle, settings.crouchToggle);
    setCheckboxLabel(setInvertY, settings.invertY);

    valSens.textContent = `${settings.sensitivity.toFixed(2)}x`;
    valAds.textContent = `${settings.adsMult.toFixed(2)}x`;
    valFov.textContent = `${settings.baseFov}°`;
    valDistort.textContent = `${Math.round(settings.distortion * 100)}%`;
    valMaster.textContent = `${Math.round(settings.masterVol * 100)}%`;
    valSfx.textContent = `${Math.round(settings.sfxVol * 100)}%`;
    valAmbience.textContent = `${Math.round(settings.ambienceVol * 100)}%`;

    input.setSensitivity(settings.sensitivity, settings.adsMult);
    input.setInputPrefs({
      adsToggle: settings.adsToggle,
      crouchToggle: settings.crouchToggle,
      invertY: settings.invertY,
    });
    audio.setVolumes(settings.masterVol, settings.sfxVol, settings.ambienceVol);
  };
  populateSettingsUi();

  for (const tabBtn of lobbyTabs) {
    tabBtn.addEventListener('click', () => {
      const target = tabBtn.dataset.tab as 'play' | 'loadout' | 'settings';
      for (const b of lobbyTabs) b.classList.toggle('active', b === tabBtn);
      for (const [k, pane] of Object.entries(tabPanes)) {
        pane.classList.toggle('active', k === target);
      }
    });
  }

  for (const card of weaponCards) {
    card.addEventListener('click', () => {
      const w = Number(card.dataset.weapon) as 0 | 1 | 2;
      switchWeapon(w);
    });
  }

  goal40Btn.addEventListener('click', () => {
    settings.matchGoal = 40;
    targetScoreGoal = 40;
    saveSettings(settings);
    goal40Btn.classList.add('active');
    goal100Btn.classList.remove('active');
    lanClient.sendMatchGoal(40);
  });
  goal100Btn.addEventListener('click', () => {
    settings.matchGoal = 100;
    targetScoreGoal = 100;
    saveSettings(settings);
    goal100Btn.classList.add('active');
    goal40Btn.classList.remove('active');
    lanClient.sendMatchGoal(100);
  });

  const syncSettingsInputs = () => {
    settings.sensitivity = parseFloat(setSens.value);
    settings.adsMult = parseFloat(setAds.value);
    settings.baseFov = parseInt(setFov.value, 10);
    settings.distortion = parseFloat(setDistort.value);
    settings.masterVol = parseFloat(setMaster.value);
    settings.sfxVol = parseFloat(setSfx.value);
    settings.ambienceVol = parseFloat(setAmbience.value);
    settings.grain = setGrain.checked;
    settings.adsToggle = setAdsToggle.checked;
    settings.crouchToggle = setCrouchToggle.checked;
    settings.invertY = setInvertY.checked;
    saveSettings(settings);
    populateSettingsUi();
  };
  for (const el of [
    setSens,
    setAds,
    setFov,
    setDistort,
    setMaster,
    setSfx,
    setAmbience,
    setGrain,
    setAdsToggle,
    setCrouchToggle,
    setInvertY,
  ]) {
    el.addEventListener('input', syncSettingsInputs);
    el.addEventListener('change', syncSettingsInputs);
  }
  resetSettingsBtn.addEventListener('click', () => {
    const def = getDefaultSettings();
    const keepCallsign = settings.callsign;
    Object.assign(settings, def, { callsign: keepCallsign });
    saveSettings(settings);
    applyPreset(settings.preset);
    populateSettingsUi();
  });

  deployBtn.addEventListener('click', async () => {
    await audio.unlockAndPrewarm();
    const typed = callsignInput.value.trim();
    if (typed.length >= 2) {
      lanClient.sendSetName(typed);
    }
    sim.start_mission();
    deployScreen.classList.add('hidden');
    input.requestLock();
  });

  restartBtn.addEventListener('click', async () => {
    await audio.unlockAndPrewarm();
    restartMatch();
  });

  copyReportBtn.addEventListener('click', async () => {
    if (!lastReportText) return;
    await copyTextSafe(lastReportText);
    copyReportBtn.textContent = 'COPIED TO CLIPBOARD';
    setTimeout(() => {
      copyReportBtn.textContent = 'COPY REPORT';
    }, 1500);
  });

  for (const btn of presetButtons) {
    btn.addEventListener('click', () => {
      const p = btn.dataset.preset as GraphicsPreset | undefined;
      if (p) applyPreset(p);
    });
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.resize(window.innerWidth, window.innerHeight);
    postPipeline?.resize(window.innerWidth, window.innerHeight, renderer.getPixelRatio());
  });

  const totalBots = sim.bot_count();
  let lastTime = performance.now();
  let elapsedSec = 0;
  let fpsAccum = 0;
  let fpsFrames = 0;

  let prevClockText = '';
  let prevHpText = '';
  let prevBotsText = '';
  let prevFragsText = '';
  let prevBreachesText = '';
  let prevAmmoText = '';
  let prevReserveText = '';
  let prevZoneText = '';
  let prevReloading = false;

  const showSoloScorecard = (cleared: boolean) => {
    matchEnded = true;
    input.releaseLock();

    const t = sim.mission_time();
    const kills = sim.kills();
    const breaches = sim.breaches_count();
    const shots = sim.shots_fired();
    const hits = sim.shots_hit();
    const hs = sim.headshots();
    career = recordSoloRun(career, {
      cleared,
      kills,
      headshots: hs,
      breaches,
      elapsedSec: t,
      maxStreak: maxRunStreak,
    });
    saveCareerStats(career);
    renderCareerStrip();

    const accPct = shots > 0 ? Math.round((hits / shots) * 100) : 0;
    const hsPct = hits > 0 ? Math.round((hs / hits) * 100) : 0;

    let rank = 'C';
    if (cleared) {
      if (t < 42 && accPct >= 38) rank = 'S';
      else if (t < 64 && accPct >= 26) rank = 'A';
      else rank = 'B';
    } else {
      rank = 'KIA';
    }

    scoreTag.textContent = cleared
      ? 'AXON BODY 4 // SOLO WARMUP CLEAR'
      : 'AXON BODY 4 // OPERATOR DOWN';
    scoreTitle.textContent = cleared ? 'COMPOUND NEUTRALIZED' : 'MISSION FAILED';
    scoreRank.textContent = rank;
    scoreTime.textContent = `${t.toFixed(2)}s`;
    scoreKills.textContent = `${kills} / ${totalBots}`;
    scoreBreaches.textContent = String(breaches);
    scoreAcc.textContent = `${accPct}%`;
    scoreHs.textContent = `${hsPct}%`;
    restartBtn.textContent = 'REDEPLOY [K]';

    lastReportText = [
      `AXON-04 // SOLO COMPOUND CLEAR [${rank}]`,
      `TIME: ${t.toFixed(2)}s | HOSTILES: ${kills}/${totalBots} | BREACHES: ${breaches}`,
      `ACCURACY: ${accPct}% | HEADSHOTS: ${hsPct}% | PRESET: ${activePreset} (${renderer.backendName})`,
    ].join('\n');

    scorecardScreen.classList.remove('hidden');
  };

  const animate = (now: number) => {
    requestAnimationFrame(animate);
    const dt = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;
    elapsedSec += dt;

    let frameCrouch = false;
    if (input.isLocked() && !matchEnded && localAlive && gameMode !== '1v1_countdown') {
      const mi = input.consumeFrameInput();
      frameCrouch = mi.crouch;
      sim.set_input(
        mi.forward,
        mi.strafe,
        mi.sprint,
        mi.crouch,
        mi.jump,
        mi.ads,
        mi.lean,
        mi.dyaw,
        mi.dpitch
      );
      if (input.isTriggerHeld()) {
        triggerFire();
      }
    } else {
      sim.set_input(0, 0, false, false, false, false, 0, 0, 0);
    }

    const simDt =
      hitstopTimer > 0
        ? dt * 0.08
        : finalKillSlowMoTimer > 0
          ? dt * 0.22
          : dt;
    if (hitstopTimer > 0) hitstopTimer = Math.max(0, hitstopTimer - dt);
    sim.step(simDt);
    snap.update(sim);

    if (respawnCountdownSec > 0) {
      respawnCountdownSec = Math.max(0, respawnCountdownSec - dt);
      respawnNum.textContent = `${respawnCountdownSec.toFixed(1)}s`;
    }

    if (sim.take_footstep()) audio.playFootstep(snap.playerSpeed, frameCrouch);
    if (sim.take_slide_triggered()) audio.playSlide();
    if (sim.take_vault_triggered()) audio.playVault();
    if (sim.take_auto_reload()) audio.playReload();
    if (sim.take_grenade_bounce()) audio.playGrenadeBounce();
    if (sim.take_plate_completed()) {
      if (isPvpActive()) {
        lanClient.sendPlateComplete();
      } else {
        showBanner('+50 ARMOR RESTORED', 0.9);
      }
    }

    // Send 35Hz LAN player pose to rival
    if (isPvpActive()) {
      lanClient.sendPose(
        sim.cam_x(),
        sim.cam_y(),
        sim.cam_z(),
        sim.cam_yaw(),
        sim.cam_pitch(),
        frameCrouch,
        sim.player_speed(),
        sim.lean_amount(),
        sim.weapon_kind()
      );
    }

    // Check newly ignited/detonated barrels & broadcast in 1v1 TDM
    if (isPvpActive()) {
      for (let i = 0; i < prevBarrelState.length; i++) {
        const st = sim.barrel_state(i);
        if (prevBarrelState[i] === 0 && st !== 0) {
          if (!remoteDetonatedBarrels.has(i)) {
            lanClient.sendBarrelDetonate(i);
          }
        }
        prevBarrelState[i] = st;
      }
    }

    // Drain WASM explosions -> local FX + PvP broadcast + Live Map sonar ping
    while (sim.pop_explosion()) {
      const ex = sim.last_exp_x();
      const ey = sim.last_exp_y();
      const ez = sim.last_exp_z();
      const er = sim.last_exp_radius();
      const isMicro = sim.last_exp_is_micro();
      const dist = Math.hypot(ex - snap.camX, ez - snap.camZ);
      const occluded = !sim.has_los(snap.camX, snap.camY, snap.camZ, ex, ey, ez);
      if (isMicro) {
        explosionManager.spawnMicroExplosion(ex, ey, ez, er);
        audio.playMicroExplosion(dist, ex, ey, ez, occluded);
        shockwaveRipple = Math.min(1.2, shockwaveRipple + Math.max(0.06, 0.25 - dist * 0.015));
      } else {
        explosionManager.spawnExplosion(ex, ey, ez, er);
        audio.playExplosion(dist, ex, ey, ez, occluded);
        ballistics.spawnScorchMark(ex, 0.016, ez, er);
        shockwaveRipple = Math.min(1.3, shockwaveRipple + Math.max(0.25, 1.0 - dist / 14.0));
        liveMap.addRadarPing(ex, ez, '#ff9838', 7.2, 1.4);
      }
      if (isPvpActive()) {
        lanClient.sendExplosion(ex, ey, ez, er, isMicro);
      }
    }
    shockwaveRipple *= Math.exp(-3.6 * dt);
    audio.updateSuppressionFilter(snap.suppression, shockwaveRipple, dt);

    // Drain structural breach events -> 3D rubble + audio + PvP broadcast + Live Map pulse
    while (sim.pop_breach()) {
      const bid = sim.last_breach_id();
      const bkind = sim.last_breach_kind();
      const bx = sim.last_breach_x();
      const by = sim.last_breach_y();
      const bz = sim.last_breach_z();
      const ix = sim.last_breach_ix();
      const iy = sim.last_breach_iy();
      const iz = sim.last_breach_iz();
      destructibleManager.spawnBreach(
        bid,
        bx,
        by,
        bz,
        sim.last_breach_sx(),
        sim.last_breach_sy(),
        sim.last_breach_sz(),
        bkind,
        ix,
        iy,
        iz
      );
      if (isPvpActive()) {
        lanClient.sendBreach(bid, ix, iy, iz);
      }
      const bDist = Math.hypot(bx - snap.camX, bz - snap.camZ);
      const bOccluded = !sim.has_los(snap.camX, snap.camY, snap.camZ, bx, by, bz);
      if (bkind === 0 || bkind === 1 || bkind === 3) {
        audio.playWallBreach(bDist, bx, by, bz, bOccluded);
        shockwaveRipple = Math.min(1.2, shockwaveRipple + Math.max(0.12, 0.45 - bDist * 0.02));
        liveMap.addRadarPing(bx, bz, '#5ce1e6', 5.8, 1.3);
        showBanner('WALL BREACHED', 0.95);
      } else {
        audio.playPropShatter(bDist, bx, by, bz, bOccluded);
      }
    }

    // Hitmarker + streak banners (Solo kills) & directional damage arc
    if (!isPvpActive()) {
      const curKills = sim.kills();
      if (curKills > prevKillCount) {
        const gained = curKills - prevKillCount;
        killStreak += gained;
        maxRunStreak = Math.max(maxRunStreak, killStreak);
        killStreakTimer = 2.6;
        triggerHitmarker(true);
        if (killStreak >= 5) showBanner(`HELL UNLEASHED x${killStreak}`, 1.15);
        else if (killStreak >= 3) showBanner(`RAMPAGE x${killStreak}`, 1.0);
        else if (killStreak === 2) showBanner('DOUBLE KILL', 0.85);
      }
      prevKillCount = curKills;
    }

    const curHp = sim.player_hp();
    if (curHp < prevHpSample - 0.5) {
      bloodDropsTimer = Math.min(1.0, bloodDropsTimer + 0.42);
      const yaw = sim.cam_yaw();
      const dx = lastAttackerX - sim.cam_x();
      const dz = lastAttackerZ - sim.cam_z();
      const fwdDot = dx * -Math.sin(yaw) + dz * -Math.cos(yaw);
      const rightDot = dx * Math.cos(yaw) + dz * -Math.sin(yaw);
      const deg = (Math.atan2(rightDot, fwdDot) * 180) / Math.PI;
      damageArcWrap.style.transform = `translate(-50%, -50%) rotate(${deg.toFixed(1)}deg)`;
      damageArcWrap.classList.add('active');
      damageArcTimer = 0.65;
    }
    prevHpSample = curHp;
    bloodDropsTimer = Math.max(0, bloodDropsTimer - dt * 0.24);

    if (hitmarkerTimer > 0) {
      hitmarkerTimer -= dt;
      if (hitmarkerTimer <= 0) hitmarkerEl.classList.remove('active', 'crit');
    }
    if (damageArcTimer > 0) {
      damageArcTimer -= dt;
      if (damageArcTimer <= 0) damageArcWrap.classList.remove('active');
    }
    if (killStreakTimer > 0) {
      killStreakTimer -= dt;
      if (killStreakTimer <= 0) killStreak = 0;
    }
    if (bannerTimer > 0) {
      bannerTimer -= dt;
      if (bannerTimer <= 0) rampageBanner.classList.remove('active');
    }

    // Solo Warmup end conditions (PvP end is driven by server 100-kill match_over)
    if (!matchEnded && !isPvpActive()) {
      if (curHp <= 0) {
        showSoloScorecard(false);
      } else if (sim.mission_cleared()) {
        if (finalKillSlowMoTimer === 0) {
          finalKillSlowMoTimer = 0.65;
          audio.playFinalKillBoom();
        } else {
          finalKillSlowMoTimer -= dt;
          if (finalKillSlowMoTimer <= 0) {
            finalKillSlowMoTimer = 0;
            showSoloScorecard(true);
          }
        }
      }
    }

    // Camera pose: Killcam replay / Live 3D Lobby Orbit / Active 1st-Person Bodycam Rig
    if (isPvpActive() && localAlive) {
      remotePlayer.getWorldPosition(rivalPosTmp);
      cameraRig.recordKillcamSample(
        elapsedSec,
        rivalPosTmp.x,
        rivalPosTmp.y + 1.62,
        rivalPosTmp.z,
        snap
      );
    }

    const { showViewmodel } = cameraRig.update({
      camera,
      snap,
      dt,
      elapsedSec,
      baseFov: settings.baseFov,
      isLocked: input.isLocked(),
      matchEnded,
      isCountdown: gameMode === '1v1_countdown',
    });
    rifle.rootPivot.visible = showViewmodel;
    audio.updateListener(camera);

    // Dynamic hipfire crosshair bloom
    const chGap = 7 + Math.min(20, snap.playerSpeed * 2.1 + snap.recoilKickback * 165);
    crosshairEl.style.setProperty('--ch-gap', `${chGap.toFixed(1)}px`);
    crosshairEl.style.opacity =
      input.isLocked() && localAlive ? String(Math.max(0, 1 - snap.adsBlend * 1.35)) : '0';

    const cfg = PRESET_CONFIGS[activePreset];
    rifle.update({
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
      wallObstruction: snap.wallObstruction,
      reloadProgress: snap.reloadProgress,
      isReloading: snap.isReloading,
      plateProgress: snap.plateProgress,
      isPlating: snap.isPlating,
      meleeProgress: snap.meleeProgress,
      drawProgress: snap.drawProgress,
      muzzleFlash: snap.muzzleFlash,
      aimRayDistance: sim.raycast_aim_distance(),
      camYaw: snap.camYaw,
      camPitch: snap.camPitch,
      postFxActive: cfg.postFx,
      onDropMagazine: (pos) => ballistics.spawnDroppedMag(pos),
    });

    if (!isPvpActive()) {
      botManager.update(
        sim,
        simDt,
        (distance, bx, bz) => {
          lastAttackerX = bx;
          lastAttackerZ = bz;
          const occluded = !sim.has_los(snap.camX, snap.camY, snap.camZ, bx, 1.4, bz);
          audio.playBotGunshot(distance, bx, 1.4, bz, occluded);
          liveMap.addRadarPing(bx, bz, '#ff453a', 4.0, 0.9);
          if (distance < 13 && Math.random() < 0.45) {
            sim.add_suppression(0.22);
            audio.playBulletWhiz();
          }
        },
        (bx, by, bz, crouched) => {
          const occ = !sim.has_los(snap.camX, snap.camY, snap.camZ, bx, by + 1.2, bz);
          audio.playRemoteFootstep(bx, by, bz, crouched, occ);
        }
      );
    } else {
      remotePlayer.update(dt, (rx, ry, rz, crouched) => {
        const occ = !sim.has_los(snap.camX, snap.camY, snap.camZ, rx, ry + 1.2, rz);
        audio.playRemoteFootstep(rx, ry, rz, crouched, occ);
      });
    }

    explosionManager.update(sim, simDt);
    destructibleManager.update(sim, simDt);
    physicsProps.update(sim);
    ballistics.update(simDt, {
      onCasingBounce: (x, y, z, intensity) => audio.playCasingBounce(x, y, z, intensity),
      onMagBounce: (x, y, z) => audio.playMagDrop(x, y, z),
    });
    livingWorld.update(simDt, elapsedSec);
    if (!isPvpActive() && localAlive) {
      livingWorld.checkSoloPickups(sim.cam_x(), sim.cam_z(), dt, (kind) => {
        if (kind === 'armor' && (sim.player_armor() < 150 || sim.armor_plates() < 3)) {
          sim.set_player_armor(Math.min(150, sim.player_armor() + 100));
          sim.set_armor_plates(Math.min(3, sim.armor_plates() + 1));
          audio.playPickup();
          showBanner('+100 ARMOR + 1 PLATE', 1.0);
          return true;
        }
        if (kind === 'medkit') {
          const cap = sim.hell_mode() ? 500 : 350;
          if (sim.player_hp() < cap) {
            sim.set_player_hp(Math.min(cap, sim.player_hp() + 120));
            audio.playPickup();
            showBanner('+120 HP MED STIM', 1.0);
            return true;
          }
          return false;
        }
        if (kind === 'ammo') {
          sim.add_ammo_and_bombs(240, 4);
          audio.playPickup();
          showBanner('MUNITIONS +4 BOMBS', 1.0);
          return true;
        }
        return false;
      });
    }
    level.updateLights(elapsedSec, cfg.overheadShadows, cfg.shadowMapSize);
    dustMat.uniforms.uTime.value = elapsedSec;
    liveMap.render(sim, dt, isPvpActive(), mapExpanded, livingWorld.getActivePickups());

    // Low-HP heartbeat pulse & segmented Armor/HP vitals bar updates
    const maxHpCap = isPvpActive() ? 150 : sim.hell_mode() ? 500 : 350;
    const hpRatio = Math.max(0, Math.min(1, curHp / maxHpCap));
    audio.updateHeartbeat(hpRatio, dt);
    hud.classList.toggle('low-hp', hpRatio > 0 && hpRatio < 0.35);
    hpBarFill.style.width = `${(hpRatio * 100).toFixed(1)}%`;
    hpBarFill.classList.toggle('low', hpRatio < 0.35);

    const curArmor = sim.player_armor();
    hudArmor.textContent = String(Math.ceil(curArmor));
    hudPlates.textContent = String(sim.armor_plates());
    plateBarFill.style.width = `${(sim.plate_progress() * 100).toFixed(1)}%`;
    for (let s = 0; s < 3; s++) {
      const segPct = Math.max(0, Math.min(100, ((curArmor - s * 50) / 50) * 100));
      armorSegs[s].style.width = `${segPct.toFixed(1)}%`;
    }

    const exposureSpike = sim.exposure_spike();
    const damageFlash = sim.damage_flash();
    const lowHpIntensity = hpRatio > 0 && hpRatio < 0.4 ? (0.4 - hpRatio) / 0.4 : 0;

    if (postPipeline && cfg.postFx) {
      postPipeline.render(
        scene,
        camera,
        elapsedSec,
        exposureSpike,
        damageFlash,
        shockwaveRipple,
        sim.suppression(),
        lowHpIntensity,
        Math.max(bloodDropsTimer, lowHpIntensity * 0.55),
        settings.distortion,
        settings.grain ? 1.0 : 0.0
      );
    } else {
      renderer.setExposure(1.0 + exposureSpike * 0.7);
      renderer.render(scene, camera);
    }

    const zoneText = zoneLabelAt(sim.cam_x(), sim.cam_z());
    if (zoneText !== prevZoneText) {
      prevZoneText = zoneText;
      liveMapZone.textContent = zoneText;
    }

    const clockText = formatMissionTime(sim.mission_time());
    if (clockText !== prevClockText) {
      prevClockText = clockText;
      hudClock.textContent = clockText;
    }
    const hpText = String(Math.ceil(sim.player_hp()));
    if (hpText !== prevHpText) {
      prevHpText = hpText;
      hudHp.textContent = hpText;
    }
    const botsText = `${sim.active_bot_count()} / ${totalBots}`;
    if (botsText !== prevBotsText) {
      prevBotsText = botsText;
      hudBots.textContent = botsText;
    }
    const fragsText = String(sim.grenade_count());
    if (fragsText !== prevFragsText) {
      prevFragsText = fragsText;
      hudFrags.textContent = fragsText;
    }
    const breachesText = String(sim.breaches_count());
    if (breachesText !== prevBreachesText) {
      prevBreachesText = breachesText;
      hudBreaches.textContent = breachesText;
    }
    const reloading = sim.is_reloading();
    const ammoText = reloading ? 'RELOADING' : String(sim.ammo());
    if (ammoText !== prevAmmoText) {
      prevAmmoText = ammoText;
      hudAmmo.textContent = ammoText;
    }
    if (reloading !== prevReloading) {
      prevReloading = reloading;
      hudAmmo.classList.toggle('reloading', reloading);
    }
    const reserveText = String(sim.reserve_ammo());
    if (reserveText !== prevReserveText) {
      prevReserveText = reserveText;
      hudReserve.textContent = reserveText;
    }

    const wKind = sim.weapon_kind();
    const magCap = wKind === 0 ? 60 : wKind === 1 ? 40 : 8;
    hudTelemetry.update({
      crouched: frameCrouch,
      slideBlend: snap.slideBlend,
      vaultBlend: snap.vaultBlend,
      wallObstruction: snap.wallObstruction,
      suppression: snap.suppression,
      ammo: snap.ammo,
      magCap,
      isReloading: snap.isReloading,
    });

    fpsAccum += dt;
    fpsFrames += 1;
    if (fpsAccum >= 0.35) {
      const fps = Math.round(fpsFrames / fpsAccum);
      hudFps.textContent = `${fps} FPS`;
      hudTimestamp.textContent = formatAxonDate();
      fpsAccum = 0;
      fpsFrames = 0;
    }
  };

  requestAnimationFrame(animate);
}

bootstrap().catch((err) => {
  console.error('Boot failed:', err);
  const bootStatus = document.getElementById('boot-status');
  if (bootStatus) {
    bootStatus.textContent = `BOOT ERROR: ${err instanceof Error ? err.message : String(err)}`;
  }
});
