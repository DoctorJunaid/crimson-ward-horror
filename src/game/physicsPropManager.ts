import * as THREE from 'three';
import { AssetStore } from '../engine/assets.ts';
import type { SimEngineHandle } from '../engine/wasmBridge.ts';

export type DynamicPropKind =
  | 'jerrycan'
  | 'old_tyre'
  | 'wet_floor_sign'
  | 'cardboard_box'
  | 'ammo_box';

export interface DynamicPropSpawnDef {
  kind: DynamicPropKind;
  pos: [number, number, number];
  rotY?: number;
}

export interface RegisteredPhysicsProp {
  x: number;
  y: number;
  z: number;
  hx: number;
  hy: number;
  hz: number;
  mass: number;
}

const PROP_MASS: Record<DynamicPropKind, number> = {
  jerrycan: 4.5,
  old_tyre: 8.5,
  wet_floor_sign: 2.8,
  cardboard_box: 2.2,
  ammo_box: 5.5,
};

export class PhysicsPropManager {
  readonly registeredDefs: RegisteredPhysicsProp[] = [];
  private readonly meshes: THREE.Group[] = [];

  private constructor() {}

  static async create(
    scene: THREE.Scene,
    assets: AssetStore,
    spawns: DynamicPropSpawnDef[]
  ): Promise<PhysicsPropManager> {
    const mgr = new PhysicsPropManager();

    const [jerrySrc, tyreSrc, signSrc, boxSrc, ammoSrc] = await Promise.all([
      assets.loadProp('jerrycan.glb'),
      assets.loadProp('old_tyre.glb'),
      assets.loadProp('wet_floor_sign.glb'),
      assets.loadProp('cardboard_box.glb'),
      assets.loadProp('ammo_box.glb'),
    ]);

    const sources: Record<DynamicPropKind, THREE.Group> = {
      jerrycan: jerrySrc,
      old_tyre: tyreSrc,
      wet_floor_sign: signSrc,
      cardboard_box: boxSrc,
      ammo_box: ammoSrc,
    };

    // Normalize each prop template so its local origin sits at its geometric center
    const halfExtentsMap = new Map<DynamicPropKind, THREE.Vector3>();
    for (const [kind, src] of Object.entries(sources) as [DynamicPropKind, THREE.Group][]) {
      src.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(src);
      const center = new THREE.Vector3();
      const size = new THREE.Vector3();
      box.getCenter(center);
      box.getSize(size);
      for (const child of src.children) {
        child.position.sub(center);
      }
      src.updateMatrixWorld(true);
      halfExtentsMap.set(
        kind,
        new THREE.Vector3(
          Math.max(0.08, size.x * 0.5),
          Math.max(0.08, size.y * 0.5),
          Math.max(0.08, size.z * 0.5)
        )
      );
    }

    for (const sp of spawns) {
      const mesh = sources[sp.kind].clone();
      const he = halfExtentsMap.get(sp.kind)!;
      const py = Math.max(sp.pos[1], he.y);
      mesh.position.set(sp.pos[0], py, sp.pos[2]);
      mesh.rotation.y = sp.rotY ?? 0;
      scene.add(mesh);
      mgr.meshes.push(mesh);
      mgr.registeredDefs.push({
        x: sp.pos[0],
        y: py,
        z: sp.pos[2],
        hx: he.x,
        hy: he.y,
        hz: he.z,
        mass: PROP_MASS[sp.kind],
      });
    }

    return mgr;
  }

  update(sim: SimEngineHandle): void {
    const count = Math.min(this.meshes.length, sim.prop_count());
    for (let i = 0; i < count; i++) {
      const m = this.meshes[i];
      m.position.set(sim.prop_x(i), sim.prop_y(i), sim.prop_z(i));
      m.rotation.set(sim.prop_rx(i), sim.prop_ry(i), sim.prop_rz(i));
    }
  }
}
