import * as THREE from 'three';
import type { SharedFxLight } from '../engine/fxLightPool.ts';
import { AsylumTrapsState } from '../core/asylumTraps.ts';
import { OilSlicksState } from '../core/fireMechanics.ts';
import { SafePuzzlesState } from '../core/safePuzzles.ts';
import type { PhantomSighting } from '../core/setpieceDirector.ts';
import type { EndlessSupplyDrop } from '../core/endlessMode.ts';
import type { SimEngineHandle } from '../engine/wasmBridge.ts';

interface ShardParticle {
  mesh: THREE.Mesh;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  life: number;
}

interface FlameCluster {
  group: THREE.Group;
  cones: THREE.Mesh[];
}

export class EnjoymentWorldManager {
  readonly traps = new AsylumTrapsState();
  readonly safes = new SafePuzzlesState();
  readonly oils = new OilSlicksState();

  private readonly root = new THREE.Group();
  private readonly lightTubes: THREE.Mesh[] = [];
  private readonly glassGroups: THREE.Group[] = [];
  private readonly shutterGates: THREE.Group[] = [];
  private readonly shutterSwitchLeds: THREE.Mesh[] = [];
  private readonly safeDoors: THREE.Group[] = [];
  private readonly safeLeds: THREE.Mesh[] = [];
  private readonly oilMeshes: THREE.Mesh[] = [];
  private readonly oilFlames: FlameCluster[] = [];

  private readonly shards: ShardParticle[] = [];
  private readonly shardGeo = new THREE.TetrahedronGeometry(0.11, 0);
  private readonly glassShardMat = new THREE.MeshStandardMaterial({
    color: 0xaec2c8,
    roughness: 0.14,
    metalness: 0.25,
    transparent: true,
    opacity: 0.78,
  });
  private readonly sparkMat = new THREE.MeshBasicMaterial({ color: 0xffc864 });

  // Dynamic burning-zombie fire visuals (2 reusable flame attachments so burning infected light dark halls!)
  private readonly zombieFlames: FlameCluster[] = [];

  // Corridor Phantom Silhouette
  private readonly phantomGroup = new THREE.Group();
  private readonly phantomMat: THREE.MeshStandardMaterial;

  // Endless Mode Emergency Supply Crate & Shared Transient FX Light Arbiter
  private readonly supplyGroup = new THREE.Group();
  private readonly fxLight: SharedFxLight;
  private readonly supplyBeaconMat: THREE.MeshStandardMaterial;

  // Dirty-checking state caches to skip redundant per-frame updates
  private lastBlackoutActive = false;
  private readonly lastShutterStates: string[] = [];
  private burnScanTimer = 0;
  private burnSafetyTick = 0;

