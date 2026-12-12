import * as THREE from 'three';
import type { WarehouseAudioEngine } from '../engine/audio.ts';
import { AssetStore } from '../engine/assets.ts';
import type { SimEngineHandle } from '../engine/wasmBridge.ts';

export interface TapeLogDef {
  id: string;
  title: string;
  speaker: string;
  location: string;
  x: number;
  y: number;
  z: number;
  durationSec: number;
  transcript: string;
  collected: boolean;
}

export interface BreakerDef {
  key: 'A' | 'B' | 'C';
  label: string;
  x: number;
  y: number;
  z: number;
  activated: boolean;
}

export interface PickupDef {
  id: string;
  kind: 'mk18' | 'mp7' | 'm870' | 'syringe' | 'battery' | 'frag';
  label: string;
  amount: number;
  x: number;
  y: number;
  z: number;
  collected: boolean;
  mesh: THREE.Object3D;
}

export interface StoryInteractResult {
  kind: 'none' | 'tape' | 'breaker' | 'pickup' | 'locked' | 'extract';
  headline: string;
  detail: string;
  tape?: TapeLogDef;
  powerSurge?: boolean;
  breakerKey?: 'A' | 'B' | 'C';
  morgueHoldoutStart?: boolean;
}

export interface ZoneDispatch {
  title: string;
  speaker: string;
  text: string;
}

const ZONE_DISPATCHES: Record<string, ZoneDispatch> = {
  'ARRIVAL ROAD': {
    title: 'DISPATCH 02:14 — PERIMETER BREACH',
    speaker: 'DET. C. REYES (BODYCAM 04)',
    text: 'St. Jude Beacon went dead twenty minutes ago. Iron gate is standing open—check the guard booth and push through the courtyard.',
  },
  'COURTYARD SQUARE': {
    title: 'FIELD NOTE — COURTYARD',
    speaker: 'DET. C. REYES',
    text: 'Burn barrels are still hot. Drag marks lead straight into the main atrium—stay in the light and watch the treeline.',
  },
  'ST. JUDE FOYER': {
    title: 'FIELD NOTE — ST. JUDE ATRIUM',
    speaker: 'DET. C. REYES',
    text: 'North Morgue bulkhead is locked down tight. Emergency signage points east to Isolation Ward B [Breaker A] and west to Surgery [Breaker B].',
  },
  'ISOLATION WARD B': {
    title: 'FIELD NOTE — ISOLATION WARD B',
    speaker: 'DET. C. REYES',
    text: 'Cell doors were torn from the inside. Keep the Model 12 loaded for tight corridors and locate Breaker A at the far south-east room.',
  },
  'SURGERY WING': {
    title: 'FIELD NOTE — SURGERY & HYDROTHERAPY',
    speaker: 'DET. C. REYES',
    text: 'Smells like formaldehyde and copper. Check the examination shelves for syringes and throw Breaker B along the south-west wall.',
  },
  'NORTH MORGUE & GENYARD': {
    title: 'FIELD NOTE — NORTH MORGUE',
    speaker: 'DET. C. REYES',
    text: 'Cold storage slabs are empty... the distress signal is coming from the Generator Yard beyond the north exit. Flip Breaker C and get out.',
  },
};

