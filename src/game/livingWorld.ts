import * as THREE from 'three';

export type PickupKind = 'armor' | 'medkit' | 'ammo';

export interface FieldPickupDef {
  id: number;
  kind: PickupKind;
  x: number;
  z: number;
  respawnSec: number;
}

export const FIELD_PICKUPS: FieldPickupDef[] = [
  { id: 0, kind: 'armor', x: 0.0, z: 0.0, respawnSec: 20 },
  { id: 1, kind: 'medkit', x: -16.5, z: 0.0, respawnSec: 18 },
  { id: 2, kind: 'medkit', x: 16.5, z: 0.0, respawnSec: 18 },
  { id: 3, kind: 'ammo', x: 0.0, z: 7.5, respawnSec: 22 },
  { id: 4, kind: 'ammo', x: 0.0, z: -7.5, respawnSec: 22 },
  { id: 5, kind: 'armor', x: -12.5, z: 7.5, respawnSec: 22 },
  { id: 6, kind: 'armor', x: 12.5, z: -7.5, respawnSec: 22 },
];

interface SparkParticle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  active: boolean;
}

interface SmokeWisp {
  sprite: THREE.Sprite;
  baseX: number;
  baseZ: number;
  phase: number;
  speed: number;
}

interface PickupVisual {
  def: FieldPickupDef;
  group: THREE.Group;
  icon: THREE.Object3D;
  ring: THREE.Mesh;
  active: boolean;
  soloRespawnTimer: number;
}

const MAX_ELEC_SPARKS = 64;

