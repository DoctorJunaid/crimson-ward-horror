import * as THREE from 'three';
import type { SharedFxLight } from '../engine/fxLightPool.ts';
import {
  ARC_TRAP_HIT_RADIUS,
  ARC_TRAP_RECHARGE_SEC,
  ARC_TRAP_SPECS,
  intersectRayArcTrap,
  type ArcTrapSpec,
} from '../core/bossEncounter.ts';

interface ArcRelayUnit {
  spec: ArcTrapSpec;
  group: THREE.Group;
  lampMat: THREE.MeshStandardMaterial;
  coilMat: THREE.MeshStandardMaterial;
  halo: THREE.Sprite;
  haloMat: THREE.SpriteMaterial;
  idleArc: THREE.Line;
  idleArcPos: Float32Array;
  cooldown: number;
  flashTimer: number;
}

interface ActiveShockBolt {
  line: THREE.Line;
  mat: THREE.LineBasicMaterial;
  pos: Float32Array;
  life: number;
  maxLife: number;
}

const BOLT_SEGMENTS = 10;

function createHazardStripeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#18191b';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = '#c98a3b';
  for (let x = -64; x < 192; x += 28) {
    ctx.beginPath();
    ctx.moveTo(x, 64);
    ctx.lineTo(x + 14, 64);
    ctx.lineTo(x + 38, 0);
    ctx.lineTo(x + 24, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(10, 11, 13, 0.32)';
  ctx.fillRect(0, 0, 128, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createAmberSparkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255, 242, 200, 1.0)');
  g.addColorStop(0.32, 'rgba(235, 166, 68, 0.72)');
  g.addColorStop(0.7, 'rgba(184, 72, 26, 0.22)');
  g.addColorStop(1, 'rgba(80, 18, 12, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Shootable St. Jude High-Voltage Arc Relay Traps.
 * Grounded composite 9-part industrial transformer stanchions that discharge
 * jagged 3D lightning arcs when shot, electro-stunning Subject Zero & nearby infected.
 */
export class ArcTrapManager {
  private readonly relays: ArcRelayUnit[] = [];
  private readonly bolts: ActiveShockBolt[] = [];
  private readonly fxLight: SharedFxLight;
  private burstLightTimer = 0;
  private burstLightX = 0;
  private burstLightY = -40;
  private burstLightZ = 0;

  constructor(scene: THREE.Scene, fxLight: SharedFxLight) {
    this.fxLight = fxLight;
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x26292d,
      roughness: 0.62,
      metalness: 0.74,
    });
    const rustIronMat = new THREE.MeshStandardMaterial({
      color: 0x332822,
      roughness: 0.82,
      metalness: 0.45,
    });
    const hazardMat = new THREE.MeshStandardMaterial({
      map: createHazardStripeTexture(),
      roughness: 0.68,
      metalness: 0.25,
    });
    const ceramicMat = new THREE.MeshStandardMaterial({
      color: 0x8f887d,
      roughness: 0.42,
      metalness: 0.08,
    });
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xb67238,
      roughness: 0.34,
      metalness: 0.85,
    });
    const sparkTex = createAmberSparkTexture();

    const baseGeo = new THREE.BoxGeometry(0.46, 0.14, 0.46);
    const poleGeo = new THREE.CylinderGeometry(0.065, 0.08, 1.38, 8);
    const boxGeo = new THREE.BoxGeometry(0.46, 0.56, 0.34);
    const hazardGeo = new THREE.BoxGeometry(0.48, 0.11, 0.36);
    const coilGeo = new THREE.CylinderGeometry(0.062, 0.072, 0.24, 10);
    const tipGeo = new THREE.SphereGeometry(0.048, 8, 6);
    const lampGeo = new THREE.BoxGeometry(0.24, 0.10, 0.05);

    for (const spec of ARC_TRAP_SPECS) {
      const group = new THREE.Group();
      // Grounded at y = 0 directly underneath spec.x, spec.z
      group.position.set(spec.x, 0, spec.z);

      // 1. Heavy floor flange base plate (sits flush at y = 0)
      const basePlate = new THREE.Mesh(baseGeo, rustIronMat);
      basePlate.position.y = 0.07;
      group.add(basePlate);

      // 2. Vertical armored conduit stanchion post
      const pole = new THREE.Mesh(poleGeo, rustIronMat);
      pole.position.y = 0.76;
      group.add(pole);

      // 3. Main weathered steel junction transformer cabinet centered at spec.y
      const cabinet = new THREE.Mesh(boxGeo, steelMat);
      cabinet.position.y = spec.y;
      group.add(cabinet);

      // 4. High-voltage black/amber hazard stripe trim collar
      const hazardBand = new THREE.Mesh(hazardGeo, hazardMat);
      hazardBand.position.y = spec.y - 0.19;
      group.add(hazardBand);

      // 5-6. Twin ceramic insulator coils + copper electrodes crowning the box
      const coilMat = copperMat.clone();
      for (const sx of [-0.13, 0.13]) {
        const insulator = new THREE.Mesh(coilGeo, ceramicMat);
        insulator.position.set(sx, spec.y + 0.38, 0);
        group.add(insulator);

        const electrode = new THREE.Mesh(tipGeo, coilMat);
        electrode.position.set(sx, spec.y + 0.52, 0);
        group.add(electrode);
      }

      // 7. Front & rear high-visibility charge status lamps (visible from all angles)
      const lampMat = new THREE.MeshStandardMaterial({
        color: 0xc98a3b,
        emissive: new THREE.Color(0xe69c3a),
        emissiveIntensity: 1.85,
        roughness: 0.25,
        metalness: 0.15,
      });
      for (const sz of [0.17, -0.17]) {
        const lamp = new THREE.Mesh(lampGeo, lampMat);
        lamp.position.set(0, spec.y + 0.12, sz);
        group.add(lamp);
      }

      // 8. Soft tungsten-amber charge halo crowning the electrodes
      const haloMat = new THREE.SpriteMaterial({
        map: sparkTex,
        color: 0xffd17a,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.position.set(0, spec.y + 0.52, 0);
      halo.scale.set(0.88, 0.88, 1);
      group.add(halo);

      // 9. Live crackling idle micro-arc jumping between twin electrodes when armed
      const idleArcPos = new Float32Array(6 * 3);
      const idleArcGeo = new THREE.BufferGeometry();
      idleArcGeo.setAttribute('position', new THREE.BufferAttribute(idleArcPos, 3));
      const idleArc = new THREE.Line(
        idleArcGeo,
        new THREE.LineBasicMaterial({
          color: 0xffeec2,
          transparent: true,
          opacity: 0.9,
          blending: THREE.AdditiveBlending,
        })
      );
      group.add(idleArc);

      scene.add(group);
      this.relays.push({
        spec,
        group,
        lampMat,
        coilMat,
        halo,
        haloMat,
        idleArc,
        idleArcPos,
        cooldown: 0,
        flashTimer: 0,
      });
    }

    // Pre-allocated pool of 10 jagged 3D lightning discharge bolts (zero runtime allocation)
    for (let i = 0; i < 10; i++) {
      const pos = new Float32Array((BOLT_SEGMENTS + 1) * 3);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const mat = new THREE.LineBasicMaterial({
        color: i % 2 === 0 ? 0xfff3cc : 0xe8a848,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
      });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      scene.add(line);
      this.bolts.push({ line, mat, pos, life: 0, maxLife: 0.45 });
    }
  }

  reset(): void {
    for (const r of this.relays) {
      r.cooldown = 0;
      r.flashTimer = 0;
    }
    for (const b of this.bolts) {
      b.life = 0;
      b.line.visible = false;
    }
    this.burstLightTimer = 0;
  }

  /**
   * Tests whether the player's shot ray hit an armed High-Voltage Arc Relay.
   * Triggers discharge visual burst & recharge timer if hit.
   */
  tryShootRelay(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist = 42.0
  ): ArcTrapSpec | null {
    let best: { unit: ArcRelayUnit; t: number } | null = null;
    for (const unit of this.relays) {
      if (unit.cooldown > 0) continue;
      const t = intersectRayArcTrap(
        ox,
        oy,
        oz,
        dx,
        dy,
        dz,
        unit.spec.x,
        unit.spec.y + 0.15,
        unit.spec.z,
        ARC_TRAP_HIT_RADIUS,
        maxDist
      );
      if (t !== null && (!best || t < best.t)) {
        best = { unit, t };
      }
    }
    if (!best) return null;

    best.unit.cooldown = ARC_TRAP_RECHARGE_SEC;
    best.unit.flashTimer = 0.55;
    this.burstLightX = best.unit.spec.x;
    this.burstLightY = best.unit.spec.y + 0.65;
    this.burstLightZ = best.unit.spec.z;
    this.burstLightTimer = 0.42;
    return best.unit.spec;
  }

  /** Renders jagged 3D lightning arcs from a triggered relay to every shocked enemy + ambient corona. */
  spawnShockBolts(
    relayX: number,
    relayY: number,
    relayZ: number,
    targets: readonly { x: number; y: number; z: number }[]
  ): void {
    const startY = relayY + 0.52;
    let boltIdx = 0;

    const emitBolt = (tx: number, ty: number, tz: number, jitterAmt: number) => {
      const bolt = this.bolts[boltIdx % this.bolts.length];
      boltIdx++;
      bolt.life = 0.48;
      bolt.maxLife = 0.48;
      for (let s = 0; s <= BOLT_SEGMENTS; s++) {
        const u = s / BOLT_SEGMENTS;
        const env = Math.sin(u * Math.PI);
        const jx = (Math.random() - 0.5) * jitterAmt * env;
        const jy = (Math.random() - 0.5) * jitterAmt * 0.7 * env;
        const jz = (Math.random() - 0.5) * jitterAmt * env;
        bolt.pos[s * 3] = relayX + (tx - relayX) * u + jx;
        bolt.pos[s * 3 + 1] = startY + (ty - startY) * u + jy;
        bolt.pos[s * 3 + 2] = relayZ + (tz - relayZ) * u + jz;
      }
      (bolt.line.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      bolt.line.visible = true;
      bolt.mat.opacity = 1.0;
    };

    for (const t of targets) {
      emitBolt(t.x, t.y + 1.25, t.z, 0.52);
      emitBolt(t.x, t.y + 0.65, t.z, 0.62);
    }
    // Always radiate at least 4 dramatic radial ground lightning arcs around the relay
    const radialCount = Math.max(4, 6 - targets.length);
    for (let k = 0; k < radialCount; k++) {
      const ang = (k / radialCount) * Math.PI * 2 + Math.random() * 0.4;
      const dist = 2.6 + Math.random() * 2.4;
      emitBolt(relayX + Math.cos(ang) * dist, 0.15, relayZ + Math.sin(ang) * dist, 0.65);
    }
  }

  getArmedCount(): number {
    let n = 0;
    for (const r of this.relays) {
      if (r.cooldown <= 0) n++;
    }
    return n;
  }

  update(dt: number, elapsed: number, camX?: number, camZ?: number): void {
    if (this.burstLightTimer > 0) {
      this.burstLightTimer = Math.max(0, this.burstLightTimer - dt);
      const u = this.burstLightTimer / 0.42;
      const intensity = 28.0 * u * u * (0.65 + 0.35 * Math.sin(elapsed * 90.0));
      this.fxLight.submit(20, this.burstLightX, this.burstLightY, this.burstLightZ, 0xffd482, intensity, 18, 1.6);
    }

    for (let i = 0; i < this.relays.length; i++) {
      const r = this.relays[i];
      if (r.cooldown > 0) {
        r.cooldown = Math.max(0, r.cooldown - dt);
      }
      if (r.flashTimer > 0) {
        r.flashTimer = Math.max(0, r.flashTimer - dt);
      }

      const armed = r.cooldown <= 0;
      if (r.flashTimer > 0) {
        r.lampMat.emissive.setHex(0xfff1c4);
        r.lampMat.emissiveIntensity = 4.2;
        r.halo.visible = true;
        r.haloMat.color.setHex(0xfff2cc);
        r.haloMat.opacity = 0.95;
        const sc = 1.65 + r.flashTimer * 1.6;
        r.halo.scale.set(sc, sc, 1);
        r.idleArc.visible = false;
      } else if (armed) {
        const pulse = 0.5 + 0.5 * Math.sin(elapsed * 5.2 + i * 1.3);
        r.lampMat.color.setHex(0xc98a3b);
        r.lampMat.emissive.setHex(0xe89e38);
        r.lampMat.emissiveIntensity = 1.45 + pulse * 0.75;
        r.coilMat.emissive.setHex(0x9a5c18);
        r.coilMat.emissiveIntensity = 0.45 + pulse * 0.35;
        r.halo.visible = true;
        r.haloMat.color.setHex(0xffcf74);
        r.haloMat.opacity = 0.44 + pulse * 0.34;
        const sc = 0.74 + pulse * 0.22;
        r.halo.scale.set(sc, sc, 1);

        const farFromCam =
          camX !== undefined &&
          camZ !== undefined &&
          (r.spec.x - camX) * (r.spec.x - camX) + (r.spec.z - camZ) * (r.spec.z - camZ) > 38 * 38;
        if (farFromCam) {
          r.idleArc.visible = false;
        } else {
          // Animated crackling micro-arc between the twin electrodes
          r.idleArc.visible = true;
          const y0 = r.spec.y + 0.52;
          for (let s = 0; s < 6; s++) {
            const u = s / 5;
            const x = -0.13 + u * 0.26;
            const arch = Math.sin(u * Math.PI);
            const jitterY = Math.sin(elapsed * 44.0 + s * 4.7 + i) * 0.045 * arch;
            const jitterZ = Math.cos(elapsed * 38.0 + s * 3.1 + i) * 0.035 * arch;
            r.idleArcPos[s * 3] = x;
            r.idleArcPos[s * 3 + 1] = y0 + 0.04 * arch + jitterY;
            r.idleArcPos[s * 3 + 2] = jitterZ;
          }
          (r.idleArc.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
        }
      } else {
        // Recharging state: dim arterial crimson cooldown lamp
        const prog = 1 - r.cooldown / ARC_TRAP_RECHARGE_SEC;
        r.lampMat.color.setHex(0x521818);
        r.lampMat.emissive.setHex(0x8c1419);
        r.lampMat.emissiveIntensity = 0.22 + prog * 0.55;
        r.coilMat.emissive.setHex(0x000000);
        r.coilMat.emissiveIntensity = 0;
        r.halo.visible = false;
        r.idleArc.visible = false;
      }
    }

    for (let i = 0; i < this.bolts.length; i++) {
      const b = this.bolts[i];
      if (b.life <= 0) continue;
      b.life = Math.max(0, b.life - dt);
      if (b.life <= 0) {
        b.line.visible = false;
      } else {
        const u = b.life / b.maxLife;
        b.mat.opacity = Math.min(1, u * (0.6 + 0.4 * Math.sin(elapsed * 85.0 + i * 2.1)));
      }
    }
  }
}