export class StoryManager {
  readonly tapes: TapeLogDef[] = [
    {
      id: 'log_01',
      title: 'Tape #01 — Intake Perimeter Log',
      speaker: 'Officer D. Miller',
      location: 'Arrival Guard Booth',
      x: 3.4,
      y: 0.95,
      z: 42.5,
      durationSec: 12.5,
      transcript:
        'Perimeter containment at St. Jude failed at 02:14. Three emergency breakers isolate the wings: Ward B East, Surgery West, and the North Generator Yard. Restore A and B to unseal the Morgue bulkhead.',
      collected: false,
    },
    {
      id: 'log_02',
      title: 'Tape #02 — Triage Directive',
      speaker: 'Head Nurse E. Vance',
      location: 'Main Foyer Reception',
      x: -3.2,
      y: 1.18,
      z: -14.6,
      durationSec: 12.5,
      transcript:
        'Do not waste brass on torso armor plating—the infected don’t feel pain like patients anymore. Break their knees to slow a charge, or take one calm cranial shot when they stagger.',
      collected: false,
    },
    {
      id: 'log_03',
      title: 'Tape #03 — Subject 09 Observation',
      speaker: 'Dr. K. Morrow',
      location: 'Isolation Ward B',
      x: 35.0,
      y: 0.95,
      z: -24.0,
      durationSec: 12.0,
      transcript:
        'Patient Zero grew massive sub-dermal bone density overnight. Standard rifle rounds barely slow his stride—lure him near the ruptured fuel drums before you risk crossing the hall.',
      collected: false,
    },
    {
      id: 'log_04',
      title: 'Tape #04 — Surgical Shortage',
      speaker: 'Orderly R. Hayes',
      location: 'Surgery Wing',
      x: -35.5,
      y: 0.95,
      z: -21.0,
      durationSec: 11.5,
      transcript:
        'We stashed spare epinephrine syringes and lithium cells along the examination shelves. Watch your flashlight draw—darkness draws them closer, yet a dying beam leaves you blind.',
      collected: false,
    },
    {
      id: 'log_05',
      title: 'Tape #05 — The Signal Source',
      speaker: 'Director V. Harlan',
      location: 'North Morgue Slab',
      x: 2.2,
      y: 1.05,
      z: -44.0,
      durationSec: 13.0,
      transcript:
        'The distress signal was never meant to summon rescue... it was a feeding bell. If you threw Breaker C, get back to the South Arrival Gate before the basement lock seals for good.',
      collected: false,
    },
  ];

  readonly breakers: BreakerDef[] = [
    { key: 'A', label: 'BREAKER A — WARD B', x: 49.0, y: 1.25, z: -2.0, activated: false },
    { key: 'B', label: 'BREAKER B — SURGERY', x: -49.0, y: 1.25, z: -2.0, activated: false },
    { key: 'C', label: 'BREAKER C — NORTH GENYARD', x: 0.0, y: 1.25, z: -67.5, activated: false },
  ];

  readonly pickups: PickupDef[] = [];
  readonly extractionPoint = { x: 0, y: 1.2, z: 72.5 };

  morgueDoorOpen = false;
  extracted = false;
  battery = 100.0;

  activeTape: TapeLogDef | null = null;
  tapeTimer = 0;
  activeDispatch: ZoneDispatch | null = null;
  dispatchTimer = 0;
  private readonly visitedZones = new Set<string>();

  private readonly tapeMeshes: THREE.Group[] = [];
  private readonly extractionBeacon: THREE.Group;
  private readonly extractionFlareBeam: THREE.Mesh;
  private readonly extractionFlareRing: THREE.Mesh;
  private readonly extractionFlareLight: THREE.PointLight;
  private readonly morgueDoorColliderId: number;

