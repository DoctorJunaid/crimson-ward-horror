# Third-Party Assets & Attributions — CRIMSON WARD

All third-party visual and audio assets bundled in `public/assets/` are used under permissive open licenses:

## 1. Rigged Zombie Character (`public/assets/characters/zombie.glb`)
- **Title**: Zombie Walk Test
- **Author**: OSCAR CREATIVO
- **Original Model URL**: https://sketchfab.com/3d-models/zombie-walk-test-165fd9342c364216bfdd8c2f1102223c
- **Repository Source**: `LeoOpenBotDevelopment/Three.js-3D-FPS-Game` (`Zombie.glb`)
- **License**: Creative Commons Attribution 4.0 International (**CC BY 4.0**) — https://creativecommons.org/licenses/by/4.0/
- **Modifications**: Textures resized/re-encoded to WebP (`<= 1024px`) for browser performance; rigged skeleton and walk clip preserved intact.

## 2. Environment HDRIs, PBR Surface Textures & Horror Props
- **Source**: Poly Haven (`https://polyhaven.com`)
- **Assets Used**:
  - HDRIs: `courtyard_night`, `burnt_warehouse`
  - Textures: `old_linoleum_flooring_01`, `peeling_painted_wall`, `dirty_tiles`, `dark_brick_wall`, `mossy_cobblestone`, `concrete_floor_worn_001`, `concrete_wall_001`, `brick_wall_001`, `rusty_metal`
  - Props: `large_iron_gate`, `large_castle_door`, `gothic_statue`, `GothicBed_01`, `GothicCabinet_01`, `BarberShopChair_01`, `Rockingchair_01`, `Lantern_01`, `lantern_chandelier_01`, `brass_candleholders`, `covered_car`, `dead_tree_trunk`, `dead_quiver_trunk`, `barrel_stove`, `handsaw_wood`, `crowbar_01`, `Barrel_01`, `ammo_box`, `caged_hanging_light`, `concrete_road_barrier`, `portable_generator`, `modular_industrial_pipes_01`, `industrial_shelf`, `old_military_crate`, `metal_jerrycan`, `old_tyre`, `cardboard_box_01`
- **License**: **CC0 1.0 Universal (Public Domain)** — https://polyhaven.com/license

## 3. Horror Audio Effects (`public/assets/audio/`)
- **Source**: `apoorvdarshan/zombie-game` (`assets/zombie.mp3`, `assets/single gun shot.mp3`, `assets/machine gun (rapid fire).mp3`)
- **License**: **MIT License**

## 4. Player Weapon Viewmodel (`public/assets/weapons/rifle.glb`) — **PLACEHOLDER / NOT SHIPPABLE**
- **Status**: **PLACEHOLDER ONLY — NOT SHIPPABLE FOR PUBLIC RELEASE.** Node naming (`*_carbinerifle`) lacks an explicit upstream open license in `GGG792/realistic-fps-game` and must be replaced with verified CC0 / CC-BY carbine, PDW, and shotgun models in Phase 2.
- **Current Source**: `GGG792/realistic-fps-game` (`assets/weapon_carbinerifle.glb`)
- **Modifications**: Mesh decimation, quantized WebP texture compression, procedural attachment dressing in `src/game/rifleViewmodel.ts`.
