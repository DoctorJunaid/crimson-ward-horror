# Third-Party Assets & Attributions — CRIMSON WARD

All third-party visual and audio assets bundled in `public/assets/` are used under verified open or Standard commercial/free licenses:

## 1. Infected Characters & Mixamo Motion Library (`public/assets/characters/`)
- **Base Infected Mesh (`public/assets/characters/zombie.glb`)**:
  - **Title**: Zombie Walk Test
  - **Author**: OSCAR CREATIVO
  - **Original Model URL**: https://sketchfab.com/3d-models/zombie-walk-test-165fd9342c364216bfdd8c2f1102223c
  - **Repository Source**: `LeoOpenBotDevelopment/Three.js-3D-FPS-Game` (`Zombie.glb`)
  - **License**: Creative Commons Attribution 4.0 International (**CC BY 4.0**) — https://creativecommons.org/licenses/by/4.0/
  - **Modifications**: Textures resized/re-encoded to WebP (`<= 1024px`) with meshopt compression; retargeted with 12 Mixamo motion clips (`idle`, `walk`, `run`, `crawl`, `running_crawl`, `attack`, `neck_bite`, `reaction_hit`, `scream`, `agonizing`, `dying`, `death`) with root XZ motion stripped on locomotion clips.
- **Mixamo Infected Skins & Animation Clips (`copzombie.glb`, `zombiegirl.glb`, `parasite.glb`, `pumpkinhulk.glb` + packed clips)**:
  - **Source**: Adobe Mixamo (`https://www.mixamo.com`)
  - **Skins**: `copzombie_l_actisdato`, `Zombiegirl W Kurniawan`, `Parasite L Starkie`, `Pumpkinhulk L Shaw`
  - **Animation Clips**: Scary Zombie Pack (`zombie idle`, `zombie walk`, `zombie run`, `zombie crawl`, `running crawl`, `zombie attack`, `zombie neck bite`, `zombie dying`, `zombie death`, `zombie scream`) + `Zombie Reaction Hit`, `Zombie Agonizing`
  - **License**: **Adobe Mixamo Royalty-Free License** (royalty-free for personal, commercial, and non-profit interactive/game projects; characters and animations may not be redistributed as standalone raw 3D asset files).
  - **Modifications**: Packed into compressed GLB bundles (`<= 1024px` WebP textures, meshopt quantization) with Hips root XZ translation removed from `walk`, `run`, and `crawl` clips via `scripts/pack-mixamo-zombies.py` and `scripts/pack-zombie-clips.mjs`.

## 2. First-Person Weapons & Rigged Gloved Arms (`public/assets/weapons/`)
- **Animated M4A1 Carbine & Rigged Gloved FPS Arms (`public/assets/weapons/m4_animations.glb`)**:
  - **Title**: M4 Animations (FPS Arms + Animated M4 Carbine)
  - **Author**: **BarcodeGames**
  - **Source**: Fab / Sketchfab (`m4_animations.glb`)
  - **License**: **Standard License / CC BY 4.0** (attribution required to BarcodeGames).
  - **Modifications**: Animation timelines (`Draw`, `Fire`, `Reload`, `Reload_Empty`, `Holster`) rebased to `t = 0.0s`; textures resized to 1K WebP (`<= 1024px`) and geometry compressed with meshopt (`scripts/optimize-weapons.mjs`).
- **Model 12 Pump-Action Shotgun (`public/assets/weapons/shotgun_model12.glb`)**:
  - **Title**: Model 12 Pump Action Shotgun (Free)
  - **Author**: **the 9th Earl**
  - **Source**: Fab / Sketchfab (`model_12_pump_action_shotgun_free_standard.glb`)
  - **License**: **Fab Standard License** (free standard license; attribution to the 9th Earl).
  - **Modifications**: Compressed with 1K WebP textures and meshopt (`scripts/optimize-weapons.mjs`) when staged in `raw_assets/`.
- **Makarov 9x18 PM Pistol (`public/assets/weapons/makarov_pistol.glb`)**:
  - **Title**: Makarov Pistol
  - **Author**: **Scape**
  - **Source**: Sketchfab (`makarov_pistol.glb`)
  - **License**: **CC BY 4.0** — https://creativecommons.org/licenses/by/4.0/ (attribution to Scape).
  - **Modifications**: Compressed with 1K WebP textures and meshopt (`scripts/optimize-weapons.mjs`) when staged in `raw_assets/`.

## 3. Environment HDRIs, PBR Surface Textures & Horror Props
- **Source**: Poly Haven (`https://polyhaven.com`)
- **Assets Used**:
  - HDRIs: `courtyard_night`, `burnt_warehouse`
  - Textures: `old_linoleum_flooring_01`, `peeling_painted_wall`, `dirty_tiles`, `dark_brick_wall`, `mossy_cobblestone`, `concrete_floor_worn_001`, `concrete_wall_001`, `brick_wall_001`, `rusty_metal`
  - Props: `large_iron_gate`, `large_castle_door`, `gothic_statue`, `GothicBed_01`, `GothicCabinet_01`, `BarberShopChair_01`, `Rockingchair_01`, `Lantern_01`, `lantern_chandelier_01`, `brass_candleholders`, `covered_car`, `dead_tree_trunk`, `dead_quiver_trunk`, `barrel_stove`, `handsaw_wood`, `crowbar_01`, `Barrel_01`, `ammo_box`, `caged_hanging_light`, `concrete_road_barrier`, `portable_generator`, `modular_industrial_pipes_01`, `industrial_shelf`, `old_military_crate`, `metal_jerrycan`, `old_tyre`, `cardboard_box_01`