  private constructor(
    scene: THREE.Scene,
    morgueDoorColliderId: number,
    crateMeshSrc: THREE.Group
  ) {
    this.morgueDoorColliderId = morgueDoorColliderId;

    const tapeBodyMat = new THREE.MeshStandardMaterial({
      color: 0x1a1918,
      roughness: 0.55,
      metalness: 0.25,
    });
    const tapeLabelMat = new THREE.MeshStandardMaterial({
      color: 0xc98a3b,
      emissive: 0x6b4312,
      emissiveIntensity: 0.75,
      roughness: 0.6,
    });
    const tapeGeo = new THREE.BoxGeometry(0.19, 0.045, 0.13);
    const labelGeo = new THREE.BoxGeometry(0.13, 0.048, 0.075);

    for (const t of this.tapes) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(tapeGeo, tapeBodyMat));
      g.add(new THREE.Mesh(labelGeo, tapeLabelMat));
      g.position.set(t.x, t.y, t.z);
      scene.add(g);
      this.tapeMeshes.push(g);
    }

    const pickupSpecs: Omit<PickupDef, 'collected' | 'mesh'>[] = [
      { id: 'p_01', kind: 'battery', label: 'Lithium Cell (+45% Battery)', amount: 45, x: 5.8, y: 0.35, z: 42.0 },
      { id: 'p_01b', kind: 'mk18', label: 'M4A1 5.56mm Case (+45 rds)', amount: 45, x: -3.2, y: 0.35, z: 36.5 },
      { id: 'p_02', kind: 'syringe', label: 'Epinephrine Syringe (+1 [V])', amount: 1, x: -7.0, y: 0.35, z: 16.2 },
      { id: 'p_02b', kind: 'm870', label: 'Model 12 12G Buckshot (+12 shells)', amount: 12, x: 6.2, y: 0.35, z: 14.5 },
      { id: 'p_03', kind: 'mk18', label: 'M4A1 5.56mm Case (+45 rds)', amount: 45, x: 9.8, y: 0.35, z: -4.2 },
      { id: 'p_04', kind: 'm870', label: 'Model 12 12G Buckshot (+12 shells)', amount: 12, x: -9.8, y: 0.35, z: -4.2 },
      { id: 'p_05', kind: 'mp7', label: 'Makarov 9x18 Mag Pouch (+36 rds)', amount: 36, x: 25.0, y: 0.35, z: -21.2 },
      { id: 'p_05b', kind: 'mk18', label: 'M4A1 5.56mm Case (+45 rds)', amount: 45, x: 35.0, y: 0.35, z: -13.5 },
      { id: 'p_06', kind: 'syringe', label: 'Epinephrine Syringe (+1 [V])', amount: 1, x: 49.0, y: 0.35, z: -21.5 },
      { id: 'p_07', kind: 'battery', label: 'Lithium Cell (+45% Battery)', amount: 45, x: 51.5, y: 0.35, z: -13.0 },
      { id: 'p_08', kind: 'm870', label: 'Model 12 12G Buckshot (+14 shells)', amount: 14, x: 30.0, y: 0.35, z: -2.0 },
      { id: 'p_09', kind: 'syringe', label: 'Epinephrine Syringe (+1 [V])', amount: 1, x: -31.8, y: 0.35, z: -20.8 },
      { id: 'p_10', kind: 'mk18', label: 'M4A1 5.56mm Case (+45 rds)', amount: 45, x: -45.0, y: 0.35, z: -21.2 },
      { id: 'p_10b', kind: 'm870', label: 'Model 12 12G Buckshot (+14 shells)', amount: 14, x: -34.0, y: 0.35, z: -13.5 },
      { id: 'p_11', kind: 'battery', label: 'Lithium Cell (+45% Battery)', amount: 45, x: -50.0, y: 0.35, z: -12.0 },
      { id: 'p_12', kind: 'mp7', label: 'Makarov 9x18 Mag Pouch (+36 rds)', amount: 36, x: -24.0, y: 0.35, z: -2.0 },
      { id: 'p_13', kind: 'syringe', label: 'Epinephrine Syringe (+1 [V])', amount: 1, x: -8.5, y: 0.35, z: -42.5 },
      { id: 'p_14', kind: 'm870', label: 'Model 12 12G Buckshot (+16 shells)', amount: 16, x: 8.5, y: 0.35, z: -42.5 },
      { id: 'p_15', kind: 'mk18', label: 'M4A1 5.56mm Case (+60 rds)', amount: 60, x: 0.0, y: 0.35, z: -55.0 },
      { id: 'p_16', kind: 'frag', label: 'M67 Frag Pouch (+2 [G])', amount: 2, x: -7.6, y: 0.35, z: -13.5 },
      { id: 'p_17', kind: 'frag', label: 'M67 Frag Pouch (+2 [G])', amount: 2, x: 42.5, y: 0.35, z: -13.5 },
      { id: 'p_18', kind: 'frag', label: 'M67 Frag Pouch (+2 [G])', amount: 2, x: -42.5, y: 0.35, z: -13.5 },
      { id: 'p_19', kind: 'frag', label: 'M67 Frag Pouch (+2 [G])', amount: 2, x: 6.2, y: 0.35, z: -48.5 },
    ];

    const syrMat = new THREE.MeshStandardMaterial({
      color: 0x8c1419,
      emissive: 0x42090c,
      emissiveIntensity: 0.8,
      roughness: 0.3,
    });
    const batMat = new THREE.MeshStandardMaterial({
      color: 0xc98a3b,
      emissive: 0x543812,
      emissiveIntensity: 0.7,
      roughness: 0.4,
    });
    const fragBodyMat = new THREE.MeshStandardMaterial({
      color: 0x47543c,
      emissive: 0x1b2414,
      emissiveIntensity: 0.55,
      roughness: 0.52,
      metalness: 0.45,
    });
    const fragCapMat = new THREE.MeshStandardMaterial({
      color: 0xc98a3b,
      emissive: 0x4f320d,
      emissiveIntensity: 0.6,
      roughness: 0.38,
      metalness: 0.7,
    });
    const syrGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.24, 10);
    const batGeo = new THREE.BoxGeometry(0.16, 0.09, 0.11);
    const fragSphereGeo = new THREE.SphereGeometry(0.072, 10, 8);
    const fragNeckGeo = new THREE.CylinderGeometry(0.022, 0.026, 0.045, 8);

    for (const p of pickupSpecs) {
      let mesh: THREE.Object3D;
      if (p.kind === 'syringe') {
        const m = new THREE.Mesh(syrGeo, syrMat);
        m.rotation.z = 0.55;
        mesh = m;
      } else if (p.kind === 'battery') {
        mesh = new THREE.Mesh(batGeo, batMat);
      } else if (p.kind === 'frag') {
        const grp = new THREE.Group();
        for (const ox of [-0.075, 0.075]) {
          const orb = new THREE.Mesh(fragSphereGeo, fragBodyMat);
          orb.position.set(ox, 0, 0);
          grp.add(orb);
          const neck = new THREE.Mesh(fragNeckGeo, fragCapMat);
          neck.position.set(ox, 0.082, 0);
          grp.add(neck);
        }
        mesh = grp;
      } else {
        const clone = crateMeshSrc.clone();
        const box = new THREE.Box3().setFromObject(clone);
        const size = new THREE.Vector3();
        box.getSize(size);
        const s = 0.46 / Math.max(size.x, size.y, size.z, 0.01);
        clone.scale.multiplyScalar(s);
        mesh = clone;
      }
      mesh.position.set(p.x, p.y, p.z);
      scene.add(mesh);
      this.pickups.push({ ...p, collected: false, mesh });
    }

    // Extraction rescue flare pillar & beacon at South Gate (visible down Arrival Road & Courtyard)
    this.extractionBeacon = new THREE.Group();
    const canister = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.22, 0.45, 12),
      new THREE.MeshStandardMaterial({
        color: 0x26342a,
        emissive: 0x2f9b58,
        emissiveIntensity: 1.4,
        roughness: 0.45,
        metalness: 0.4,
      })
    );
    canister.position.y = 0.22;
    this.extractionBeacon.add(canister);

    this.extractionFlareBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.72, 22, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x4ae082,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.extractionFlareBeam.position.y = 11.2;
    this.extractionBeacon.add(this.extractionFlareBeam);

    this.extractionFlareRing = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 2.35, 24),
      new THREE.MeshBasicMaterial({
        color: 0x4ae082,
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.extractionFlareRing.rotation.x = -Math.PI / 2;
    this.extractionFlareRing.position.y = 0.06;
    this.extractionBeacon.add(this.extractionFlareRing);

    this.extractionFlareLight = new THREE.PointLight(0x4ae082, 7.5, 28, 1.5);
    this.extractionFlareLight.position.y = 1.6;
    this.extractionBeacon.add(this.extractionFlareLight);

    this.extractionBeacon.position.set(this.extractionPoint.x, 0, this.extractionPoint.z);
    this.extractionBeacon.visible = false;
    scene.add(this.extractionBeacon);
  }

  static async create(
    scene: THREE.Scene,
    assets: AssetStore,
    morgueDoorColliderId: number
  ): Promise<StoryManager> {
    const ammoCrate = await assets.loadProp('ammo_box.glb');
    return new StoryManager(scene, morgueDoorColliderId, ammoCrate);
  }

  setWarmupVisible(visible: boolean): void {
    this.extractionBeacon.visible = visible || this.breakers[2].activated;
  }

  reset(sim: SimEngineHandle, audio: WarehouseAudioEngine): void {
    audio.stopTapeAudio();
    this.activeTape = null;
    this.tapeTimer = 0;
    this.activeDispatch = null;
    this.dispatchTimer = 0;
    this.visitedZones.clear();
    this.morgueDoorOpen = false;
    this.extracted = false;
    this.battery = 100.0;
    this.extractionBeacon.visible = false;

    sim.set_collider_enabled(this.morgueDoorColliderId, true);

    for (let i = 0; i < this.tapes.length; i++) {
      this.tapes[i].collected = false;
      this.tapeMeshes[i].visible = true;
    }
    for (const b of this.breakers) {
      b.activated = false;
    }
    for (const p of this.pickups) {
      p.collected = false;
      p.mesh.visible = true;
    }
  }

  completeMorgueHoldout(sim: SimEngineHandle, audio?: WarehouseAudioEngine): void {
    if (this.morgueDoorOpen) return;
    this.morgueDoorOpen = true;
    sim.set_collider_enabled(this.morgueDoorColliderId, false);
    audio?.playGateUnlock();
  }

  onEnterZone(zoneName: string): void {
    if (this.visitedZones.has(zoneName)) return;
    this.visitedZones.add(zoneName);
    const dispatch = ZONE_DISPATCHES[zoneName];
    if (dispatch) {
      this.activeDispatch = dispatch;
      this.dispatchTimer = 6.8;
    }
  }

  update(dt: number, elapsed: number, flashlightOn: boolean): number {
    // Animate uncollected cassette & pickup hover
    for (let i = 0; i < this.tapes.length; i++) {
      if (!this.tapes[i].collected) {
        this.tapeMeshes[i].rotation.y = elapsed * 1.1 + i;
        this.tapeMeshes[i].position.y = this.tapes[i].y + Math.sin(elapsed * 2.2 + i) * 0.04;
      }
    }
    for (let i = 0; i < this.pickups.length; i++) {
      const p = this.pickups[i];
      if (!p.collected) {
        p.mesh.rotation.y = elapsed * 0.8 + i * 0.4;
      }
    }
    if (this.extractionBeacon.visible) {
      const pulse = 0.5 + 0.5 * Math.sin(elapsed * 7.5);
      const flareFlicker = 0.84 + Math.sin(elapsed * 27.0) * 0.1 + Math.cos(elapsed * 19.3) * 0.06;
      const beamMat = this.extractionFlareBeam.material as THREE.MeshBasicMaterial;
      beamMat.opacity = (0.24 + pulse * 0.16) * flareFlicker;
      this.extractionFlareBeam.rotation.y = elapsed * 0.55;
      const ringSc = 0.92 + pulse * 0.24;
      this.extractionFlareRing.scale.set(ringSc, ringSc, 1);
      (this.extractionFlareRing.material as THREE.MeshBasicMaterial).opacity = 0.26 + pulse * 0.28;
      this.extractionFlareLight.intensity = (6.0 + pulse * 3.2) * flareFlicker;
    }

    if (this.tapeTimer > 0) {
      this.tapeTimer = Math.max(0, this.tapeTimer - dt);
      if (this.tapeTimer <= 0) {
        this.activeTape = null;
      }
    }
    if (this.dispatchTimer > 0) {
      this.dispatchTimer = Math.max(0, this.dispatchTimer - dt);
      if (this.dispatchTimer <= 0) {
        this.activeDispatch = null;
      }
    }

    // Flashlight battery drain & emergency low-flicker curve
    if (flashlightOn) {
      this.battery = Math.max(8.0, this.battery - dt * 0.42);
    } else {
      this.battery = Math.min(100.0, this.battery + dt * 2.0);
    }

    if (this.battery < 16.0) {
      const sputter = Math.sin(elapsed * 23.0) * Math.sin(elapsed * 11.7);
      return sputter > 0.25 ? 0.22 : 0.62;
    }
    return 0.55 + (this.battery / 100.0) * 0.45;
  }

  getPrompt(px: number, pz: number): string {
    for (const b of this.breakers) {
      if (!b.activated && Math.hypot(px - b.x, pz - b.z) < 2.8) {
        return `[E] THROW ${b.label}`;
      }
    }
    if (
      !this.morgueDoorOpen &&
      Math.hypot(px - 0, pz - -28.0) < 3.4
    ) {
      return this.breakers[0].activated && this.breakers[1].activated
        ? '[E] UNSEAL NORTH MORGUE'
        : 'SEALED — POWER BREAKERS A & B FIRST';
    }
    if (this.breakers[2].activated && Math.hypot(px - this.extractionPoint.x, pz - this.extractionPoint.z) < 4.0) {
      return '[E] BREACH SOUTH GATE & EXTRACT';
    }
    for (const t of this.tapes) {
      if (!t.collected && Math.hypot(px - t.x, pz - t.z) < 2.5) {
        return `[E] PLAY ${t.title.toUpperCase()}`;
      }
    }
    for (const p of this.pickups) {
      if (!p.collected && Math.hypot(px - p.x, pz - p.z) < 2.3) {
        return `[E] TAKE ${p.label.toUpperCase()}`;
      }
    }
    return '';
  }

  tryInteract(
    px: number,
    pz: number,
    sim: SimEngineHandle,
    audio: WarehouseAudioEngine,
    enableSynthVoice: boolean
  ): StoryInteractResult {
    // 1. Check Breakers
    for (const b of this.breakers) {
      if (!b.activated && Math.hypot(px - b.x, pz - b.z) < 2.8) {
        b.activated = true;
        audio.playBreakerSwitch();
        sim.alert_enemies_in_radius(px, 0, pz, 28.0);

        // Trigger 20-second hydraulic bulkhead holdout when Breakers A & B are both online
        if (this.breakers[0].activated && this.breakers[1].activated && !this.morgueDoorOpen) {
          audio.playGateUnlock();
          return {
            kind: 'breaker',
            breakerKey: b.key,
            headline: `${b.label} ONLINE — HYDRAULICS ENGAGED`,
            detail: 'Morgue bulkhead grinding open (20s) — hold off incoming infected!',
            powerSurge: true,
            morgueHoldoutStart: true,
          };
        }

        if (b.key === 'C') {
          this.extractionBeacon.visible = true;
          audio.playGateUnlock();
          return {
            kind: 'breaker',
            breakerKey: 'C',
            headline: 'CONTAINMENT LOCKDOWN INITIATED',
            detail: 'South Gate rescue flare lit — escape before the perimeter bulkhead seals!',
            powerSurge: true,
          };
        }

        return {
          kind: 'breaker',
          breakerKey: b.key,
          headline: `${b.label} ONLINE`,
          detail: 'Emergency circuit restored. Flip the remaining wing breaker.',
          powerSurge: true,
        };
      }
    }

    // 2. Check Locked Morgue Door prompt
    if (!this.morgueDoorOpen && Math.hypot(px - 0, pz - -28.0) < 3.4) {
      return {
        kind: 'locked',
        headline: 'MORGUE BULKHEAD SEALED',
        detail: 'Power Breaker A (Ward B) and Breaker B (Surgery) to release electromagnetic locks.',
      };
    }

    // 3. Check Extraction
    if (this.breakers[2].activated && Math.hypot(px - this.extractionPoint.x, pz - this.extractionPoint.z) < 4.0) {
      this.extracted = true;
      audio.playGateUnlock();
      return {
        kind: 'extract',
        headline: 'PERIMETER ESCAPED',
        detail: 'Chapter I Complete — You escaped St. Jude Quarantine.',
      };
    }

    // 4. Check Cassette Tapes
    for (let i = 0; i < this.tapes.length; i++) {
      const t = this.tapes[i];
      if (!t.collected && Math.hypot(px - t.x, pz - t.z) < 2.5) {
        t.collected = true;
        this.tapeMeshes[i].visible = false;
        this.activeTape = t;
        this.tapeTimer = t.durationSec;
        void audio.playTapeAudio(t.id, t.transcript, enableSynthVoice);
        return {
          kind: 'tape',
          headline: t.title,
          detail: `${t.speaker} — ${t.location}`,
          tape: t,
        };
      }
    }

    // 5. Check Scarce Pickups
    for (const p of this.pickups) {
      if (!p.collected && Math.hypot(px - p.x, pz - p.z) < 2.3) {
        p.collected = true;
        p.mesh.visible = false;
        if (p.kind === 'mk18') sim.add_weapon_ammo(0, p.amount);
        else if (p.kind === 'mp7') sim.add_weapon_ammo(1, p.amount);
        else if (p.kind === 'm870') sim.add_weapon_ammo(2, p.amount);
        else if (p.kind === 'syringe') sim.set_armor_plates(Math.min(6, sim.armor_plates() + p.amount));
        else if (p.kind === 'battery') this.battery = Math.min(100, this.battery + p.amount);
        else if (p.kind === 'frag') sim.add_ammo_and_bombs(0, p.amount);
        audio.playPickup();
        return {
          kind: 'pickup',
          headline: p.label,
          detail: 'Added to tactical kit.',
        };
      }
    }

    return { kind: 'none', headline: '', detail: '' };
  }

  getObjectiveText(): string {
    if (this.extracted) return 'ESCAPED ST. JUDE PERIMETER';
    if (this.breakers[2].activated) {
      return 'EXTRACT AT SOUTH ARRIVAL GATE (FOLLOW GREEN BEACON)';
    }
    const a = this.breakers[0].activated;
    const b = this.breakers[1].activated;
    if (a && b) {
      return 'ENTER NORTH MORGUE BULKHEAD -> RESTORE BREAKER C';
    }
    const need: string[] = [];
    if (!a) need.push('WARD B [A]');
    if (!b) need.push('SURGERY [B]');
    return `RESTORE POWER BREAKERS: ${need.join(' + ')}`;
  }

  collectedTapeCount(): number {
    return this.tapes.filter((t) => t.collected).length;
  }

  activatedBreakerCount(): number {
    return this.breakers.filter((b) => b.activated).length;
  }

  /** Helper for deterministic `?pose=extraction` verification: powers A & B and unseals Morgue. */
  unlockForExtractionPose(sim: SimEngineHandle): void {
    this.breakers[0].activated = true;
    this.breakers[1].activated = true;
    this.morgueDoorOpen = true;
    sim.set_collider_enabled(this.morgueDoorColliderId, false);
  }
}
