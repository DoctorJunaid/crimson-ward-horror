import type { SimEngineHandle } from '../engine/wasmBridge.ts';
import type { DestructibleKind } from './destructibleManager.ts';
import type { PickupKind } from './livingWorld.ts';
import type { SkylightDef } from './warehouseLayout.ts';

interface RadarPing {
  x: number;
  z: number;
  age: number;
  maxAge: number;
  maxRadius: number;
  color: string;
}

export interface LiveMapDestructibleMeta {
  id: number;
  kind: DestructibleKind;
  min: [number, number, number];
  max: [number, number, number];
}

export interface LiveMapConfig {
  arenaHalfX: number;
  arenaHalfZ: number;
  pillars: [number, number][];
  skylights: SkylightDef[];
  destructibles: LiveMapDestructibleMeta[];
}

export class LiveMap {
  private readonly ctx: CanvasRenderingContext2D;
  private readonly pings: RadarPing[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly config: LiveMapConfig
  ) {
    this.ctx = canvas.getContext('2d')!;
  }

  addRadarPing(x: number, z: number, color = '#ff5244', maxRadius = 4.2, maxAge = 1.1): void {
    if (this.pings.length >= 24) this.pings.shift();
    this.pings.push({ x, z, age: 0, maxAge, maxRadius, color });
  }

