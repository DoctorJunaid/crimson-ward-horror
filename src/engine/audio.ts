import * as THREE from 'three';
import type { SurfaceKind } from '../game/ballisticsFx.ts';
import {
  buildVocalDistortionCurve,
  computeSuppressionCutoff,
  getArchetypeVocalProfile,
  sanitizeAudioParam,
  selectPanningModel,
} from '../core/audioDirector.ts';

export interface AudioDiagnostics {
  state: string;
  masterVol: number;
  sfxVol: number;
  ambienceVol: number;
  loadedSampleCount: number;
  ambienceStarted: boolean;
  cutoffHz: number;
}

export class WarehouseAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private sfxGain: GainNode | null = null;
  private suppressionFilter: BiquadFilterNode | null = null;
  private ambienceGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;

  private masterVol = 0.88;
  private sfxVol = 1.0;
  private ambienceVol = 1.0;
  private currentCutoff = 18000;
  private lastCasingSoundMs = 0;
  private lastImpactSoundMs = 0;

  private readonly fwdTmp = new THREE.Vector3();
  private readonly upTmp = new THREE.Vector3();

  private noiseBuffer: AudioBuffer | null = null;
  private gunshotCrackBuffer: AudioBuffer | null = null;
  private explosionBuffer: AudioBuffer | null = null;
  private casingBuffer: AudioBuffer | null = null;
  private zombieGroanBuffer: AudioBuffer | null = null;
  private gunshotSampleBuffer: AudioBuffer | null = null;
  private stoneStepPool: AudioBuffer[] = [];
  private sandStepPool: AudioBuffer[] = [];
  private zombieGroanPool: AudioBuffer[] = [];
  private zombieAttackPool: AudioBuffer[] = [];
  private zombiePainPool: AudioBuffer[] = [];
  private fleshHitPool: AudioBuffer[] = [];
  private playerHurtPool: AudioBuffer[] = [];
  private readonly lastPoolIdx = new Map<string, number>();
  private reloadRifleBuffer: AudioBuffer | null = null;
  private reloadSmgBuffer: AudioBuffer | null = null;
  private shotgunPumpBuffer: AudioBuffer | null = null;
  private rainLoopBuffer: AudioBuffer | null = null;
  private thunderPool: AudioBuffer[] = [];
  private m4a1ShotPool: AudioBuffer[] = [];
  private makarovShotPool: AudioBuffer[] = [];
  private shotgunShotPool: AudioBuffer[] = [];
  private explosionPool: AudioBuffer[] = [];
  private reloadMagPool: AudioBuffer[] = [];
  private dryFireBuffer: AudioBuffer | null = null;
  private weaponSwitchBuffer: AudioBuffer | null = null;
  private shellInsertBuffer: AudioBuffer | null = null;
  private rainFallbackSrc: AudioBufferSourceNode | null = null;
  private rainFallbackGain: GainNode | null = null;
  private realRainStarted = false;
  private vocalCurve: Float32Array<ArrayBuffer> | null = null;
  private earRingTimer = 0;
  private horrorAudioLoading = false;
  private loadedSampleCount = 0;
  private lastGroanMs = 0;
  private lastAttackScreamMs = 0;
  private lastSpotScreamMs = 0;
  private lastDeathScreamMs = 0;
  private lastDistantScreamMs = 0;
  private activeTapeSource: AudioBufferSourceNode | null = null;
  private prewarmed = false;
  private ambienceStarted = false;
  private isMobile = false;
  private heartbeatTimer = 0;
  private tensionGain: GainNode | null = null;
  private tensionLevel = 0;
  private lastStingMs = 0;
  private lastListenerMs = 0;
  private readonly lastListenerPos = new THREE.Vector3(1e6, 1e6, 1e6);
  private readonly lastListenerFwd = new THREE.Vector3(0, 0, -1);

  setMobileMode(mobile: boolean): void {
    this.isMobile = Boolean(mobile);
  }

  getState(): string {
    return this.ctx ? this.ctx.state : 'uninitialized';
  }

  getDiagnostics(): AudioDiagnostics {
    return {
      state: this.getState(),
      masterVol: this.masterVol,
      sfxVol: this.sfxVol,
      ambienceVol: this.ambienceVol,
      loadedSampleCount: this.loadedSampleCount,
      ambienceStarted: this.ambienceStarted,
      cutoffHz: Math.round(this.currentCutoff),
    };
  }

  setVolumes(master: number, sfx: number, ambience: number): void {
    this.masterVol = sanitizeAudioParam(master, 0.88, 0, 1);
    this.sfxVol = sanitizeAudioParam(sfx, 1.0, 0, 1);
    this.ambienceVol = sanitizeAudioParam(ambience, 1.0, 0, 1);
    if (this.masterGain) this.masterGain.gain.value = this.masterVol;
    if (this.sfxGain) this.sfxGain.gain.value = this.sfxVol;
    if (this.ambienceGain) this.ambienceGain.gain.value = this.ambienceVol;
  }

  updateListener(camera: THREE.Camera): void {
    if (!this.ctx) return;
    const nowMs = performance.now();
    if (nowMs - this.lastListenerMs < 33) return;
    this.fwdTmp.set(0, 0, -1).applyQuaternion(camera.quaternion);
    if (
      this.lastListenerMs > 0 &&
      this.lastListenerPos.distanceToSquared(camera.position) < 0.0001 &&
      this.lastListenerFwd.dot(this.fwdTmp) > 0.9997
    ) {
      this.lastListenerMs = nowMs;
      return;
    }
    this.lastListenerMs = nowMs;
    this.lastListenerPos.copy(camera.position);
    this.lastListenerFwd.copy(this.fwdTmp);

    const l = this.ctx.listener;
    this.upTmp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const px = sanitizeAudioParam(camera.position.x, 0, -500, 500);
    const py = sanitizeAudioParam(camera.position.y, 1.65, -50, 150);
    const pz = sanitizeAudioParam(camera.position.z, 0, -500, 500);
    const fx = sanitizeAudioParam(this.fwdTmp.x, 0, -1, 1);
    const fy = sanitizeAudioParam(this.fwdTmp.y, 0, -1, 1);
    const fz = sanitizeAudioParam(this.fwdTmp.z, -1, -1, 1);
    const ux = sanitizeAudioParam(this.upTmp.x, 0, -1, 1);
    const uy = sanitizeAudioParam(this.upTmp.y, 1, -1, 1);
    const uz = sanitizeAudioParam(this.upTmp.z, 0, -1, 1);
    const now = this.ctx.currentTime;

    if (l.positionX) {
      l.positionX.setValueAtTime(px, now);
      l.positionY.setValueAtTime(py, now);
      l.positionZ.setValueAtTime(pz, now);
      l.forwardX.setValueAtTime(fx, now);
      l.forwardY.setValueAtTime(fy, now);
      l.forwardZ.setValueAtTime(fz, now);
      l.upX.setValueAtTime(ux, now);
      l.upY.setValueAtTime(uy, now);
      l.upZ.setValueAtTime(uz, now);
    } else if ('setPosition' in l) {
      l.setPosition(px, py, pz);
      l.setOrientation(fx, fy, fz, ux, uy, uz);
    }
  }

  private connectSpatialOrMaster(
    srcNode: AudioNode,
    x?: number,
    y?: number,
    z?: number,
    occluded = false
  ): void {
    if (!this.ctx || !this.sfxGain) return;
    if (typeof x === 'number' && typeof z === 'number' && Number.isFinite(x) && Number.isFinite(z)) {
      const panner = this.ctx.createPanner();
      const desiredModel = selectPanningModel(this.isMobile);
      try {
        panner.panningModel = desiredModel;
      } catch {
        panner.panningModel = 'equalpower';
      }
      panner.distanceModel = 'inverse';
      panner.refDistance = 4.2;
      panner.maxDistance = 72.0;
      panner.rolloffFactor = 0.85;
      panner.positionX.value = sanitizeAudioParam(x, 0, -500, 500);
      panner.positionY.value = sanitizeAudioParam(y ?? 1.4, 1.4, -50, 150);
      panner.positionZ.value = sanitizeAudioParam(z, 0, -500, 500);

      if (occluded) {
        const occ = this.ctx.createBiquadFilter();
        occ.type = 'lowpass';
        occ.frequency.value = 720;
        srcNode.connect(occ);
        occ.connect(panner);
      } else {
        srcNode.connect(panner);
      }
      panner.connect(this.sfxGain);
      if (this.reverbSend) panner.connect(this.reverbSend);
    } else {
      srcNode.connect(this.sfxGain);
      if (this.reverbSend) srcNode.connect(this.reverbSend);
    }
  }

  private initContextGraph(): void {
    if (this.ctx) return;
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return;

    this.ctx = new AudioCtxCtor({ latencyHint: 'interactive' });

    // Broadcast safety limiter so intense screams/gunshots/explosions hit hard without speaker clipping or OS muting
    this.limiterNode = this.ctx.createDynamicsCompressor();
    this.limiterNode.threshold.value = -8.0;
    this.limiterNode.knee.value = 14.0;
    this.limiterNode.ratio.value = 8.0;
    this.limiterNode.attack.value = 0.003;
    this.limiterNode.release.value = 0.14;
    this.limiterNode.connect(this.ctx.destination);

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.masterVol;
    this.masterGain.connect(this.limiterNode);

    this.suppressionFilter = this.ctx.createBiquadFilter();
    this.suppressionFilter.type = 'lowpass';
    this.suppressionFilter.frequency.value = 18000;
    this.suppressionFilter.Q.value = 0.7;

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = this.sfxVol;
    this.sfxGain.connect(this.suppressionFilter);
    this.suppressionFilter.connect(this.masterGain);

    this.ambienceGain = this.ctx.createGain();
    this.ambienceGain.gain.value = this.ambienceVol;
    this.ambienceGain.connect(this.masterGain);

    this.reverbNode = this.ctx.createConvolver();
    this.reverbNode.buffer = this.buildWarehouseImpulse(this.ctx, 2.35);

    this.reverbSend = this.ctx.createGain();
    this.reverbSend.gain.value = 0.56;
    this.reverbSend.connect(this.reverbNode);
    this.reverbNode.connect(this.sfxGain);

    this.noiseBuffer = this.buildNoiseBuffer(this.ctx, 1.5);
    this.gunshotCrackBuffer = this.buildGunshotBuffer(this.ctx);
    this.explosionBuffer = this.buildExplosionBuffer(this.ctx);
    this.casingBuffer = this.buildCasingBuffer(this.ctx);
    this.vocalCurve = buildVocalDistortionCurve(6.8, 256) as Float32Array<ArrayBuffer>;

    this.ctx.addEventListener('statechange', () => {
      if (this.ctx?.state === 'running') {
        this.startAmbience();
      }
    });

      if (!this.horrorAudioLoading) {
      this.horrorAudioLoading = true;
      void this.loadHorrorAudioBuffers(this.ctx);
    }
    if (this.ctx.state === 'running') {
      this.startAmbience();
    }
  }

  /**
   * Synchronous, non-blocking gesture unlock/resume safe to invoke on any pointerdown,
   * touchstart, keydown, visibilitychange, fullscreenchange, or sound trigger.
   */
  ensureRunning(): void {
    try {
      if (!this.ctx) {
        this.initContextGraph();
      }
      if (!this.ctx) return;

      if (this.ctx.state !== 'running') {
        void this.ctx.resume().catch(() => {});
        // 1-sample silent tick required by iOS Safari / WebKit to unlock hardware output
        try {
          const tick = this.ctx.createBufferSource();
          tick.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
          tick.connect(this.ctx.destination);
          tick.start(0);
        } catch {
          // Ignore if destination not ready yet
        }
      }

      if (!this.prewarmed && this.reverbSend) {
        const dummy = this.ctx.createBufferSource();
        dummy.buffer = this.ctx.createBuffer(1, 16, this.ctx.sampleRate);
        dummy.connect(this.reverbSend);
        dummy.start();
        this.prewarmed = true;
      }

      if (this.ctx.state === 'running') {
        this.startAmbience();
      }
    } catch {
      // Never crash gameplay loop if browser restricts audio creation before gesture
    }
  }

  async unlockAndPrewarm(): Promise<void> {
    this.ensureRunning();
    if (this.ctx && this.ctx.state !== 'running') {
      // Race resume against a 120ms timeout so fullscreen/gesture quirks NEVER hang game entry!
      await Promise.race([
        this.ctx.resume().catch(() => {}),
        new Promise<void>((resolve) => window.setTimeout(resolve, 120)),
      ]);
    }
  }

  private async loadHorrorAudioBuffers(ctx: AudioContext): Promise<void> {
    const tryDecode = async (url: string): Promise<AudioBuffer | null> => {
      try {
        const res = await fetch(url);
        if (!res.ok) return null;
        const arr = await res.arrayBuffer();
        return await ctx.decodeAudioData(arr);
      } catch {
        return null;
      }
    };

    const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
    const addToPool = (pool: AudioBuffer[], buf: AudioBuffer | null) => {
      if (buf) {
        pool.push(buf);
        this.loadedSampleCount++;
      }
    };

    // Tier 1: Critical combat, movement, and rain sounds decoded immediately for instant readiness
    const [
      m4a1Primary,
      makarovPrimary,
      shotgunPrimary,
      explosionPrimary,
      reloadMagPrimary,
      shotgunPump,
      dryFire,
      weaponSwitch,
      shellInsert,
      rainLoop,
      stoneL1,
      stoneR1,
      groan1,
      attack1,
      flesh1,
      hurt1,
    ] = await Promise.all([
      tryDecode('/assets/audio/modern/m4a1_shot_1.ogg'),
      tryDecode('/assets/audio/modern/makarov_shot_1.ogg'),
      tryDecode('/assets/audio/modern/shotgun_shot_1.ogg'),
      tryDecode('/assets/audio/modern/explosion_1.ogg'),
      tryDecode('/assets/audio/modern/reload_mag_1.ogg'),
      tryDecode('/assets/audio/sfx/shotgun_pump.ogg'),
      tryDecode('/assets/audio/modern/dryfire.ogg'),
      tryDecode('/assets/audio/modern/weapon_switch.ogg'),
      tryDecode('/assets/audio/modern/shell_insert.ogg'),
      tryDecode('/assets/audio/modern/rain_loop.ogg'),
      tryDecode('/assets/audio/sfx/Fantozzi-StoneL1.ogg'),
      tryDecode('/assets/audio/sfx/Fantozzi-StoneR1.ogg'),
      tryDecode('/assets/audio/sfx/zombie_groan_1.ogg'),
      tryDecode('/assets/audio/sfx/zombie_attack_10.ogg'),
      tryDecode('/assets/audio/sfx/flesh_hit_1.ogg'),
      tryDecode('/assets/audio/sfx/player_hurt_1.ogg'),
    ]);

    if (shotgunPump) { this.shotgunPumpBuffer = shotgunPump; this.loadedSampleCount++; }
    if (dryFire) { this.dryFireBuffer = dryFire; this.loadedSampleCount++; }
    if (weaponSwitch) { this.weaponSwitchBuffer = weaponSwitch; this.loadedSampleCount++; }
    if (shellInsert) { this.shellInsertBuffer = shellInsert; this.loadedSampleCount++; }
    if (rainLoop) { this.rainLoopBuffer = rainLoop; this.loadedSampleCount++; }
    addToPool(this.m4a1ShotPool, m4a1Primary);
    addToPool(this.makarovShotPool, makarovPrimary);
    addToPool(this.shotgunShotPool, shotgunPrimary);
    addToPool(this.explosionPool, explosionPrimary);
    addToPool(this.reloadMagPool, reloadMagPrimary);
    addToPool(this.stoneStepPool, stoneL1);
    addToPool(this.stoneStepPool, stoneR1);
    addToPool(this.zombieGroanPool, groan1);
    addToPool(this.zombieAttackPool, attack1);
    addToPool(this.fleshHitPool, flesh1);
    addToPool(this.playerHurtPool, hurt1);

    // Crossfade into real stereo 48kHz rain recording as soon as decoded
    if (this.ambienceStarted && this.rainLoopBuffer) {
      this.startRealRainLoop();
    }

    // Tier 2: Staggered background batches (5 clips per 140ms) to eliminate main-thread decode spikes
    const tier2Batches: Array<Array<() => Promise<void>>> = [
      [
        async () => addToPool(this.m4a1ShotPool, await tryDecode('/assets/audio/modern/m4a1_shot_2.ogg')),
        async () => addToPool(this.m4a1ShotPool, await tryDecode('/assets/audio/modern/m4a1_shot_3.ogg')),
        async () => addToPool(this.makarovShotPool, await tryDecode('/assets/audio/modern/makarov_shot_2.ogg')),
        async () => addToPool(this.shotgunShotPool, await tryDecode('/assets/audio/modern/shotgun_shot_2.ogg')),
        async () => addToPool(this.reloadMagPool, await tryDecode('/assets/audio/modern/reload_mag_2.ogg')),
      ],
      [
        async () => addToPool(this.makarovShotPool, await tryDecode('/assets/audio/modern/makarov_shot_3.ogg')),
        async () => addToPool(this.shotgunShotPool, await tryDecode('/assets/audio/modern/shotgun_shot_3.ogg')),
        async () => addToPool(this.explosionPool, await tryDecode('/assets/audio/modern/explosion_2.ogg')),
        async () => addToPool(this.explosionPool, await tryDecode('/assets/audio/modern/explosion_3.ogg')),
        async () => addToPool(this.thunderPool, await tryDecode('/assets/audio/modern/thunder_1.ogg')),
      ],
      [
        async () => addToPool(this.thunderPool, await tryDecode('/assets/audio/modern/thunder_2.ogg')),
        async () => addToPool(this.zombieGroanPool, await tryDecode('/assets/audio/sfx/zombie_groan_2.ogg')),
        async () => addToPool(this.zombieGroanPool, await tryDecode('/assets/audio/sfx/zombie_groan_3.ogg')),
        async () => addToPool(this.zombieAttackPool, await tryDecode('/assets/audio/sfx/zombie_attack_12.ogg')),
        async () => addToPool(this.zombiePainPool, await tryDecode('/assets/audio/sfx/zombie_pain_1.ogg')),
      ],
      [
        async () => addToPool(this.zombieGroanPool, await tryDecode('/assets/audio/sfx/zombie_groan_4.ogg')),
        async () => addToPool(this.zombieGroanPool, await tryDecode('/assets/audio/sfx/zombie_groan_5.ogg')),
        async () => addToPool(this.zombieGroanPool, await tryDecode('/assets/audio/sfx/zombie_groan_6.ogg')),
        async () => addToPool(this.zombieAttackPool, await tryDecode('/assets/audio/sfx/zombie_attack_15.ogg')),
        async () => addToPool(this.zombiePainPool, await tryDecode('/assets/audio/sfx/zombie_pain_2.ogg')),
      ],
      [
        async () => addToPool(this.fleshHitPool, await tryDecode('/assets/audio/sfx/flesh_hit_2.ogg')),
        async () => addToPool(this.fleshHitPool, await tryDecode('/assets/audio/sfx/flesh_hit_3.ogg')),
        async () => addToPool(this.fleshHitPool, await tryDecode('/assets/audio/sfx/flesh_hit_4.ogg')),
        async () => addToPool(this.playerHurtPool, await tryDecode('/assets/audio/sfx/player_hurt_2.ogg')),
        async () => addToPool(this.playerHurtPool, await tryDecode('/assets/audio/sfx/player_hurt_3.ogg')),
      ],
      [
        async () => addToPool(this.playerHurtPool, await tryDecode('/assets/audio/sfx/player_hurt_4.ogg')),
        async () => addToPool(this.stoneStepPool, await tryDecode('/assets/audio/sfx/Fantozzi-StoneL2.ogg')),
        async () => addToPool(this.stoneStepPool, await tryDecode('/assets/audio/sfx/Fantozzi-StoneR2.ogg')),
        async () => addToPool(this.stoneStepPool, await tryDecode('/assets/audio/sfx/Fantozzi-StoneL3.ogg')),
        async () => addToPool(this.stoneStepPool, await tryDecode('/assets/audio/sfx/Fantozzi-StoneR3.ogg')),
      ],
      [
        async () => addToPool(this.sandStepPool, await tryDecode('/assets/audio/sfx/Fantozzi-SandL1.ogg')),
        async () => addToPool(this.sandStepPool, await tryDecode('/assets/audio/sfx/Fantozzi-SandR1.ogg')),
        async () => addToPool(this.sandStepPool, await tryDecode('/assets/audio/sfx/Fantozzi-SandL2.ogg')),
        async () => addToPool(this.sandStepPool, await tryDecode('/assets/audio/sfx/Fantozzi-SandR2.ogg')),
        async () => addToPool(this.sandStepPool, await tryDecode('/assets/audio/sfx/Fantozzi-SandL3.ogg')),
      ],
      [
        async () => addToPool(this.sandStepPool, await tryDecode('/assets/audio/sfx/Fantozzi-SandR3.ogg')),
        async () => {
          const b = await tryDecode('/assets/audio/sfx/reload_rifle.ogg');
          if (b) { this.reloadRifleBuffer = b; this.loadedSampleCount++; }
        },
        async () => {
          const b = await tryDecode('/assets/audio/sfx/reload_smg.ogg');
          if (b) { this.reloadSmgBuffer = b; this.loadedSampleCount++; }
        },
      ],
    ];

    for (const batch of tier2Batches) {
      await delay(140);
      await Promise.all(batch.map((fn) => fn()));
    }
  }

  private pickFromPool(key: string, pool: AudioBuffer[]): AudioBuffer | null {
    if (pool.length === 0) return null;
    if (pool.length === 1) return pool[0];
    const prev = this.lastPoolIdx.get(key) ?? -1;
    let idx = Math.floor(Math.random() * pool.length);
    if (idx === prev) idx = (idx + 1) % pool.length;
    this.lastPoolIdx.set(key, idx);
    return pool[idx];
  }

  private playDecodedSample(
    buf: AudioBuffer,
    gainVal: number,
    rate = 1.0,
    x?: number,
    y?: number,
    z?: number,
    occluded = false
  ): void {
    if (!this.ctx || !this.sfxGain) return;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = sanitizeAudioParam(rate, 1.0, 0.25, 3.0);
    const g = this.ctx.createGain();
    g.gain.value = sanitizeAudioParam(gainVal, 0.5, 0.001, 2.0);
    src.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, occluded);
    src.start(this.ctx.currentTime);
  }

  updateSuppressionFilter(suppression: number, shockwave: number, dt: number): void {
    if (!this.ctx || !this.suppressionFilter) return;
    const safeDt = sanitizeAudioParam(dt, 0.016, 0.001, 0.1);
    if (this.earRingTimer > 0) this.earRingTimer = Math.max(0, this.earRingTimer - safeDt);
    const ringFactor = this.earRingTimer > 0 ? Math.min(1, this.earRingTimer / 2.0) : 0;
    const targetCutoff = computeSuppressionCutoff(suppression, shockwave, ringFactor);
    const rate = targetCutoff < this.currentCutoff ? 14.0 : 3.2;
    this.currentCutoff = sanitizeAudioParam(
      this.currentCutoff + (targetCutoff - this.currentCutoff) * (1 - Math.exp(-rate * safeDt)),
      18000,
      950,
      18000
    );
    this.suppressionFilter.frequency.setTargetAtTime(
      this.currentCutoff,
      this.ctx.currentTime,
      0.03
    );
  }

  /** Distant echoing corridor groan/wail using real decoded vocal recordings (never sawtooth sirens). */
  private playDistantAsylumScream(): void {
    if (!this.ctx || !this.ambienceGain || !this.reverbSend) return;
    const nowMs = performance.now();
    if (nowMs - this.lastDistantScreamMs < 20000) return;
    this.lastDistantScreamMs = nowMs;

    const sample =
      this.pickFromPool('distant-groan', this.zombieGroanPool) ??
      this.pickFromPool('distant-atk', this.zombieAttackPool);
    if (!sample) return;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = sample;
    src.playbackRate.value = 0.78 + Math.random() * 0.16;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1150;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.16, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + Math.max(0.5, sample.duration / src.playbackRate.value));

    const panner = this.ctx.createStereoPanner?.();
    src.connect(lp);
    lp.connect(g);
    if (panner) {
      panner.pan.value = (Math.random() * 2 - 1) * 0.85;
      g.connect(panner);
      panner.connect(this.reverbSend);
      panner.connect(this.ambienceGain);
    } else {
      g.connect(this.reverbSend);
      g.connect(this.ambienceGain);
    }
    src.start(now);
  }

  private startRealRainLoop(): void {
    if (this.realRainStarted || !this.ctx || !this.rainLoopBuffer) return;
    this.realRainStarted = true;
    const now = this.ctx.currentTime;

    // Fade out and stop temporary soft rain fallback if it was active
    if (this.rainFallbackGain && this.rainFallbackSrc) {
      try {
        this.rainFallbackGain.gain.cancelScheduledValues(now);
        this.rainFallbackGain.gain.setTargetAtTime(0.0001, now, 0.25);
        this.rainFallbackSrc.stop(now + 1.0);
      } catch {
        // Ignore if already stopped
      }
      this.rainFallbackSrc = null;
      this.rainFallbackGain = null;
    }

    const rainSrc = this.ctx.createBufferSource();
    rainSrc.buffer = this.rainLoopBuffer;
    rainSrc.loop = true;

    const rainWarm = this.ctx.createBiquadFilter();
    rainWarm.type = 'lowpass';
    rainWarm.frequency.value = 9200;

    const rainGain = this.ctx.createGain();
    rainGain.gain.setValueAtTime(0.001, now);
    rainGain.gain.linearRampToValueAtTime(0.32, now + 1.2);

    rainSrc.connect(rainWarm);
    rainWarm.connect(rainGain);
    rainGain.connect(this.ambienceGain ?? this.masterGain!);
    rainSrc.start(now);
  }

  private startAmbience(): void {
    if (this.ambienceStarted || !this.ctx || !this.masterGain || !this.reverbSend || !this.noiseBuffer) {
      return;
    }
    this.ambienceStarted = true;

    // 1. Real 48kHz stereo night rain field recording (seamless crossfaded loop)
    if (this.rainLoopBuffer) {
      this.startRealRainLoop();
    } else {
      // Ultra-soft temporary warm rainfall bed only until rain_loop.ogg finishes decoding (~100ms)
      const fbSrc = this.ctx.createBufferSource();
      fbSrc.buffer = this.noiseBuffer;
      fbSrc.loop = true;
      const fbLp = this.ctx.createBiquadFilter();
      fbLp.type = 'lowpass';
      fbLp.frequency.value = 950;
      const fbGain = this.ctx.createGain();
      fbGain.gain.value = 0.012;
      fbSrc.connect(fbLp);
      fbLp.connect(fbGain);
      fbGain.connect(this.ambienceGain ?? this.masterGain);
      fbSrc.start();
      this.rainFallbackSrc = fbSrc;
      this.rainFallbackGain = fbGain;
    }

    // 2. Subtle deep atmospheric sub-drone (pure warm sine waves, zero harsh buzzing)
    for (const [freq, amp] of [
      [38, 0.022],
      [41, 0.018],
    ] as const) {
      const drone = this.ctx.createOscillator();
      drone.type = 'sine';
      drone.frequency.value = freq;
      const dg = this.ctx.createGain();
      dg.gain.value = amp;
      drone.connect(dg);
      dg.connect(this.ambienceGain ?? this.masterGain);
      drone.start();
    }

    // 2b. Dynamic cinematic low-string tension bed (warm low-passed triangles, zero harsh sawtooth)
    this.tensionGain = this.ctx.createGain();
    this.tensionGain.gain.value = 0.0001;
    const tensionLp = this.ctx.createBiquadFilter();
    tensionLp.type = 'lowpass';
    tensionLp.frequency.value = 260;
    tensionLp.Q.value = 1.2;
    this.tensionGain.connect(tensionLp);
    tensionLp.connect(this.ambienceGain ?? this.masterGain);
    for (const [freq, amp] of [
      [55, 0.34],
      [58.27, 0.28],
      [82.41, 0.2],
    ] as const) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const og = this.ctx.createGain();
      og.gain.value = amp;
      osc.connect(og);
      og.connect(this.tensionGain);
      osc.start();
    }

    // 3. Natural rolling thunder recordings & distant echoing corridor groans
    const scheduleStorm = () => {
      window.setTimeout(() => {
        if (this.ctx && this.ctx.state === 'running' && this.ambienceGain && this.reverbSend) {
          const now = this.ctx.currentTime;
          const roll = Math.random();
          const thunderSample = this.pickFromPool('thunder', this.thunderPool);
          if (roll < 0.58 && thunderSample) {
            const th = this.ctx.createBufferSource();
            th.buffer = thunderSample;
            th.playbackRate.value = 0.92 + Math.random() * 0.14;
            const tg = this.ctx.createGain();
            tg.gain.value = 0.42 + Math.random() * 0.16;
            th.connect(tg);
            tg.connect(this.ambienceGain);
            th.start(now);
          } else {
            this.playDistantAsylumScream();
          }
        }
        scheduleStorm();
      }, 9000 + Math.random() * 12000);
    };
    scheduleStorm();
  }

  updateHorrorTension(nearestThreatDist: number, exhausted: boolean, dt: number): void {
    if (!this.ctx || !this.tensionGain) return;
    const safeDist = sanitizeAudioParam(nearestThreatDist, 999, 0, 999);
    const safeDt = sanitizeAudioParam(dt, 0.016, 0.001, 0.1);
    const proximity = safeDist < 17 ? Math.max(0, 1 - safeDist / 17) : 0;
    const target = Math.min(1, proximity * 0.88 + (exhausted ? 0.25 : 0));
    const rate = target > this.tensionLevel ? 2.6 : 0.85;
    this.tensionLevel = sanitizeAudioParam(
      this.tensionLevel + (target - this.tensionLevel) * (1 - Math.exp(-rate * safeDt)),
      0,
      0,
      1
    );
    const gainVal = 0.0001 + this.tensionLevel * this.tensionLevel * 0.082;
    this.tensionGain.gain.setTargetAtTime(gainVal, this.ctx.currentTime, 0.08);
  }

  playExhaustedBreath(): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    for (const [offset, freq, dur, vol] of [
      [0.0, 920, 0.26, 0.24],
      [0.34, 780, 0.32, 0.2],
    ]) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(freq, now + offset);
      bp.frequency.exponentialRampToValueAtTime(freq * 0.65, now + offset + dur);
      bp.Q.value = 2.4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now + offset);
      g.gain.linearRampToValueAtTime(vol, now + offset + 0.05);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.sfxGain);
      src.start(now + offset);
      src.stop(now + offset + dur + 0.02);
    }
  }

  playHorrorSting(): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain || !this.reverbSend) return;
    const nowMs = performance.now();
    if (nowMs - this.lastStingMs < 6500) return;
    this.lastStingMs = nowMs;

    const now = this.ctx.currentTime;
    // Chilling bowed dissonant string screech + sub dread slam
    for (const [freq, endFreq, vol] of [
      [587.3, 622.2, 0.14],
      [622.2, 659.2, 0.13],
      [1244.5, 1174.6, 0.075],
      [84, 38, 0.38],
    ]) {
      const osc = this.ctx.createOscillator();
      osc.type = freq > 200 ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.78);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = freq > 200 ? 2200 : 220;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.045);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.92);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.sfxGain);
      g.connect(this.reverbSend);
      osc.start(now);
      osc.stop(now + 0.96);
    }
  }

  updateHeartbeat(hpRatio: number, dt: number, threatProximity = 0, exhausted = false): void {
    if (!this.ctx || !this.masterGain || hpRatio <= 0) {
      this.heartbeatTimer = 0;
      return;
    }
    const lowHpUrgency = hpRatio < 0.36 ? 1 - hpRatio / 0.36 : 0;
    const urgency = Math.max(lowHpUrgency, threatProximity * 0.65, exhausted ? 0.45 : 0);
    if (urgency <= 0.05) {
      this.heartbeatTimer = 0;
      return;
    }
    this.heartbeatTimer -= dt;
    if (this.heartbeatTimer <= 0) {
      const bpm = 68 + urgency * 54;
      this.heartbeatTimer = 60 / bpm;

      const now = this.ctx.currentTime;
      for (const [offset, freq, vol] of [
        [0.0, 56, 0.22 * (0.35 + urgency * 0.65)],
        [0.16, 48, 0.15 * (0.35 + urgency * 0.65)],
      ]) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + offset);
        osc.frequency.exponentialRampToValueAtTime(28, now + offset + 0.12);
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(vol, now + offset);
        g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);
        osc.connect(g);
        g.connect(this.masterGain);
        osc.start(now + offset);
        osc.stop(now + offset + 0.15);
      }
    }
  }

  private buildWarehouseImpulse(ctx: AudioContext, durationSec: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buf = ctx.createBuffer(2, len, rate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / rate;
        const env = Math.exp(-t * 2.8) * 0.65 + Math.exp(-t * 14.0) * 0.35;
        data[i] = (Math.random() * 2 - 1) * env;
      }
      for (const tapMs of [38, 74, 122]) {
        const idx = Math.floor((tapMs / 1000) * rate) + ch * 17;
        if (idx < len) {
          data[idx] += 0.44;
        }
      }
    }
    return buf;
  }

  private buildNoiseBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  private buildGunshotBuffer(ctx: AudioContext): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * 0.28);
    const buf = ctx.createBuffer(1, len, rate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const crack = Math.exp(-t * 72) * (Math.random() * 2 - 1) * 1.65;
      const punch = Math.exp(-t * 20) * Math.sin(2 * Math.PI * (155 - t * 320) * t) * 0.85;
      const tail = Math.exp(-t * 12) * (Math.random() * 2 - 1) * 0.35;
      data[i] = Math.tanh((crack + punch + tail) * 1.75);
    }
    return buf;
  }

  private buildExplosionBuffer(ctx: AudioContext): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * 1.45);
    const buf = ctx.createBuffer(1, len, rate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const subBoom = Math.exp(-t * 4.2) * Math.sin(2 * Math.PI * (52 - t * 18) * t) * 1.35;
      const shockCrack = Math.exp(-t * 36) * (Math.random() * 2 - 1) * 1.5;
      const debrisRoar = Math.exp(-t * 2.2) * (Math.random() * 2 - 1) * 0.72;
      data[i] = Math.tanh((subBoom + shockCrack + debrisRoar) * 1.45);
    }
    return buf;
  }

  private buildCasingBuffer(ctx: AudioContext): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * 0.14);
    const buf = ctx.createBuffer(1, len, rate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const t = i / rate;
      const env = Math.exp(-t * 48);
      const ping =
        Math.sin(2 * Math.PI * 3920 * t) * 0.55 +
        Math.sin(2 * Math.PI * 5410 * t) * 0.45;
      data[i] = ping * env;
    }
    return buf;
  }

  playGunshot(weaponKind = 0): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain || !this.reverbSend) return;
    const now = this.ctx.currentTime;

    if (weaponKind === 1) {
      // ── MAKAROV 9x18 SIDEARM: crisp modern 9mm studio recording ──
      const sample = this.pickFromPool('makarov', this.makarovShotPool) ?? this.gunshotSampleBuffer;
      if (sample) {
        const src = this.ctx.createBufferSource();
        src.buffer = sample;
        src.playbackRate.value = 0.97 + Math.random() * 0.07;

        const dry = this.ctx.createGain();
        dry.gain.value = 0.92;
        const revSend = this.ctx.createGain();
        revSend.gain.value = 0.24;

        src.connect(dry);
        dry.connect(this.sfxGain);
        src.connect(revSend);
        revSend.connect(this.reverbSend);
        src.start(now);
      } else if (this.gunshotCrackBuffer) {
        const snap = this.ctx.createBufferSource();
        snap.buffer = this.gunshotCrackBuffer;
        snap.playbackRate.value = 1.42 + Math.random() * 0.08;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 3400;
        const g = this.ctx.createGain();
        g.gain.value = 0.55;
        snap.connect(lp);
        lp.connect(g);
        g.connect(this.sfxGain);
        snap.start(now);
      }
      return;
    }

    if (weaponKind === 2) {
      // ── MODEL 12 12-GAUGE PUMP SHOTGUN: booming studio scattergun blast + real CHIK-CHAK pump ──
      const sample = this.pickFromPool('shotgun', this.shotgunShotPool) ?? this.gunshotSampleBuffer;
      if (sample) {
        const src = this.ctx.createBufferSource();
        src.buffer = sample;
        src.playbackRate.value = 0.95 + Math.random() * 0.07;

        const dry = this.ctx.createGain();
        dry.gain.value = 1.08;
        const revSend = this.ctx.createGain();
        revSend.gain.value = 0.42;

        src.connect(dry);
        dry.connect(this.sfxGain);
        src.connect(revSend);
        revSend.connect(this.reverbSend);
        src.start(now);

        // Warm sub-bass chest thump (clean sine, zero white-noise distortion)
        const sub = this.ctx.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(76, now);
        sub.frequency.exponentialRampToValueAtTime(32, now + 0.24);
        const subG = this.ctx.createGain();
        subG.gain.setValueAtTime(0.36, now);
        subG.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
        sub.connect(subG);
        subG.connect(this.sfxGain);
        sub.start(now);
        sub.stop(now + 0.28);
      } else if (this.gunshotCrackBuffer) {
        const blast = this.ctx.createBufferSource();
        blast.buffer = this.gunshotCrackBuffer;
        blast.playbackRate.value = 0.65;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 2600;
        const g = this.ctx.createGain();
        g.gain.value = 0.85;
        blast.connect(lp);
        lp.connect(g);
        g.connect(this.sfxGain);
        blast.start(now);
      }

      // Authentic Model 12 pump-action rack (+255ms)
      if (this.shotgunPumpBuffer) {
        const pump = this.ctx.createBufferSource();
        pump.buffer = this.shotgunPumpBuffer;
        pump.playbackRate.value = 0.97 + Math.random() * 0.05;
        const pg = this.ctx.createGain();
        pg.gain.value = 0.64;
        pump.connect(pg);
        pg.connect(this.sfxGain);
        pg.connect(this.reverbSend);
        pump.start(now + 0.255);
      }
      return;
    }

    if (weaponKind === 3) {
      // ── .357 MAGNUM HEAVY REVOLVER: thunderous metallic hand-cannon crack + long corridor tail ──
      const heavySample = this.pickFromPool('shotgun', this.shotgunShotPool) ?? this.gunshotSampleBuffer;
      const snapSample = this.pickFromPool('makarov', this.makarovShotPool);
      if (heavySample) {
        const src = this.ctx.createBufferSource();
        src.buffer = heavySample;
        src.playbackRate.value = 1.16 + Math.random() * 0.06;
        const dry = this.ctx.createGain();
        dry.gain.value = 0.96;
        const revSend = this.ctx.createGain();
        revSend.gain.value = 0.52;
        src.connect(dry);
        dry.connect(this.sfxGain);
        src.connect(revSend);
        revSend.connect(this.reverbSend);
        src.start(now);
      }
      if (snapSample) {
        const snap = this.ctx.createBufferSource();
        snap.buffer = snapSample;
        snap.playbackRate.value = 0.78 + Math.random() * 0.05;
        const g = this.ctx.createGain();
        g.gain.value = 0.58;
        snap.connect(g);
        g.connect(this.sfxGain);
        snap.start(now);
      }
      // Deep punchy brass-cannon chest thump
      const sub = this.ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(102, now);
      sub.frequency.exponentialRampToValueAtTime(34, now + 0.24);
      const subG = this.ctx.createGain();
      subG.gain.setValueAtTime(0.46, now);
      subG.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      sub.connect(subG);
      subG.connect(this.sfxGain);
      sub.start(now);
      sub.stop(now + 0.3);
      return;
    }

    // ── M4A1 5.56 CARBINE: crisp modern studio rifle shot (3 distinct variations, zero static buzz) ──
    const sample = this.pickFromPool('m4a1', this.m4a1ShotPool) ?? this.gunshotSampleBuffer;
    if (sample) {
      const src = this.ctx.createBufferSource();
      src.buffer = sample;
      src.playbackRate.value = 0.97 + Math.random() * 0.07;

      const dry = this.ctx.createGain();
      dry.gain.value = 0.96;
      const revSend = this.ctx.createGain();
      revSend.gain.value = 0.34;

      src.connect(dry);
      dry.connect(this.sfxGain);
      src.connect(revSend);
      revSend.connect(this.reverbSend);
      src.start(now);

      // Subtle warm low-mid body punch so 5.56 hits solidly on laptop & phone speakers
      const body = this.ctx.createOscillator();
      body.type = 'sine';
      body.frequency.setValueAtTime(118, now);
      body.frequency.exponentialRampToValueAtTime(48, now + 0.085);
      const bodyG = this.ctx.createGain();
      bodyG.gain.setValueAtTime(0.2, now);
      bodyG.gain.exponentialRampToValueAtTime(0.001, now + 0.095);
      body.connect(bodyG);
      bodyG.connect(this.sfxGain);
      body.start(now);
      body.stop(now + 0.11);
    } else if (this.gunshotCrackBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.gunshotCrackBuffer;
      src.playbackRate.value = 0.96 + Math.random() * 0.08;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 4200;
      const dry = this.ctx.createGain();
      dry.gain.value = 0.65;
      src.connect(lp);
      lp.connect(dry);
      dry.connect(this.sfxGain);
      src.start(now);
    }
  }

  playMicroExplosion(
    distance: number,
    x?: number,
    y?: number,
    z?: number,
    occluded = false
  ): void {
    if (!this.ctx || !this.sfxGain || !this.explosionBuffer) return;
    const now = this.ctx.currentTime;
    const atten = typeof x === 'number' ? 0.55 : Math.min(0.42, 2.2 / Math.max(3.0, distance));

    const src = this.ctx.createBufferSource();
    src.buffer = this.explosionBuffer;
    src.playbackRate.value = 1.65 + Math.random() * 0.25;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'lowpass';
    bp.frequency.setValueAtTime(Math.max(1100, 4200 - distance * 120), now);
    bp.frequency.exponentialRampToValueAtTime(300, now + 0.26);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(atten, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.34);

    src.connect(bp);
    bp.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, occluded);
    src.start(now);
    src.stop(now + 0.36);
  }

  playExplosion(
    distance: number,
    x?: number,
    y?: number,
    z?: number,
    occluded = false
  ): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const atten = typeof x === 'number' ? 1.15 : Math.min(1.0, 5.5 / Math.max(3.5, distance));
    const sample = this.pickFromPool('explosion', this.explosionPool) ?? this.explosionBuffer;
    if (!sample) return;

    const src = this.ctx.createBufferSource();
    src.buffer = sample;
    src.playbackRate.value = 0.94 + Math.random() * 0.12;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.max(1200, 9500 - distance * 220), now);
    lp.frequency.exponentialRampToValueAtTime(340, now + 1.3);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(1.12 * atten, now);

    src.connect(lp);
    lp.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, occluded);
    src.start(now);
  }

  playGrenadePin(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 3400;
    bp.Q.value = 4.0;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.06);
  }

  playGrenadeBounce(): void {
    if (!this.ctx || !this.masterGain || !this.reverbSend || !this.casingBuffer) return;
    const now = this.ctx.currentTime;
    const c = this.ctx.createBufferSource();
    c.buffer = this.casingBuffer;
    c.playbackRate.value = 0.58 + Math.random() * 0.1;
    const g = this.ctx.createGain();
    g.gain.value = 0.25;
    c.connect(g);
    g.connect(this.masterGain);
    g.connect(this.reverbSend);
    c.start(now);
  }

  playBotGunshot(distance: number, x?: number, y?: number, z?: number, occluded = false): void {
    if (!this.ctx || !this.sfxGain || !this.gunshotCrackBuffer) return;
    const now = this.ctx.currentTime;
    const atten = typeof x === 'number' ? 0.65 : Math.min(0.48, 2.4 / Math.max(2.5, distance));

    const src = this.ctx.createBufferSource();
    src.buffer = this.gunshotCrackBuffer;
    src.playbackRate.value = 0.85 + Math.random() * 0.08;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.max(1200, 4600 - distance * 140);

    const g = this.ctx.createGain();
    g.gain.value = atten;

    src.connect(lp);
    lp.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, occluded);
    src.start(now);
  }

  playMeleeSwing(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(480, now);
    bp.frequency.exponentialRampToValueAtTime(160, now + 0.16);
    bp.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.19);
  }

  playMeleeHit(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(140, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.12);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.48, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  playVault(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(520, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.18);
  }

  playRadioChirp(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2400;
    bp.Q.value = 3.5;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.09);
  }

  playBulletWhiz(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(4200, now);
    bp.frequency.exponentialRampToValueAtTime(950, now + 0.09);
    bp.Q.value = 3.2;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.22, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.095);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.1);
  }

  playFinalKillBoom(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.65);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.75);
  }

  playHeadshotDink(): void {
    if (!this.ctx || !this.masterGain || !this.reverbSend) return;
    const now = this.ctx.currentTime;

    for (const [freq, gainVal] of [
      [1820, 0.26],
      [2740, 0.17],
    ]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.88, now + 0.14);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(gainVal, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);

      osc.connect(g);
      g.connect(this.masterGain);
      g.connect(this.reverbSend);
      osc.start(now);
      osc.stop(now + 0.17);
    }
  }

  playBodyHit(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 420;
    bp.Q.value = 1.6;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.07);

    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.08);
  }

  playReload(weaponKind = 0): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain || !this.reverbSend) return;
    const now = this.ctx.currentTime;

    if (weaponKind === 2) {
      // Model 12 Shotgun: sequential crisp shell inserts + classic pump rack
      if (this.shellInsertBuffer) {
        for (const offset of [0.06, 0.38]) {
          const s = this.ctx.createBufferSource();
          s.buffer = this.shellInsertBuffer;
          s.playbackRate.value = 0.96 + Math.random() * 0.08;
          const sg = this.ctx.createGain();
          sg.gain.value = 0.62;
          s.connect(sg);
          sg.connect(this.sfxGain);
          s.start(now + offset);
        }
      }
      if (this.shotgunPumpBuffer) {
        const pump = this.ctx.createBufferSource();
        pump.buffer = this.shotgunPumpBuffer;
        pump.playbackRate.value = 0.98 + Math.random() * 0.04;
        const pg = this.ctx.createGain();
        pg.gain.value = 0.66;
        pump.connect(pg);
        pg.connect(this.sfxGain);
        pg.connect(this.reverbSend);
        pump.start(now + 0.72);
        return;
      }
    }

    const magFoley = this.pickFromPool('reload-mag', this.reloadMagPool);
    const primarySample =
      weaponKind === 1
        ? (this.reloadSmgBuffer ?? magFoley)
        : (this.reloadRifleBuffer ?? magFoley);
    if (primarySample) {
      this.playDecodedSample(primarySample, 0.62, 0.98 + Math.random() * 0.05);
      return;
    }
  }

  playDryFire(): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    if (this.dryFireBuffer) {
      this.playDecodedSample(this.dryFireBuffer, 0.6, 0.98 + Math.random() * 0.05);
      return;
    }
    if (!this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2800;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.025);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.sfxGain);
    src.start(now);
    src.stop(now + 0.032);
  }

  playWeaponSwitch(): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    if (this.weaponSwitchBuffer) {
      this.playDecodedSample(this.weaponSwitchBuffer, 0.46, 0.96 + Math.random() * 0.08);
    }
  }

  playFlashlightClick(): void {
    this.playDryFire();
  }

  playCountdownBeep(isGo: boolean): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = isGo ? 1180 : 660;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(isGo ? 0.24 : 0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isGo ? 0.28 : 0.14));
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + (isGo ? 0.3 : 0.15));
  }

  playKillConfirm(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const [offset, freq] of [
      [0.0, 980],
      [0.065, 1460],
    ]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.18, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.12);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.13);
    }
  }

  playArmorHit(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(760, now);
    osc.frequency.exponentialRampToValueAtTime(320, now + 0.065);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.08);
  }

  playArmorBreak(): void {
    if (!this.ctx || !this.masterGain || !this.reverbSend || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    // Iconic shattering ceramic plate crack
    for (const [offset, freq, vol] of [
      [0.0, 2900, 0.28],
      [0.03, 4150, 0.24],
      [0.07, 1950, 0.22],
    ]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + offset);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.45, now + offset + 0.14);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vol, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.16);
      osc.connect(g);
      g.connect(this.masterGain);
      g.connect(this.reverbSend);
      osc.start(now + offset);
      osc.stop(now + offset + 0.17);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2400;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.32, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    src.connect(hp);
    hp.connect(ng);
    ng.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.2);
  }

  playArmorPlate(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    // Velcro zip + ceramic plate clunk
    const zip = this.ctx.createBufferSource();
    zip.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, now);
    bp.frequency.linearRampToValueAtTime(2800, now + 0.28);
    bp.Q.value = 2.0;
    const zg = this.ctx.createGain();
    zg.gain.setValueAtTime(0.16, now);
    zg.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
    zip.connect(bp);
    bp.connect(zg);
    zg.connect(this.masterGain);
    zip.start(now);
    zip.stop(now + 0.34);

    const clunk = this.ctx.createOscillator();
    clunk.type = 'sine';
    clunk.frequency.setValueAtTime(210, now + 0.45);
    clunk.frequency.exponentialRampToValueAtTime(95, now + 0.58);
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.28, now + 0.45);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
    clunk.connect(cg);
    cg.connect(this.masterGain);
    clunk.start(now + 0.45);
    clunk.stop(now + 0.62);
  }

  playSlide(): void {
    if (!this.ctx || !this.masterGain || !this.reverbSend || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(950, now);
    bp.frequency.exponentialRampToValueAtTime(340, now + 0.42);
    bp.Q.value = 1.2;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
    src.connect(bp);
    bp.connect(g);
    g.connect(this.masterGain);
    g.connect(this.reverbSend);
    src.start(now);
    src.stop(now + 0.5);
  }

  playPickup(): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    for (const [offset, freq] of [
      [0.0, 620],
      [0.06, 930],
      [0.12, 1240],
    ]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.16, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + offset);
      osc.stop(now + offset + 0.15);
    }
  }

  playAnnouncerSting(major: boolean): void {
    if (!this.ctx || !this.masterGain || !this.reverbSend) return;
    const now = this.ctx.currentTime;
    const freqs = major ? [220, 330, 440, 660] : [293.6, 440];
    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = f;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(major ? 0.11 : 0.09, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + (major ? 0.55 : 0.28));
      osc.connect(g);
      g.connect(this.masterGain);
      g.connect(this.reverbSend);
      osc.start(now);
      osc.stop(now + (major ? 0.58 : 0.3));
    }
  }

  playWallBreach(
    distance: number,
    x?: number,
    y?: number,
    z?: number,
    occluded = false
  ): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const atten = typeof x === 'number' ? 0.85 : Math.min(1.0, 5.5 / Math.max(3.0, distance));

    // Heavy sub-bass structural collapse thump
    const thump = this.ctx.createOscillator();
    thump.type = 'triangle';
    thump.frequency.setValueAtTime(115, now);
    thump.frequency.exponentialRampToValueAtTime(32, now + 0.36);
    const thumpGain = this.ctx.createGain();
    thumpGain.gain.setValueAtTime(0.65 * atten, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    thump.connect(thumpGain);
    this.connectSpatialOrMaster(thumpGain, x, y, z, occluded);
    thump.start(now);
    thump.stop(now + 0.44);

    // Concrete fracture avalanche
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(880, now);
    bp.frequency.exponentialRampToValueAtTime(210, now + 0.65);
    bp.Q.value = 0.85;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.62 * atten, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
    src.connect(bp);
    bp.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, occluded);
    src.start(now);
    src.stop(now + 0.75);

    // Staggered falling rubble crackles
    for (let i = 0; i < 4; i++) {
      const delay = 0.08 + i * 0.095 + Math.random() * 0.05;
      const crack = this.ctx.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const cbp = this.ctx.createBiquadFilter();
      cbp.type = 'bandpass';
      cbp.frequency.value = 1200 + Math.random() * 1400;
      cbp.Q.value = 1.8;
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.24 * atten, now + delay);
      cg.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.09);
      crack.connect(cbp);
      cbp.connect(cg);
      this.connectSpatialOrMaster(cg, x, y, z, occluded);
      crack.start(now + delay);
      crack.stop(now + delay + 0.1);
    }
  }

  playPropShatter(
    distance: number,
    x?: number,
    y?: number,
    z?: number,
    occluded = false
  ): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const atten = typeof x === 'number' ? 0.72 : Math.min(1.0, 5.0 / Math.max(2.5, distance));

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1650, now);
    bp.frequency.exponentialRampToValueAtTime(420, now + 0.22);
    bp.Q.value = 1.4;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.55 * atten, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
    src.connect(bp);
    bp.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, occluded);
    src.start(now);
    src.stop(now + 0.28);
  }

  playSurfaceImpact(
    surface: SurfaceKind,
    x: number,
    y: number,
    z: number,
    occluded = false
  ): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    if (surface === 'armor' || surface === 'flesh') return;
    const nowMs = performance.now();
    if (nowMs - this.lastImpactSoundMs < 28) return;
    this.lastImpactSoundMs = nowMs;

    const now = this.ctx.currentTime;
    const outGain = this.ctx.createGain();
    outGain.gain.setValueAtTime(0.32, now);
    outGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    this.connectSpatialOrMaster(outGain, x, y, z, occluded);

    if (surface === 'metal') {
      const ping = this.ctx.createOscillator();
      ping.type = 'sine';
      ping.frequency.setValueAtTime(2400 + Math.random() * 260, now);
      ping.frequency.exponentialRampToValueAtTime(1450, now + 0.13);
      const pg = this.ctx.createGain();
      pg.gain.setValueAtTime(0.75, now);
      pg.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      ping.connect(pg);
      pg.connect(outGain);
      ping.start(now);
      ping.stop(now + 0.14);

      const nSrc = this.ctx.createBufferSource();
      nSrc.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2600;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.5, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
      nSrc.connect(hp);
      hp.connect(ng);
      ng.connect(outGain);
      nSrc.start(now);
      nSrc.stop(now + 0.05);
    } else if (surface === 'wood') {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 460 + Math.random() * 80;
      bp.Q.value = 2.2;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.85, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(outGain);
      src.start(now);
      src.stop(now + 0.095);
    } else {
      const crack = this.ctx.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900 + Math.random() * 220;
      bp.Q.value = 1.2;
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.7, now);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      crack.connect(bp);
      bp.connect(cg);
      cg.connect(outGain);
      crack.start(now);
      crack.stop(now + 0.075);

      const grit = this.ctx.createOscillator();
      grit.type = 'triangle';
      grit.frequency.setValueAtTime(140, now);
      grit.frequency.exponentialRampToValueAtTime(65, now + 0.065);
      const gg = this.ctx.createGain();
      gg.gain.setValueAtTime(0.45, now);
      gg.gain.exponentialRampToValueAtTime(0.001, now + 0.07);
      grit.connect(gg);
      gg.connect(outGain);
      grit.start(now);
      grit.stop(now + 0.075);
    }
  }

  playCasingBounce(x: number, y: number, z: number, intensity = 1.0): void {
    if (!this.ctx || !this.sfxGain || !this.casingBuffer) return;
    const nowMs = performance.now();
    if (nowMs - this.lastCasingSoundMs < 40) return;
    this.lastCasingSoundMs = nowMs;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.casingBuffer;
    src.playbackRate.value = 0.88 + Math.random() * 0.28;

    const g = this.ctx.createGain();
    const vol = 0.14 * THREE.MathUtils.clamp(intensity, 0.2, 1.0);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

    src.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, false);
    src.start(now);
    src.stop(now + 0.15);
  }

  playMagDrop(x: number, y: number, z: number): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1200;
    bp.Q.value = 1.6;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.22, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    src.connect(bp);
    bp.connect(ng);
    this.connectSpatialOrMaster(ng, x, y, z, false);
    src.start(now);
    src.stop(now + 0.1);

    for (const [offset, freq] of [
      [0.0, 310],
      [0.04, 440],
    ]) {
      const tap = this.ctx.createOscillator();
      tap.type = 'triangle';
      tap.frequency.setValueAtTime(freq, now + offset);
      tap.frequency.exponentialRampToValueAtTime(freq * 0.65, now + offset + 0.05);
      const tg = this.ctx.createGain();
      tg.gain.setValueAtTime(0.16, now + offset);
      tg.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.055);
      tap.connect(tg);
      this.connectSpatialOrMaster(tg, x, y, z, false);
      tap.start(now + offset);
      tap.stop(now + offset + 0.06);
    }
  }

  playFootstep(speed = 3.5, crouched = false, surface: 'stone' | 'sand' = 'stone'): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain || !this.reverbSend || !this.noiseBuffer) return;
    const stepGain = crouched
      ? 0.09
      : THREE.MathUtils.clamp(0.14 + speed * 0.025, 0.14, 0.34);

    const pool = surface === 'sand' ? this.sandStepPool : this.stoneStepPool;
    const sample = this.pickFromPool(`step_${surface}`, pool);
    if (sample) {
      this.playDecodedSample(sample, stepGain, 0.94 + Math.random() * 0.12);
      return;
    }

    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 310 + Math.random() * 90;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(stepGain, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.sfxGain);
    g.connect(this.reverbSend);
    src.start(now);
    src.stop(now + 0.09);

    // Subtle concrete gravel grit
    const grit = this.ctx.createBufferSource();
    grit.buffer = this.noiseBuffer;
    const gbp = this.ctx.createBiquadFilter();
    gbp.type = 'bandpass';
    gbp.frequency.value = 1600 + Math.random() * 250;
    gbp.Q.value = 1.4;
    const gg = this.ctx.createGain();
    gg.gain.setValueAtTime(stepGain * 0.32, now);
    gg.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    grit.connect(gbp);
    gbp.connect(gg);
    gg.connect(this.sfxGain);
    grit.start(now);
    grit.stop(now + 0.05);

    if (speed > 4.2 && !crouched) {
      const rustle = this.ctx.createBufferSource();
      rustle.buffer = this.noiseBuffer;
      const rbp = this.ctx.createBiquadFilter();
      rbp.type = 'bandpass';
      rbp.frequency.value = 920;
      rbp.Q.value = 1.1;
      const rg = this.ctx.createGain();
      rg.gain.setValueAtTime(0.055, now + 0.01);
      rg.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      rustle.connect(rbp);
      rbp.connect(rg);
      rg.connect(this.sfxGain);
      rustle.start(now + 0.01);
      rustle.stop(now + 0.11);
    }
  }

  playRemoteFootstep(
    x: number,
    y: number,
    z: number,
    crouched: boolean,
    occluded: boolean
  ): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = crouched ? 280 : 380 + Math.random() * 80;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(crouched ? 0.1 : 0.28, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    src.connect(lp);
    lp.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, occluded);
    src.start(now);
    src.stop(now + 0.09);
  }

  /**
   * Multi-layered organic horror vocal tract synthesizer (vocal cords + jitter flutter
   * + sub throat growl + ragged breath rasp + waveshaper distortion + dual formants).
   * Works identically on every browser (including iOS Safari where .ogg decoding fails).
   */
  private playOrganicVocalTract(opts: {
    x: number;
    y: number;
    z: number;
    occluded: boolean;
    pitchStart: number;
    pitchPeak: number;
    pitchEnd: number;
    formant1Hz: number;
    formant2Hz: number;
    raspHz: number;
    durationSec: number;
    attackSec: number;
    gain: number;
    vibratoHz: number;
    vibratoDepthHz: number;
  }): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const dur = Math.max(0.18, opts.durationSec);
    const atk = Math.min(dur * 0.45, Math.max(0.025, opts.attackSec));

    // Vocal cord fundamental + detuned sub-harmonic growl
    const cord = this.ctx.createOscillator();
    cord.type = 'sawtooth';
    cord.frequency.setValueAtTime(opts.pitchStart, now);
    cord.frequency.linearRampToValueAtTime(opts.pitchPeak, now + atk);
    cord.frequency.exponentialRampToValueAtTime(Math.max(32, opts.pitchEnd), now + dur);

    const sub = this.ctx.createOscillator();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(opts.pitchStart * 0.51, now);
    sub.frequency.linearRampToValueAtTime(opts.pitchPeak * 0.52, now + atk);
    sub.frequency.exponentialRampToValueAtTime(Math.max(24, opts.pitchEnd * 0.5), now + dur);

    // Ragged organic vocal-cord flutter LFO
    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = opts.vibratoHz;
    const lfoAmt = this.ctx.createGain();
    lfoAmt.gain.value = opts.vibratoDepthHz;
    lfo.connect(lfoAmt);
    lfoAmt.connect(cord.frequency);

    const driveBus = this.ctx.createGain();
    driveBus.gain.value = 1.0;

    const subG = this.ctx.createGain();
    subG.gain.value = 0.55;
    cord.connect(driveBus);
    sub.connect(subG);
    subG.connect(driveBus);

    // Ragged throat rasp / phlegm hiss layer
    let raspSrc: AudioBufferSourceNode | null = null;
    if (this.noiseBuffer) {
      raspSrc = this.ctx.createBufferSource();
      raspSrc.buffer = this.noiseBuffer;
      raspSrc.loop = true;
      const raspBp = this.ctx.createBiquadFilter();
      raspBp.type = 'bandpass';
      raspBp.frequency.setValueAtTime(opts.raspHz, now);
      raspBp.frequency.exponentialRampToValueAtTime(opts.raspHz * 0.65, now + dur);
      raspBp.Q.value = 2.6;
      const raspG = this.ctx.createGain();
      raspG.gain.value = 0.62;
      raspSrc.connect(raspBp);
      raspBp.connect(raspG);
      raspG.connect(driveBus);
    }

    // Soft-clipping vocal cord distortion into dual vocal tract formants (F1 throat + F2 mouth)
    const shaper = this.ctx.createWaveShaper();
    if (this.vocalCurve) {
      shaper.curve = this.vocalCurve;
    }
    driveBus.connect(shaper);

    const f1 = this.ctx.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.setValueAtTime(opts.formant1Hz, now);
    f1.frequency.linearRampToValueAtTime(opts.formant1Hz * 1.18, now + atk);
    f1.frequency.exponentialRampToValueAtTime(opts.formant1Hz * 0.82, now + dur);
    f1.Q.value = 2.4;

    const f2 = this.ctx.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.setValueAtTime(opts.formant2Hz, now);
    f2.frequency.linearRampToValueAtTime(opts.formant2Hz * 1.24, now + atk);
    f2.frequency.exponentialRampToValueAtTime(opts.formant2Hz * 0.76, now + dur);
    f2.Q.value = 3.1;

    const outEnv = this.ctx.createGain();
    outEnv.gain.setValueAtTime(0.001, now);
    outEnv.gain.linearRampToValueAtTime(opts.gain, now + atk);
    outEnv.gain.setValueAtTime(opts.gain * 0.88, now + Math.max(atk + 0.02, dur * 0.55));
    outEnv.gain.exponentialRampToValueAtTime(0.001, now + dur);

    shaper.connect(f1);
    shaper.connect(f2);
    f1.connect(outEnv);
    f2.connect(outEnv);

    this.connectSpatialOrMaster(outEnv, opts.x, opts.y, opts.z, opts.occluded);

    cord.start(now);
    sub.start(now);
    lfo.start(now);
    raspSrc?.start(now);
    cord.stop(now + dur + 0.04);
    sub.stop(now + dur + 0.04);
    lfo.stop(now + dur + 0.04);
    raspSrc?.stop(now + dur + 0.04);
  }

  playZombieGroan(
    x: number,
    y: number,
    z: number,
    kind = 0,
    occluded = false
  ): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastGroanMs < 520) return;
    this.lastGroanMs = nowMs;

    const prof = getArchetypeVocalProfile(kind);
    const rateSpan = prof.sampleRateMax - prof.sampleRateMin;
    const rate = prof.sampleRateMin + Math.random() * rateSpan;

    // 1. Play clean decoded zombie groan recording purely (no buzzing sawtooth overlay)
    const poolSample = this.pickFromPool('groan', this.zombieGroanPool);
    if (poolSample) {
      this.playDecodedSample(poolSample, prof.groanGain, rate, x, y, z, occluded);
      return;
    }
    if (this.zombieGroanBuffer) {
      const now = this.ctx.currentTime;
      const dur = Math.max(0.5, this.zombieGroanBuffer.duration);
      const sliceLen = Math.min(1.35, dur * 0.42);
      const maxOffset = Math.max(0, dur - sliceLen - 0.1);
      const offset = Math.random() * maxOffset;
      const src = this.ctx.createBufferSource();
      src.buffer = this.zombieGroanBuffer;
      src.playbackRate.value = rate;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.01, now);
      g.gain.linearRampToValueAtTime(prof.groanGain, now + 0.07);
      g.gain.exponentialRampToValueAtTime(0.001, now + sliceLen);
      src.connect(g);
      this.connectSpatialOrMaster(g, x, y, z, occluded);
      src.start(now, offset, sliceLen);
      return;
    }

    // Fallback only before sample pools decode
    const jitter = 0.92 + Math.random() * 0.16;
    this.playOrganicVocalTract({
      x,
      y,
      z,
      occluded,
      pitchStart: prof.groanPitchStart * jitter,
      pitchPeak: prof.groanPitchStart * jitter * 1.12,
      pitchEnd: prof.groanPitchEnd * jitter,
      formant1Hz: prof.formant1Hz,
      formant2Hz: prof.formant2Hz,
      raspHz: prof.raspHz,
      durationSec: prof.groanDurationSec,
      attackSec: 0.12,
      gain: prof.groanGain * 0.55,
      vibratoHz: kind === 1 ? 22 : kind === 2 ? 12 : 16,
      vibratoDepthHz: 10,
    });
  }

  /** Ferocious archetype-specific lunge snarl when attacking the player (pure decoded recordings). */
  playZombieAttack(x: number, y: number, z: number, kind = 0, occluded = false): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastAttackScreamMs < 240) return;
    this.lastAttackScreamMs = nowMs;

    const prof = getArchetypeVocalProfile(kind);
    const rate =
      prof.sampleRateMin + Math.random() * (prof.sampleRateMax - prof.sampleRateMin);

    const sample = this.pickFromPool('attack', this.zombieAttackPool);
    if (sample) {
      this.playDecodedSample(sample, Math.min(1.0, prof.screamGain * 0.95), rate, x, y, z, occluded);
      return;
    }

    const jitter = 0.94 + Math.random() * 0.14;
    this.playOrganicVocalTract({
      x,
      y,
      z,
      occluded,
      pitchStart: prof.screamPitchStart * jitter,
      pitchPeak: prof.screamPitchPeak * jitter,
      pitchEnd: prof.screamPitchEnd * jitter,
      formant1Hz: prof.formant1Hz * 1.12,
      formant2Hz: prof.formant2Hz * 1.16,
      raspHz: prof.raspHz * 1.1,
      durationSec: prof.screamDurationSec,
      attackSec: 0.055,
      gain: prof.screamGain * 0.65,
      vibratoHz: 18,
      vibratoDepthHz: 14,
    });
  }

  /** Directional alert snarl when an infected locks onto the player (pure decoded recording). */
  playZombieSpotScream(x: number, y: number, z: number, kind = 0): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastSpotScreamMs < 3800) return;
    this.lastSpotScreamMs = nowMs;

    const prof = getArchetypeVocalProfile(kind);
    const sample =
      this.pickFromPool('attack', this.zombieAttackPool) ??
      this.pickFromPool('groan', this.zombieGroanPool);
    if (sample) {
      this.playDecodedSample(sample, 0.72, prof.sampleRateMax, x, y, z, false);
    }
  }

  /** Natural death rattle/pain vocalization on kill (pure decoded recording). */
  playZombieDeathScream(
    x: number,
    y: number,
    z: number,
    kind = 0,
    wasHeadshot = false
  ): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastDeathScreamMs < 180) return;
    this.lastDeathScreamMs = nowMs;

    const prof = getArchetypeVocalProfile(kind);
    const pain =
      this.pickFromPool('zpain', this.zombiePainPool) ??
      this.pickFromPool('groan', this.zombieGroanPool);
    if (pain) {
      this.playDecodedSample(
        pain,
        wasHeadshot ? 0.42 : 0.68,
        wasHeadshot ? prof.sampleRateMax * 1.05 : prof.sampleRateMin * 0.9,
        x,
        y,
        z,
        false
      );
    }
  }

  playShotgunPump(): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const delaySec = 0.19;
    if (this.shotgunPumpBuffer) {
      const startAt = this.ctx.currentTime + delaySec;
      const src = this.ctx.createBufferSource();
      src.buffer = this.shotgunPumpBuffer;
      src.playbackRate.value = 0.94 + Math.random() * 0.08;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.68, startAt);
      src.connect(g);
      g.connect(this.sfxGain);
      if (this.reverbSend) g.connect(this.reverbSend);
      src.start(startAt);
      return;
    }
    // Mechanical metallic chk-chk fallback
    if (this.noiseBuffer) {
      const now = this.ctx.currentTime + delaySec;
      for (const [offset, freq] of [
        [0.0, 2200],
        [0.2, 2650],
      ]) {
        const src = this.ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = freq;
        bp.Q.value = 3.2;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.26, now + offset);
        g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.085);
        src.connect(bp);
        bp.connect(g);
        g.connect(this.sfxGain);
        src.start(now + offset);
        src.stop(now + offset + 0.095);
      }
    }
  }

  playPlayerHurt(mag = 1.0): void {
    this.ensureRunning();
    this.playZombieClawHit();
    const grunt = this.pickFromPool('playerHurt', this.playerHurtPool);
    if (grunt) {
      this.playDecodedSample(grunt, Math.min(0.82, 0.48 + mag * 0.22), 0.95 + Math.random() * 0.1);
    } else if (this.ctx && this.sfxGain && this.noiseBuffer) {
      // Visceral procedural winded pain gasp fallback (iOS Safari / pre-load)
      const now = this.ctx.currentTime;
      const gasp = this.ctx.createBufferSource();
      gasp.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(640, now);
      bp.frequency.exponentialRampToValueAtTime(320, now + 0.22);
      bp.Q.value = 2.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.38, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      gasp.connect(bp);
      bp.connect(g);
      g.connect(this.sfxGain);
      gasp.start(now);
      gasp.stop(now + 0.26);
    }
    if (mag >= 0.85) {
      this.earRingTimer = 2.0;
    }
  }

  playFleshImpact(
    zone: 'head' | 'body' | 'legs',
    crippled: boolean,
    x: number,
    y: number,
    z: number
  ): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const fleshSample = this.pickFromPool('flesh', this.fleshHitPool);
    if (fleshSample) {
      this.playDecodedSample(
        fleshSample,
        zone === 'head' ? 0.55 : 0.42,
        0.94 + Math.random() * 0.12,
        x,
        y,
        z,
        false
      );
      if (Math.random() < 0.55) {
        const pain = this.pickFromPool('zpain', this.zombiePainPool);
        if (pain) {
          this.playDecodedSample(pain, 0.44, 0.92 + Math.random() * 0.16, x, y, z, false);
        }
      }
    } else {
      const slap = this.ctx.createBufferSource();
      slap.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = zone === 'head' ? 1450 : 680;
      bp.Q.value = 1.2;
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.38, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      slap.connect(bp);
      bp.connect(sg);
      this.connectSpatialOrMaster(sg, x, y, z, false);
      slap.start(now);
      slap.stop(now + 0.095);
    }

    if (zone === 'head' || crippled) {
      // Skull crunch or leg bone snap transient
      const snap = this.ctx.createOscillator();
      snap.type = 'triangle';
      snap.frequency.setValueAtTime(crippled ? 1950 : 2450, now);
      snap.frequency.exponentialRampToValueAtTime(crippled ? 380 : 520, now + 0.09);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.42, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
      snap.connect(g);
      this.connectSpatialOrMaster(g, x, y, z, false);
      snap.start(now);
      snap.stop(now + 0.11);
    }
  }

  playZombieClawHit(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const slash = this.ctx.createBufferSource();
    slash.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2200, now);
    hp.frequency.exponentialRampToValueAtTime(480, now + 0.16);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.55, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    slash.connect(hp);
    hp.connect(sg);
    sg.connect(this.sfxGain);
    slash.start(now);
    slash.stop(now + 0.19);

    const thump = this.ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(98, now);
    thump.frequency.exponentialRampToValueAtTime(34, now + 0.2);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.58, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    thump.connect(tg);
    tg.connect(this.sfxGain);
    thump.start(now);
    thump.stop(now + 0.24);
  }

  playSyringeInject(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const hiss = this.ctx.createBufferSource();
    hiss.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(3200, now + 0.18);
    bp.frequency.exponentialRampToValueAtTime(1400, now + 0.55);
    bp.Q.value = 1.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.22);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
    hiss.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    hiss.start(now);
    hiss.stop(now + 0.65);
  }

  playBreakerSwitch(): void {
    if (!this.ctx || !this.sfxGain || !this.reverbSend) return;
    const now = this.ctx.currentTime;
    const clunk = this.ctx.createOscillator();
    clunk.type = 'square';
    clunk.frequency.setValueAtTime(210, now);
    clunk.frequency.exponentialRampToValueAtTime(52, now + 0.14);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.42, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    clunk.connect(g);
    g.connect(this.sfxGain);
    g.connect(this.reverbSend);
    clunk.start(now);
    clunk.stop(now + 0.2);

    const hum = this.ctx.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.setValueAtTime(60, now + 0.12);
    hum.frequency.linearRampToValueAtTime(120, now + 0.85);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    const hg = this.ctx.createGain();
    hg.gain.setValueAtTime(0.001, now + 0.12);
    hg.gain.linearRampToValueAtTime(0.24, now + 0.35);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 1.15);
    hum.connect(lp);
    lp.connect(hg);
    hg.connect(this.sfxGain);
    hum.start(now + 0.12);
    hum.stop(now + 1.2);
  }

  playGateUnlock(): void {
    if (!this.ctx || !this.sfxGain || !this.reverbSend || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    for (const [offset, freq] of [
      [0.0, 145],
      [0.22, 112],
      [0.48, 86],
    ]) {
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(freq, now + offset);
      o.frequency.exponentialRampToValueAtTime(freq * 0.7, now + offset + 0.25);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.32, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.28);
      o.connect(g);
      g.connect(this.sfxGain);
      g.connect(this.reverbSend);
      o.start(now + offset);
      o.stop(now + offset + 0.3);
    }
  }

  stopTapeAudio(): void {
    if (this.activeTapeSource) {
      try {
        this.activeTapeSource.stop();
      } catch {
        // Ignore already stopped
      }
      this.activeTapeSource = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  async playTapeAudio(
    logId: string,
    spokenText: string,
    enableSynthVoice = true
  ): Promise<void> {
    this.stopTapeAudio();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    // Mechanical cassette latch click
    const click = this.ctx.createOscillator();
    click.type = 'triangle';
    click.frequency.setValueAtTime(1400, now);
    click.frequency.exponentialRampToValueAtTime(340, now + 0.04);
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.28, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    click.connect(cg);
    cg.connect(this.sfxGain);
    click.start(now);
    click.stop(now + 0.05);

    // Analog tape static bed + optional speech synthesis (no speculative voiceover 404 fetch)
    void logId;

    if (this.noiseBuffer) {
      const bed = this.ctx.createBufferSource();
      bed.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1400;
      bp.Q.value = 1.8;
      const bg = this.ctx.createGain();
      bg.gain.setValueAtTime(0.04, this.ctx.currentTime);
      bg.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + 2.4);
      bed.connect(bp);
      bp.connect(bg);
      bg.connect(this.sfxGain);
      bed.start();
      bed.stop(this.ctx.currentTime + 2.5);
    }

    if (
      enableSynthVoice &&
      typeof window !== 'undefined' &&
      'speechSynthesis' in window
    ) {
      const utt = new SpeechSynthesisUtterance(spokenText);
      utt.rate = 0.9;
      utt.pitch = 0.82;
      utt.volume = Math.min(1, this.masterVol * this.sfxVol * 0.72);
      window.speechSynthesis.speak(utt);
    }
  }

  /** Visceral quiet surgical stealth takedown impact (blade/neck-snap + muffled low thud). */
  playStealthTakedown(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    // 1. Heavy muted close-range sub thud
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118, now);
    sub.frequency.exponentialRampToValueAtTime(34, now + 0.22);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.55, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    sub.connect(sg);
    sg.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 0.25);

    // 2. Crisp bone/cartilage crunch burst
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2150, now);
      bp.frequency.exponentialRampToValueAtTime(640, now + 0.14);
      bp.Q.value = 2.6;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.46, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxGain);
      n.start(now);
      n.stop(now + 0.18);
    }
  }

  /** Spatial Howler bio-shriek windup telegraph or full wing-alerting sonic scream. */
  playHowlerShriek(x: number, y: number, z: number, isWindup: boolean): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const dur = isWindup ? 1.1 : 1.65;

    // 1. Organic vocal-tract throat shriek foundation
    this.playOrganicVocalTract({
      x,
      y,
      z,
      occluded: false,
      pitchStart: isWindup ? 310 : 940,
      pitchPeak: isWindup ? 980 : 1480,
      pitchEnd: isWindup ? 1020 : 540,
      formant1Hz: isWindup ? 860 : 1120,
      formant2Hz: isWindup ? 2250 : 2850,
      raspHz: 3900,
      durationSec: dur,
      attackSec: isWindup ? 0.65 : 0.06,
      gain: isWindup ? 0.44 : 0.92,
      vibratoHz: isWindup ? 24 : 38,
      vibratoDepthHz: isWindup ? 34 : 72,
    });

    // 2. Dissonant piercing dual-overtone resonant bio-shriek ring
    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';

    if (isWindup) {
      osc1.frequency.setValueAtTime(340, now);
      osc1.frequency.exponentialRampToValueAtTime(1080, now + dur);
      osc2.frequency.setValueAtTime(368, now);
      osc2.frequency.exponentialRampToValueAtTime(1165, now + dur);
    } else {
      osc1.frequency.setValueAtTime(1420, now);
      osc1.frequency.exponentialRampToValueAtTime(640, now + dur);
      osc2.frequency.setValueAtTime(1510, now);
      osc2.frequency.exponentialRampToValueAtTime(590, now + dur);
    }

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isWindup ? 1100 : 1650, now);
    bp.Q.value = isWindup ? 3.0 : 1.9;

    const g = this.ctx.createGain();
    const peak = isWindup ? 0.24 : 0.55;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(peak, now + (isWindup ? 0.65 : 0.06));
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc1.connect(bp);
    osc2.connect(bp);
    bp.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, false);
    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + dur + 0.04);
    osc2.stop(now + dur + 0.04);
  }

  /** Choked wet cutoff gurgle when a Howler is headshotted mid-shriek windup. */
  playHowlerInterrupt(x: number, y: number, z: number): void {
    this.ensureRunning();
    this.playOrganicVocalTract({
      x,
      y,
      z,
      occluded: false,
      pitchStart: 780,
      pitchPeak: 520,
      pitchEnd: 140,
      formant1Hz: 620,
      formant2Hz: 1420,
      raspHz: 2400,
      durationSec: 0.34,
      attackSec: 0.025,
      gain: 0.72,
      vibratoHz: 42,
      vibratoDepthHz: 55,
    });
  }

  /** Spatial Brute bull-rush roar telegraph or heavy concrete wall-slam impact. */
  playBruteChargeRoar(x: number, y: number, z: number, isWallSlam: boolean): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    if (isWallSlam) {
      const thud = this.ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(104, now);
      thud.frequency.exponentialRampToValueAtTime(24, now + 0.4);
      const tg = this.ctx.createGain();
      tg.gain.setValueAtTime(0.95, now);
      tg.gain.exponentialRampToValueAtTime(0.001, now + 0.46);
      thud.connect(tg);
      this.connectSpatialOrMaster(tg, x, y, z, false);
      thud.start(now);
      thud.stop(now + 0.48);

      if (this.noiseBuffer) {
        const rubble = this.ctx.createBufferSource();
        rubble.buffer = this.noiseBuffer;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(760, now);
        const rg = this.ctx.createGain();
        rg.gain.setValueAtTime(0.65, now);
        rg.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
        rubble.connect(lp);
        lp.connect(rg);
        this.connectSpatialOrMaster(rg, x, y, z, false);
        rubble.start(now);
        rubble.stop(now + 0.5);
      }
      return;
    }

    // Monstrous cavern Warden Brute bellow (layered organic roar + sub chest slam)
    this.playOrganicVocalTract({
      x,
      y,
      z,
      occluded: false,
      pitchStart: 122,
      pitchPeak: 175,
      pitchEnd: 52,
      formant1Hz: 270,
      formant2Hz: 740,
      raspHz: 1450,
      durationSec: 1.05,
      attackSec: 0.11,
      gain: 0.96,
      vibratoHz: 15,
      vibratoDepthHz: 18,
    });
  }

  /** Heavy industrial power blackout transformer wind-down + breaker relay clunk. */
  playPowerBlackout(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    // 1. Heavy transformer pitch drop (140Hz -> 24Hz)
    const hum = this.ctx.createOscillator();
    hum.type = 'sawtooth';
    hum.frequency.setValueAtTime(140, now);
    hum.frequency.exponentialRampToValueAtTime(24, now + 0.88);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(340, now);
    lp.frequency.exponentialRampToValueAtTime(90, now + 0.88);
    const hg = this.ctx.createGain();
    hg.gain.setValueAtTime(0.32, now);
    hg.gain.exponentialRampToValueAtTime(0.001, now + 0.92);
    hum.connect(lp);
    lp.connect(hg);
    hg.connect(this.sfxGain);
    if (this.reverbSend) hg.connect(this.reverbSend);
    hum.start(now);
    hum.stop(now + 0.95);

    // 2. Sharp metallic breaker relay slam + electrical arc snap
    if (this.noiseBuffer) {
      const snap = this.ctx.createBufferSource();
      snap.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650, now);
      bp.Q.value = 2.4;
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.42, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      snap.connect(bp);
      bp.connect(sg);
      sg.connect(this.sfxGain);
      snap.start(now);
      snap.stop(now + 0.18);
    }
  }

  /** Spatialized off-axis psychological micro-scare (distant door slam, metal pipe drag, or whisper). */
  playPhantomScare(kind: 'door_slam' | 'metal_scrape' | 'whisper', x: number, y: number, z: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    if (kind === 'door_slam') {
      const thud = this.ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(115, now);
      thud.frequency.exponentialRampToValueAtTime(29, now + 0.34);
      const tg = this.ctx.createGain();
      tg.gain.setValueAtTime(0.62, now);
      tg.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      thud.connect(tg);
      this.connectSpatialOrMaster(tg, x, y, z, true);
      thud.start(now);
      thud.stop(now + 0.4);

      if (this.noiseBuffer) {
        const clang = this.ctx.createBufferSource();
        clang.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(780, now);
        bp.Q.value = 4.2;
        const cg = this.ctx.createGain();
        cg.gain.setValueAtTime(0.45, now);
        cg.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        clang.connect(bp);
        bp.connect(cg);
        this.connectSpatialOrMaster(cg, x, y, z, true);
        clang.start(now);
        clang.stop(now + 0.3);
      }
      return;
    }

    if (kind === 'metal_scrape') {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.linearRampToValueAtTime(890, now + 0.55);
      osc.frequency.exponentialRampToValueAtTime(340, now + 1.05);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1250, now);
      bp.Q.value = 7.5;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.18, now + 0.14);
      g.gain.exponentialRampToValueAtTime(0.001, now + 1.1);
      osc.connect(bp);
      bp.connect(g);
      this.connectSpatialOrMaster(g, x, y, z, false);
      osc.start(now);
      osc.stop(now + 1.12);
      return;
    }

    // Eerie close-flank breathy whisper
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1750, now);
      bp.frequency.linearRampToValueAtTime(1180, now + 0.72);
      bp.Q.value = 5.0;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.24, now + 0.22);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.85);
      src.connect(bp);
      bp.connect(g);
      this.connectSpatialOrMaster(g, x, y, z, false);
      src.start(now);
      src.stop(now + 0.9);
    }
  }

  /** Distant St. Jude containment lockdown klaxon horn (two-pulse low industrial brass alarm). */
  playExtractionKlaxon(): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    for (let pulse = 0; pulse < 2; pulse++) {
      const t0 = now + pulse * 0.78;
      const dur = 0.56;
      const o1 = this.ctx.createOscillator();
      const o2 = this.ctx.createOscillator();
      o1.type = 'sawtooth';
      o2.type = 'sawtooth';
      o1.frequency.setValueAtTime(176, t0);
      o1.frequency.exponentialRampToValueAtTime(132, t0 + dur);
      o2.frequency.setValueAtTime(181.5, t0);
      o2.frequency.exponentialRampToValueAtTime(136, t0 + dur);

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(420, t0);
      bp.Q.value = 2.6;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.22, t0 + 0.07);
      g.gain.setValueAtTime(0.20, t0 + dur * 0.72);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

      o1.connect(bp);
      o2.connect(bp);
      bp.connect(g);
      g.connect(this.sfxGain);
      if (this.reverbSend) g.connect(this.reverbSend);

      o1.start(t0);
      o2.start(t0);
      o1.stop(t0 + dur + 0.04);
      o2.stop(t0 + dur + 0.04);
    }
  }

  /** Crisp brass/steel mechanical clink when collecting Salvage Parts. */
  playSalvagePickup(): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const freqs = [1480, 2140];
    for (let i = 0; i < freqs.length; i++) {
      const t0 = now + i * 0.045;
      const o = this.ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(freqs[i], t0);
      o.frequency.exponentialRampToValueAtTime(freqs[i] * 0.78, t0 + 0.11);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.16, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.12);
      o.connect(g);
      g.connect(this.sfxGain);
      o.start(t0);
      o.stop(t0 + 0.14);
    }
  }

  /** Tactile mechanical ratchet/latch sound for Field Crafting and Weapon Upgrades. */
  playCraftComplete(isUpgrade: boolean): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    // 1. Crisp metallic latch click
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(isUpgrade ? 2400 : 1850, now);
      bp.Q.value = 3.2;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.28, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxGain);
      n.start(now);
      n.stop(now + 0.11);
    }

    // 2. Warm mechanical confirmation tone (deeper dual-harmonic for weapon upgrades)
    const o = this.ctx.createOscillator();
    o.type = isUpgrade ? 'sawtooth' : 'triangle';
    o.frequency.setValueAtTime(isUpgrade ? 185 : 320, now + 0.04);
    o.frequency.exponentialRampToValueAtTime(isUpgrade ? 278 : 440, now + (isUpgrade ? 0.28 : 0.16));
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(isUpgrade ? 780 : 1100, now + 0.04);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now + 0.04);
    g.gain.linearRampToValueAtTime(isUpgrade ? 0.24 : 0.16, now + 0.07);
    g.gain.exponentialRampToValueAtTime(0.001, now + (isUpgrade ? 0.34 : 0.2));
    o.connect(lp);
    lp.connect(g);
    g.connect(this.sfxGain);
    o.start(now + 0.04);
    o.stop(now + (isUpgrade ? 0.36 : 0.22));
  }

  /** Tectonic multi-layered subterranean roar when Subject Zero enters Phase II Overdrive. */
  playBossPhaseRoar(x: number, y: number, z: number): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    this.playOrganicVocalTract({
      x,
      y,
      z,
      occluded: false,
      pitchStart: 78,
      pitchPeak: 138,
      pitchEnd: 34,
      formant1Hz: 210,
      formant2Hz: 590,
      raspHz: 1180,
      durationSec: 1.75,
      attackSec: 0.14,
      gain: 1.15,
      vibratoHz: 13,
      vibratoDepthHz: 16,
    });

    // Sub-bass dread shock drop
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(64, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 1.35);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.001, now);
    sg.gain.linearRampToValueAtTime(0.62, now + 0.08);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 1.45);
    sub.connect(sg);
    sg.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 1.5);
  }

  /** Seismic concrete cleaver ground-slam shockwave for Subject Zero Phase II. */
  playBossSlam(x: number, y: number, z: number): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    const thump = this.ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(112, now);
    thump.frequency.exponentialRampToValueAtTime(22, now + 0.52);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.95, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
    thump.connect(tg);
    this.connectSpatialOrMaster(tg, x, y, z, false);
    thump.start(now);
    thump.stop(now + 0.62);

    if (this.noiseBuffer) {
      const debris = this.ctx.createBufferSource();
      debris.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1100, now);
      lp.frequency.exponentialRampToValueAtTime(240, now + 0.55);
      const dg = this.ctx.createGain();
      dg.gain.setValueAtTime(0.72, now);
      dg.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
      debris.connect(lp);
      lp.connect(dg);
      this.connectSpatialOrMaster(dg, x, y, z, false);
      debris.start(now);
      debris.stop(now + 0.62);
    }
  }

  /** High-voltage transformer arc discharge crack + 120Hz buzzing electrical surge. */
  playArcTrapZap(x: number, y: number, z: number): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    // 1. Sharp high-voltage lightning snap + ozone crackle
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(3400, now);
      bp.frequency.exponentialRampToValueAtTime(920, now + 0.55);
      bp.Q.value = 1.6;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.92, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.58);
      n.connect(bp);
      bp.connect(ng);
      this.connectSpatialOrMaster(ng, x, y, z, false);
      n.start(now);
      n.stop(now + 0.62);
    }

    // 2. Buzzing 120Hz / 240Hz industrial transformer arc hum
    for (const [freq, vol] of [
      [120, 0.42],
      [246, 0.28],
    ]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * 0.84, now + 0.65);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = freq * 3.5;
      bp.Q.value = 2.0;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
      osc.connect(bp);
      bp.connect(g);
      this.connectSpatialOrMaster(g, x, y, z, false);
      osc.start(now);
      osc.stop(now + 0.72);
    }
  }

  /** Shattering ward observation glass or fluorescent tube burst. */
  playGlassShatter(x: number, y: number, z: number): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2600;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.76, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      n.connect(hp);
      hp.connect(g);
      this.connectSpatialOrMaster(g, x, y, z, false);
      n.start(now);
      n.stop(now + 0.45);
    }
    const freqs = [3180, 4420, 5690, 6840];
    for (let i = 0; i < freqs.length; i++) {
      const t0 = now + i * 0.025 + Math.random() * 0.02;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freqs[i] * (0.94 + Math.random() * 0.12), t0);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.16, t0);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.14);
      osc.connect(g);
      this.connectSpatialOrMaster(g, x, y, z, false);
      osc.start(t0);
      osc.stop(t0 + 0.16);
    }
  }

  /** Heavy hydraulic steel security shutter slam or grind open. */
  playShutterSlam(x: number, y: number, z: number, opening = false): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const grind = this.ctx.createOscillator();
    grind.type = 'sawtooth';
    grind.frequency.setValueAtTime(opening ? 68 : 112, now);
    grind.frequency.exponentialRampToValueAtTime(opening ? 124 : 38, now + 0.46);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    const gg = this.ctx.createGain();
    gg.gain.setValueAtTime(0.55, now);
    gg.gain.exponentialRampToValueAtTime(0.001, now + 0.5);
    grind.connect(lp);
    lp.connect(gg);
    this.connectSpatialOrMaster(gg, x, y, z, false);
    grind.start(now);
    grind.stop(now + 0.52);

    if (!opening) {
      const slam = this.ctx.createOscillator();
      slam.type = 'sine';
      slam.frequency.setValueAtTime(92, now + 0.24);
      slam.frequency.exponentialRampToValueAtTime(24, now + 0.56);
      const sg = this.ctx.createGain();
      sg.gain.setValueAtTime(0.001, now);
      sg.gain.setValueAtTime(0.9, now + 0.24);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.62);
      slam.connect(sg);
      this.connectSpatialOrMaster(sg, x, y, z, false);
      slam.start(now + 0.23);
      slam.stop(now + 0.64);
    }
  }

  /** Safe keypad button tone (or low error buzz). */
  playSafeBeep(ok = true): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = ok ? 'sine' : 'sawtooth';
    osc.frequency.setValueAtTime(ok ? 960 : 185, now);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (ok ? 0.08 : 0.26));
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + (ok ? 0.09 : 0.28));
  }

  /** Mechanical deadbolt clunk + vault latch opening chime. */
  playSafeUnlock(): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    for (const [dt, f] of [
      [0, 620],
      [0.09, 880],
      [0.18, 1240],
    ]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + dt);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.22, now + dt);
      g.gain.exponentialRampToValueAtTime(0.001, now + dt + 0.16);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now + dt);
      osc.stop(now + dt + 0.18);
    }
  }

  /** Whooshing magnesium / oil-slick fire ignition roar. */
  playFireIgnite(x: number, y: number, z: number): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(680, now);
      bp.frequency.exponentialRampToValueAtTime(240, now + 0.85);
      bp.Q.value = 0.9;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.04, now);
      g.gain.linearRampToValueAtTime(0.88, now + 0.09);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.95);
      n.connect(bp);
      bp.connect(g);
      this.connectSpatialOrMaster(g, x, y, z, false);
      n.start(now);
      n.stop(now + 1.0);
    }
  }

  /** Breaker A power-surge thunderclap + plunging transformer whine-down. */
  playThunderBlackout(): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const sub = this.ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(140, now);
    sub.frequency.exponentialRampToValueAtTime(26, now + 1.45);
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.85, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 1.55);
    sub.connect(sg);
    sg.connect(this.sfxGain);
    sub.start(now);
    sub.stop(now + 1.6);

    if (this.noiseBuffer) {
      const crack = this.ctx.createBufferSource();
      crack.buffer = this.noiseBuffer;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1600, now);
      lp.frequency.exponentialRampToValueAtTime(140, now + 1.6);
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.74, now);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 1.7);
      crack.connect(lp);
      lp.connect(cg);
      cg.connect(this.sfxGain);
      crack.start(now);
      crack.stop(now + 1.75);
    }
  }

  /** Eerie short static whisper burst when a corridor phantom vanishes under the flashlight. */
  playPhantomWhisper(x: number, y: number, z: number): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1900, now);
      bp.frequency.exponentialRampToValueAtTime(640, now + 0.55);
      bp.Q.value = 4.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.32, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
      n.connect(bp);
      bp.connect(g);
      this.connectSpatialOrMaster(g, x, y, z, false);
      n.start(now);
      n.stop(now + 0.64);
    }
  }

  /** Heavy bone-crunch + low sub thud for close-quarters stagger finishers. */
  playFinisherCrunch(): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const thud = this.ctx.createOscillator();
    thud.type = 'sine';
    thud.frequency.setValueAtTime(135, now);
    thud.frequency.exponentialRampToValueAtTime(28, now + 0.24);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.92, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    thud.connect(tg);
    tg.connect(this.sfxGain);
    thud.start(now);
    thud.stop(now + 0.3);

    if (this.noiseBuffer) {
      const n = this.ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1250, now);
      bp.Q.value = 1.1;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.68, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      n.connect(bp);
      bp.connect(g);
      g.connect(this.sfxGain);
      n.start(now);
      n.stop(now + 0.18);
    }
  }

  /** Crisp dual-tone radio supply crate drop beacon ping. */
  playSupplyDropBeacon(): void {
    this.ensureRunning();
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    for (const [dt, f] of [
      [0, 740],
      [0.14, 1110],
    ]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + dt);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.24, now + dt);
      g.gain.exponentialRampToValueAtTime(0.001, now + dt + 0.22);
      osc.connect(g);
      g.connect(this.sfxGain);
      osc.start(now + dt);
      osc.stop(now + dt + 0.24);
    }
  }
}
