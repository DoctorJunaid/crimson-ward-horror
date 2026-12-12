export type CraftRecipeId =
  | 'craft_syringe'
  | 'craft_frag'
  | 'craft_ammo_556'
  | 'craft_ammo_12g'
  | 'craft_dragons_breath'
  | 'craft_ammo_357';

export type UpgradeId =
  | 'carbine_comp'
  | 'sidearm_hp'
  | 'shotgun_choke'
  | 'trauma_kit';

export interface CraftRecipeDef {
  id: CraftRecipeId;
  label: string;
  detail: string;
  cost: number;
  amount: number;
}

export interface UpgradeDef {
  id: UpgradeId;
  label: string;
  slotTag: string;
  maxTier: number;
  costs: readonly [number, number];
  tierEffects: readonly [string, string];
}

export interface UpgradeModifiers {
  carbineDamageMult: number;
  carbineRecoilMult: number;
  sidearmHeadMultBonus: number;
  sidearmReloadMult: number;
  shotgunDamageMult: number;
  shotgunSpreadMult: number;
  maxPlayerHp: number;
  staminaRegenMult: number;
}

export const STARTING_SCRAP = 3;

export const CRAFT_RECIPES: readonly CraftRecipeDef[] = [
  {
    id: 'craft_syringe',
    label: 'EPINEPHRINE SYRINGE',
    detail: '+1 Field Syringe [V] (+45 HP)',
    cost: 3,
    amount: 1,
  },
  {
    id: 'craft_frag',
    label: 'M67 FRAG GRENADE',
    detail: '+1 Tactical Frag [G]',
    cost: 3,
    amount: 1,
  },
  {
    id: 'craft_ammo_556',
    label: '5.56MM CARBINE PACK',
    detail: '+30 M4A1 Reserve Rounds',
    cost: 2,
    amount: 30,
  },
  {
    id: 'craft_ammo_12g',
    label: '12G BUCKSHOT SHELLS',
    detail: '+8 Model 12 Shells',
    cost: 2,
    amount: 8,
  },
  {
    id: 'craft_dragons_breath',
    label: 'DRAGON’S BREATH 12G',
    detail: '+6 Incendiary Shells (Ignites Enemies & Oil)',
    cost: 4,
    amount: 6,
  },
  {
    id: 'craft_ammo_357',
    label: '.357 MAGNUM CARTRIDGES',
    detail: '+12 M357 Revolver Rounds',
    cost: 3,
    amount: 12,
  },
];

export const UPGRADE_DEFS: readonly UpgradeDef[] = [
  {
    id: 'carbine_comp',
    label: 'M4A1 PORTED COMPENSATOR',
    slotTag: 'SLOT 1 · CARBINE',
    maxTier: 2,
    costs: [4, 7],
    tierEffects: ['+12% DMG · -18% Recoil', '+24% DMG · -36% Recoil'],
  },
  {
    id: 'sidearm_hp',
    label: 'MAKAROV +P HOLLOW-POINTS',
    slotTag: 'SLOT 2 · SIDEARM',
    maxTier: 2,
    costs: [3, 6],
    tierEffects: ['+20% Cranial · -16% Reload', '+40% Cranial · -32% Reload'],
  },
  {
    id: 'shotgun_choke',
    label: 'MODEL 12 TACTICAL CHOKE',
    slotTag: 'SLOT 3 · SHOTGUN',
    maxTier: 2,
    costs: [4, 7],
    tierEffects: ['+14% Pellet DMG · -18% Spread', '+28% Pellet DMG · -36% Spread'],
  },
  {
    id: 'trauma_kit',
    label: 'TRAUMA CONDITIONING',
    slotTag: 'VITALS · STAMINA',
    maxTier: 2,
    costs: [4, 7],
    tierEffects: ['120 Max HP · +22% Stamina Regen', '140 Max HP · +44% Stamina Regen'],
  },
];

/**
 * Deterministic Salvage Parts drop amount for neutralised infected.
 * Rewards precision cranial kills and quiet stealth takedowns with bonus salvage.
 */
