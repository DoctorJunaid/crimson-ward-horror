import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STARTING_SCRAP,
  SurvivalCraftingState,
  computeEnemySalvageDrop,
  computeUpgradeModifiers,
} from './survivalCrafting.ts';

test('computeEnemySalvageDrop scales by archetype and rewards precision/stealth kills', () => {
  assert.equal(computeEnemySalvageDrop(0, false, false), 1);
  assert.equal(computeEnemySalvageDrop(0, true, false), 2);
  assert.equal(computeEnemySalvageDrop(1, false, true), 3);
  assert.equal(computeEnemySalvageDrop(3, false, false), 2);
  assert.equal(computeEnemySalvageDrop(2, false, false), 4);
  assert.equal(computeEnemySalvageDrop(2, true, false), 5);
});

test('SurvivalCraftingState validates costs and deducts scrap cleanly on crafting', () => {
  const kit = new SurvivalCraftingState();
  assert.equal(kit.scrap, STARTING_SCRAP);
  assert.equal(kit.canCraft('craft_syringe'), true);

  const crafted = kit.tryCraft('craft_syringe');
  assert.ok(crafted);
  assert.equal(crafted.amount, 1);
  assert.equal(kit.scrap, 0);

  assert.equal(kit.canCraft('craft_ammo_556'), false);
  assert.equal(kit.tryCraft('craft_ammo_556'), null);
  assert.equal(kit.hasAffordableAction(), false);
});

test('SurvivalCraftingState progresses weapon & trauma upgrades across 2 tiers and caps cleanly', () => {
  const kit = new SurvivalCraftingState();
  kit.addScrap(10); // 13 total

  assert.equal(kit.getNextUpgradeCost('trauma_kit'), 4);
  const t1 = kit.tryUpgrade('trauma_kit');
  assert.ok(t1 && t1.newTier === 1);
  assert.equal(kit.scrap, 9);
  assert.equal(kit.getModifiers().maxPlayerHp, 120);

  assert.equal(kit.getNextUpgradeCost('trauma_kit'), 7);
  const t2 = kit.tryUpgrade('trauma_kit');
  assert.ok(t2 && t2.newTier === 2);
  assert.equal(kit.scrap, 2);
  assert.equal(kit.getModifiers().maxPlayerHp, 140);
  assert.equal(kit.getNextUpgradeCost('trauma_kit'), null);
  assert.equal(kit.tryUpgrade('trauma_kit'), null);
});

test('computeUpgradeModifiers clamps tiers and applies authentic weapon/stamina gains', () => {
  const base = computeUpgradeModifiers({ carbine: 0, sidearm: 0, shotgun: 0, conditioning: 0 });
  assert.equal(base.carbineDamageMult, 1.0);
  assert.equal(base.maxPlayerHp, 100);

  const maxed = computeUpgradeModifiers({ carbine: 5, sidearm: 2, shotgun: 2, conditioning: 2 });
  assert.ok(maxed.carbineDamageMult > 1.2 && maxed.carbineRecoilMult < 0.7);
  assert.ok(maxed.sidearmHeadMultBonus >= 0.4 && maxed.sidearmReloadMult < 0.75);
  assert.ok(maxed.shotgunDamageMult > 1.25 && maxed.shotgunSpreadMult < 0.7);
  assert.equal(maxed.maxPlayerHp, 140);
  assert.ok(maxed.staminaRegenMult > 1.4);
});

test('SurvivalCraftingState reset clears upgrade tiers and restores initial scrap', () => {
  const kit = new SurvivalCraftingState();
  kit.addScrap(10);
  kit.tryUpgrade('carbine_comp');
  kit.reset();
  assert.equal(kit.scrap, STARTING_SCRAP);
  assert.equal(kit.tiers.carbine_comp, 0);
  assert.equal(kit.getModifiers().maxPlayerHp, 100);
});