  render(
    sim: SimEngineHandle,
    dt: number,
    isPvp: boolean,
    expanded: boolean,
    activePickups: { kind: PickupKind; x: number; z: number }[] = []
  ): void {
    const targetW = expanded ? 620 : 220;
    const targetH = expanded ? 465 : 165;
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    const pad = expanded ? 22 : 10;
    const drawW = targetW - pad * 2;
    const drawH = targetH - pad * 2;
    const scaleX = drawW / (this.config.arenaHalfX * 2);
    const scaleZ = drawH / (this.config.arenaHalfZ * 2);

    const toPx = (wx: number) => pad + (wx + this.config.arenaHalfX) * scaleX;
    const toPz = (wz: number) => pad + (wz + this.config.arenaHalfZ) * scaleZ;

    // 1. Tactical Floor Backdrop
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.fillStyle = 'rgba(7, 10, 14, 0.88)';
    ctx.fillRect(0, 0, targetW, targetH);

    // Subtle Sector Grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
    ctx.lineWidth = 1;
    for (let gx = -20; gx <= 20; gx += 4) {
      const px = toPx(gx);
      ctx.beginPath();
      ctx.moveTo(px, pad);
      ctx.lineTo(px, pad + drawH);
      ctx.stroke();
    }
    for (let gz = -16; gz <= 16; gz += 4) {
      const pz = toPz(gz);
      ctx.beginPath();
      ctx.moveTo(pad, pz);
      ctx.lineTo(pad + drawW, pz);
      ctx.stroke();
    }

    // 2. Overhead Skylight Wells
    ctx.strokeStyle = 'rgba(130, 195, 255, 0.22)';
    ctx.fillStyle = 'rgba(120, 185, 245, 0.07)';
    for (const sk of this.config.skylights) {
      const x = toPx(sk.x - sk.w * 0.5);
      const y = toPz(sk.z - sk.d * 0.5);
      ctx.fillRect(x, y, sk.w * scaleX, sk.d * scaleZ);
      ctx.strokeRect(x, y, sk.w * scaleX, sk.d * scaleZ);
    }

    // 3. Outer Compound Perimeter
    ctx.strokeStyle = 'rgba(225, 232, 240, 0.58)';
    ctx.lineWidth = expanded ? 2.5 : 1.5;
    ctx.strokeRect(pad, pad, drawW, drawH);

    // 4. Static Concrete Pillars
    ctx.fillStyle = 'rgba(205, 214, 222, 0.72)';
    for (const [px, pz] of this.config.pillars) {
      const rx = toPx(px - 0.35);
      const rz = toPz(pz - 0.35);
      ctx.fillRect(rx, rz, Math.max(3, 0.7 * scaleX), Math.max(3, 0.7 * scaleZ));
    }

    // 5. LIVE Destructible Walls & Cover (live breach updates!)
    for (const d of this.config.destructibles) {
      const stage = sim.destructible_stage(d.id);
      const x = toPx(d.min[0]);
      const z = toPz(d.min[2]);
      const w = Math.max(2, (d.max[0] - d.min[0]) * scaleX);
      const h = Math.max(2, (d.max[2] - d.min[2]) * scaleZ);

      if (stage >= 3) {
        // Breached opening: faint dashed footprint showing newly opened route!
        ctx.save();
        ctx.strokeStyle = 'rgba(92, 225, 230, 0.34)';
        ctx.setLineDash([2, 2]);
        ctx.lineWidth = 1;
        ctx.strokeRect(x, z, w, h);
        ctx.restore();
      } else {
        if (stage === 2) {
          ctx.fillStyle = '#ff4b3a';
        } else if (stage === 1) {
          ctx.fillStyle = '#ff9838';
        } else {
          ctx.fillStyle =
            d.kind === 'concrete_wall' || d.kind === 'brick_wall'
              ? '#e6b44c'
              : d.kind === 'light_stand'
                ? 'rgba(240, 220, 120, 0.45)'
                : 'rgba(155, 175, 190, 0.65)';
        }
        ctx.fillRect(x, z, w, h);
      }
    }

    // 6. Live Intact Explosive Barrels
    const barrelCount = sim.barrel_count();
    ctx.fillStyle = '#ff5744';
    for (let i = 0; i < barrelCount; i++) {
      if (sim.barrel_state(i) !== 0) continue;
      const bx = toPx(sim.barrel_x(i));
      const bz = toPz(sim.barrel_z(i));
      ctx.beginPath();
      ctx.arc(bx, bz, expanded ? 3.5 : 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6b. Live Active Field Supply Pickups (Armor / Med Stim / Munitions)
    for (const pk of activePickups) {
      const px = toPx(pk.x);
      const pz = toPz(pk.z);
      const r = expanded ? 5.2 : 2.8;
      if (pk.kind === 'armor') {
        ctx.fillStyle = '#38e8ff';
        ctx.beginPath();
        ctx.moveTo(px, pz - r);
        ctx.lineTo(px + r, pz);
        ctx.lineTo(px, pz + r);
        ctx.lineTo(px - r, pz);
        ctx.closePath();
        ctx.fill();
      } else if (pk.kind === 'medkit') {
        ctx.fillStyle = '#3de07b';
        ctx.fillRect(px - r, pz - r * 0.35, r * 2, r * 0.7);
        ctx.fillRect(px - r * 0.35, pz - r, r * 0.7, r * 2);
      } else {
        ctx.fillStyle = '#ffb84d';
        ctx.fillRect(px - r * 0.75, pz - r * 0.75, r * 1.5, r * 1.5);
      }
    }

    // 7. Solo Warmup Active Hostiles (only shown in Solo Warmup)
    if (!isPvp) {
      const botCount = sim.bot_count();
      ctx.fillStyle = '#ff493c';
      for (let i = 0; i < botCount; i++) {
        if (sim.bot_state(i) === 4) continue;
        const bx = toPx(sim.bot_x(i));
        const bz = toPz(sim.bot_z(i));
        ctx.beginPath();
        ctx.arc(bx, bz, expanded ? 4.2 : 2.3, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 8. Expanding Live Sonar Pings (Gunfire, Explosions, Breaches)
    for (let i = this.pings.length - 1; i >= 0; i--) {
      const p = this.pings[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.pings.splice(i, 1);
        continue;
      }
      const u = p.age / p.maxAge;
      const rPx = (0.6 + u * p.maxRadius) * ((scaleX + scaleZ) * 0.5);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - u);
      ctx.strokeStyle = p.color;
      ctx.lineWidth = expanded ? 2 : 1.4;
      ctx.beginPath();
      ctx.arc(toPx(p.x), toPz(p.z), rPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(toPx(p.x), toPz(p.z), expanded ? 4.5 : 2.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 9. Zone Callouts when expanded
    if (expanded) {
      ctx.fillStyle = 'rgba(225, 232, 240, 0.52)';
      ctx.font = '700 10px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('BRAVO SPAWN', toPx(0), toPz(-15.5));
      ctx.fillText('ALPHA SPAWN', toPx(0), toPz(16.2));
      ctx.fillText('KILLHOUSE', toPx(0), toPz(0.3));
      ctx.fillText('WEST GEN', toPx(-17.5), toPz(0.3));
      ctx.fillText('EAST RACK', toPx(17.5), toPz(0.3));
    }

    // 10. Local Player Heading Chevron & FOV Cone
    const px = toPx(sim.cam_x());
    const pz = toPz(sim.cam_z());
    const yaw = sim.cam_yaw();
    // Forward direction in world XZ = (-sin(yaw), -cos(yaw)), canvas Y+ is world +Z
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);

    // FOV Cone
    const coneLen = expanded ? 54 : 26;
    const coneSpread = expanded ? 26 : 12;
    ctx.fillStyle = 'rgba(92, 225, 230, 0.14)';
    ctx.beginPath();
    ctx.moveTo(px, pz);
    ctx.lineTo(px + fx * coneLen - rx * coneSpread, pz + fz * coneLen - rz * coneSpread);
    ctx.lineTo(px + fx * coneLen + rx * coneSpread, pz + fz * coneLen + rz * coneSpread);
    ctx.closePath();
    ctx.fill();

    // Directional Arrow
    const tip = expanded ? 9 : 5.5;
    const wing = expanded ? 5.5 : 3.4;
    ctx.fillStyle = '#5ce1e6';
    ctx.beginPath();
    ctx.moveTo(px + fx * tip, pz + fz * tip);
    ctx.lineTo(px - fx * wing * 0.6 + rx * wing, pz - fz * wing * 0.6 + rz * wing);
    ctx.lineTo(px - fx * wing * 0.25, pz - fz * wing * 0.25);
    ctx.lineTo(px - fx * wing * 0.6 - rx * wing, pz - fz * wing * 0.6 - rz * wing);
    ctx.closePath();
    ctx.fill();
  }
}
