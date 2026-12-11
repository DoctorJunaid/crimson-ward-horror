import * as THREE from 'three';

const MAX_SPLATTERS = 140;
const MAX_SMEARS = 48;
const MAX_POOLS = 42;
const MAX_MIST = 64;

interface PoolSlot {
  x: number;
  y: number;
  z: number;
  rotY: number;
  radius: number;
  targetRadius: number;
  growing: boolean;
  isStatic: boolean;
  active: boolean;
}

interface MistSlot {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  active: boolean;
}

export class BloodFxManager {
  private readonly splatterMesh: THREE.InstancedMesh;
  private splatterCursor = 0;

  private readonly smearMesh: THREE.InstancedMesh;
  private smearCursor = 0;

  private readonly poolMesh: THREE.InstancedMesh;
  private readonly pools: PoolSlot[] = [];
  private poolCursor = 0;

  private readonly mists: MistSlot[] = [];
  private mistCursor = 0;

  private readonly tmpDummy = new THREE.Object3D();
  private readonly tmpLook = new THREE.Vector3();

  private constructor(
    scene: THREE.Scene,
    splatterTex: THREE.Texture,
    poolTex: THREE.Texture,
    smearTex: THREE.Texture
  ) {
    this.tmpDummy.scale.set(0, 0, 0);
    this.tmpDummy.updateMatrix();

    // Wet arterial directional splatters (walls & floor splashes)
    this.splatterMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(0.9, 0.9),
      new THREE.MeshStandardMaterial({
        map: splatterTex,
        color: 0xa8161a,
        roughness: 0.1,
        metalness: 0.04,
        transparent: true,
        alphaTest: 0.04,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
      MAX_SPLATTERS
    );
    this.splatterMesh.frustumCulled = false;
    this.splatterMesh.receiveShadow = true;
    for (let i = 0; i < MAX_SPLATTERS; i++) {
      this.splatterMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.splatterMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.splatterMesh);

    // Dragged handprints & asylum wall smears
    this.smearMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1.15, 1.15),
      new THREE.MeshStandardMaterial({
        map: smearTex,
        color: 0x8a1014,
        roughness: 0.24,
        metalness: 0.02,
        transparent: true,
        alphaTest: 0.04,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
      MAX_SMEARS
    );
    this.smearMesh.frustumCulled = false;
    this.smearMesh.receiveShadow = true;
    for (let i = 0; i < MAX_SMEARS; i++) {
      this.smearMesh.setMatrixAt(i, this.tmpDummy.matrix);
    }
    this.smearMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.smearMesh);

    // Glossy specular wet floor blood pools (reflects flashlight!)
    this.poolMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1.0, 1.0),
      new THREE.MeshStandardMaterial({
        map: poolTex,
        color: 0x9c0e12,
        roughness: 0.05,
        metalness: 0.08,
        transparent: true,
        alphaTest: 0.04,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
      }),
      MAX_POOLS
    );
    this.poolMesh.frustumCulled = false;
    this.poolMesh.receiveShadow = true;
    for (let i = 0; i < MAX_POOLS; i++) {
      this.poolMesh.setMatrixAt(i, this.tmpDummy.matrix);
      this.pools.push({
        x: 0,
        y: 0.042,
        z: 0,
        rotY: 0,
        radius: 0,
        targetRadius: 1,
        growing: false,
        isStatic: false,
        active: false,
      });
    }
    this.poolMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.poolMesh);

    // Directional fine arterial spray sprites (no cube particles)
    for (let i = 0; i < MAX_MIST; i++) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: splatterTex,
          color: 0x73080b,
          transparent: true,
          opacity: 0,
          depthWrite: false,
        })
      );
      sp.visible = false;
      sp.frustumCulled = false;
      scene.add(sp);
      this.mists.push({
        sprite: sp,
        vel: new THREE.Vector3(),
        age: 0,
        maxAge: 0.35,
        startScale: 0.2,
        active: false,
      });
    }
  }

  static async create(scene: THREE.Scene): Promise<BloodFxManager> {
    const loader = new THREE.TextureLoader();
    const load = (p: string) =>
      loader.loadAsync(p).then((t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.needsUpdate = true;
        return t;
      });
    const [splat, pool, smear] = await Promise.all([
      load('/assets/textures/blood_splatter.webp'),
      load('/assets/textures/blood_pool.webp'),
      load('/assets/textures/blood_smear.webp'),
    ]);
    return new BloodFxManager(scene, splat, pool, smear);
  }

  placeStaticSmear(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    scale = 1.0,
    rotZ = Math.random() * 0.6 - 0.3
  ): void {
    const idx = this.smearCursor;
    this.smearCursor = (this.smearCursor + 1) % MAX_SMEARS;
    this.tmpDummy.position.set(x + nx * 0.014, y + ny * 0.014, z + nz * 0.014);
    this.tmpLook.set(x + nx, y + ny, z + nz);
    this.tmpDummy.lookAt(this.tmpLook);
    this.tmpDummy.rotateZ(rotZ);
    this.tmpDummy.scale.setScalar(scale);
    this.tmpDummy.updateMatrix();
    this.smearMesh.setMatrixAt(idx, this.tmpDummy.matrix);
    this.smearMesh.instanceMatrix.needsUpdate = true;
  }

  placeStaticSplatter(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    scale = 1.0
  ): void {
    const idx = this.splatterCursor;
    this.splatterCursor = (this.splatterCursor + 1) % MAX_SPLATTERS;
    this.tmpDummy.position.set(x + nx * 0.014, y + ny * 0.014, z + nz * 0.014);
    this.tmpLook.set(x + nx, y + ny, z + nz);
    this.tmpDummy.lookAt(this.tmpLook);
    this.tmpDummy.rotateZ(Math.random() * Math.PI * 2);
    this.tmpDummy.scale.setScalar(scale);
    this.tmpDummy.updateMatrix();
    this.splatterMesh.setMatrixAt(idx, this.tmpDummy.matrix);
    this.splatterMesh.instanceMatrix.needsUpdate = true;
  }

  placeStaticPool(x: number, z: number, radius = 1.4): void {
    const idx = this.poolCursor;
    this.poolCursor = (this.poolCursor + 1) % MAX_POOLS;
    const p = this.pools[idx];
    p.active = true;
    p.growing = false;
    p.isStatic = true;
    p.x = x;
    p.y = 0.042;
    p.z = z;
    p.rotY = Math.random() * Math.PI * 2;
    p.radius = radius;
    p.targetRadius = radius;
    this.tmpDummy.position.set(x, 0.042, z);
    this.tmpDummy.rotation.set(-Math.PI * 0.5, 0, p.rotY);
    this.tmpDummy.scale.setScalar(radius);
    this.tmpDummy.updateMatrix();
    this.poolMesh.setMatrixAt(idx, this.tmpDummy.matrix);
    this.poolMesh.instanceMatrix.needsUpdate = true;
  }

  placeBloodTrail(x0: number, z0: number, x1: number, z1: number, steps = 5): void {
    for (let i = 0; i <= steps; i++) {
      const t = i / Math.max(1, steps);
      const px = x0 + (x1 - x0) * t + (Math.random() - 0.5) * 0.25;
      const pz = z0 + (z1 - z0) * t + (Math.random() - 0.5) * 0.25;
      this.placeStaticSplatter(px, 0.042, pz, 0, 1, 0, 0.7 + Math.random() * 0.55);
    }
  }

  spawnExpandingPool(x: number, y: number, z: number, targetRadius = 1.45): void {
    const idx = this.poolCursor;
    this.poolCursor = (this.poolCursor + 1) % MAX_POOLS;
    const p = this.pools[idx];
    p.active = true;
    p.growing = true;
    p.isStatic = false;
    p.x = x;
    p.y = Math.max(0.018, y + 0.018);
    p.z = z;
    p.rotY = Math.random() * Math.PI * 2;
    p.radius = 0.18;
    p.targetRadius = targetRadius;
  }

  spawnArterialBurst(
    x: number,
    y: number,
    z: number,
    dirX: number,
    dirY: number,
    dirZ: number,
    zone: 'head' | 'body' | 'legs',
    crippled = false
  ): void {
    const count = zone === 'head' ? 9 : crippled ? 8 : 5;
    const baseScale = zone === 'head' ? 0.34 : 0.24;
    for (let i = 0; i < count; i++) {
      const slot = this.mists[this.mistCursor];
      this.mistCursor = (this.mistCursor + 1) % MAX_MIST;
      slot.active = true;
      slot.age = 0;
      slot.maxAge = 0.24 + Math.random() * 0.2;
      slot.startScale = baseScale * (0.75 + Math.random() * 0.65);
      slot.sprite.position.set(x, y, z);
      slot.sprite.scale.setScalar(slot.startScale);
      slot.sprite.material.rotation = Math.random() * Math.PI * 2;
      slot.sprite.material.color.setHex(i % 2 === 0 ? 0x850b0f : 0x520406);
      slot.sprite.material.opacity = 0.85;
      slot.sprite.visible = true;
      const spd = zone === 'head' ? 3.8 : 2.6;
      slot.vel.set(
        dirX * spd + (Math.random() - 0.5) * 1.9,
        dirY * spd * 0.6 + (zone === 'legs' ? 0.4 : 0.8) + Math.random() * 1.4,
        dirZ * spd + (Math.random() - 0.5) * 1.9
      );
    }

    // Floor arterial spatter slightly downstream of exit direction
    const floorX = x + dirX * (0.55 + Math.random() * 0.8);
    const floorZ = z + dirZ * (0.55 + Math.random() * 0.8);
    this.placeStaticSplatter(
      floorX,
      0.018,
      floorZ,
      0,
      1,
      0,
      (zone === 'head' ? 0.95 : 0.68) + Math.random() * 0.35
    );
  }

  setWarmupVisible(visible: boolean): void {
    const slot = this.mists[0];
    if (slot && !slot.active) {
      slot.sprite.visible = visible;
      if (visible) {
        slot.sprite.position.set(0, -35, 0);
        slot.sprite.scale.setScalar(0.3);
        slot.sprite.material.opacity = 0.25;
      }
    }
  }

  resetRuntime(): void {
    this.tmpDummy.scale.set(0, 0, 0);
    this.tmpDummy.updateMatrix();
    for (let i = 0; i < MAX_POOLS; i++) {
      if (this.pools[i].active && !this.pools[i].isStatic) {
        this.pools[i].active = false;
        this.pools[i].growing = false;
        this.poolMesh.setMatrixAt(i, this.tmpDummy.matrix);
      }
    }
    this.poolMesh.instanceMatrix.needsUpdate = true;
    for (const m of this.mists) {
      m.active = false;
      m.sprite.visible = false;
    }
  }

  update(dt: number): void {
    let poolDirty = false;
    for (let i = 0; i < MAX_POOLS; i++) {
      const p = this.pools[i];
      if (!p.active || !p.growing) continue;
      p.radius += (p.targetRadius - p.radius) * Math.min(1, dt * 1.35);
      this.tmpDummy.position.set(p.x, p.y, p.z);
      this.tmpDummy.rotation.set(-Math.PI * 0.5, 0, p.rotY);
      this.tmpDummy.scale.setScalar(p.radius);
      this.tmpDummy.updateMatrix();
      this.poolMesh.setMatrixAt(i, this.tmpDummy.matrix);
      poolDirty = true;
      if (Math.abs(p.targetRadius - p.radius) < 0.015) {
        p.growing = false;
      }
    }
    if (poolDirty) {
      this.poolMesh.instanceMatrix.needsUpdate = true;
    }

    for (let i = 0; i < MAX_MIST; i++) {
      const m = this.mists[i];
      if (!m.active) continue;
      m.age += dt;
      const t = m.age / m.maxAge;
      if (t >= 1) {
        m.active = false;
        m.sprite.visible = false;
      } else {
        m.vel.y -= 7.8 * dt;
        m.sprite.position.addScaledVector(m.vel, dt);
        if (m.sprite.position.y < 0.04) m.sprite.position.y = 0.04;
        const sc = m.startScale * (1 + t * 1.35);
        m.sprite.scale.setScalar(sc);
        m.sprite.material.opacity = (1 - t) * 0.82;
      }
    }
  }
}