- **License**: **CC0 1.0 Universal (Public Domain)** — https://polyhaven.com/license

## 4. Horror Audio & Combat Foley Effects (`public/assets/audio/`)
- **Gunfire & Initial Groan** (`public/assets/audio/zombie_groan.mp3`, `gunshot_single.mp3`, `gunshot_auto.mp3`):
  - **Source**: `apoorvdarshan/zombie-game`
  - **License**: **MIT License**
- **Surface Footsteps** (`public/assets/audio/sfx/Fantozzi-*.ogg`):
  - **Title**: Fantozzi's Footsteps (Grass/Sand & Stone)
  - **Author**: Fantozzi (`https://opengameart.org/content/fantozzis-footsteps-grasssand-stone`)
  - **License**: **CC0 1.0 Universal (Public Domain)**
- **Zombie Groans, Snarls & Pain** (`public/assets/audio/sfx/zombie_groan_*.ogg`, `zombie_attack_*.ogg`, `zombie_pain_*.ogg`):
  - **Title**: Zombies Sound Pack
  - **Author**: artisticdude (`https://opengameart.org/content/zombies-sound-pack`)
  - **License**: **CC0 1.0 Universal (Public Domain)**
  - **Modifications**: Selected clips encoded to Ogg Vorbis (`q3`, mono) for fast browser streaming.
- **Weapon Reloads & Shotgun Pump** (`public/assets/audio/sfx/reload_rifle.ogg`, `reload_smg.ogg`, `shotgun_pump.ogg`):
  - **Title**: Gun Reload Sounds
  - **Author**: SpringySpringo (`https://opengameart.org/content/gun-reload-sounds`)
  - **License**: **CC0 1.0 Universal (Public Domain)**
- **Player Hurt Grunts** (`public/assets/audio/sfx/player_hurt_*.ogg`):
  - **Title**: Male Grunt/Yelling sounds
  - **Author**: HaelDB (`https://opengameart.org/content/male-gruntyelling-sounds`)
  - **License**: **CC0 1.0 Universal (Public Domain)**
- **Melee & Flesh Impact Thuds** (`public/assets/audio/sfx/flesh_hit_*.ogg`):
  - **Title**: Punch, slap, n' kick
  - **Author**: CGEffex / congusbongus (`https://opengameart.org/content/punch-slap-n-kick`)
  - **License**: **CC BY 3.0** — https://creativecommons.org/licenses/by/3.0/
- **Modern Firearms, Explosions, Dry-Fire & Weapon Handling** (`public/assets/audio/modern/m4a1_shot_*.ogg`, `makarov_shot_*.ogg`, `shotgun_shot_*.ogg`, `explosion_*.ogg`, `dryfire.ogg`, `weapon_switch.ogg`):
  - **Title**: Q009's Weapon Sounds
  - **Author**: Q009 / Calinou (`https://opengameart.org/content/q009s-weapon-sounds`)
  - **License**: **CC BY-SA 3.0** — https://creativecommons.org/licenses/by-sa/3.0/
  - **Modifications**: Trimmed tails, peak-normalized, and re-encoded to Ogg Vorbis (`q5`, 44.1 kHz stereo) via `ffmpeg`.
- **Tactical Magazine & Shell Reload Foley** (`public/assets/audio/modern/reload_mag_*.ogg`, `shell_insert.ogg`):
  - **Title**: Gun Reload Sound Effects
  - **Author**: BMacZero / Brian MacIntosh (`https://opengameart.org/content/gun-reload-sound-effects`)
  - **License**: **CC0 1.0 Universal (Public Domain)**
  - **Modifications**: High-pass filtered and encoded to Ogg Vorbis (`q5`).
- **Stereo Night Rain Loop** (`public/assets/audio/modern/rain_loop.ogg`):
  - **Title**: AMB Rain Loop 2
  - **Author**: Kresiek The Furry (`https://opengameart.org/content/amb-rain-loop-2`)
  - **License**: **CC0 1.0 Universal (Public Domain)**
  - **Modifications**: Crossfade-looped 18-second stereo segment encoded to Ogg Vorbis (`q5`, 48 kHz).
- **Natural Rolling Thunder Swells** (`public/assets/audio/modern/thunder_1.ogg`, `thunder_2.ogg`):
  - **Title**: rain and thunders (`Dark_Rainy_Night(ambience).ogg`)
  - **Author**: kindland (`https://opengameart.org/content/rain-and-thunders`)
  - **License**: **CC0 1.0 Universal (Public Domain)**
  - **Modifications**: Extracted two thunder swells with clean fades, low-pass warmth, and Ogg Vorbis (`q5`) encoding.

## 5. Horror Display Typography (`public/assets/fonts/`)
- **Swamp Witch Display Font (`public/assets/fonts/SwampWitch.ttf`)**:
  - **Title**: Swamp Witch
  - **Author**: **Chad Savage / Sinister Fonts** (`http://www.sinisterfonts.com`)
  - **Source**: DaFont (`https://www.dafont.com/swamp-witch.font`)
  - **License**: **100% Free** (personal & commercial use permitted per included `SWAMP_WITCH_README.txt`).
  - **Usage**: Applied to major horror display titles (`CRIMSON WARD`, death/debrief headers, and `SUBJECT ZERO` boss title).