  constructor(scene: THREE.Scene, sim: SimEngineHandle, fxLight: SharedFxLight) {
    this.fxLight = fxLight;
    scene.add(this.root);

    const ironMat = new THREE.MeshStandardMaterial({
      color: 0x262a2e,
      roughness: 0.62,
      metalness: 0.78,
    });
    const darkIronMat = new THREE.MeshStandardMaterial({
      color: 0x16181b,
      roughness: 0.74,
      metalness: 0.65,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xb68a42,
      roughness: 0.34,
      metalness: 0.85,
    });

    // 1. Shootable Overhead Fluorescent Light Fixtures
    const housingGeo = new THREE.BoxGeometry(1.45, 0.11, 0.32);
    const tubeGeo = new THREE.CylinderGeometry(0.036, 0.036, 1.32, 8);
    tubeGeo.rotateZ(Math.PI / 2);
    for (const l of this.traps.lights) {
      const g = new THREE.Group();
      g.position.set(l.x, l.y, l.z);
      const housing = new THREE.Mesh(housingGeo, ironMat);
      housing.position.y = 0.07;
      g.add(housing);

      const tubeMat = new THREE.MeshStandardMaterial({
        color: 0xe6e0cc,
        emissive: 0xd9c28c,
        emissiveIntensity: 1.55,
        roughness: 0.25,
      });
      const tube = new THREE.Mesh(tubeGeo, tubeMat);
      tube.position.y = -0.02;
      g.add(tube);
      this.lightTubes.push(tube);
      this.root.add(g);
    }

    // 2. Breakable Ward Observation Glass Panes (backed by real sim colliders)
    const paneMat = new THREE.MeshStandardMaterial({
      color: 0x7b969c,
      roughness: 0.12,
      metalness: 0.18,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    for (const gl of this.traps.glasses) {
      gl.colliderId = sim.add_collider(
        gl.x - gl.halfW,
        0.1,
        gl.z - gl.halfD,
        gl.x + gl.halfW,
        gl.y + gl.halfH,
        gl.z + gl.halfD
      );
      const g = new THREE.Group();
      g.position.set(gl.x, gl.y, gl.z);

      // Composite steel window frame + mullion + tinted glass sheet
      const pane = new THREE.Mesh(
        new THREE.BoxGeometry(gl.halfW * 2 - 0.12, gl.halfH * 2 - 0.12, 0.04),
        paneMat
      );
      g.add(pane);
      const topBar = new THREE.Mesh(new THREE.BoxGeometry(gl.halfW * 2, 0.09, 0.12), ironMat);
      topBar.position.y = gl.halfH;
      const botBar = new THREE.Mesh(new THREE.BoxGeometry(gl.halfW * 2, 0.11, 0.14), ironMat);
      botBar.position.y = -gl.halfH;
      const leftBar = new THREE.Mesh(new THREE.BoxGeometry(0.09, gl.halfH * 2, 0.12), ironMat);
      leftBar.position.x = -gl.halfW;
      const rightBar = new THREE.Mesh(new THREE.BoxGeometry(0.09, gl.halfH * 2, 0.12), ironMat);
      rightBar.position.x = gl.halfW;
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.05, gl.halfH * 2, 0.09), darkIronMat);
      g.add(topBar, botBar, leftBar, rightBar, mullion);
      this.glassGroups.push(g);
      this.root.add(g);
    }

    // 3. Slam-Shut Steel Security Shutters + Wall Switches
    const stripeMat = new THREE.MeshStandardMaterial({
      color: 0xb67b2a,
      roughness: 0.55,
      metalness: 0.3,
    });
    for (const sh of this.traps.shutters) {
      sh.colliderId = sim.add_collider(
        sh.x - sh.halfW,
        0,
        sh.z - sh.halfD,
        sh.x + sh.halfW,
        3.2,
        sh.z + sh.halfD
      );
      sim.set_collider_enabled(sh.colliderId, false);

      const gate = new THREE.Group();
      gate.position.set(sh.x, 3.35, sh.z); // starts raised above doorway lintel
      const w = sh.halfW * 2;
      const d = sh.halfD * 2;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(w, 3.1, d), darkIronMat);
      slab.position.y = 1.55;
      gate.add(slab);
      // Ribbed horizontal bars & hazard bar
      for (let r = 0; r < 4; r++) {
        const rib = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.05, 0.08, d + 0.05),
          r === 0 ? stripeMat : ironMat
        );
        rib.position.y = 0.25 + r * 0.78;
        gate.add(rib);
      }
      this.shutterGates.push(gate);
      this.root.add(gate);

      // Wall-mounted shutter switch pedestal
      const swGroup = new THREE.Group();
      swGroup.position.set(sh.switchX, 0, sh.switchZ);
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.32, 0.16), darkIronMat);
      post.position.y = 0.66;
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.34, 0.18), ironMat);
      box.position.y = 1.32;
      const ledMat = new THREE.MeshStandardMaterial({
        color: 0xc98a3b,
        emissive: 0xc98a3b,
        emissiveIntensity: 1.4,
        roughness: 0.3,
      });
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 0.2), ledMat);
      led.position.y = 1.36;
      swGroup.add(post, box, led);
      this.shutterSwitchLeds.push(led);
      this.root.add(swGroup);
    }

    // 4. Composite 3D Combination Safes + Clue Plaques
    for (const sf of this.safes.safes) {
      const safeGroup = new THREE.Group();
      safeGroup.position.set(sf.x, 0, sf.z);
      safeGroup.rotation.y = sf.rotY;

      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.12, 0.74), darkIronMat);
      plinth.position.y = 0.06;
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.86, 0.68), ironMat);
      body.position.y = 0.55;
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.06, 0.72), darkIronMat);
      trim.position.y = 0.99;

      // Hinged door pivoted on left edge
      const doorPivot = new THREE.Group();
      doorPivot.position.set(-0.34, 0.55, 0.35);
      const doorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.76, 0.06), darkIronMat);
      doorMesh.position.x = 0.34;
      const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.05, 12), brassMat);
      dial.rotation.x = Math.PI / 2;
      dial.position.set(0.38, 0.04, 0.04);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.05), brassMat);
      handle.position.set(0.56, 0.0, 0.05);
      const ledMat = new THREE.MeshStandardMaterial({
        color: 0xc98a3b,
        emissive: 0xc98a3b,
        emissiveIntensity: 1.6,
        roughness: 0.25,
      });
      const led = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.09, 0.04), ledMat);
      led.position.set(0.38, 0.24, 0.04);
      doorPivot.add(doorMesh, dial, handle, led);

      safeGroup.add(plinth, body, trim, doorPivot);
      this.safeDoors.push(doorPivot);
      this.safeLeds.push(led);
      this.root.add(safeGroup);

      // Clue clipboard / stand nearby
      const clueStand = new THREE.Group();
      clueStand.position.set(sf.clueX, 0, sf.clueZ);
      const standBase = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.86, 0.36), darkIronMat);
      standBase.position.y = 0.43;
      const paper = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.03, 0.42),
        new THREE.MeshStandardMaterial({
          color: 0xd4cbb8,
          emissive: 0x4f3b19,
          emissiveIntensity: 0.55,
          roughness: 0.8,
        })
      );
      paper.position.y = 0.88;
      clueStand.add(standBase, paper);
      this.root.add(clueStand);
    }

    // 5. Oil Slick Pools + Dynamic Flame Clusters
    const oilMat = new THREE.MeshStandardMaterial({
      color: 0x0b0c10,
      roughness: 0.09,
      metalness: 0.65,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    for (const oil of this.oils.slicks) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(oil.radius, 18), oilMat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(oil.x, 0.025, oil.z);
      this.oilMeshes.push(disc);
      this.root.add(disc);

      const fc = this.createFlameCluster(5, oil.radius * 0.55);
      fc.group.position.set(oil.x, 0.05, oil.z);
      fc.group.visible = false;
      this.oilFlames.push(fc);
      this.root.add(fc.group);
    }

    // 2 Reusable Burning-Zombie Flame Clusters (turns burning enemies into moving corridor torches!)
    for (let i = 0; i < 2; i++) {
      const zf = this.createFlameCluster(3, 0.28);
      zf.group.visible = false;
      this.zombieFlames.push(zf);
      this.root.add(zf.group);
    }

    // 6. Corridor Phantom Silhouette (multi-part eerie figure)
    this.phantomMat = new THREE.MeshStandardMaterial({
      color: 0x090a0d,
      emissive: 0x1b0b0c,
      emissiveIntensity: 0.35,
      roughness: 0.9,
      transparent: true,
      opacity: 0.82,
    });
    const pTorso = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 1.35, 10), this.phantomMat);
    pTorso.position.y = 0.92;
    const pHead = new THREE.Mesh(new THREE.SphereGeometry(0.145, 10, 8), this.phantomMat);
    pHead.position.y = 1.72;
    const pShoulders = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.16, 0.22), this.phantomMat);
    pShoulders.position.y = 1.48;
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0xcfc8ba });
    const eyeL = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), eyeMat);
    eyeL.position.set(-0.045, 1.74, 0.13);
    const eyeR = new THREE.Mesh(new THREE.SphereGeometry(0.018, 6, 6), eyeMat);
    eyeR.position.set(0.045, 1.74, 0.13);
    this.phantomGroup.add(pTorso, pHead, pShoulders, eyeL, eyeR);
    this.phantomGroup.visible = false;
    this.root.add(this.phantomGroup);

    // 7. Endless Mode Emergency Supply Crate
    const crateMat = new THREE.MeshStandardMaterial({
      color: 0x3b4432,
      roughness: 0.64,
      metalness: 0.28,
    });
    const crateBox = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.56, 0.64), crateMat);
    crateBox.position.y = 0.28;
    const crateBandL = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.58, 0.66), ironMat);
    crateBandL.position.set(-0.28, 0.28, 0);
    const crateBandR = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.58, 0.66), ironMat);
    crateBandR.position.set(0.28, 0.28, 0);
    this.supplyBeaconMat = new THREE.MeshStandardMaterial({
      color: 0xc98a3b,
      emissive: 0xc98a3b,
      emissiveIntensity: 1.8,
      roughness: 0.25,
    });
    const crateBeacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.09, 0.16, 10),
      this.supplyBeaconMat
    );
    crateBeacon.position.y = 0.64;
    this.supplyGroup.add(crateBox, crateBandL, crateBandR, crateBeacon);
    this.supplyGroup.visible = false;
    this.root.add(this.supplyGroup);
  }

  private createFlameCluster(coneCount: number, spreadRadius: number): FlameCluster {
    const group = new THREE.Group();
    const cones: THREE.Mesh[] = [];
    const outerMat = new THREE.MeshBasicMaterial({
      color: 0xff5a18,
      transparent: true,
      opacity: 0.84,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0xffcc55,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let i = 0; i < coneCount; i++) {
      const a = (i / coneCount) * Math.PI * 2;
      const r = i === 0 ? 0 : spreadRadius * (0.55 + (i % 2) * 0.35);
      const h = i === 0 ? 1.05 : 0.72 + (i % 3) * 0.18;
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(0.22 + (i === 0 ? 0.1 : 0), h, 6),
        i % 2 === 0 ? outerMat : innerMat
      );
      cone.position.set(Math.cos(a) * r, h * 0.45, Math.sin(a) * r);
      group.add(cone);
      cones.push(cone);
    }
    return { group, cones };
  }

  spawnShards(x: number, y: number, z: number, count: number, isSpark: boolean): void {
    const mat = isSpark ? this.sparkMat : this.glassShardMat;
    for (let i = 0; i < count; i++) {
      if (this.shards.length >= 42) break;
      const mesh = new THREE.Mesh(this.shardGeo, mat);
      mesh.position.set(x + (Math.random() - 0.5) * 0.4, y + (Math.random() - 0.5) * 0.3, z + (Math.random() - 0.5) * 0.4);
      const s = isSpark ? 0.35 + Math.random() * 0.3 : 0.65 + Math.random() * 0.7;
      mesh.scale.setScalar(s);
      this.root.add(mesh);
      this.shards.push({
        mesh,
        vx: (Math.random() - 0.5) * 4.5,
        vy: 1.0 + Math.random() * 2.8,
        vz: (Math.random() - 0.5) * 4.5,
        rx: (Math.random() - 0.5) * 14,
        ry: (Math.random() - 0.5) * 14,
        life: isSpark ? 0.45 + Math.random() * 0.25 : 1.1 + Math.random() * 0.5,
      });
    }
  }

  reset(sim: SimEngineHandle): void {
    this.traps.reset();
    this.safes.reset();
    this.oils.reset();

    for (let i = 0; i < this.traps.lights.length; i++) {
      const m = this.lightTubes[i].material as THREE.MeshStandardMaterial;
      m.emissiveIntensity = 1.55;
      this.lightTubes[i].visible = true;
    }
    for (let i = 0; i < this.traps.glasses.length; i++) {
      this.glassGroups[i].visible = true;
      if (this.traps.glasses[i].colliderId >= 0) {
        sim.set_collider_enabled(this.traps.glasses[i].colliderId, true);
      }
    }
    for (let i = 0; i < this.traps.shutters.length; i++) {
      this.shutterGates[i].position.y = 3.35;
      if (this.traps.shutters[i].colliderId >= 0) {
        sim.set_collider_enabled(this.traps.shutters[i].colliderId, false);
      }
    }
    for (let i = 0; i < this.safes.safes.length; i++) {
      this.safeDoors[i].rotation.y = 0;
      const m = this.safeLeds[i].material as THREE.MeshStandardMaterial;
      m.color.setHex(0xc98a3b);
      m.emissive.setHex(0xc98a3b);
    }
    for (let i = 0; i < this.oilFlames.length; i++) {
      this.oilFlames[i].group.visible = false;
      this.oilMeshes[i].visible = true;
    }
    for (const zf of this.zombieFlames) {
      zf.group.visible = false;
    }
    this.phantomGroup.visible = false;
    this.supplyGroup.visible = false;
    this.lastBlackoutActive = false;
    this.lastShutterStates.length = 0;
    this.burnScanTimer = 0;
  }

  notifyIncendiaryFired(): void {
    this.burnScanTimer = Math.max(this.burnScanTimer, 7.0);
  }

  syncLightShattered(index: number): void {
    const tube = this.lightTubes[index];
    if (!tube) return;
    tube.visible = false;
    const l = this.traps.lights[index];
    this.spawnShards(l.x, l.y - 0.05, l.z, 10, true);
  }

  syncGlassBroken(index: number, sim: SimEngineHandle): void {
    const gl = this.traps.glasses[index];
    if (!gl) return;
    this.glassGroups[index].visible = false;
    if (gl.colliderId >= 0) {
      sim.set_collider_enabled(gl.colliderId, false);
    }
    this.spawnShards(gl.x, gl.y, gl.z, 14, false);
  }

  syncShutterState(index: number, sim: SimEngineHandle): void {
    const sh = this.traps.shutters[index];
    if (!sh || sh.colliderId < 0) return;
    sim.set_collider_enabled(sh.colliderId, sh.state === 'closed');
  }

  update(
    dt: number,
    elapsedSec: number,
    sim: SimEngineHandle,
    phantom: PhantomSighting,
    supplyDrop: EndlessSupplyDrop,
    blackoutActive: boolean
  ): { openedShutters: number[] } {
    const trapRes = this.traps.update(dt);
    const openedShutters: number[] = [];
    for (const s of trapRes.openedShutters) {
      const idx = this.traps.shutters.indexOf(s);
      if (idx >= 0) {
        this.syncShutterState(idx, sim);
        openedShutters.push(idx);
      }
    }

    // Animate security shutters & switch LEDs only when transitioning/state changes
    for (let i = 0; i < this.traps.shutters.length; i++) {
      const s = this.traps.shutters[i];
      const targetY = 3.35 * (1 - s.closedRatio);
      if (Math.abs(this.shutterGates[i].position.y - targetY) > 0.0005) {
        this.shutterGates[i].position.y = targetY;
      }
      if (this.lastShutterStates[i] !== s.state) {
        this.lastShutterStates[i] = s.state;
        if (s.colliderId >= 0) {
          sim.set_collider_enabled(s.colliderId, s.state === 'closed');
        }
        const ledMat = this.shutterSwitchLeds[i].material as THREE.MeshStandardMaterial;
        if (s.state === 'closed') {
          ledMat.color.setHex(0x9e1b20);
          ledMat.emissive.setHex(0x9e1b20);
        } else if (s.state === 'cooldown') {
          ledMat.color.setHex(0x4b463d);
          ledMat.emissive.setHex(0x22201c);
        } else {
          ledMat.color.setHex(0xc98a3b);
          ledMat.emissive.setHex(0xc98a3b);
        }
      }
    }

    // Dim unbroken overhead fluorescent tubes only when blackout state toggles
    if (blackoutActive !== this.lastBlackoutActive) {
      this.lastBlackoutActive = blackoutActive;
      for (let i = 0; i < this.traps.lights.length; i++) {
        if (this.traps.lights[i].shattered) continue;
        const m = this.lightTubes[i].material as THREE.MeshStandardMaterial;
        m.emissiveIntensity = blackoutActive ? 0.08 : 1.55;
      }
    }

    // Animate opened safe doors smoothly until settled
    for (let i = 0; i < this.safes.safes.length; i++) {
      const sf = this.safes.safes[i];
      if (!sf.opened) continue;
      const door = this.safeDoors[i];
      if (Math.abs(-1.75 - door.rotation.y) > 0.002) {
        door.rotation.y += (-1.75 - door.rotation.y) * Math.min(1, dt * 6);
        const m = this.safeLeds[i].material as THREE.MeshStandardMaterial;
        m.color.setHex(0x4f9b57);
        m.emissive.setHex(0x3a8242);
      }
    }

    // Step burning oil slicks & ignite zombies walking through them!
    let lightIntensity = 0;
    let lightX = 0;
    let lightY = -40;
    let lightZ = 0;
    let lightHex = 0xff7426;
    let anyOilBurning = false;

    const burningOils = this.oils.update(dt);
    for (let i = 0; i < this.oils.slicks.length; i++) {
      const oil = this.oils.slicks[i];
      const fc = this.oilFlames[i];
      if (oil.burning) {
        anyOilBurning = true;
        this.burnScanTimer = Math.max(this.burnScanTimer, 7.0);
        fc.group.visible = true;
        const flick = 0.8 + Math.sin(elapsedSec * 24 + i * 2.1) * 0.22;
        const oilInt = 4.6 * flick * Math.min(1, oil.burnTimerSec / 2.0);
        if (oilInt > lightIntensity) {
          lightIntensity = oilInt;
          lightX = oil.x;
          lightY = 0.95;
          lightZ = oil.z;
          lightHex = 0xff7426;
        }
        for (let c = 0; c < fc.cones.length; c++) {
          const sy = 0.75 + Math.sin(elapsedSec * 19 + c * 1.9 + i) * 0.35;
          fc.cones[c].scale.set(1, sy * Math.min(1, oil.burnTimerSec / 1.5), 1);
          fc.cones[c].rotation.y = elapsedSec * 3.5 + c;
        }
        sim.ignite_bots_in_radius?.(oil.x, oil.z, oil.radius + 0.35, 5.0);
      } else {
        fc.group.visible = false;
        if (oil.consumed) {
          this.oilMeshes[i].visible = false;
        }
      }
    }
    void burningOils;

    // Attach dynamic fire visuals to up to 2 burning infected (skip 64-bot scan when calm except 1-in-10 safety check)
    if (this.burnScanTimer > 0) {
      this.burnScanTimer = Math.max(0, this.burnScanTimer - dt);
    }
    this.burnSafetyTick = (this.burnSafetyTick + 1) % 10;
    let attachedFlames = 0;
    if (anyOilBurning || this.burnScanTimer > 0 || this.burnSafetyTick === 0) {
      const bCount = sim.bot_count();
      for (let bi = 0; bi < bCount && attachedFlames < this.zombieFlames.length; bi++) {
        if (sim.bot_state(bi) === 4) continue;
        if (sim.bot_burning?.(bi)) {
          this.burnScanTimer = Math.max(this.burnScanTimer, 1.5);
          const zf = this.zombieFlames[attachedFlames++];
          const bx = sim.bot_x(bi);
          const by = sim.bot_y(bi) + 0.72;
          const bz = sim.bot_z(bi);
          zf.group.visible = true;
          zf.group.position.set(bx, by, bz);
          const zInt = 3.4 + Math.sin(elapsedSec * 28 + bi) * 0.9;
          if (zInt > lightIntensity) {
            lightIntensity = zInt;
            lightX = bx;
            lightY = by + 0.45;
            lightZ = bz;
            lightHex = 0xff7426;
          }
          for (let c = 0; c < zf.cones.length; c++) {
            zf.cones[c].scale.set(0.85, 0.7 + Math.sin(elapsedSec * 22 + c * 2) * 0.32, 0.85);
          }
        }
      }
    }
    for (let k = attachedFlames; k < this.zombieFlames.length; k++) {
      this.zombieFlames[k].group.visible = false;
    }

    // Update Phantom Corridor Silhouette
    if (phantom.active || phantom.vanishFlash > 0.02) {
      this.phantomGroup.visible = true;
      this.phantomGroup.position.set(phantom.x, phantom.y, phantom.z);
      this.phantomGroup.rotation.y = phantom.yaw;
      if (phantom.active) {
        this.phantomMat.opacity = 0.82;
        this.phantomGroup.scale.set(1, 1 + Math.sin(elapsedSec * 3.2) * 0.03, 1);
      } else {
        this.phantomMat.opacity = phantom.vanishFlash * 0.7;
        const stretch = 1 + (1 - phantom.vanishFlash) * 0.45;
        this.phantomGroup.scale.set(1 / stretch, stretch, 1 / stretch);
      }
    } else {
      this.phantomGroup.visible = false;
    }

    // Update Endless Supply Crate
    if (supplyDrop.active) {
      this.supplyGroup.visible = true;
      this.supplyGroup.position.set(supplyDrop.x, 0, supplyDrop.z);
      const sInt = 2.4 + Math.sin(elapsedSec * 7.5) * 1.1;
      if (sInt > lightIntensity) {
        lightIntensity = sInt;
        lightX = supplyDrop.x;
        lightY = 1.05;
        lightZ = supplyDrop.z;
        lightHex = 0xffaa44;
      }
      this.supplyBeaconMat.emissiveIntensity = 1.4 + Math.sin(elapsedSec * 7.5) * 0.6;
    } else {
      this.supplyGroup.visible = false;
    }

    if (lightIntensity > 0.01) {
      this.fxLight.submit(10, lightX, lightY, lightZ, lightHex, lightIntensity, 12.5, 1.8);
    }

    // Step glass/spark shard physics
    for (let i = this.shards.length - 1; i >= 0; i--) {
      const p = this.shards[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.root.remove(p.mesh);
        this.shards.splice(i, 1);
        continue;
      }
      p.vy -= 9.8 * dt;
      p.mesh.position.x += p.vx * dt;
      p.mesh.position.y = Math.max(0.04, p.mesh.position.y + p.vy * dt);
      p.mesh.position.z += p.vz * dt;
      p.mesh.rotation.x += p.rx * dt;
      p.mesh.rotation.y += p.ry * dt;
      if (p.mesh.position.y <= 0.05) {
        p.vx *= 0.82;
        p.vz *= 0.82;
        p.vy = Math.abs(p.vy) * 0.25;
      }
    }

    return { openedShutters };
  }
}
