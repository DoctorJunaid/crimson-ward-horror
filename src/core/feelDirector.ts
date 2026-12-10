import { SimEngineHandle, SimEvKind, SimEvent, drainSimEvents } from '../engine/wasmBridge';
import { FEEL_CONFIG } from './feelConfig';

export interface FeelCallbacks {
  onShot?: (ev: SimEvent) => void;
  onDryFire?: (ev: SimEvent) => void;
  onReload?: (ev: SimEvent) => void;
  onFootstep?: (ev: SimEvent) => void;
  onLand?: (ev: SimEvent) => void;
  onVault?: (ev: SimEvent) => void;
  onPlayerHurt?: (ev: SimEvent) => void;
  onBotHit?: (ev: SimEvent) => void;
  onBotKilled?: (ev: SimEvent) => void;
  onBotCrippled?: (ev: SimEvent) => void;
  onBotAttackStart?: (ev: SimEvent) => void;
  onExplosion?: (ev: SimEvent) => void;
  addCameraTrauma?: (amount: number) => void;
  addLandingDip?: (mag: number) => void;
  triggerViewmodelShot?: (weaponKind: number, adsBlend: number) => void;
  triggerViewmodelDryFire?: () => void;
  triggerViewmodelHurtShove?: (sideDot: number, mag: number) => void;
}

/**
 * Consumes deterministic events from the Rust/WASM sim ring buffer and fans
 * them out to camera trauma, viewmodel springs, audio, decals, and HUD.
 */
export class FeelDirector {
  private readonly buffer: SimEvent[] = [];

  processFrame(
    engine: SimEngineHandle,
    memory: WebAssembly.Memory | null,
    playerYaw: number,
    playerX: number,
    playerY: number,
    playerZ: number,
    adsBlend: number,
    cb: FeelCallbacks
  ): number {
    const events = drainSimEvents(engine, memory, this.buffer);
    const rightX = Math.cos(playerYaw);
    const rightZ = -Math.sin(playerYaw);

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.kind) {
        case SimEvKind.Shot: {
          const k = Math.max(0, Math.min(2, ev.id | 0));
          cb.addCameraTrauma?.(FEEL_CONFIG.camera.shotTrauma[k]);
          cb.triggerViewmodelShot?.(k, adsBlend);
          cb.onShot?.(ev);
          break;
        }
        case SimEvKind.DryFire:
          cb.triggerViewmodelDryFire?.();
          cb.onDryFire?.(ev);
          break;
        case SimEvKind.Reload:
          cb.onReload?.(ev);
          break;
        case SimEvKind.Footstep:
          cb.onFootstep?.(ev);
          break;
        case SimEvKind.Land:
          cb.addLandingDip?.(ev.mag);
          cb.addCameraTrauma?.(ev.mag * 0.14);
          cb.onLand?.(ev);
          break;
        case SimEvKind.Vault:
          cb.addCameraTrauma?.(0.11);
          cb.onVault?.(ev);
          break;
        case SimEvKind.PlayerHurt: {
          cb.addCameraTrauma?.(Math.min(0.65, FEEL_CONFIG.camera.hurtTraumaScale * ev.mag));
          const sideDot = ev.dx * rightX + ev.dz * rightZ;
          cb.triggerViewmodelHurtShove?.(sideDot, ev.mag);
          cb.onPlayerHurt?.(ev);
          break;
        }
        case SimEvKind.BotHit:
          cb.onBotHit?.(ev);
          break;
        case SimEvKind.BotKilled:
          cb.onBotKilled?.(ev);
          break;
        case SimEvKind.BotCrippled:
          cb.onBotCrippled?.(ev);
          break;
        case SimEvKind.BotAttackStart:
          cb.onBotAttackStart?.(ev);
          break;
        case SimEvKind.Explosion: {
          const dx = ev.x - playerX;
          const dy = ev.y - playerY;
          const dz = ev.z - playerZ;
          const dist = Math.max(1.5, Math.hypot(dx, dy, dz));
          const t = Math.min(0.85, FEEL_CONFIG.camera.explosionTraumaDist / (dist * dist));
          cb.addCameraTrauma?.(t);
          cb.onExplosion?.(ev);
          break;
        }
        default:
          break;
      }
    }
    return events.length;
  }
}