function createWispTexture(): THREE.CanvasTexture {
  const size = 96;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(48, 48, 4, 48, 48, 46);
  g.addColorStop(0, 'rgba(245, 240, 228, 0.34)');
  g.addColorStop(0.55, 'rgba(220, 225, 232, 0.14)');
  g.addColorStop(1, 'rgba(220, 225, 232, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export class LivingWorldManager {
  private readonly beacons: THREE.Group[] = [];
  private readonly banners: { mesh: THREE.Mesh; phase: number }[] = [];
  private readonly wisps: SmokeWisp[] = [];
  private readonly pickups: PickupVisual[] = [];

  private readonly sparkEmitters: THREE.Vector3[] = [
    new THREE.Vector3(-21.7, 1.45, -5.5),
    new THREE.Vector3(-21.7, 1.45, 5.5),
    new THREE.Vector3(-11.5, 4.5, 0.0),
    new THREE.Vector3(11.5, 4.5, 0.0),
  ];
  private sparkBurstTimer = 0.8;
  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: SparkParticle[] = [];
  private sparkCursor = 0;
  private readonly tmpDummy = new THREE.Object3D();

  constructor(scene: THREE.Scene, ammoBoxProto?: THREE.Group | null) {
    // 1. Two Rotating Amber Industrial Warning Beacons on Killhouse North/South Archways
    const domeGeo = new THREE.CylinderGeometry(0.11, 0.14, 0.22, 12);
    const domeMat = new THREE.MeshStandardMaterial({
      color: 0xffa024,
      emissive: 0xff8814,
      emissiveIntensity: 3.0,
      roughness: 0.3,
    });
    const beamGeo = new THREE.ConeGeometry(0.85, 3.8, 12, 1, true);
    beamGeo.translate(0, -1.9, 0);
    beamGeo.rotateZ(Math.PI / 2);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffa838,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    for (const bz of [4.2, -4.2]) {
      const holder = new THREE.Group();
      holder.position.set(0, 3.62, bz);
      const dome = new THREE.Mesh(domeGeo, domeMat);
      holder.add(dome);

      const spinner = new THREE.Group();
      const b1 = new THREE.Mesh(beamGeo, beamMat);
      const b2 = new THREE.Mesh(beamGeo, beamMat);
      b2.rotation.y = Math.PI;
      spinner.add(b1, b2);
      holder.add(spinner);

      scene.add(holder);
      this.beacons.push(spinner);
    }

    // 2. Electrical Short-Circuit Spark Pool (1 InstancedMesh draw call)
    this.sparkMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.024, 0.024, 0.08),
      new THREE.MeshBasicMaterial({ color: 0xa8e6ff }),
      MAX_ELEC_SPARKS
    );
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tmpDummy.scale.set(0, 0, 0);
    this.tmpDummy.updateMatrix();
    for (let i = 0; i < MAX_ELEC_SPARKS; i++) {
      this.sparkMesh.setMatrixAt(i, this.tmpDummy.matrix);
      this.sparks.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        active: false,
      });
    }
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.sparkMesh);

    // 3. Swaying Overhead Industrial Hazard Banners (catching skylight draft)
    const bannerGeo = new THREE.PlaneGeometry(0.72, 1.85);
    bannerGeo.translate(0, -0.925, 0);
    const bannerMat = new THREE.MeshStandardMaterial({
      color: 0xd99b26,
      roughness: 0.85,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const bannerCoords: [number, number, number][] = [
      [-6.5, 5.75, 5.0],
      [6.5, 5.75, 5.0],
      [-6.5, 5.75, -5.0],
      [6.5, 5.75, -5.0],
    ];
    bannerCoords.forEach(([bx, by, bz], idx) => {
      const m = new THREE.Mesh(bannerGeo, bannerMat);
      m.position.set(bx, by, bz);
      scene.add(m);
      this.banners.push({ mesh: m, phase: idx * 1.4 });
    });

    // 4. Drifting Sunlit Skylight Smoke / Dust Wisps (16 sprites)
    const wispTex = createWispTexture();
    const skylightZs = [10.2, 3.4, -3.4, -10.2];
    for (let i = 0; i < 16; i++) {
      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: wispTex,
          transparent: true,
          opacity: 0.32,
          depthWrite: false,
        })
      );
      const sz = skylightZs[i % skylightZs.length] + (Math.random() - 0.5) * 3.6;
      const sx = (Math.random() - 0.5) * 7.5;
      sprite.position.set(sx, 0.8 + Math.random() * 4.5, sz);
      const sc = 2.6 + Math.random() * 2.4;
      sprite.scale.set(sc, sc, 1);
      scene.add(sprite);
      this.wisps.push({
        sprite,
        baseX: sx,
        baseZ: sz,
        phase: Math.random() * Math.PI * 2,
        speed: 0.18 + Math.random() * 0.16,
      });
    }

    // 5. Seven Diegetic Tactical Supply Cases (grounded cases + beacons, zero bare floating octahedrons)
    const ringGeo = new THREE.RingGeometry(0.46, 0.58, 28);
    ringGeo.rotateX(-Math.PI / 2);

    const buildSupplyMesh = (kind: PickupKind, hex: number): THREE.Object3D => {
      if (kind === 'ammo' && ammoBoxProto) {
        const cloned = ammoBoxProto.clone();
        cloned.scale.setScalar(1.35);
        cloned.position.y = 0.02;
        return cloned;
      }
      const g = new THREE.Group();
      const caseMat = new THREE.MeshStandardMaterial({
        color: kind === 'armor' ? 0x1e2c3a : kind === 'medkit' ? 0x2a332b : 0x3b3526,
        roughness: 0.55,
        metalness: 0.35,
      });
      const trimMat = new THREE.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: 0.75,
        roughness: 0.35,
      });
      if (kind === 'armor') {
        // Sloped ballistic plate stand + dual SAPI ceramic inserts
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.08, 0.36), caseMat);
        base.position.y = 0.04;
        const plateF = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 0.045), caseMat);
        plateF.position.set(0, 0.25, 0.04);
        plateF.rotation.x = -0.18;
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.29, 0.036, 0.052), trimMat);
        stripe.position.set(0, 0.31, 0.03);
        stripe.rotation.x = -0.18;
        g.add(base, plateF, stripe);
      } else if (kind === 'medkit') {
        // Hard-shell IFAK trauma kit + illuminated medical cross
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.16, 0.32), caseMat);
        box.position.y = 0.08;
        const barH = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.02, 0.05), trimMat);
        barH.position.y = 0.17;
        const barV = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.02, 0.18), trimMat);
        barV.position.y = 0.17;
        g.add(box, barH, barV);
      } else {
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.22, 0.28), caseMat);
        box.position.y = 0.11;
        const latch = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.04, 0.3), trimMat);
        latch.position.y = 0.18;
        g.add(box, latch);
      }
      return g;
    };

    for (const def of FIELD_PICKUPS) {
      const hex =
        def.kind === 'armor' ? 0x38e8ff : def.kind === 'medkit' ? 0x3de07b : 0xffb84d;

      const group = new THREE.Group();
      group.position.set(def.x, 0, def.z);

      const ringMat = new THREE.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.y = 0.025;
      group.add(ring);

      const icon = buildSupplyMesh(def.kind, hex);
      group.add(icon);

      scene.add(group);
      this.pickups.push({
        def,
        group,
        icon,
        ring,
        active: true,
        soloRespawnTimer: 0,
      });
    }
  }

  setWarmupVisible(_visible: boolean): void {
    // All living-world meshes are always mounted in scene for boot compileAsync
  }

  setPickupStates(states: boolean[]): void {
    for (let i = 0; i < this.pickups.length; i++) {
      const active = states[i] ?? true;
      this.pickups[i].active = active;
      this.pickups[i].group.visible = active;
    }
  }

  setPickupActive(id: number, active: boolean): void {
    const p = this.pickups[id];
    if (!p) return;
    p.active = active;
    p.group.visible = active;
    p.soloRespawnTimer = 0;
  }

  reset(): void {
    for (const p of this.pickups) {
      p.active = true;
      p.group.visible = true;
      p.soloRespawnTimer = 0;
    }
  }

  getActivePickups(): { id: number; kind: PickupKind; x: number; z: number }[] {
    const out: { id: number; kind: PickupKind; x: number; z: number }[] = [];
    for (const p of this.pickups) {
      if (p.active) {
        out.push({ id: p.def.id, kind: p.def.kind, x: p.def.x, z: p.def.z });
      }
    }
    return out;
  }

  /** Local pickup proximity check for Solo Warmup mode. */
  checkSoloPickups(
    px: number,
    pz: number,
    dt: number,
    onCollect: (kind: PickupKind) => boolean
  ): void {
    for (const p of this.pickups) {
      if (!p.active) {
        p.soloRespawnTimer -= dt;
        if (p.soloRespawnTimer <= 0) {
          p.active = true;
          p.group.visible = true;
        }
        continue;
      }
      const dx = px - p.def.x;
      const dz = pz - p.def.z;
      if (dx * dx + dz * dz <= 1.45 * 1.45) {
        if (onCollect(p.def.kind)) {
          p.active = false;
          p.group.visible = false;
          p.soloRespawnTimer = p.def.respawnSec;
        }
      }
    }
  }

  update(dt: number, elapsedSec: number): void {
    // 1. Rotate industrial amber warning beacons
    for (let i = 0; i < this.beacons.length; i++) {
      this.beacons[i].rotation.y = elapsedSec * (i === 0 ? 3.2 : -3.2);
    }

    // 2. Sway overhead banners in skylight draft
    for (const b of this.banners) {
      b.mesh.rotation.x = Math.sin(elapsedSec * 1.45 + b.phase) * 0.095;
      b.mesh.rotation.z = Math.cos(elapsedSec * 1.1 + b.phase) * 0.04;
    }

    // 3. Drift skylight atmospheric smoke wisps
    for (const w of this.wisps) {
      w.sprite.position.y += w.speed * dt;
      if (w.sprite.position.y > 5.5) {
        w.sprite.position.y = 0.6;
      }
      w.sprite.position.x = w.baseX + Math.sin(elapsedSec * 0.4 + w.phase) * 0.55;
      w.sprite.position.z = w.baseZ + Math.cos(elapsedSec * 0.35 + w.phase) * 0.45;
    }

    // 4. Slow subtle beacon spin & pulse on grounded supply cases
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (!p.active) continue;
      p.icon.rotation.y = elapsedSec * 0.45 + i;
      const pulse = 1.0 + Math.sin(elapsedSec * 4.2 + i) * 0.1;
      p.ring.scale.set(pulse, pulse, 1);
    }

    // 5. Periodic electrical short-circuit sparks
    this.sparkBurstTimer -= dt;
    if (this.sparkBurstTimer <= 0) {
      this.sparkBurstTimer = 1.4 + Math.random() * 2.4;
      const em = this.sparkEmitters[Math.floor(Math.random() * this.sparkEmitters.length)];
      for (let i = 0; i < 10; i++) {
        const s = this.sparks[this.sparkCursor];
        this.sparkCursor = (this.sparkCursor + 1) % MAX_ELEC_SPARKS;
        s.active = true;
        s.life = 0.25 + Math.random() * 0.35;
        s.pos.copy(em);
        s.vel.set(
          (Math.random() - 0.5) * 4.2,
          0.5 + Math.random() * 2.4,
          (Math.random() - 0.5) * 4.2
        );
      }
    }

    let dirty = false;
    for (let i = 0; i < MAX_ELEC_SPARKS; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      dirty = true;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        this.tmpDummy.scale.set(0, 0, 0);
        this.tmpDummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.tmpDummy.matrix);
      } else {
        s.vel.y -= 13.5 * dt;
        s.pos.addScaledVector(s.vel, dt);
        this.tmpDummy.position.copy(s.pos);
        this.tmpDummy.lookAt(
          s.pos.x + s.vel.x,
          s.pos.y + s.vel.y,
          s.pos.z + s.vel.z
        );
        this.tmpDummy.scale.setScalar(Math.min(1, s.life * 2.8));
        this.tmpDummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.tmpDummy.matrix);
      }
    }
    if (dirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
