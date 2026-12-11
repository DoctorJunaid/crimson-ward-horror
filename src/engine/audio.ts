import * as THREE from 'three';
import type { SurfaceKind } from '../game/ballisticsFx.ts';

export class WarehouseAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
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
  private reloadRifleBuffer: AudioBuffer | null = null;
  private reloadSmgBuffer: AudioBuffer | null = null;
  private shotgunPumpBuffer: AudioBuffer | null = null;
  private readonly lastPoolIdx = new Map<string, number>();
  private earRingTimer = 0;
  private horrorAudioLoading = false;
  private lastGroanMs = 0;
  private activeTapeSource: AudioBufferSourceNode | null = null;
  private prewarmed = false;
  private ambienceStarted = false;
  private heartbeatTimer = 0;
  private tensionGain: GainNode | null = null;
  private tensionLevel = 0;
  private lastStingMs = 0;

  setVolumes(master: number, sfx: number, ambience: number): void {
    this.masterVol = THREE.MathUtils.clamp(master, 0, 1);
    this.sfxVol = THREE.MathUtils.clamp(sfx, 0, 1);
    this.ambienceVol = THREE.MathUtils.clamp(ambience, 0, 1);
    if (this.masterGain) this.masterGain.gain.value = this.masterVol;
    if (this.sfxGain) this.sfxGain.gain.value = this.sfxVol;
    if (this.ambienceGain) this.ambienceGain.gain.value = this.ambienceVol;
  }

  updateListener(camera: THREE.Camera): void {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const l = this.ctx.listener;
    this.fwdTmp.set(0, 0, -1).applyQuaternion(camera.quaternion);
    this.upTmp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const now = this.ctx.currentTime;

    if (l.positionX) {
      l.positionX.setValueAtTime(camera.position.x, now);
      l.positionY.setValueAtTime(camera.position.y, now);
      l.positionZ.setValueAtTime(camera.position.z, now);
      l.forwardX.setValueAtTime(this.fwdTmp.x, now);
      l.forwardY.setValueAtTime(this.fwdTmp.y, now);
      l.forwardZ.setValueAtTime(this.fwdTmp.z, now);
      l.upX.setValueAtTime(this.upTmp.x, now);
      l.upY.setValueAtTime(this.upTmp.y, now);
      l.upZ.setValueAtTime(this.upTmp.z, now);
    } else if ('setPosition' in l) {
      l.setPosition(camera.position.x, camera.position.y, camera.position.z);
      l.setOrientation(
        this.fwdTmp.x,
        this.fwdTmp.y,
        this.fwdTmp.z,
        this.upTmp.x,
        this.upTmp.y,
        this.upTmp.z
      );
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
    if (typeof x === 'number' && typeof z === 'number') {
      const panner = this.ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.distanceModel = 'inverse';
      panner.refDistance = 2.5;
      panner.maxDistance = 58.0;
      panner.rolloffFactor = 1.35;
      panner.positionX.value = x;
      panner.positionY.value = y ?? 1.4;
      panner.positionZ.value = z;

      if (occluded) {
        const occ = this.ctx.createBiquadFilter();
        occ.type = 'lowpass';
        occ.frequency.value = 620;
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

  async unlockAndPrewarm(): Promise<void> {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.masterVol;
      this.masterGain.connect(this.ctx.destination);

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
      this.reverbSend.gain.value = 0.58;
      this.reverbSend.connect(this.reverbNode);
      this.reverbNode.connect(this.sfxGain);

      this.noiseBuffer = this.buildNoiseBuffer(this.ctx, 1.0);
      this.gunshotCrackBuffer = this.buildGunshotBuffer(this.ctx);
      this.explosionBuffer = this.buildExplosionBuffer(this.ctx);
      this.casingBuffer = this.buildCasingBuffer(this.ctx);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }

    if (!this.prewarmed && this.ctx && this.reverbSend) {
      const dummy = this.ctx.createBufferSource();
      dummy.buffer = this.ctx.createBuffer(1, 16, this.ctx.sampleRate);
      dummy.connect(this.reverbSend);
      dummy.start();
      this.prewarmed = true;
    }

    if (!this.horrorAudioLoading && this.ctx) {
      this.horrorAudioLoading = true;
      void this.loadHorrorAudioBuffers(this.ctx);
    }

    this.startAmbience();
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
    const [
      groan,
      gun,
      reloadRifle,
      reloadSmg,
      shotgunPump,
      stoneSteps,
      sandSteps,
      groans,
      attacks,
      pains,
      fleshHits,
      playerHurts,
    ] = await Promise.all([
      tryDecode('/assets/audio/zombie_groan.mp3'),
      tryDecode('/assets/audio/gunshot_single.mp3'),
      tryDecode('/assets/audio/sfx/reload_rifle.ogg'),
      tryDecode('/assets/audio/sfx/reload_smg.ogg'),
      tryDecode('/assets/audio/sfx/shotgun_pump.ogg'),
      Promise.all([
        tryDecode('/assets/audio/sfx/Fantozzi-StoneL1.ogg'),
        tryDecode('/assets/audio/sfx/Fantozzi-StoneR1.ogg'),
        tryDecode('/assets/audio/sfx/Fantozzi-StoneL2.ogg'),
        tryDecode('/assets/audio/sfx/Fantozzi-StoneR2.ogg'),
        tryDecode('/assets/audio/sfx/Fantozzi-StoneL3.ogg'),
        tryDecode('/assets/audio/sfx/Fantozzi-StoneR3.ogg'),
      ]),
      Promise.all([
        tryDecode('/assets/audio/sfx/Fantozzi-SandL1.ogg'),
        tryDecode('/assets/audio/sfx/Fantozzi-SandR1.ogg'),
        tryDecode('/assets/audio/sfx/Fantozzi-SandL2.ogg'),
        tryDecode('/assets/audio/sfx/Fantozzi-SandR2.ogg'),
        tryDecode('/assets/audio/sfx/Fantozzi-SandL3.ogg'),
        tryDecode('/assets/audio/sfx/Fantozzi-SandR3.ogg'),
      ]),
      Promise.all([
        tryDecode('/assets/audio/sfx/zombie_groan_1.ogg'),
        tryDecode('/assets/audio/sfx/zombie_groan_2.ogg'),
        tryDecode('/assets/audio/sfx/zombie_groan_3.ogg'),
        tryDecode('/assets/audio/sfx/zombie_groan_4.ogg'),
        tryDecode('/assets/audio/sfx/zombie_groan_5.ogg'),
        tryDecode('/assets/audio/sfx/zombie_groan_6.ogg'),
      ]),
      Promise.all([
        tryDecode('/assets/audio/sfx/zombie_attack_10.ogg'),
        tryDecode('/assets/audio/sfx/zombie_attack_12.ogg'),
        tryDecode('/assets/audio/sfx/zombie_attack_15.ogg'),
      ]),
      Promise.all([
        tryDecode('/assets/audio/sfx/zombie_pain_1.ogg'),
        tryDecode('/assets/audio/sfx/zombie_pain_2.ogg'),
      ]),
      Promise.all([
        tryDecode('/assets/audio/sfx/flesh_hit_1.ogg'),
        tryDecode('/assets/audio/sfx/flesh_hit_2.ogg'),
        tryDecode('/assets/audio/sfx/flesh_hit_3.ogg'),
        tryDecode('/assets/audio/sfx/flesh_hit_4.ogg'),
      ]),
      Promise.all([
        tryDecode('/assets/audio/sfx/player_hurt_1.ogg'),
        tryDecode('/assets/audio/sfx/player_hurt_2.ogg'),
        tryDecode('/assets/audio/sfx/player_hurt_3.ogg'),
        tryDecode('/assets/audio/sfx/player_hurt_4.ogg'),
      ]),
    ]);
    if (groan) this.zombieGroanBuffer = groan;
    if (gun) this.gunshotSampleBuffer = gun;
    if (reloadRifle) this.reloadRifleBuffer = reloadRifle;
    if (reloadSmg) this.reloadSmgBuffer = reloadSmg;
    if (shotgunPump) this.shotgunPumpBuffer = shotgunPump;
    this.stoneStepPool = stoneSteps.filter((b): b is AudioBuffer => b !== null);
    this.sandStepPool = sandSteps.filter((b): b is AudioBuffer => b !== null);
    this.zombieGroanPool = groans.filter((b): b is AudioBuffer => b !== null);
    this.zombieAttackPool = attacks.filter((b): b is AudioBuffer => b !== null);
    this.zombiePainPool = pains.filter((b): b is AudioBuffer => b !== null);
    this.fleshHitPool = fleshHits.filter((b): b is AudioBuffer => b !== null);
    this.playerHurtPool = playerHurts.filter((b): b is AudioBuffer => b !== null);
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
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gainVal;
    src.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, occluded);
    src.start(this.ctx.currentTime);
  }

  updateSuppressionFilter(suppression: number, shockwave: number, dt: number): void {
    if (!this.ctx || !this.suppressionFilter) return;
    if (this.earRingTimer > 0) this.earRingTimer = Math.max(0, this.earRingTimer - dt);
    const ringFactor = this.earRingTimer > 0 ? Math.min(1, this.earRingTimer / 2.0) : 0;
    const stress = THREE.MathUtils.clamp(suppression * 0.85 + shockwave * 0.9 + ringFactor * 0.75, 0, 1);
    const targetCutoff = THREE.MathUtils.lerp(18000, 950, stress * stress);
    const rate = targetCutoff < this.currentCutoff ? 14.0 : 3.2;
    this.currentCutoff += (targetCutoff - this.currentCutoff) * (1 - Math.exp(-rate * dt));
    this.suppressionFilter.frequency.setTargetAtTime(
      this.currentCutoff,
      this.ctx.currentTime,
      0.03
    );
  }

  private startAmbience(): void {
    if (this.ambienceStarted || !this.ctx || !this.masterGain || !this.reverbSend || !this.noiseBuffer) {
      return;
    }
    this.ambienceStarted = true;

    // 1. Steady cold night rain hiss over St. Jude's grounds
    const rainSrc = this.ctx.createBufferSource();
    rainSrc.buffer = this.noiseBuffer;
    rainSrc.loop = true;

    const rainHp = this.ctx.createBiquadFilter();
    rainHp.type = 'highpass';
    rainHp.frequency.value = 920;
    const rainLp = this.ctx.createBiquadFilter();
    rainLp.type = 'lowpass';
    rainLp.frequency.value = 4100;

    const rainGain = this.ctx.createGain();
    rainGain.gain.value = 0.036;
    rainSrc.connect(rainHp);
    rainHp.connect(rainLp);
    rainLp.connect(rainGain);
    rainGain.connect(this.ambienceGain ?? this.masterGain);
    rainSrc.start();

    // 2. Unsettling beating sub-bass tension drone (38 Hz + 41 Hz)
    for (const [freq, amp] of [
      [38, 0.022],
      [41, 0.018],
    ]) {
      const drone = this.ctx.createOscillator();
      drone.type = 'sine';
      drone.frequency.value = freq;
      const dg = this.ctx.createGain();
      dg.gain.value = amp;
      drone.connect(dg);
      dg.connect(this.ambienceGain ?? this.masterGain);
      drone.start();
    }

    // 2b. Dynamic Evil Within bowed-metal dissonant pursuit tension bed (silenced until hunted)
    this.tensionGain = this.ctx.createGain();
    this.tensionGain.gain.value = 0.0001;
    const tensionBp = this.ctx.createBiquadFilter();
    tensionBp.type = 'bandpass';
    tensionBp.frequency.value = 285;
    tensionBp.Q.value = 3.4;
    this.tensionGain.connect(tensionBp);
    tensionBp.connect(this.ambienceGain ?? this.masterGain);
    for (const freq of [110, 116.54, 233.08]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = freq;
      const og = this.ctx.createGain();
      og.gain.value = freq > 200 ? 0.14 : 0.24;
      osc.connect(og);
      og.connect(this.tensionGain);
      osc.start();
    }

    // 3. Occasional distant rolling thunder & echoing asylum water drips
    const scheduleStorm = () => {
      window.setTimeout(() => {
        if (this.ctx && this.ctx.state === 'running' && this.ambienceGain && this.reverbSend) {
          const now = this.ctx.currentTime;
          if (Math.random() < 0.35 && this.explosionBuffer) {
            const th = this.ctx.createBufferSource();
            th.buffer = this.explosionBuffer;
            th.playbackRate.value = 0.36 + Math.random() * 0.1;
            const tlp = this.ctx.createBiquadFilter();
            tlp.type = 'lowpass';
            tlp.frequency.value = 260;
            const tg = this.ctx.createGain();
            tg.gain.setValueAtTime(0.001, now);
            tg.gain.linearRampToValueAtTime(0.28, now + 0.35);
            tg.gain.exponentialRampToValueAtTime(0.001, now + 2.8);
            th.connect(tlp);
            tlp.connect(tg);
            tg.connect(this.ambienceGain);
            th.start(now);
            th.stop(now + 3.0);
          } else {
            const osc = this.ctx.createOscillator();
            osc.type = 'sine';
            const f0 = 1180 + Math.random() * 520;
            osc.frequency.setValueAtTime(f0, now);
            osc.frequency.exponentialRampToValueAtTime(f0 * 1.45, now + 0.06);
            const g = this.ctx.createGain();
            g.gain.setValueAtTime(0.028, now);
            g.gain.exponentialRampToValueAtTime(0.0005, now + 0.075);
            osc.connect(g);
            g.connect(this.reverbSend);
            osc.start(now);
            osc.stop(now + 0.085);
          }
        }
        scheduleStorm();
      }, 6500 + Math.random() * 11000);
    };
    scheduleStorm();
  }

  updateHorrorTension(nearestThreatDist: number, exhausted: boolean, dt: number): void {
    if (!this.ctx || !this.tensionGain) return;
    const proximity = nearestThreatDist < 16 ? Math.max(0, 1 - nearestThreatDist / 16) : 0;
    const target = Math.min(1, proximity * 0.85 + (exhausted ? 0.25 : 0));
    const rate = target > this.tensionLevel ? 2.4 : 0.85;
    this.tensionLevel += (target - this.tensionLevel) * (1 - Math.exp(-rate * dt));
    const gainVal = 0.0001 + this.tensionLevel * this.tensionLevel * 0.055;
    this.tensionGain.gain.setTargetAtTime(gainVal, this.ctx.currentTime, 0.08);
  }

  playExhaustedBreath(): void {
    if (!this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    for (const [offset, freq, dur, vol] of [
      [0.0, 920, 0.26, 0.22],
      [0.34, 780, 0.32, 0.18],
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
    if (!this.ctx || !this.sfxGain || !this.reverbSend) return;
    const nowMs = performance.now();
    if (nowMs - this.lastStingMs < 9500) return;
    this.lastStingMs = nowMs;

    const now = this.ctx.currentTime;
    // Chilling bowed dissonant string cluster + low dread drop
    for (const [freq, endFreq, vol] of [
      [587.3, 622.2, 0.09],
      [622.2, 659.2, 0.08],
      [78, 42, 0.28],
    ]) {
      const osc = this.ctx.createOscillator();
      osc.type = freq > 200 ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.72);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = freq > 200 ? 1850 : 220;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(vol, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.85);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.sfxGain);
      g.connect(this.reverbSend);
      osc.start(now);
      osc.stop(now + 0.9);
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
    if (!this.ctx || !this.sfxGain || !this.reverbSend || !this.gunshotCrackBuffer) return;
    const now = this.ctx.currentTime;

    if (weaponKind === 1) {
      // ── MAKAROV 9x18 SIDEARM: crisp, compact, dry tactical 9mm snap + slide zing ──
      const snap = this.ctx.createBufferSource();
      snap.buffer = this.gunshotCrackBuffer;
      snap.playbackRate.value = 1.48 + Math.random() * 0.08;

      const hp = this.ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 260;

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(5200, now);
      lp.frequency.exponentialRampToValueAtTime(1150, now + 0.11);

      const dry = this.ctx.createGain();
      dry.gain.setValueAtTime(0.76, now);
      dry.gain.exponentialRampToValueAtTime(0.001, now + 0.14);

      const revSend = this.ctx.createGain();
      revSend.gain.value = 0.28; // tighter hallway tail so pistol feels nimble

      snap.connect(hp);
      hp.connect(lp);
      lp.connect(dry);
      dry.connect(this.sfxGain);
      lp.connect(revSend);
      revSend.connect(this.reverbSend);
      snap.start(now);

      // Compact 9mm mid-punch pop
      const pop = this.ctx.createOscillator();
      pop.type = 'triangle';
      pop.frequency.setValueAtTime(240, now);
      pop.frequency.exponentialRampToValueAtTime(88, now + 0.065);
      const popG = this.ctx.createGain();
      popG.gain.setValueAtTime(0.42, now);
      popG.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
      pop.connect(popG);
      popG.connect(this.sfxGain);
      pop.start(now);
      pop.stop(now + 0.085);

      // Crisp Makarov steel slide snap (+26ms)
      if (this.noiseBuffer) {
        const slide = this.ctx.createBufferSource();
        slide.buffer = this.noiseBuffer;
        const sbp = this.ctx.createBiquadFilter();
        sbp.type = 'bandpass';
        sbp.frequency.value = 3950;
        sbp.Q.value = 3.6;
        const sg = this.ctx.createGain();
        sg.gain.setValueAtTime(0.22, now + 0.026);
        sg.gain.exponentialRampToValueAtTime(0.001, now + 0.062);
        slide.connect(sbp);
        sbp.connect(sg);
        sg.connect(this.sfxGain);
        slide.start(now + 0.026);
        slide.stop(now + 0.07);
      }

      // High-pitched 9mm brass ping
      if (this.casingBuffer) {
        const c = this.ctx.createBufferSource();
        c.buffer = this.casingBuffer;
        c.playbackRate.value = 1.28 + Math.random() * 0.14;
        const cg = this.ctx.createGain();
        cg.gain.value = 0.12;
        c.connect(cg);
        cg.connect(this.sfxGain);
        c.start(now + 0.28 + Math.random() * 0.05);
      }
      return;
    }

    if (weaponKind === 2) {
      // ── MODEL 12 12-GAUGE PUMP SHOTGUN: massive CQB concussion + cavernous roar + CHIK-CHAK pump ──
      // 1. Thunderous 52Hz chest-thump sub-bass boom
      const sub = this.ctx.createOscillator();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(108, now);
      sub.frequency.exponentialRampToValueAtTime(32, now + 0.34);
      const subG = this.ctx.createGain();
      subG.gain.setValueAtTime(0.95, now);
      subG.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      sub.connect(subG);
      subG.connect(this.sfxGain);
      subG.connect(this.reverbSend);
      sub.start(now);
      sub.stop(now + 0.4);

      // 2. Wide saturated 12G powder blast crack
      const blast = this.ctx.createBufferSource();
      blast.buffer = this.gunshotCrackBuffer;
      blast.playbackRate.value = 0.56 + Math.random() * 0.05;
      const blastLp = this.ctx.createBiquadFilter();
      blastLp.type = 'lowpass';
      blastLp.frequency.setValueAtTime(4800, now);
      blastLp.frequency.exponentialRampToValueAtTime(420, now + 0.36);
      const blastG = this.ctx.createGain();
      blastG.gain.setValueAtTime(1.32, now);
      blast.connect(blastLp);
      blastLp.connect(blastG);
      blastG.connect(this.sfxGain);
      blastG.connect(this.reverbSend);
      blast.start(now);

      // 3. Layered deep explosive tail from explosionBuffer (shortened for heavy scattergun roar)
      if (this.explosionBuffer) {
        const roar = this.ctx.createBufferSource();
        roar.buffer = this.explosionBuffer;
        roar.playbackRate.value = 1.55 + Math.random() * 0.08;
        const rlp = this.ctx.createBiquadFilter();
        rlp.type = 'lowpass';
        rlp.frequency.setValueAtTime(2200, now);
        rlp.frequency.exponentialRampToValueAtTime(260, now + 0.42);
        const rg = this.ctx.createGain();
        rg.gain.setValueAtTime(0.58, now);
        rg.gain.exponentialRampToValueAtTime(0.001, now + 0.48);
        roar.connect(rlp);
        rlp.connect(rg);
        rg.connect(this.sfxGain);
        rg.connect(this.reverbSend);
        roar.start(now);
        roar.stop(now + 0.5);
      }

      if (this.gunshotSampleBuffer) {
        const real = this.ctx.createBufferSource();
        real.buffer = this.gunshotSampleBuffer;
        real.playbackRate.value = 0.62 + Math.random() * 0.04;
        const rg = this.ctx.createGain();
        rg.gain.setValueAtTime(0.72, now);
        real.connect(rg);
        rg.connect(this.sfxGain);
        rg.connect(this.reverbSend);
        real.start(now);
      }

      // 4. Unmistakable delayed Model 12 pump-action rack ("CHIK-CHAK" at +270ms & +465ms)
      if (this.shotgunPumpBuffer) {
        const pump = this.ctx.createBufferSource();
        pump.buffer = this.shotgunPumpBuffer;
        pump.playbackRate.value = 0.96 + Math.random() * 0.06;
        const pg = this.ctx.createGain();
        pg.gain.value = 0.62;
        pump.connect(pg);
        pg.connect(this.sfxGain);
        pg.connect(this.reverbSend);
        pump.start(now + 0.25);
      } else if (this.noiseBuffer) {
        for (const [offset, freq, dur, vol] of [
          [0.27, 1750, 0.08, 0.34],
          [0.46, 2350, 0.075, 0.38],
        ]) {
          const rack = this.ctx.createBufferSource();
          rack.buffer = this.noiseBuffer;
          const bp = this.ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = freq;
          bp.Q.value = 2.6;
          const g = this.ctx.createGain();
          g.gain.setValueAtTime(vol, now + offset);
          g.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
          rack.connect(bp);
          bp.connect(g);
          g.connect(this.sfxGain);
          g.connect(this.reverbSend);
          rack.start(now + offset);
          rack.stop(now + offset + dur + 0.015);
        }
      }

      // 5. Hollow red plastic 12G shell bounce on concrete (+630ms)
      if (this.noiseBuffer) {
        const hull = this.ctx.createBufferSource();
        hull.buffer = this.noiseBuffer;
        const hbp = this.ctx.createBiquadFilter();
        hbp.type = 'bandpass';
        hbp.frequency.value = 680 + Math.random() * 110;
        hbp.Q.value = 3.2;
        const hg = this.ctx.createGain();
        hg.gain.setValueAtTime(0.18, now + 0.63);
        hg.gain.exponentialRampToValueAtTime(0.001, now + 0.72);
        hull.connect(hbp);
        hbp.connect(hg);
        hg.connect(this.sfxGain);
        hull.start(now + 0.63);
        hull.stop(now + 0.74);
      }
      return;
    }

    // ── M4A1 5.56 CARBINE: sharp supersonic rifle crack + 175Hz punch + metallic bolt clack ──
    const src = this.ctx.createBufferSource();
    src.buffer = this.gunshotCrackBuffer;
    src.playbackRate.value = 0.96 + Math.random() * 0.08;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(8400, now);
    filter.frequency.exponentialRampToValueAtTime(1180, now + 0.21);

    const dry = this.ctx.createGain();
    dry.gain.setValueAtTime(0.96, now);

    src.connect(filter);
    filter.connect(dry);
    dry.connect(this.sfxGain);
    filter.connect(this.reverbSend);
    src.start(now);

    if (this.gunshotSampleBuffer) {
      const real = this.ctx.createBufferSource();
      real.buffer = this.gunshotSampleBuffer;
      real.playbackRate.value = 1.0 + Math.random() * 0.06;
      const rlp = this.ctx.createBiquadFilter();
      rlp.type = 'lowpass';
      rlp.frequency.value = 6800;
      const rg = this.ctx.createGain();
      rg.gain.setValueAtTime(0.46, now);
      real.connect(rlp);
      rlp.connect(rg);
      rg.connect(this.sfxGain);
      rlp.connect(this.reverbSend);
      real.start(now);
    }

    // Sharp 5.56 supersonic crack + metallic bolt carrier cycle
    const punch = this.ctx.createOscillator();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(178, now);
    punch.frequency.exponentialRampToValueAtTime(64, now + 0.09);
    const punchG = this.ctx.createGain();
    punchG.gain.setValueAtTime(0.42, now);
    punchG.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    punch.connect(punchG);
    punchG.connect(this.sfxGain);
    punch.start(now);
    punch.stop(now + 0.11);

    if (this.noiseBuffer) {
      const bolt = this.ctx.createBufferSource();
      bolt.buffer = this.noiseBuffer;
      const bbp = this.ctx.createBiquadFilter();
      bbp.type = 'bandpass';
      bbp.frequency.value = 3100;
      bbp.Q.value = 3.8;
      const bg = this.ctx.createGain();
      bg.gain.setValueAtTime(0.24, now + 0.036);
      bg.gain.exponentialRampToValueAtTime(0.001, now + 0.072);
      bolt.connect(bbp);
      bbp.connect(bg);
      bg.connect(this.sfxGain);
      bolt.start(now + 0.036);
      bolt.stop(now + 0.08);
    }

    if (this.casingBuffer) {
      for (const [delay, vol] of [
        [0.33 + Math.random() * 0.07, 0.15],
        [0.45 + Math.random() * 0.05, 0.075],
      ]) {
        const c = this.ctx.createBufferSource();
        c.buffer = this.casingBuffer;
        c.playbackRate.value = 0.92 + Math.random() * 0.16;
        const g = this.ctx.createGain();
        g.gain.value = vol;
        c.connect(g);
        g.connect(this.sfxGain);
        g.connect(this.reverbSend);
        c.start(now + delay);
      }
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
    if (!this.ctx || !this.sfxGain || !this.explosionBuffer) return;
    const now = this.ctx.currentTime;
    const atten = typeof x === 'number' ? 1.15 : Math.min(1.0, 5.5 / Math.max(3.5, distance));

    const src = this.ctx.createBufferSource();
    src.buffer = this.explosionBuffer;
    src.playbackRate.value = 0.94 + Math.random() * 0.12;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.max(900, 4800 - distance * 140), now);
    lp.frequency.exponentialRampToValueAtTime(220, now + 1.25);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(1.1 * atten, now);

    src.connect(lp);
    lp.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, occluded);
    src.start(now);

    if (distance < 6.8) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = 4650;
      const ringGain = this.ctx.createGain();
      const peak = 0.045 * (1 - distance / 6.8);
      ringGain.gain.setValueAtTime(0.0001, now);
      ringGain.gain.linearRampToValueAtTime(peak, now + 0.08);
      ringGain.gain.exponentialRampToValueAtTime(0.0001, now + 2.1);
      osc.connect(ringGain);
      ringGain.connect(this.sfxGain);
      osc.start(now);
      osc.stop(now + 2.15);
    }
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
    if (!this.ctx || !this.masterGain || !this.reverbSend || !this.noiseBuffer) return;
    const sample =
      weaponKind === 2
        ? this.shotgunPumpBuffer
        : weaponKind === 1
          ? this.reloadSmgBuffer
          : this.reloadRifleBuffer;
    if (sample) {
      this.playDecodedSample(sample, 0.58, 0.97 + Math.random() * 0.06);
      return;
    }
    const now = this.ctx.currentTime;

    const clickAt = (offset: number, freq: number, dur: number, vol: number) => {
      if (!this.ctx || !this.masterGain || !this.reverbSend || !this.noiseBuffer) return;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = freq;
      bp.Q.value = 3.0;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vol, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + dur);
      src.connect(bp);
      bp.connect(g);
      g.connect(this.masterGain);
      g.connect(this.reverbSend);
      src.start(now + offset);
      src.stop(now + offset + dur + 0.01);
    };

    clickAt(0.04, 1900, 0.05, 0.25);
    clickAt(0.34, 1250, 0.07, 0.34);
    clickAt(0.62, 2600, 0.07, 0.36);
  }

  playDryFire(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2800;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.035);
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

  playZombieGroan(
    x: number,
    y: number,
    z: number,
    kind = 0,
    occluded = false
  ): void {
    if (!this.ctx || !this.sfxGain) return;
    const nowMs = performance.now();
    if (nowMs - this.lastGroanMs < 900) return;
    this.lastGroanMs = nowMs;

    const now = this.ctx.currentTime;
    const poolSample = this.pickFromPool('groan', this.zombieGroanPool);
    if (poolSample) {
      const rate =
        kind === 2
          ? 0.72 + Math.random() * 0.08
          : kind === 1
            ? 1.12 + Math.random() * 0.12
            : 0.94 + Math.random() * 0.12;
      this.playDecodedSample(poolSample, kind === 2 ? 0.68 : 0.48, rate, x, y, z, occluded);
      return;
    }
    if (this.zombieGroanBuffer) {
      const dur = Math.max(0.5, this.zombieGroanBuffer.duration);
      const sliceLen = Math.min(1.5, dur * 0.45);
      const maxOffset = Math.max(0, dur - sliceLen - 0.1);
      const offset = Math.random() * maxOffset;

      const src = this.ctx.createBufferSource();
      src.buffer = this.zombieGroanBuffer;
      src.playbackRate.value =
        kind === 2
          ? 0.6 + Math.random() * 0.08
          : kind === 1
            ? 1.24 + Math.random() * 0.16
            : 0.86 + Math.random() * 0.18;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.01, now);
      g.gain.linearRampToValueAtTime(kind === 2 ? 0.72 : 0.52, now + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, now + sliceLen);

      src.connect(g);
      this.connectSpatialOrMaster(g, x, y, z, occluded);
      src.start(now, offset, sliceLen);
    } else {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      const f = kind === 2 ? 72 : kind === 1 ? 155 : 108;
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.68, now + 0.55);
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.frequency.value = 340;
      lp.Q.value = 2.4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.28, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.6);
      osc.connect(lp);
      lp.connect(g);
      this.connectSpatialOrMaster(g, x, y, z, occluded);
      osc.start(now);
      osc.stop(now + 0.62);
    }
  }

  playZombieAttack(x: number, y: number, z: number, kind = 0, occluded = false): void {
    const sample = this.pickFromPool('attack', this.zombieAttackPool);
    if (sample) {
      const rate = kind === 2 ? 0.75 : kind === 1 ? 1.12 : 0.96 + Math.random() * 0.08;
      this.playDecodedSample(sample, 0.64, rate, x, y, z, occluded);
    }
  }

  playShotgunPump(): void {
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
    this.playZombieClawHit();
    const grunt = this.pickFromPool('playerHurt', this.playerHurtPool);
    if (grunt) {
      this.playDecodedSample(grunt, Math.min(0.75, 0.44 + mag * 0.2), 0.95 + Math.random() * 0.1);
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
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const dur = isWindup ? 1.05 : 1.55;

    const osc1 = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'triangle';

    if (isWindup) {
      // Inhaling rising dissonant terror whistle
      osc1.frequency.setValueAtTime(310, now);
      osc1.frequency.exponentialRampToValueAtTime(980, now + dur);
      osc2.frequency.setValueAtTime(338, now);
      osc2.frequency.exponentialRampToValueAtTime(1065, now + dur);
    } else {
      // Piercing psychic bio-shriek peak collapsing downward
      osc1.frequency.setValueAtTime(1320, now);
      osc1.frequency.exponentialRampToValueAtTime(620, now + dur);
      osc2.frequency.setValueAtTime(1408, now);
      osc2.frequency.exponentialRampToValueAtTime(575, now + dur);
    }

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isWindup ? 950 : 1450, now);
    bp.Q.value = isWindup ? 3.2 : 2.1;

    const g = this.ctx.createGain();
    const peak = isWindup ? 0.24 : 0.52;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(peak, now + (isWindup ? 0.65 : 0.08));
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

  /** Spatial Brute bull-rush roar telegraph or heavy concrete wall-slam impact. */
  playBruteChargeRoar(x: number, y: number, z: number, isWallSlam: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;

    if (isWallSlam) {
      const thud = this.ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(96, now);
      thud.frequency.exponentialRampToValueAtTime(26, now + 0.36);
      const tg = this.ctx.createGain();
      tg.gain.setValueAtTime(0.88, now);
      tg.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
      thud.connect(tg);
      this.connectSpatialOrMaster(tg, x, y, z, false);
      thud.start(now);
      thud.stop(now + 0.45);

      if (this.noiseBuffer) {
        const rubble = this.ctx.createBufferSource();
        rubble.buffer = this.noiseBuffer;
        const lp = this.ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(720, now);
        const rg = this.ctx.createGain();
        rg.gain.setValueAtTime(0.58, now);
        rg.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
        rubble.connect(lp);
        lp.connect(rg);
        this.connectSpatialOrMaster(rg, x, y, z, false);
        rubble.start(now);
        rubble.stop(now + 0.48);
      }
      return;
    }

    // Guttural low-frequency Warden roar
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 0.78);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, now);
    lp.Q.value = 3.0;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.48, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.82);
    osc.connect(lp);
    lp.connect(g);
    this.connectSpatialOrMaster(g, x, y, z, false);
    osc.start(now);
    osc.stop(now + 0.85);
  }
}
