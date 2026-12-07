import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { AssetStore } from '../engine/assets.ts';
import type { SimEngineHandle } from '../engine/wasmBridge.ts';
import { SoldierRigController } from './soldierRig.ts';
import type { BotSpawnDef } from './warehouseLayout.ts';

interface BotVisual {
  root: THREE.Group;
  rig: SoldierRigController;
  muzzleSprite: THREE.Sprite;
  flashTimer: number;
  lastFlinch: number;
  strideAccum: number;
  wasAlive: boolean;
}

interface SparkSlot {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  active: boolean;
}

const MAX_SPARKS = 96;

function createBotFlashTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  g.addColorStop(0, 'rgba(255, 240, 190, 1.0)');
  g.addColorStop(0.4, 'rgba(255, 145, 45, 0.75)');
  g.addColorStop(1, 'rgba(255, 80, 10, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

export class BotManager {
  private readonly visuals: BotVisual[] = [];
  private readonly hostileMuzzleLight: THREE.PointLight;
  private hostileLightTimer = 0;

  private readonly sparkMesh: THREE.InstancedMesh;
  private readonly sparks: SparkSlot[] = [];
  private sparkCursor = 0;
  private readonly tmpDummy = new THREE.Object3D();

  private constructor(scene: THREE.Scene) {
    this.hostileMuzzleLight = new THREE.PointLight(0xff9c3b, 0, 11, 1.75);
    this.hostileMuzzleLight.position.set(0, -50, 0);
    scene.add(this.hostileMuzzleLight);

    this.sparkMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.025, 0.025, 0.025),
      new THREE.MeshBasicMaterial({ color: 0xffb347 }),
      MAX_SPARKS
    );
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tmpDummy.scale.set(0, 0, 0);
    this.tmpDummy.updateMatrix();
    for (let i = 0; i < MAX_SPARKS; i++) {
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
  }

  static async create(
    scene: THREE.Scene,
    assets: AssetStore,
    spawns: BotSpawnDef[]
  ): Promise<BotManager> {
    const mgr = new BotManager(scene);
    const charAsset = await assets.loadCharacter('soldier.glb');
    const flashTex = createBotFlashTexture();

    charAsset.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
        obj.material = obj.material.clone();
        obj.material.color.multiplyScalar(0.58);
        obj.material.roughness = Math.min(1, obj.material.roughness * 1.15);
      }
    });

    for (let i = 0; i < spawns.length; i++) {
      const spawn = spawns[i];
      const root = new THREE.Group();
      root.position.set(spawn.pos[0], spawn.pos[1], spawn.pos[2]);

      const model = SkeletonUtils.clone(charAsset.scene);
      const rig = new SoldierRigController(model, charAsset.animations, root, null);

      const muzzleSprite = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: flashTex,
          transparent: true,
          opacity: 0.95,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
      muzzleSprite.position.set(0.15, 1.38, 0.48);
      muzzleSprite.scale.set(0.38, 0.38, 1);
      muzzleSprite.visible = false;
      root.add(muzzleSprite);

      scene.add(root);
      mgr.visuals.push({
        root,
        rig,
        muzzleSprite,
        flashTimer: 0,
        lastFlinch: 0,
        strideAccum: 0,
        wasAlive: true,
      });
    }

    return mgr;
  }

  setAllVisible(visible: boolean): void {
    for (const v of this.visuals) {
      v.root.visible = visible;
    }
    if (!visible) {
      this.hostileMuzzleLight.intensity = 0;
    }
  }

  setWarmupVisible(visible: boolean): void {
    for (const v of this.visuals) {
      if (v.flashTimer <= 0) {
        v.muzzleSprite.visible = visible;
      }
    }
  }

  spawnImpactSparks(x: number, y: number, z: number, isHeadshot: boolean): void {
    const count = isHeadshot ? 10 : 6;
    for (let i = 0; i < count; i++) {
      const s = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      s.active = true;
      s.life = 0.24 + Math.random() * 0.14;
      s.pos.set(x, y, z);
      s.vel.set(
        (Math.random() - 0.5) * 4.5,
        Math.random() * 3.2 + 0.5,
        (Math.random() - 0.5) * 4.5
      );
    }
  }

  update(
    sim: SimEngineHandle,
    dt: number,
    onBotFired: (distance: number, botX: number, botZ: number) => void,
    onBotFootstep?: (bx: number, by: number, bz: number, crouched: boolean) => void
  ): void {
    const px = sim.cam_x();
    const pz = sim.cam_z();

    const count = Math.min(this.visuals.length, sim.bot_count());
    for (let i = 0; i < count; i++) {
      const v = this.visuals[i];
      const bx = sim.bot_x(i);
      const by = sim.bot_y(i);
      const bz = sim.bot_z(i);
      const yaw = sim.bot_yaw(i);
      const state = sim.bot_state(i);
      const speed = sim.bot_move_speed(i);
      const flinch = sim.bot_flinch(i);
      const deathProg = sim.bot_death_progress(i);

      v.root.position.set(bx, by, bz);
      v.root.rotation.y = yaw;

      if (flinch > 0.65 && v.lastFlinch <= 0.65) {
        v.rig.triggerHit(false, i % 2 === 0 ? 1 : -1);
      }
      v.lastFlinch = flinch;

      const alive = state !== 4;
      if (v.wasAlive && !alive) {
        v.rig.triggerDeath(true, i % 2 === 0 ? 1 : -1);
      } else if (!v.wasAlive && alive) {
        v.rig.resetPose();
        v.strideAccum = 0;
      }
      v.wasAlive = alive;

      const aimPitch = alive ? Math.atan2(sim.cam_y() - (by + 1.5), Math.max(1.5, Math.hypot(bx - px, bz - pz))) : 0;

      v.rig.update({
        dt,
        speed,
        crouch: state === 2, // Cover peek slightly lowered stance
        aimPitch,
        lean: state === 2 ? (i % 2 === 0 ? 0.35 : -0.35) : 0,
        alive,
        deathProgress: deathProg,
        externalFlinch: flinch,
      });

      const dist = Math.hypot(bx - px, bz - pz);
      if (alive && speed > 0.65 && dist < 20) {
        v.strideAccum += speed * dt;
        if (v.strideAccum >= 2.05) {
          v.strideAccum = 0;
          onBotFootstep?.(bx, by, bz, state === 2);
        }
      }

      if (sim.take_bot_fired(i)) {
        v.flashTimer = 0.055;
        v.muzzleSprite.visible = true;
        v.rig.triggerFireRecoil();
        this.hostileMuzzleLight.position.set(
          bx + Math.sin(yaw) * 0.45,
          by + 1.4,
          bz + Math.cos(yaw) * 0.45
        );
        this.hostileLightTimer = 0.055;
        onBotFired(dist, bx, bz);
      }

      if (v.flashTimer > 0) {
        v.flashTimer = Math.max(0, v.flashTimer - dt);
        if (v.flashTimer <= 0) {
          v.muzzleSprite.visible = false;
        }
      }
    }

    if (this.hostileLightTimer > 0) {
      this.hostileLightTimer = Math.max(0, this.hostileLightTimer - dt);
      this.hostileMuzzleLight.intensity = (this.hostileLightTimer / 0.055) * 18.0;
    } else {
      this.hostileMuzzleLight.intensity = 0;
    }

    let sparksDirty = false;
    for (let i = 0; i < MAX_SPARKS; i++) {
      const s = this.sparks[i];
      if (!s.active) continue;
      sparksDirty = true;
      s.life -= dt;
      if (s.life <= 0) {
        s.active = false;
        this.tmpDummy.scale.set(0, 0, 0);
        this.tmpDummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.tmpDummy.matrix);
      } else {
        s.vel.y -= 9.8 * dt;
        s.pos.addScaledVector(s.vel, dt);
        this.tmpDummy.position.copy(s.pos);
        this.tmpDummy.rotation.set(0, 0, 0);
        this.tmpDummy.scale.setScalar(s.life * 3.5);
        this.tmpDummy.updateMatrix();
        this.sparkMesh.setMatrixAt(i, this.tmpDummy.matrix);
      }
    }
    if (sparksDirty) {
      this.sparkMesh.instanceMatrix.needsUpdate = true;
    }
  }
}
