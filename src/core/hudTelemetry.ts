export class HudTelemetry {
  private readonly stanceEl: HTMLElement;
  private readonly cqbEl: HTMLElement;
  private readonly suppEl: HTMLElement;
  private readonly reloadEl: HTMLElement;
  private readonly ammoEl: HTMLElement;

  private prevStance = '';
  private prevCqb = false;
  private prevSupp = false;
  private prevReloadWarn = false;
  private prevLowAmmo = false;

  constructor() {
    this.stanceEl = document.getElementById('hud-stance')!;
    this.cqbEl = document.getElementById('hud-cqb-chip')!;
    this.suppEl = document.getElementById('hud-supp-chip')!;
    this.reloadEl = document.getElementById('hud-reload-chip')!;
    this.ammoEl = document.getElementById('hud-ammo')!;
  }

  update(params: {
    crouched: boolean;
    slideBlend: number;
    vaultBlend: number;
    wallObstruction: number;
    suppression: number;
    ammo: number;
    magCap: number;
    isReloading: boolean;
  }): void {
    const stance =
      params.vaultBlend > 0.25
        ? 'VAULT'
        : params.slideBlend > 0.25
          ? 'SLIDE'
          : params.crouched
            ? 'CROUCH'
            : 'STAND';
    if (stance !== this.prevStance) {
      this.prevStance = stance;
      this.stanceEl.textContent = stance;
    }

    const showCqb = params.wallObstruction > 0.28;
    if (showCqb !== this.prevCqb) {
      this.prevCqb = showCqb;
      this.cqbEl.classList.toggle('hidden', !showCqb);
    }

    const showSupp = params.suppression > 0.18;
    if (showSupp !== this.prevSupp) {
      this.prevSupp = showSupp;
      this.suppEl.classList.toggle('hidden', !showSupp);
    }

    const lowThresh = Math.max(2, Math.floor(params.magCap * 0.25));
    const lowAmmo = !params.isReloading && params.ammo <= lowThresh;
    if (lowAmmo !== this.prevLowAmmo) {
      this.prevLowAmmo = lowAmmo;
      this.ammoEl.classList.toggle('low', lowAmmo);
    }

    const showReloadWarn = !params.isReloading && params.ammo <= lowThresh;
    if (showReloadWarn !== this.prevReloadWarn) {
      this.prevReloadWarn = showReloadWarn;
      this.reloadEl.classList.toggle('hidden', !showReloadWarn);
    }
  }
}
