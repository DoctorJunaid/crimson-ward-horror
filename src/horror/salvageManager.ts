import * as THREE from 'three';

interface SalvageDropSlot {
  group: THREE.Group;
  halo: THREE.Sprite;
  active: boolean;
  amount: number;
  x: number;
  z: number;
  age: number;
  bobPhase: number;
}

const STATIC_SALVAGE_CACHES: readonly { x: number; z: number; amount: number }[] = [
  { x: -5.4, z: 30.5, amount: 3 }, // Courtyard West Alcove
  { x: 10.6, z: -19.5, amount: 3 }, // Foyer NE Reception
  { x: 26.8, z: -21.2, amount: 3 }, // Ward B North Cell
  { x: 46.8, z: -12.0, amount: 3 }, // Ward B East Hall
  { x: -31.0, z: -20.8, amount: 3 }, // Surgery North Theatre
  { x: -11.5, z: -42.0, amount: 4 }, // North Morgue West Slab
];

function createAmberGlintTexture(): THREE.CanvasTexture {
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255, 224, 152, 0.95)');
  g.addColorStop(0.35, 'rgba(201, 138, 59, 0.55)');
  g.addColorStop(1, 'rgba(140, 74, 18, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pooled 3D Salvage Parts manager (corpse drops + high-risk Asylum toolboxes).
 * Pre-allocates all meshes at boot so enemy kills incur zero runtime geometry allocations.
 */
export class SalvageManager {
  private readonly slots: SalvageDropSlot[] = [];

  constructor(scene: THREE.Scene) {
    const pouchGeo = new THREE.BoxGeometry(0.24, 0.12, 0.18);
    const claspGeo = new THREE.BoxGeometry(0.08, 0.135, 0.19);
    const pouchMat = new THREE.MeshStandardMaterial({
      color: 0x3b352c,
      roughness: 0.72,
      metalness: 0.35,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xc98a3b,
      emissive: 0x6e4312,
      emissiveIntensity: 0.65,
      roughness: 0.38,
      metalness: 0.75,
    });
    const glintTex = createAmberGlintTexture();

    const poolSize = 36;
    for (let i = 0; i < poolSize; i++) {
      const group = new THREE.Group();
      const body = new THREE.Mesh(pouchGeo, pouchMat);
      body.position.y = 0.08;
      group.add(body);
      const clasp = new THREE.Mesh(claspGeo, brassMat);
      clasp.position.y = 0.08;
      group.add(clasp);

      const haloMat = new THREE.SpriteMaterial({
        map: glintTex,
        color: 0xdba04a,
        transparent: true,
        opacity: 0.55,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.position.set(0, 0.24, 0);
      halo.scale.set(0.52, 0.52, 1);
      group.add(halo);

      group.visible = false;
      scene.add(group);
      this.slots.push({
        group,
        halo,
        active: false,
        amount: 0,
        x: 0,
        z: 0,
        age: 0,
        bobPhase: i * 0.91,
      });
    }

    this.reset();
  }

  reset(): void {
    for (const s of this.slots) {
      s.active = false;
      s.amount = 0;
      s.group.visible = false;
    }
    for (const c of STATIC_SALVAGE_CACHES) {
      this.spawnDrop(c.x, c.z, c.amount, true);
    }
  }

  spawnDrop(x: number, z: number, amount: number, settled = false): void {
    if (amount <= 0) return;
    let slot = this.slots.find((s) => !s.active);
    if (!slot) {
      // Recycle oldest drop if pool is full
      slot = this.slots.reduce((a, b) => (a.age > b.age ? a : b));
    }
    slot.active = true;
    slot.amount = amount;
    slot.x = x;
    slot.z = z;
    slot.age = settled ? 1.0 : 0.0;
    slot.group.position.set(x, 0, z);
    slot.group.visible = true;
  }

  update(
    dt: number,
    elapsed: number,
    px: number,
    pz: number,
    onCollect: (amount: number) => void
  ): void {
    const collectRadiusSq = 1.9 * 1.9;
    for (let i = 0; i < this.slots.length; i++) {
      const s = this.slots[i];
      if (!s.active) continue;
      s.age += dt;

      // Short physical pop arc on enemy drop
      const popY = s.age < 0.36 ? Math.sin((s.age / 0.36) * Math.PI) * 0.42 : 0;
      s.group.position.set(s.x, popY, s.z);
      s.group.rotation.y = elapsed * 0.9 + s.bobPhase;

      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 4.2 + s.bobPhase);
      s.halo.material.opacity = 0.32 + pulse * 0.34;
      const sc = 0.44 + pulse * 0.16;
      s.halo.scale.set(sc, sc, 1);

      const dx = s.x - px;
      const dz = s.z - pz;
      if (dx * dx + dz * dz <= collectRadiusSq) {
        const amt = s.amount;
        s.active = false;
        s.amount = 0;
        s.group.visible = false;
        onCollect(amt);
      }
    }
  }
}