export function computeEnemySalvageDrop(
  kind: number,
  wasHeadshot: boolean,
  wasStealth: boolean
): number {
  const base = kind === 4 ? 8 : kind === 2 ? 4 : kind === 3 ? 2 : kind === 1 ? 2 : 1;
  const precisionBonus = wasStealth || wasHeadshot ? 1 : 0;
  return base + precisionBonus;
}

/**
 * Computes active gameplay multipliers from installed upgrade tiers (`0..2`).
 */
export function computeUpgradeModifiers(tiers: {
  carbine: number;
  sidearm: number;
  shotgun: number;
  conditioning: number;
}): UpgradeModifiers {
  const c = Math.max(0, Math.min(2, tiers.carbine | 0));
  const s = Math.max(0, Math.min(2, tiers.sidearm | 0));
  const g = Math.max(0, Math.min(2, tiers.shotgun | 0));
  const t = Math.max(0, Math.min(2, tiers.conditioning | 0));
  return {
    carbineDamageMult: 1.0 + c * 0.12,
    carbineRecoilMult: Math.max(0.55, 1.0 - c * 0.18),
    sidearmHeadMultBonus: s * 0.2,
    sidearmReloadMult: Math.max(0.62, 1.0 - s * 0.16),
    shotgunDamageMult: 1.0 + g * 0.14,
    shotgunSpreadMult: Math.max(0.58, 1.0 - g * 0.18),
    maxPlayerHp: 100 + t * 20,
    staminaRegenMult: 1.0 + t * 0.22,
  };
}

/**
 * Pure stateful controller for Salvage Parts, Field Crafting, and Weapon/Trauma Upgrades.
 */
export class SurvivalCraftingState {
  scrap = STARTING_SCRAP;
  readonly tiers: Record<UpgradeId, number> = {
    carbine_comp: 0,
    sidearm_hp: 0,
    shotgun_choke: 0,
    trauma_kit: 0,
  };

  reset(initialScrap = STARTING_SCRAP): void {
    this.scrap = Math.max(0, initialScrap | 0);
    this.tiers.carbine_comp = 0;
    this.tiers.sidearm_hp = 0;
    this.tiers.shotgun_choke = 0;
    this.tiers.trauma_kit = 0;
  }

  addScrap(amount: number): number {
    const gain = Math.max(0, amount | 0);
    this.scrap += gain;
    return this.scrap;
  }

  canCraft(id: CraftRecipeId): boolean {
    const def = CRAFT_RECIPES.find((r) => r.id === id);
    return def !== undefined && this.scrap >= def.cost;
  }

  tryCraft(id: CraftRecipeId): CraftRecipeDef | null {
    const def = CRAFT_RECIPES.find((r) => r.id === id);
    if (!def || this.scrap < def.cost) return null;
    this.scrap -= def.cost;
    return def;
  }

  getNextUpgradeCost(id: UpgradeId): number | null {
    const def = UPGRADE_DEFS.find((u) => u.id === id);
    if (!def) return null;
    const cur = this.tiers[id];
    if (cur >= def.maxTier) return null;
    return def.costs[cur] ?? null;
  }

  canUpgrade(id: UpgradeId): boolean {
    const cost = this.getNextUpgradeCost(id);
    return cost !== null && this.scrap >= cost;
  }

  tryUpgrade(id: UpgradeId): { def: UpgradeDef; newTier: number } | null {
    const def = UPGRADE_DEFS.find((u) => u.id === id);
    if (!def) return null;
    const cur = this.tiers[id];
    if (cur >= def.maxTier) return null;
    const cost = def.costs[cur];
    if (this.scrap < cost) return null;
    this.scrap -= cost;
    this.tiers[id] = cur + 1;
    return { def, newTier: this.tiers[id] };
  }

  hasAffordableAction(): boolean {
    for (const r of CRAFT_RECIPES) {
      if (this.scrap >= r.cost) return true;
    }
    for (const u of UPGRADE_DEFS) {
      if (this.canUpgrade(u.id)) return true;
    }
    return false;
  }

  getModifiers(): UpgradeModifiers {
    return computeUpgradeModifiers({
      carbine: this.tiers.carbine_comp,
      sidearm: this.tiers.sidearm_hp,
      shotgun: this.tiers.shotgun_choke,
      conditioning: this.tiers.trauma_kit,
    });
  }
}
