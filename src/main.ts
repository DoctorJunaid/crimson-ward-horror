import './style.css';
import * as THREE from 'three';
import { CameraRig } from './core/cameraRig.ts';
import { FeelDirector } from './core/feelDirector.ts';
import {
  formatBestTime,
  loadCareerStats,
  recordSoloRun,
  saveCareerStats,
} from './core/careerStats.ts';
import { HudTelemetry } from './core/hudTelemetry.ts';
import { SimSnapshot } from './core/simSnapshot.ts';
import { AssetStore } from './engine/assets.ts';
import { WarehouseAudioEngine } from './engine/audio.ts';
import { BodycamPostPipeline } from './engine/bodycamPost.ts';
import { PRESET_CONFIGS, type GraphicsPreset } from './engine/presets.ts';
import { createUnifiedRenderer } from './engine/renderer.ts';
import { initWasmSimulation } from './engine/wasmBridge.ts';
import type { WebGpuBodycamPostPipeline } from './engine/webgpuBodycamPost.ts';
import { BallisticsFxManager } from './game/ballisticsFx.ts';
import { ExplosionManager } from './game/explosionManager.ts';
import { TacticalInput } from './game/input.ts';
import { RifleViewmodel } from './game/rifleViewmodel.ts';
import {
  loadSettings,
  saveSettings,
  type PlayerSettings,
} from './game/settings.ts';
import { AsylumMap } from './horror/asylumMap.ts';
import { buildAsylumWorld } from './horror/asylumWorld.ts';
import { BloodFxManager } from './horror/bloodFx.ts';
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
  const telRows = Array.from(document.querySelectorAll<HTMLElement>('#telemetry-list .tel-row'));

  const setBootProgress = (stepIdx: number, pct: number, label: string) => {
    bootStatus.textContent = label;
    bootPct.textContent = `${Math.round(pct)}%`;
    bootBar.style.width = `${pct}%`;
    telRows.forEach((row, idx) => {
      const tag = row.querySelector('.tel-tag')!;
      row.classList.toggle('active', idx === stepIdx);
      row.classList.toggle('done', idx < stepIdx);
      tag.textContent = idx < stepIdx ? '[DONE]' : idx === stepIdx ? '[LOAD]' : '[WAIT]';
    });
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

  setBootProgress(0, 12, 'INITIALIZING GRAPHICS BACKEND...');
  const unified = await createUnifiedRenderer(canvas, settings.preset);
  let activePreset = PRESET_CONFIGS[settings.preset];

  let glPost: BodycamPostPipeline | null = null;
  let gpuPost: WebGpuBodycamPostPipeline | null = null;
  if (unified.webglRenderer) {
    glPost = new BodycamPostPipeline(unified.webglRenderer);
  } else if (unified.webgpuRenderer) {
    const { WebGpuBodycamPostPipeline: GpuPostCtor } = await import(
      './engine/webgpuBodycamPost.ts'
    );
    gpuPost = new GpuPostCtor(unified.webgpuRenderer, scene, camera);
  }

  setBootProgress(1, 28, 'LOADING RUST/WASM 128HZ SURVIVAL CORE...');
  const wasmRes = await initWasmSimulation();
  if (!wasmRes.engine) {
    bootStatus.textContent = `WASM CORE FAILED (${wasmRes.status.toUpperCase()})`;
    return;
  }
  const sim = wasmRes.engine;
  const wasmMemory = wasmRes.memory;
  const feelDirector = new FeelDirector();

  setBootProgress(2, 46, 'BUILDING 160M ST. JUDE ASYLUM COMPOUND...');
  const assets = new AssetStore(unified.maxAnisotropy);
  const bloodFx = await BloodFxManager.create(scene);
  const world = await buildAsylumWorld(scene, sim, assets, bloodFx);
  const story = await StoryManager.create(scene, assets, world.morgueDoorColliderId);

  setBootProgress(3, 70, 'SPAWNING INFECTED RIGS & BALLISTICS...');
  const zombies = await ZombieManager.create(scene, assets);
  zombies.syncWithSim(sim);
  const explosions = await ExplosionManager.create(scene, assets, world.barrelSpawns);
  const ballistics = new BallisticsFxManager(scene);
  const viewmodel = await RifleViewmodel.create(scene, assets);
  scene.add(viewmodel.rootPivot);
  const audio = new WarehouseAudioEngine();

  // Default firearm & initial spawn inside south arrival road facing iron gate
  sim.set_player_pose(0, 0, 64, 0);
  sim.set_weapon_kind(settings.weaponKind);
  viewmodel.setWeaponKind(settings.weaponKind);
  viewmodel.setFlashlightQuality(activePreset.flashlightShadows, activePreset.shadowMapSize);
  viewmodel.toggleFlashlight(true);

  const gpuBadge = document.getElementById('gpu-badge')!;
  gpuBadge.textContent = `RENDERER: ${unified.backendName} // PRESET: ${settings.preset.toUpperCase()} // WASM 128HZ`;

  const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

  setBootProgress(4, 84, 'PRE-COMPILING GPU SHADERS...');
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

  setBootProgress(4, 93, 'WARMING TEXTURES & SHADOW BUFFERS...');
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

  setBootProgress(5, 100, 'ARCHIVE READY.');
  telRows.forEach((r) => {
    r.classList.remove('active');
    r.classList.add('done');
    r.querySelector('.tel-tag')!.textContent = '[DONE]';
  });

  // DOM References
  const deployScreen = document.getElementById('deploy-screen')!;
  const deployBtn = document.getElementById('deploy-btn')!;
  const restartMenuBtn = document.getElementById('restart-menu-btn')!;
  const bestTimeVal = document.getElementById('best-time-val')!;
  const hud = document.getElementById('hud')!;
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
  const crosshair = document.getElementById('crosshair')!;
  const interactEl = document.getElementById('hud-interact')!;
  const toastEl = document.getElementById('hud-toast')!;
  const subtitleBox = document.getElementById('hud-subtitle')!;
  const subSpeaker = document.getElementById('sub-speaker')!;
  const subText = document.getElementById('sub-text')!;
  const hpNumEl = document.getElementById('hud-hp')!;
  const hpFillEl = document.getElementById('hp-fill')!;
  const syringesEl = document.getElementById('hud-syringes')!;
  const grenadesEl = document.getElementById('hud-grenades')!;
  const actionStatusEl = document.getElementById('hud-action-status')!;
  const weaponEl = document.getElementById('hud-weapon')!;
  const ammoCurEl = document.getElementById('ammo-cur')!;
  const ammoResEl = document.getElementById('ammo-res')!;
  const flashlightEl = document.getElementById('hud-flashlight')!;
  const batteryEl = document.getElementById('hud-battery')!;
  const letterTop = document.getElementById('letterbox-top')!;
  const letterBottom = document.getElementById('letterbox-bottom')!;

  const journalOverlay = document.getElementById('journal-overlay')!;
  const journalEntries = document.getElementById('journal-entries')!;
  const deathScreen = document.getElementById('death-screen')!;
  const deathTime = document.getElementById('death-time')!;
  const deathKills = document.getElementById('death-kills')!;
  const deathTapes = document.getElementById('death-tapes')!;
  const deathRetryBtn = document.getElementById('death-retry-btn')!;

  const debriefScreen = document.getElementById('debrief-screen')!;
  const debriefTime = document.getElementById('debrief-time')!;
  const debriefKills = document.getElementById('debrief-kills')!;
  const debriefHeadshots = document.getElementById('debrief-headshots')!;
  const debriefTapes = document.getElementById('debrief-tapes')!;
  const debriefReplayBtn = document.getElementById('debrief-replay-btn')!;
  const debriefMenuBtn = document.getElementById('debrief-menu-btn')!;

  const blueprint = new AsylumMap();
  const snap = new SimSnapshot();
  const camRig = new CameraRig(settings.baseFov);
  const hudTelemetry = new HudTelemetry();

  bestTimeVal.textContent = formatBestTime(careerStats.bestSoloClearSec);
  letterTop.classList.toggle('hidden', !settings.letterbox);
  letterBottom.classList.toggle('hidden', !settings.letterbox);

  let hasEnteredOnce = false;
  let chapterOver = false;
  let journalOpen = false;
  let toastTimer = 0;
  let bloodDropsOverlay = 0;
  let prevGrenadeCount = sim.grenade_count();
  let lastCrouch = false;
  let runElapsed = 0;
  let hitConfirmTimer = 0;
  let dirHitTimer = 0;
  const tmpHitPos = new THREE.Vector3();
  const tmpSpreadPos = new THREE.Vector3();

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
      renderJournal();
      input.releaseLock();
    }
  };

  const restartChapter = (keepPaused = false) => {
    chapterOver = false;
    runElapsed = 0;
    bloodDropsOverlay = 0;
    lastCrouch = false;
    deathScreen.classList.add('hidden');
    debriefScreen.classList.add('hidden');
    blueprint.setOpen(false);
    setJournalOpen(false);

    sim.reset();
    sim.set_weapon_kind(settings.weaponKind);
    sim.set_player_pose(0, 0, 64, 0);
    world.spawnEnemies(sim);
    story.reset(sim, audio);
    zombies.syncWithSim(sim);
    bloodFx.resetRuntime();
    ballistics.reset();
    explosions.reset();
    viewmodel.setWeaponKind(settings.weaponKind);
    viewmodel.toggleFlashlight(true);

    prevGrenadeCount = sim.grenade_count();
    sim.start_mission();

    if (!keepPaused) {
      deployScreen.classList.add('hidden');
      input.requestLock();
    }
  };

  const applySettings = (next: PlayerSettings) => {
    settings = next;
    saveSettings(settings);
    input.setSensitivity(settings.sensitivity, settings.adsMult);
    input.setInputPrefs({
      adsToggle: settings.adsToggle,
      crouchToggle: settings.crouchToggle,
      invertY: settings.invertY,
    });
    audio.setVolumes(settings.masterVol, settings.sfxVol, settings.ambienceVol);
    letterTop.classList.toggle('hidden', !settings.letterbox);
    letterBottom.classList.toggle('hidden', !settings.letterbox);
    applyPreset(settings.preset);
  };

  const applyPreset = (preset: GraphicsPreset) => {
    settings.preset = preset;
    activePreset = unified.applyPreset(preset);
    viewmodel.setFlashlightQuality(activePreset.flashlightShadows, activePreset.shadowMapSize);
    document.querySelectorAll<HTMLElement>('.preset-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === preset);
    });
    gpuBadge.textContent = `RENDERER: ${unified.backendName} // PRESET: ${preset.toUpperCase()} // WASM 128HZ`;
  };

  const fireShot = () => {
    if (chapterOver || !input.isLocked()) return;
    const prevShots = sim.shots_fired();
    const fireCode = sim.fire();
    if (fireCode === 3) {
      return;
    }
    if (sim.shots_fired() === prevShots) {
      return;
    }

    const kind = sim.weapon_kind();
    audio.playGunshot(kind);
    if (kind === 2) viewmodel.triggerPump();

    const ej = viewmodel.getEjectionWorldTransform();
    ballistics.spawnShellCasing(ej.pos, ej.right, ej.up, ej.forward);

    const muzzlePos = viewmodel.getMuzzleWorldPosition();
    const hx = sim.last_hit_x();
    const hy = sim.last_hit_y();
    const hz = sim.last_hit_z();
    const nx = sim.last_hit_nx();
    const ny = sim.last_hit_ny();
    const nz = sim.last_hit_nz();

    tmpHitPos.set(hx, hy, hz);
    ballistics.spawnTracer(muzzlePos, tmpHitPos);
    if (kind === 2) {
      const dist = Math.max(2, tmpHitPos.distanceTo(muzzlePos));
      const spread = dist * 0.034;
      for (let p = 0; p < 4; p++) {
        tmpSpreadPos.set(
          hx + (Math.random() - 0.5) * spread,
          hy + (Math.random() - 0.5) * spread,
          hz + (Math.random() - 0.5) * spread
        );
        ballistics.spawnTracer(muzzlePos, tmpSpreadPos);
      }
    }

    const zoneNum = sim.last_hit_zone();
    if (zoneNum > 0) {
      const zone = zoneNum === 2 ? 'head' : zoneNum === 3 ? 'legs' : 'body';
      const crippled = sim.last_hit_crippled();
      triggerHitMarker(sim.last_hit_killed(), zone);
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
      audio.playSurfaceImpact('concrete', hx, hy, hz);
    }
  };

  const input = new TacticalInput(canvas, {
    onFire: fireShot,
    onReload: () => {
      sim.reload();
    },
    onInteract: () => {
      if (chapterOver || !input.isLocked()) return;
      const res = story.tryInteract(
        snap.camX,
        snap.camZ,
        sim,
        audio,
        settings.voiceSynth
      );
      if (res.kind !== 'none') {
        input.suppressRightLean(260);
        showToast(`${res.headline} — ${res.detail}`, 3.5);
      }
      if (res.kind === 'extract') {
        chapterOver = true;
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
      if (!chapterOver && hasEnteredOnce) {
        setJournalOpen(!journalOpen);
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
    onInspect: () => {
      viewmodel.triggerInspect();
    },
    onSwitchWeapon: (kind) => {
      sim.set_weapon_kind(kind);
      viewmodel.setWeaponKind(kind);
      settings.weaponKind = kind;
      saveSettings(settings);
    },
    onCycleWeapon: (delta) => {
      const next = (((sim.weapon_kind() + delta) % 3 + 3) % 3) as 0 | 1 | 2;
      sim.set_weapon_kind(next);
      viewmodel.setWeaponKind(next);
      settings.weaponKind = next;
      saveSettings(settings);
    },
    onRestart: () => {
      if (hasEnteredOnce) restartChapter(false);
    },
    onPreset: (p) => applyPreset(p),
    onLockChange: (locked) => {
      if (locked) {
        deployScreen.classList.add('hidden');
        hud.classList.remove('hidden');
        setJournalOpen(false);
      } else if (!chapterOver && !journalOpen) {
        deployBtn.textContent = hasEnteredOnce ? 'RESUME NIGHTMARE' : 'ENTER THE COMPOUND';
        restartMenuBtn.classList.toggle('hidden', !hasEnteredOnce);
        deployScreen.classList.remove('hidden');
      }
    },
  });

  applySettings(settings);

  // Title Screen UI wiring
  document.querySelectorAll<HTMLButtonElement>('.menu-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab!;
      document.querySelectorAll('.menu-tab').forEach((b) => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.tab-pane').forEach((p) => {
        p.classList.toggle('active', p.id === `tab-${target}`);
      });
    });
  });

  document.querySelectorAll<HTMLInputElement>('input[name="weapon"]').forEach((radio) => {
    radio.checked = Number(radio.value) === settings.weaponKind;
    radio.addEventListener('change', () => {
      const k = Number(radio.value) as 0 | 1 | 2;
      sim.set_weapon_kind(k);
      viewmodel.setWeaponKind(k);
      settings.weaponKind = k;
      saveSettings(settings);
    });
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

  document.querySelectorAll<HTMLButtonElement>('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyPreset(btn.dataset.preset as GraphicsPreset);
      saveSettings(settings);
    });
  });

  deployBtn.addEventListener('click', async () => {
    await audio.unlockAndPrewarm();
    if (!hasEnteredOnce) {
      hasEnteredOnce = true;
      sim.start_mission();
    }
    deployScreen.classList.add('hidden');
    input.requestLock();
  });

  restartMenuBtn.addEventListener('click', async () => {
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
    restartChapter(true);
    deployBtn.textContent = 'ENTER THE COMPOUND';
    restartMenuBtn.classList.add('hidden');
    deployScreen.classList.remove('hidden');
  });

  journalOverlay.addEventListener('click', (e) => {
    if (e.target === journalOverlay) {
      setJournalOpen(false);
      input.requestLock();
    }
  });

  window.addEventListener('resize', () => {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    unified.resize(w, h);
    const dpr = unified.getPixelRatio();
    glPost?.resize(w, h, dpr);
    gpuPost?.resize(w, h, dpr);
  });

  // Reveal Live Iron Gate Title Screen smoothly
  bootScreen.classList.add('fade-out');
  setTimeout(() => {
    bootScreen.classList.add('hidden');
    deployScreen.classList.remove('hidden');
  }, 420);

  let prevMs = performance.now();
  let fpsTimer = 0;
  let fpsFrames = 0;
  let elapsedSec = 0;

  const tick = (nowMs: number) => {
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, Math.max(0.001, (nowMs - prevMs) / 1000));
    prevMs = nowMs;
    elapsedSec += dt;

    fpsFrames++;
    fpsTimer += dt;
    if (fpsTimer >= 0.4) {
      fpsEl.textContent = `${Math.round(fpsFrames / fpsTimer)} FPS`;
      fpsFrames = 0;
      fpsTimer = 0;
    }

    const playingActive = input.isLocked() && !chapterOver && !journalOpen;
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
        inp.ads,
        inp.lean,
        inp.dyaw,
        inp.dpitch
      );
      if (input.isTriggerHeld() && sim.weapon_kind() !== 2) {
        fireShot();
      }
      sim.step(dt);
      if (sim.take_auto_reload()) {
        audio.playReload();
      }
    }

    snap.update(sim);

    // Trigger barrel/grenade explosions from WASM
    while (sim.pop_explosion()) {
      const ex = sim.last_exp_x();
      const ey = sim.last_exp_y();
      const ez = sim.last_exp_z();
      const er = sim.last_exp_radius();
      explosions.spawnExplosion(ex, ey, ez, er);
      audio.playExplosion(Math.hypot(ex - snap.camX, ez - snap.camZ), ex, ey, ez);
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
        triggerViewmodelShot: (kind, ads) => viewmodel.triggerShotImpulse(kind, ads),
        triggerViewmodelDryFire: () => viewmodel.triggerDryFire(),
        triggerViewmodelHurtShove: (sideDot, mag) => viewmodel.triggerHurtShove(sideDot, mag),
        onDryFire: () => audio.playDryFire(),
        onReload: (ev) => audio.playReload(ev.id),
        onShot: (ev) => {
          if (ev.id === 2) audio.playShotgunPump();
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
        onBotAttackStart: (ev) => {
          if (playingActive) audio.playZombieAttack(ev.x, ev.y, ev.z, 0, false);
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
      input.releaseLock();
      deathTime.textContent = formatTimer(runElapsed);
      deathKills.textContent = String(sim.kills());
      deathTapes.textContent = `${story.collectedTapeCount()} / ${story.tapes.length}`;
      deathScreen.classList.remove('hidden');
    }

    // Flashlight battery drain & sputter
    const batFactor = playingActive
      ? story.update(dt, elapsedSec, viewmodel.isFlashlightEnabled())
      : 1.0;
    viewmodel.setFlashlightBatteryFactor(batFactor);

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
    });

    world.update(
      dt,
      elapsedSec,
      camera.position,
      {
        a: story.breakers[0].activated,
        b: story.breakers[1].activated,
        c: story.breakers[2].activated,
      },
      story.morgueDoorOpen
    );

    zombies.update(sim, bloodFx, dt, elapsedSec, {
      onZombieAttack: (zx, zy, zz, kind) => {
        if (playingActive) audio.playZombieGroan(zx, zy, zz, kind, false);
      },
      onZombieFootstep: (zx, zy, zz) => {
        audio.playRemoteFootstep(zx, zy, zz, false, false);
      },
      onZombieGroan: (zx, zy, zz, kind) => {
        audio.playZombieGroan(zx, zy, zz, kind, false);
      },
    });

    bloodFx.update(dt);
    ballistics.update(dt, {
      onCasingBounce: (cx, cy, cz, intensity) => {
        audio.playCasingBounce(cx, cy, cz, intensity);
      },
      onMagBounce: (mx, my, mz) => {
        audio.playMagDrop(mx, my, mz);
      },
    });
    explosions.update(sim, dt);

    viewmodel.setVisible(showViewmodel);
    if (showViewmodel) {
      viewmodel.setAmmoLockState(snap.ammo, snap.isReloading);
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
        aimRayDistance: sim.raycast_aim_distance(),
        camYaw: snap.camYaw,
        camPitch: snap.camPitch,
        postFxActive: activePreset.postFx,
        onDropMagazine: (mPos) => {
          ballistics.spawnDroppedMag(mPos);
          audio.playMagDrop(mPos.x, mPos.y, mPos.z);
        },
      });
    }

    audio.updateListener(camera);
    audio.updateSuppressionFilter(snap.suppression, 0, dt);
    audio.updateHeartbeat(snap.playerHp / 100.0, dt);

    // HUD Refresh
    if (playingActive) {
      zoneEl.textContent = world.getZoneName(snap.camX, snap.camZ);
      objEl.textContent = story.getObjectiveText();
      brkA.classList.toggle('on', story.breakers[0].activated);
      brkB.classList.toggle('on', story.breakers[1].activated);
      brkC.classList.toggle('on', story.breakers[2].activated);
      tapesEl.textContent = `TAPES ${story.collectedTapeCount()}/${story.tapes.length}`;
      clockEl.textContent = formatClock(runElapsed);

      const hpVal = Math.max(0, Math.round(snap.playerHp));
      hpNumEl.textContent = String(hpVal);
      hpFillEl.style.width = `${hpVal}%`;
      hurtVignette.style.opacity = String(
        Math.min(0.95, snap.damageFlash * 0.85 + Math.max(0, 1 - snap.playerHp / 45) * 0.45)
      );

      syringesEl.textContent = `[V] SYRINGES x${snap.armorPlates}`;
      grenadesEl.textContent = `[G] FRAG x${prevGrenadeCount}`;
      if (snap.isPlating) {
        actionStatusEl.textContent = `INJECTING ${Math.round(snap.plateProgress * 100)}%`;
        actionStatusEl.classList.remove('hidden');
      } else if (snap.isReloading) {
        actionStatusEl.textContent = `RELOADING ${Math.round(snap.reloadProgress * 100)}%`;
        actionStatusEl.classList.remove('hidden');
      } else {
        actionStatusEl.classList.add('hidden');
      }

      const wKind = sim.weapon_kind();
      weaponEl.textContent = wKind === 2 ? 'M870 12G' : wKind === 1 ? 'MP7 4.6' : 'MK18 5.56';
      ammoCurEl.textContent = String(snap.ammo);
      ammoResEl.textContent = String(snap.reserveAmmo);
      flashlightEl.textContent = viewmodel.isFlashlightEnabled() ? '[F] LAMP ON' : '[F] LAMP OFF';
      batteryEl.textContent = `${Math.round(story.battery)}%`;

      crosshair.style.opacity = snap.adsBlend > 0.35 ? '0' : '1';
      const prompt = story.getPrompt(snap.camX, snap.camZ);
      interactEl.classList.toggle('hidden', !prompt);
      if (prompt) interactEl.textContent = prompt;

      if (toastTimer > 0) {
        toastTimer = Math.max(0, toastTimer - dt);
        if (toastTimer <= 0) toastEl.classList.add('hidden');
      }

      if (story.activeTape) {
        subtitleBox.classList.remove('hidden');
        subSpeaker.textContent = `${story.activeTape.title.toUpperCase()} — ${story.activeTape.speaker.toUpperCase()}`;
        subText.textContent = story.activeTape.transcript;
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
        magCap: wKind === 2 ? 5 : wKind === 1 ? 20 : 18,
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
      unified.setExposure(1.36 + snap.exposureSpike * 0.55);
      unified.render(scene, camera);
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
