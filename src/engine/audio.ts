import * as THREE from 'three';

export class WarehouseAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private ambienceGain: GainNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbSend: GainNode | null = null;

  private masterVol = 0.88;
  private sfxVol = 1.0;
  private ambienceVol = 1.0;

  private readonly fwdTmp = new THREE.Vector3();
  private readonly upTmp = new THREE.Vector3();

  private noiseBuffer: AudioBuffer | null = null;
  private gunshotCrackBuffer: AudioBuffer | null = null;
  private explosionBuffer: AudioBuffer | null = null;
  private casingBuffer: AudioBuffer | null = null;
  private prewarmed = false;
  private ambienceStarted = false;
  private heartbeatTimer = 0;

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

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.sfxVol;
      this.sfxGain.connect(this.masterGain);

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

    this.startAmbience();
  }

  private startAmbience(): void {
    if (this.ambienceStarted || !this.ctx || !this.masterGain || !this.reverbSend || !this.noiseBuffer) {
      return;
    }
    this.ambienceStarted = true;

    // 1. Soft skylight wind draft (LFO-modulated bandpass noise)
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = this.noiseBuffer;
    windSrc.loop = true;

    const windBp = this.ctx.createBiquadFilter();
    windBp.type = 'bandpass';
    windBp.frequency.value = 340;
    windBp.Q.value = 1.6;

    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.14;
    const lfoGain = this.ctx.createGain();
    lfoGain.gain.value = 140;
    lfo.connect(lfoGain);
    lfoGain.connect(windBp.frequency);

    const windGain = this.ctx.createGain();
    windGain.gain.value = 0.045;
    windSrc.connect(windBp);
    windBp.connect(windGain);
    windGain.connect(this.ambienceGain ?? this.masterGain);
    windSrc.start();
    lfo.start();

    // 2. Subtle industrial 58Hz electrical / generator hum
    const hum = this.ctx.createOscillator();
    hum.type = 'sine';
    hum.frequency.value = 58;
    const humGain = this.ctx.createGain();
    humGain.gain.value = 0.014;
    hum.connect(humGain);
    humGain.connect(this.ambienceGain ?? this.masterGain);
    hum.start();

    // 3. Occasional distant warehouse water drips & steel beam creaks
    const scheduleLife = () => {
      window.setTimeout(() => {
        if (this.ctx && this.ctx.state === 'running' && this.masterGain && this.reverbSend) {
          const now = this.ctx.currentTime;
          if (Math.random() < 0.65) {
            // Echoing water droplet
            const osc = this.ctx.createOscillator();
            osc.type = 'sine';
            const f0 = 1300 + Math.random() * 550;
            osc.frequency.setValueAtTime(f0, now);
            osc.frequency.exponentialRampToValueAtTime(f0 * 1.48, now + 0.055);
            const g = this.ctx.createGain();
            g.gain.setValueAtTime(0.035, now);
            g.gain.exponentialRampToValueAtTime(0.0005, now + 0.07);
            osc.connect(g);
            g.connect(this.reverbSend);
            osc.start(now);
            osc.stop(now + 0.08);
          } else {
            // Distant steel truss creak
            const osc = this.ctx.createOscillator();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(160 + Math.random() * 45, now);
            osc.frequency.linearRampToValueAtTime(115, now + 0.45);
            const lp = this.ctx.createBiquadFilter();
            lp.type = 'bandpass';
            lp.frequency.value = 320;
            lp.Q.value = 4.0;
            const g = this.ctx.createGain();
            g.gain.setValueAtTime(0.0005, now);
            g.gain.linearRampToValueAtTime(0.028, now + 0.14);
            g.gain.exponentialRampToValueAtTime(0.0005, now + 0.48);
            osc.connect(lp);
            lp.connect(g);
            g.connect(this.reverbSend);
            osc.start(now);
            osc.stop(now + 0.5);
          }
        }
        scheduleLife();
      }, 4800 + Math.random() * 5800);
    };
    scheduleLife();
  }

  updateHeartbeat(hpRatio: number, dt: number): void {
    if (!this.ctx || !this.masterGain || hpRatio <= 0 || hpRatio >= 0.36) {
      this.heartbeatTimer = 0;
      return;
    }
    this.heartbeatTimer -= dt;
    if (this.heartbeatTimer <= 0) {
      const urgency = 1 - hpRatio / 0.36;
      const bpm = 72 + urgency * 48;
      this.heartbeatTimer = 60 / bpm;

      const now = this.ctx.currentTime;
      for (const [offset, freq, vol] of [
        [0.0, 56, 0.22 * (0.45 + urgency * 0.55)],
        [0.16, 48, 0.15 * (0.45 + urgency * 0.55)],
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

    const src = this.ctx.createBufferSource();
    src.buffer = this.gunshotCrackBuffer;
    src.playbackRate.value =
      weaponKind === 1
        ? 1.24 + Math.random() * 0.08
        : weaponKind === 2
          ? 0.68 + Math.random() * 0.06
          : 0.95 + Math.random() * 0.09;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(weaponKind === 2 ? 5400 : 7600, now);
    filter.frequency.exponentialRampToValueAtTime(weaponKind === 2 ? 620 : 1050, now + 0.24);

    const dry = this.ctx.createGain();
    dry.gain.setValueAtTime(weaponKind === 2 ? 1.15 : weaponKind === 1 ? 0.82 : 0.95, now);

    src.connect(filter);
    filter.connect(dry);
    dry.connect(this.sfxGain);
    filter.connect(this.reverbSend);
    src.start(now);

    if (weaponKind === 2 && this.noiseBuffer) {
      // M870 mechanical pump slide-clack
      for (const [offset, freq] of [
        [0.24, 1550],
        [0.36, 2150],
      ]) {
        const ps = this.ctx.createBufferSource();
        ps.buffer = this.noiseBuffer;
        const bp = this.ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = freq;
        bp.Q.value = 2.6;
        const pg = this.ctx.createGain();
        pg.gain.setValueAtTime(0.24, now + offset);
        pg.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.06);
        ps.connect(bp);
        bp.connect(pg);
        pg.connect(this.sfxGain);
        ps.start(now + offset);
        ps.stop(now + offset + 0.07);
      }
    } else if (this.casingBuffer) {
      for (const [delay, vol] of [
        [0.34 + Math.random() * 0.08, 0.15],
        [0.46 + Math.random() * 0.06, 0.075],
      ]) {
        const c = this.ctx.createBufferSource();
        c.buffer = this.casingBuffer;
        c.playbackRate.value = 0.92 + Math.random() * 0.18;
        const g = this.ctx.createGain();
        g.gain.value = vol;
        c.connect(g);
        g.connect(this.sfxGain);
        g.connect(this.reverbSend);
        c.start(now + delay);
      }
    }
  }

  playMicroExplosion(distance: number, x?: number, y?: number, z?: number): void {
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
    this.connectSpatialOrMaster(g, x, y, z, false);
    src.start(now);
    src.stop(now + 0.36);
  }

  playExplosion(distance: number, x?: number, y?: number, z?: number): void {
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
    this.connectSpatialOrMaster(g, x, y, z, false);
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

  playReload(): void {
    if (!this.ctx || !this.masterGain || !this.reverbSend || !this.noiseBuffer) return;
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

  playWallBreach(distance: number, x?: number, y?: number, z?: number): void {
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
    this.connectSpatialOrMaster(thumpGain, x, y, z, false);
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
    this.connectSpatialOrMaster(g, x, y, z, false);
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
      this.connectSpatialOrMaster(cg, x, y, z, false);
      crack.start(now + delay);
      crack.stop(now + delay + 0.1);
    }
  }

  playPropShatter(distance: number, x?: number, y?: number, z?: number): void {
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
    this.connectSpatialOrMaster(g, x, y, z, false);
    src.start(now);
    src.stop(now + 0.28);
  }

  playFootstep(): void {
    if (!this.ctx || !this.masterGain || !this.reverbSend || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 310 + Math.random() * 90;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.18, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.08);

    src.connect(lp);
    lp.connect(g);
    g.connect(this.masterGain);
    g.connect(this.reverbSend);
    src.start(now);
    src.stop(now + 0.09);
  }
}
