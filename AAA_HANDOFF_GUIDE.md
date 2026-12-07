# BODYCAM-WASM — AAA Production Handoff & Engineering Guide

> **Purpose:** Engineering blueprint for the next AI agent (or team) taking `bodycam-wasm` from its current playable 1v1 LAN / Solo MVP prototype into a commercial-grade, high-emotion AAA browser tactical shooter.
>
> **Workspace Root:** `/home/cause/Desktop/bodycam-wasm`
> **Stack:** Rust/WASM 128 Hz fixed-tick deterministic simulation (`crates/sim`), Three.js WebGPU + WebGL2 fallback renderer (`src/engine/`), procedural + GLB/KTX2 asset pipeline (`scripts/optimize-props.mjs`), custom zero-dependency RFC 6455 LAN WebSocket server (`server/wsLite.mjs`, `server/lanGameServer.mjs`), Vite + TypeScript frontend (`src/`).

---

## 0. Executive State & Root-Cause Diagnosis: Why It Still Feels Like an "Empty MVP"

On paper, the current MVP already has working foundations:
- **128 Hz Rust/WASM core (`crates/sim`):** slide (`Shift+C`), counter-strafe acceleration, Q/E lean, grenade fragmentation, destructible wall damage stages, and hitscan raycasts (`cargo test`: `21 passed; 0 failed`).
- **Graphics & post-FX (`src/engine/`):** Three.js renderer with PBR warehouse shell, procedural wet-concrete puddles (`src/engine/assets.ts`), ACES tone mapping, barrel lens distortion, chromatic aberration, bloom, and film grain (`src/engine/bodycamPost.ts`).
- **Networking (`server/` + `src/net/lanClient.ts`):** zero-dep LAN WebSocket server (`attachLanGameServer`), automatic Solo Bot <-> 1v1 human 100-kill TDM switching, `150 HP + 150 ARMOR` with 2 armor plates (`[V]`), and 7 field pickups (`FIELD_PICKUPS`).
- **Asset footprint:** `npm run check:budget` passes at `15.65 MB / 45.00 MB` (`public/assets`) and `17.15 MB / 45.00 MB` (`dist`).

Yet **human playtesting immediately reveals an "emotionless, dead MVP" feel**. Every single symptom maps to specific missing layers across animation, camera/lens feedback, spatial audio, environment atmosphere, netcode authority, and game UX:

| Symptom Observed in Playtest | Exact Root Cause in Current Codebase | AAA Remedy Section |
| :--- | :--- | :--- |
| **Floodlight stands look half-invisible** | `scripts/optimize-props.mjs:25` decimates `flood_lights.glb` at `ratio: 0.12, error: 0.018` across a ~4.5 m cable extension span (~8 cm error tolerance), shredding thin tripod struts and leaving `flood_lights_floor_double_a_light_01` at `44` tris with `alphaMode: BLEND` + `doubleSided: true` (`flood_lights_glass`). | **Section 1 (P0 Fix)** |
| **Gunplay feels floaty & detached** | `src/game/rifleViewmodel.ts` renders a disembodied floating `weapons/rifle.glb` with **no rigged FPS arms/hands**. ADS is a linear lerp (`hipX/Y/Z` → `adsX/Y/Z`), reload (`lines 352-362`) is a pure math curve (`py -= curve * 0.14`, `rx -= curve * 0.38`, `rz += curve * 0.55`, bolt tick `pz += ... * 0.04`), and armor plating (`[V]`), grenades, melee, inspect, and hurt flinches have **zero viewmodel animations**. | **Section 2 (Pillar 1)** |
| **Enemies move & die like stiff mannequins** | `src/game/botManager.ts` and `src/game/remotePlayerManager.ts` clone `soldier.glb` without a rifle in hand, sink the whole rig `-0.32 m` underground on crouch (`remotePlayerManager.ts:226`), have zero upper-body aim-pitch IK, zero directional hurt staggers, and tip over around their ankle pivot (`-Math.PI * 0.48`) on death instead of physics/animated ragdoll. | **Section 3 (Pillar 2)** |
| **Getting shot or sliding lacks visceral emotion** | `src/game/ballisticsFx.ts` emits identical generic dust puffs (`MAX_PUFFS = 18`) and flat decals (`MAX_DECALS = 64`) for every surface. `src/engine/bodycamPost.ts` lacks directional blood/scratched-lens droplets, hit-punch rotational camera impulse, tinnitus/suppression desaturation, slide tilt-roll, and mantle/vault momentum. | **Section 4 (Pillar 3)** |
| **Warehouse feels flat & sterile overhead** | Clear sky is a flat solid `0x9cb4c9` color instead of an equirectangular HDR/EXR-baked skybox + distant industrial silhouette + volumetric light shafts; pickups are bare floating primitives (`OctahedronGeometry`/`BoxGeometry`); no contact shadows on `Fast` preset. | **Section 5 (Pillar 4)** |
| **Zero spatial awareness ("where did shots come from?")** | `src/engine/audio.ts` (`WarehouseAudioEngine`) uses WebAudio oscillators & filtered noise buffers with **zero `AudioListener` / `PannerNode` (HRTF)** 3D panning, zero occluded muffled gunshots behind walls, zero tactical radio voice callouts, and synthetic stings. | **Section 6 (Pillar 5)** |
| **100-kill TDM drags; multiplayer feels janky** | `server/lanGameServer.mjs` trusts client `hit_claim` with no server-side pose rewind or line-of-sight verification; remote entities snap without a 100 ms snapshot interpolation buffer; no Killcam, single weapon only, no mid-match events. | **Section 7 (Pillar 6)** |
| **Looks like a tech demo before spawning** | `index.html` + `src/main.ts` boot straight into a flat `#boot-screen` / `#deploy-screen` overlay; no Settings menu (sens/FOV/audio/binds/graphics), no Loadout screen, no scoreboard tab (`[Tab]`), no hit direction arc / death recap. | **Section 8 (Pillar 7)** |

---

## 1. P0 Immediate Fix: Half-Invisible Floodlight Stands (`public/assets/props/flood_lights.glb`)

**Do this first before any new features.**

### Exact Verified Root Cause
Inspection of `public/assets/props/flood_lights.glb` and `scripts/optimize-props.mjs:25` revealed:
1. `scripts/optimize-props.mjs:25` defines:
   `'flood_lights.glb': { ratio: 0.12, error: 0.018, joinMeshes: true }`
2. Mesh primitives inside the optimized GLB:
   - Material `flood_lights` (`alpha OPAQUE`, `double true`, `baseA 1`):
     - `flood_lights_cable_a_geo`: `686` tris (`worldY -0.02..1.45`, `worldX -2.22..2.08`)
     - `flood_lights_cable_extension_geo`: `12098` tris (`worldY -0.00..1.77`, `worldX -2.41..2.14`)
   - Material `flood_lights_glass` (`alpha BLEND`, `cutoff 0.5`, `double true`, `baseA 1`):
     - `flood_lights_floor_double_a_light_01`: `44` tris (`worldY 0.05..1.70`, `worldX -2.32..2.09`)
3. Why it looks half-invisible in-game:
   - `meshoptimizer` computes `error` relative to the mesh bounding-box diameter. Because the cable extension spans ~4.5 m across `worldX`, `error: 0.018` permits ~8 cm of vertex collapse! That collapsed thin metal tripod tubes and lamp-head brackets into degenerate slivers while wasting 12k tris on coiled ground cables.
   - `joinMeshes: true` merged sub-meshes before simplification and paired an `OPAQUE` frame with a `doubleSided: true` + `alphaMode: BLEND` glass mesh (`flood_lights_glass`). Under WebGL/WebGPU depth sorting, `BLEND` + `doubleSided` causes parts of the stand/head to depth-sort behind or drop pixels, making the floodlight appear half-transparent or missing struts.

### Exact Engineering Fix
1. Re-fetch or restore the un-decimated source `flood_lights.glb` (via `npm run fetch-assets` or original Polyhaven/source tarball before `optimize-props.mjs` overwrote it).
2. Split `flood_lights.glb` processing in `scripts/optimize-props.mjs`:
   - **Never join** `flood_lights_glass` with opaque frame/cable geometry (`joinMeshes: false`).
   - Change simplification settings to preserve silhouette on thin struts:
     `{ ratio: 0.55, error: 0.001, joinMeshes: false }` (or skip `simplify` on `flood_lights_floor_double_a_light_01` and the tripod frame).
   - Strip or heavily simplify *only* the coiled ground cable (`flood_lights_cable_extension_geo`, dropping it from 12,098 tris to ~400 tris) while keeping the stand legs, telescoping pole, yoke, and dual lamp housings intact.
   - Force `flood_lights` frame materials to `alphaMode: 'OPAQUE'`, `doubleSided: false` (after verifying consistent outward normals; use `doubleSided: true` only on actual single-sheet shrouds if needed, never with `BLEND`).
   - Set `flood_lights_glass` to `alphaMode: 'OPAQUE'` with warm emissive map/factor (`emissiveFactor: [1.0, 0.92, 0.78]`) + low roughness (`0.12`) instead of `alphaMode: 'BLEND'`, or keep a separate emissive lens pane with `depthWrite: true` so WebGPU/WebGL never drops faces during transparent pass sorting.
3. Verify at placement sites in `src/game/warehouseLayout.ts` that stand tripod feet rest cleanly on `y = 0` (`boundingBox.min.y` snapped to floor) and add an actual `SpotLight` / volumetric cone sprite on key arena floodlights with **zero invisible collision box oversized beyond the tripod legs**.

---

## 2. Pillar 1: Visceral First-Person Body, Rigged Arms & Weapon Mechanics (`src/game/rifleViewmodel.ts`)

### Current Gaps
- Only `public/assets/weapons/rifle.glb` floats in front of the camera — zero hands, forearms, gloves, sleeves, or watch/tactical patch.
- One gun (`rifle`), stub math-curve reload (`lines 352-362`), no slide-cancel/sprint-to-fire/ADS-tilt animations, no physical magazine drop, no tactical flashlight/laser toggle, no recoil recovery curve vs. screen punch decoupling.

### AAA Implementation Spec
1. **Acquire & Rig First-Person Arms + Weapon Sockets:**
   - Replace floating gun with a dedicated **FPS Dual-Arm Rig (`fps_arms.glb`)** (gloved tactical sleeves, left/right IK hand anchors, clavicle twist bones) paired with weapon socket bones (`socket_weapon_r`, `socket_mag`, `socket_bolt`, `socket_optic`, `socket_muzzle`).
   - Author / import **GLTF `AnimationClip` tracks** (at 60 fps baked curves) per weapon:
     - `draw` (0.45 s), `holster` (0.30 s)
     - `idle_breath`, `walk_cycle`, `tac_sprint`
     - `fire_hip`, `fire_ads` (short 0.08 s sharp backward impulse + bolt reciprocation + ejector port open)
     - `reload_tactical` (1.65 s — mag still seated, retain +1 chambered round!) and `reload_empty` (2.25 s — mag eject drop + fresh mag insert slap + charging handle rack / bolt release)
     - `inspect` (`[I]` key — tilt weapon to inspect receiver, brass check, mag window)
     - `armor_plate` (`[V]` key — brief weapon dip left hand pulling ceramic plate into vest + zipper/velcro snap — matches `lanGameServer.mjs` plate mechanic)
     - `grenade_throw` (`[G]` key — left-hand pin pull, spoon release, overhand throw)
     - `melee_bash` (`[F]` key — stock bash / combat knife swipe for breaking cracked barricade panels without wasting ammo)
     - `hurt_flinch_left` / `hurt_flinch_right` / `hurt_flinch_front` (procedural additive springs triggered by `hitDir`!).
2. **True Bodycam Camera + Gun Coupling ("Unrecord / Bodycam" Signature Feel):**
   - Separate **Eye Camera** from **Weapon Aim Point (Free-Aim Deadzone)**: allow `±3°` subtle lagged inertia where the weapon barrel leads/trails micro-aim turns smoothly before eye centers, creating unmistakable chest/helmet-mounted camera weight without hurting competitive crosshair accuracy during ADS.
   - **Recoil Architecture (Rust + Client Visual):**
     - `crates/sim/src/weapon.rs` drives deterministic spread + vertical/horizontal recoil pattern table + first-shot accuracy bonus.
     - Client adds dual-spring **Camera Kick** (instant pitch/roll pop + slower neck recovery) plus **Stock-in-Shoulder Z-Kick** and micro lens-shake proportional to caliber.
   - **Real 3D Cant / Laser Aim Mode:** toggle `[B]` or Tactical Stance when holding Sprint/Q/E lean — cant weapon 35° to use visible green IR laser + flashlight beam cone.
3. **Weapon Arsenal (Minimum 3 Distinct Classes):**
   - **Carbine (`MK18 5.56`):** balanced full-auto, crisp ADS, 30+1 mag.
   - **SMG (`MP7 / Vector`):** ultra-fast draw & ADS, tight hipfire while sliding, high ROF, sharp damage falloff past 18 m.
   - **Pump/Tactical Shotgun (`M870 Breacher`):** brutal close-range torso + destructible-wall shredder (`2.5x` breach multiplier on wood/drywall crates!), shell-by-shell interruptible reload.
   - **Sidearm (`G19` secondary on `[2]`):** fast panic-swap when primary clicks empty (`0.25 s` draw).

---

## 3. Pillar 2: Expressive Third-Person Character Animation & Death Physics (`botManager.ts`, `remotePlayerManager.ts`)

### Current Gaps
- `soldier.glb` plays only basic locomotion clips; no weapon attached to right hand (`mixamorigRightHand` / weapon bone), crouch drops the entire mesh `-0.32 m` into the concrete floor (`remotePlayerManager.ts:226`), no upper-body vertical look pitch, no hit reactions, and death tips the character rigidly around the feet (`rotation.x = -Math.PI * 0.48`).

### AAA Implementation Spec
1. **Proper Skeletal Animation State Machine (`SoldierAnimController`):**
   - Extract/retarget clean **Mixamo / Quaternius / CC0 tactical rifle clips** onto `soldier.glb`:
     - `idle_rifle`, `walk_fwd`, `walk_back`, `strafe_left`, `strafe_right`, `run_fwd`, `sprint_rifle`
     - `crouch_idle`, `crouch_walk` (real knee-bend crouch — remove the `-0.32 m` floor sink hack in `remotePlayerManager.ts:226`!)
     - `slide_loop` (hip-slide pose matching player slide state)
     - `reload_rifle`, `throw_grenade`, `plate_insert`
     - **Hit-Reaction Additive Overlays (0.22 s):** `hit_head`, `hit_chest`, `hit_shoulder_l`, `hit_shoulder_r` triggered cleanly by body-zone hit data.
     - **Multiple Death Clips (or Active Ragdoll):** `death_front`, `death_back`, `death_headshot_crumple` chosen by hit direction + lethal zone — **or better, lightweight Cannon-es / Rapier capsule-limb ragdoll** activated upon death with impulse from the killing shot vector!
2. **Weapon Bone Attachment + Muzzle Flash + Brass in World:**
   - Attach a simplified 3rd-person `rifle_tp.glb` to the soldier's right-hand bone with left-hand support alignment, plus an active muzzle point light/flash and visible laser line when enemy ADS's (instant tactical readability!).
3. **Procedural Upper-Body Spine Aim Pitch + Lean:**
   - Blend `spine1` / `spine2` / `head` pitch smoothly to network `pitch` (`±60°`) and roll `spine` ±`14°` on `Q/E` lean so peering enemies visibly tilt around pallet stacks and corner doorways.
4. **Locomotion Foot Grounding & Turn-in-Place:**
   - Rotate lower body cleanly along velocity vector while upper torso faces look yaw (with 45° deadzone turn-in-place shuffle), eliminating "ice-skating" sideways feet.

---

## 4. Pillar 3: Movement Fluidity, Camera Emotion & Bodycam Lens Psychology

### Current Gaps
- Only horizontal walk/sprint, jump, crouch, Q/E lean, and slide exist. No vaulting/mantling over crates/barricades, no falling heavy-land impact, no emotional feedback when hurt or low HP, and static lens vignette.

### AAA Implementation Spec
1. **Mantle / Vault System (Rust `crates/sim/src/movement.rs`):**
   - When player presses `Space` facing an obstacle `0.6 m – 1.35 m` tall (crates, sandbags, low concrete barriers, exploded half-walls) with clear space above: trigger a `0.42 s` deterministic vault arc in `crates/sim` with synchronized left-hand brace camera dip & roll! Makes the warehouse vertical and fluid instead of forcing players around waist-high boxes.
2. **Procedural Camera Emotion Layer (`src/engine/cameraRig.ts`):**
   - **Step & Landing Impulse:** heavy thump + downward spring compression proportional to fall velocity `vy`, plus cloth/gear rattle.
   - **Slide Tilt & Speed FOV:** smooth roll `-4.5°` into slide + slight `+6°` FOV widen + edge wind streak blur.
   - **Damage Hit-Punch & Suppression:** taking damage fires a directional roll/pitch snap *toward* the bullet impact (`hitFromAngle`) + brief focus blur (`0.12 s`). Near-miss bullets within `1.2 m` trigger subtle **suppression vignette + high-frequency crack**.
   - **Low-Health Desperation (`HP <= 40`):** progressive desaturation, chromatic aberration pulse synced to heartbeat BPM, shallow breathing sway on ADS (hold `Shift` in ADS to steady breath for 3 s!).
3. **Post-FX Bodycam Immersion (`src/engine/bodycamPost.ts`):**
   - Add **Dynamic Screen-Space Rain/Sweat/Blood Droplets Shader Pass** (fades out over 3–4 s after taking damage or stepping under roof leaks/skylights).
   - Add **Authentic AXON/Bodycam Overlay Polish:** crisp micro timestamp (`REC ● 2026-12-06 21:14:09 UTC`), unit callsign ID, battery/bitrate subtle telemetry corner — keep center 85% crystal-clear for competitive play (and make heavy distortion toggleable in Settings!).
4. **Surface-Aware Ballistics & Gore/Debris (`src/game/ballisticsFx.ts`):**
   - Tag every collider/mesh with `surfaceType: 'concrete' | 'metal' | 'wood' | 'drywall' | 'glass' | 'flesh'`:
     - **Concrete/Brick:** grey cement chips + persistent dust cloud + dark crater decal.
     - **Metal (containers, barrels, racks, floodlight poles):** bright orange directional spark shower + scorch streak + ricochet ping!
     - **Wood (pallets, crates):** flying splinters + tan dust.
     - **Flesh / Armor:** if enemy has Armor > 0, **blue/white ceramic shard sparks + Kevlar tear sound**; if HP hit, **crimson mist burst + wall blood splatter decal behind target**!

---

## 5. Pillar 4: Environment Atmosphere, Production Assets & Destruction Depth

### Current Gaps
- Flat `0x9cb4c9` solid clear background overhead, flat shadows in `Fast` preset, primitive rotating geometry pickups, and static ambient lighting with low environmental storytelling.

### AAA Implementation Spec
1. **True Skybox, Distant Industrial Horizon & Volumetric Skylights:**
   - Replace solid `0x9cb4c9` background with a **2K Equirectangular Sky Environment (`sky_overcast_dusk.hdr` or packed WebP/KTX2)** driving both background & scene IBL (`scene.environment`), plus low-poly distant factory silhouettes/cranes outside the warehouse windows so skylights look out onto a real world!
   - Add soft additive **Volumetric God-Ray Light Cones** slanting through roof skylights (`DepthFade` / Fresnel-attenuated shader cones, ~6 draw calls, near-zero GPU cost).
2. **Real GLB Pickups + Diegetic Crate Interactions:**
   - Replace floating geometric `OctahedronGeometry`/`BoxGeometry` pickups in `src/game/livingWorld.ts` with proper GLB props inside military supply cases:
     - **Ammo Crate:** open metal 5.56 ammo tin + brass belt (`[E]` or auto-walk).
     - **Armor Plate Carrier / Ceramic Insert:** tactical plate icon + matte vest mesh.
     - **IFAK Medkit:** red-cross trauma pouch.
     - **Breach C4 / Frag Box:** olive ammo box with blinking armed LED.
3. **Dynamic Shadows + Grounded Contact Shadows:**
   - Even on `Fast` preset, use a cheap **projected blob contact-shadow decal** under every soldier, barrel, and crate so nothing ever looks like it floats above the floor.
   - Enable crisp Cascaded / tight PCF shadow map on the hero directional skylight + local shadow caster on dynamic explosions/flashlights on `High` preset.
4. **Richer Destruction & Interactive Props (`destructibleManager.ts` + `physicsPropManager.ts`):**
   - **Shootable Lights:** shooting floodlight glass (`flood_lights.glb`) or overhead lamps pops sparks, shatters glass particles, and extinguishes that `PointLight`/`SpotLight`, creating real tactical darkness zones!
   - **Pressurized Fire Extinguishers / Steam Pipes:** shooting wall pipes/cylinders sprays a continuous white smoke/steam screen for 8 s (tactical cover!).
   - **Glass Skylights / Office Windows:** real shattering glass panes (`physicsPropManager.ts`) with crisp acoustic shatter.
   - **Destructible Cover Chunks:** give `crates/sim/src/destructible.rs` per-segment/voxel sub-panels on brick/plywood walls so gunfire literally carves shoot-through peek holes instead of dropping an entire panel at once.

---

## 6. Pillar 5: 3D HRTF Spatial Audio & Production Soundscapes (`src/engine/audio.ts`)

### Why Audio Creates 50% of Game Emotion
Right now, `WarehouseAudioEngine` in `src/engine/audio.ts` synthesizes everything via raw oscillators/noise into a flat stereo master bus. Players **cannot tell left vs. right vs. behind**, gunshots lack mechanical punch, and there is zero human voice emotion.

### AAA Implementation Spec
1. **Mandatory 3D WebAudio Spatializer (`AudioListener` + `PannerNode`):**
   - Sync `ctx.listener.positionX/Y/Z`, `forwardX/Y/Z`, `upX/Y/Z` every frame from Three.js camera matrix.
   - Play every world gunshot, footstep, shell bounce, explosion, glass shatter, spark, and voice line through a pooled `PannerNode({ panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 2.5, maxDistance: 65, rolloffFactor: 1.4 })`.
2. **Wall-Occlusion Lowpass Filter:**
   - For distant world shots (`> 6 m`), run one fast raycast against the Rust/Three static wall BVH: if occluded, insert a `BiquadFilterNode` (`lowpass` at `650 Hz`, `-6 dB` gain) so shots behind concrete containers sound authentically muffled/boomy inside the warehouse!
3. **Replace Synth SFX with Layered Real CC0 Audio Samples (OGG/Opus, < 2.5 MB total):**
   - **Multi-layered Weapons:** separate `crack_transient` + `mechanical_bolt` + `sub_thump` + `warehouse_tail` (randomized pitch `0.96–1.04` so rapid fire never sounds robotic).
   - **Bullet Whiz / Crack:** supersonic whip sample when an enemy round passes within `2.0 m` of player camera.
   - **Distinct Armor vs. Flesh Hit Markers:** sharp synthetic tick on armor break (`armor_crack.ogg`) vs. wet thud + subtle kill chime (`kill_confirm.ogg`) — never obnoxious arcade beeps, crisp tactical feedback.
   - **Surface-Specific Footsteps:** concrete scuff, metal catwalk clang, puddle splash, shattered glass crunch!
4. **Tactical Radio & Combat Voiceovers (Massive Emotional Lift):**
   - Short radio-squelched callouts (synthesized/recorded CC0 voice packs processed through bandpass + walkie-talkie chirp):
     - Match start: *"Weapons free. Secure the depot."*
     - Reloading / Low mag / Frag out / Taking fire / Armor broken / Kill streak (5, 10) / 10 kills remaining / Match point!
     - Enemy grunts & pained breath cues on hurt/death (directional HRTF so you *hear* someone drop behind cover).

---

## 7. Pillar 6: Production Multiplayer Netcode & Scaling Beyond 1v1 LAN (`server/` + `src/net/`)

### Current Security & Feel Bottlenecks in `server/lanGameServer.mjs`
- **No snapshot buffering/interpolation:** remote player updates render almost directly on arrival, causing jitter under Wi-Fi packet loss.
- **No server-side hit validation:** `hit_claim` trusts the client's claimed hit/distance/zone without checking server-side lag-compensated history or wall occlusion.
- **Hardcoded single-room 1v1 LAN:** `server/wsLite.mjs` runs one global lobby on local HTTP server; cannot host multiple concurrent rooms/matches on the public internet.

### AAA Multiplayer Upgrade Path
1. **64 Hz Server Snapshot Tick + 100 ms Client Interpolation Buffer:**
   - Binary compact WebSocket frames (`ArrayBuffer` with `DataView`, ~36 bytes/player/tick instead of verbose JSON!).
   - Client maintains a `SnapshotRingBuffer` and renders remote players `renderTime = serverTime - 90ms`, interpolating position, yaw, pitch, stance, and anim weights smoothly via Hermite/Catmull-Rom curves.
   - Client still predicts **local movement & weapon fire at 128 Hz** in `crates/sim` instantaneously (0 ms local input lag).
2. **Server-Side Lag-Compensated Hit Validation (Pose Rewind):**
   - Server stores last `500 ms` (32 ticks) of every player's `[pos, stance, capsule/hitbox]`.
   - When client sends `{ fireSeq, clientShotServerTime, rayOrigin, rayDir }`:
     - Clamp `rewindTime` to max `250 ms`.
     - Rewind target's hitbox to `rewindTime` and test ray vs. **static map wall AABBs/BVH first** (preventing wallbang exploits), then test **Head / Torso / Limb capsules** authoritatively on the server!
   - Server returns `hit_ack { targetId, zone, damage, targetArmor, targetHp, killed }` within one RTT (~10–40 ms) while client plays muzzle/tracer/wall-sparks immediately.
3. **Killcam / Final Kill Replay (`3.5 s` Ring Buffer):**
   - Client continuously records the last `4 seconds` of enemy/local pose + shot events into a tiny circular array. Upon death, play a gritty VHS/bodycam **"SIGNAL LOST // REPLAYING FINAL 3.5s"** from the killer's POV before respawn!
4. **Online Deployment Architecture (From LAN to Public Browser Game):**
   - **Room Manager (`Matchmaker`):** lobby IDs (`JOIN CODE: ABCD`), public quickplay queue (`1v1`, `2v2`, `4v4 TDM`, `FFA`), max 8 players/room.
   - **Hosting:** Dockerize Node WS server (`server/lanGameServer.mjs` upgraded with `uWebSockets.js` or native `ws` behind TLS reverse proxy `wss://`) on Fly.io / Cloud Run / Cloudflare Workers + Durable Objects, serving static Vite `dist/` on CDN/Cloudflare Pages.
   - **Keep LAN Auto-Discovery Alive:** preserve `--lan` / automatic local subnet QR code + room link so friends on home Wi-Fi still join in 1 click without accounts!

---

## 8. Pillar 7: AAA UX/UI, Game Modes, Loadouts & Match Pacing (`index.html`, `src/main.ts`, `src/style.css`)

### Why the UI Currently Feels Like a Prototype
- Clicking Play drops straight out of a static dark splash card into an identical 100-kill loop with no customization, no Settings pause menu, no weapon selection, no round climax, and sparse combat feedback.

### AAA UX/UI Checklist
1. **Live 3D Tactical Pre-Game Lobby (`#deploy-screen`):**
   - Instead of blurring/hiding the world behind a dark rectangle, frame the live 3D warehouse with a **slow dolly camera orbiting your 3D operator** holding your currently selected loadout under the warm floodlights!
   - Clean tabbed UI: **`PLAY`** (Quickplay / Host LAN / Join Code) | **`LOADOUT`** (Primary, Secondary, Tactical Grenade/Smoke, Armor Type) | **`OPERATORS`** | **`SETTINGS`**.
2. **Full Pause & Settings Menu (`[Esc]` — Accessible Any Time):**
   - **Controls:** Hip Sensitivity, ADS Sensitivity Multiplier, Invert Y, Toggle vs. Hold ADS/Crouch, full Keybind Remapping (`localStorage` persisted).
   - **Graphics:** Preset (`Potato` / `Competitive` / `Bodycam High` / `Ultra`), FOV (`75–110°`), Resolution Scale (`0.6x–1.0x`), Bodycam Distortion Intensity slider (`0–100%`), Film Grain toggle, FPS/Ping telemetry toggle.
   - **Audio:** Master, SFX, Ambience, Radio Voice, Hitmarker volumes.
3. **Rich, Uncluttered Combat HUD:**
   - **Directional Damage Arc Indicator:** crisp crimson chevron rotating smoothly around center reticle pointing directly toward the attacker for `1.1 s`.
   - **Dynamic Crosshair + Hitmarker System:** X-cross expands dynamically with movement/recoil bloom; white ticks on body hit, **blue tick on Armor**, **double-red X + subtle skull tick on Headshot Kill**.
   - **Killfeed + Streak Banners:** compact top-right weapon-icon killfeed (`[HEADSHOT]`, `[WALLBANG]`, `[FRAG]`, `[MELEE]`), plus low-profile center-top accolade badges (`DOUBLE KILL`, `ARMOR SHATTERED`, `CLUTCH`).
   - **`[Tab]` Full Scoreboard Overlay:** Kills / Deaths / Assists / Damage / Ping / KDR / Accuracy %, auto-shown during end-of-match MVP podium!
4. **Match Pacing & Game Modes (Fix the Exhausting 100-Kill Grind):**
   - Keep **100-Kill TDM ("Rampage / Endless")** as an explicit mode option, and add tightly paced defaults:
     - **Tactical 1v1 / 2v2 Showdown (First to 7 Rounds, 90 s/round):** round-based buy/loadout tension, shrinks overtime capture zone inside central warehouse at `0:20` so campers must fight!
     - **Fast TDM (First to 40 Kills or 8 Minutes):** brisk momentum with mid-match **"SUPPLY DROP / BLACKOUT EVENT"** at 50% score (warehouse overhead lights flicker/cut for 25 s -> tactical flashlights & IR lasers turn on, high-tier Armor + Breacher crate drops in center!).
     - **Bot Difficulty & AI Personality (`crates/sim/src/bot.rs`):** `Recruit`, `Operator`, `Veteran` — bots that actually take cover behind intact walls, throw frags when you camp a corner, flank through side catwalks, and strafe-shoot instead of walking straight into sights.

---

## 9. Phased Execution Roadmap & Production Asset Strategy

Execute cleanly in sequential sprints — verify `cargo test`, `npm run build`, and `npm run check:budget` at the end of every sprint.

### Sprint 1 — P0 Bugfix & Visual Grounding (Immediate Wins)
- [ ] **Fix `flood_lights.glb` half-invisibility** in `scripts/optimize-props.mjs` + rebuild GLB (Section 1).
- [ ] Remove `-0.32 m` crouch floor-sink in `src/game/remotePlayerManager.ts:226` & add cheap blob contact shadows.
- [ ] Add **3D Directional Damage Arc**, **Armor-color Hitmarkers**, and **`[Esc]` Settings Modal** (Sens/FOV/Distortion/Volume).
- [ ] Replace flat `0x9cb4c9` sky with **2K equirectangular skybox + exterior horizon silhouettes + skylight light cones**.

### Sprint 2 — 3D HRTF Spatial Audio & Real CC0 Foley
- [ ] Add `AudioListener` + pooled `PannerNode` (HRTF) + raycast wall-occlusion lowpass in `src/engine/audio.ts`.
- [ ] Bundle compressed OGG/Opus CC0 audio pack (`< 2.5 MB`): weapon layers, shell clinks, surface footsteps, armor break, bullet crack, radio callouts.
- [ ] Wire shootable lights (shoot bulb -> spark + light off) and fire-extinguisher steam cover.

### Sprint 3 — First-Person Rigged Arms, Real Reloads & Arsenal
- [ ] Import/rig `fps_arms.glb` + attachment sockets (`magazine`, `bolt`, `muzzle`, `optic`).
- [ ] Author real GLTF `AnimationClip` tracks (`draw`, `fire`, `reload_tactical`, `reload_empty`, `plate_insert`, `grenade`, `melee`, `inspect`, `hurt_flinch`).
- [ ] Ship 3 primaries (`MK18`, `MP7`, `M870 Shotgun`) + secondary pistol (`[2]`) + Loadout selector UI.
- [ ] Add free-aim bodycam micro-lag, fall landing compression, vault/mantle over `0.6–1.35 m` cover in `crates/sim`, and lens water/blood droplets in `src/engine/bodycamPost.ts`.

### Sprint 4 — Third-Person Soldier Realism & Ragdoll
- [ ] Attach 3rd-person weapon + active laser sight + muzzle flash to `soldier.glb` hand bone.
- [ ] Add real crouch, slide, reload, directional hit-flinch, upper-body aim-pitch IK, and `Q/E` spine lean.
- [ ] Replace ankle-pivot death tilt with directional death clips or active capsule ragdoll + blood wall decals + surface-specific ballistics FX (`concrete`, `metal`, `wood`, `flesh`).

### Sprint 5 — Production Netcode, AI Tactics & Modes
- [ ] Binary WebSocket snapshots (`64 Hz`) + client `90 ms` interpolation buffer (`SnapshotRingBuffer`).
- [ ] Server-side pose rewind (`<= 250 ms`) + authoritative wall-LOS & capsule hitreg in `server/lanGameServer.mjs`.
- [ ] `3.5 s` Killcam replay + `[Tab]` scoreboard + Showdown (FT7 rounds) / Fast TDM (40 kills + Blackout event) + smart cover-using/flanking Bot AI.

### Sprint 6 — Live 3D Lobby, Online Rooms & Deployment Polish
- [ ] Live 3D operator lobby backdrop + Room Code matchmaking (`ABCD`) + Docker / Fly.io `wss://` deployment guide alongside 1-click local LAN hosting.
- [ ] Full profiling pass: keep asset bundle under `45 MB` budget (`KTX2` BasisU textures + `Meshopt` compression), target steady `120 FPS` WebGPU / `60+ FPS` WebGL2 on mid-range laptops.

---

## 10. Verified CC0 / Permissive Production Asset Sources & Build Gates

### Free Commercial-Safe Asset Sources (Verify License = CC0 / MIT / CC-BY w/ attribution)
- **Textures, Skyboxes & Ground Props:** [Poly Haven](https://polyhaven.com/) (`CC0` — HDRIs, concrete, corrugated metal, pallets, barrels, industrial props).
- **Tactical Character & FPS Rigged Models / Clips:** [Mixamo](https://www.mixamo.com/) (retarget walk/run/crouch/reload/hit/death FBX -> GLB via Blender headless script) & [Quaternius](https://quaternius.com/) / [Kenney](https://kenney.nl/) (`CC0`).
- **Weapons & Military Gear:** [Sketchfab CC0 / CC-BY Filter](https://sketchfab.com/) + [Poly Pizza](https://poly.pizza/) (`CC0`).
- **Sound Effects & Foley:** [Freesound.org CC0 Filter](https://freesound.org/) + [Sonniss GDC Game Audio Bundles](https://sonniss.com/gameaudiogdc) (`Royalty-Free Commercial`).

### Budget & Pipeline Guardrails (`scripts/optimize-props.mjs`)
- Keep GLB geometry + KTX2 textures lean so `npm run check:budget` remains well under **`45.00 MB`** (`public/assets` and `dist`) — target **`< 30 MB`** total even after adding skybox, rigged arms, 4 weapons, and OGG audio!
- Never run aggressive `simplify({ error: > 0.005 })` on multi-part props containing thin struts alongside large bounding boxes (`joinMeshes: false` for anything combining opaque frames and transparent lenses).

### Verification Gate (Run After Every Sprint)
```bash
# 1. Rust deterministic simulation tests
export PATH="$HOME/.cargo/bin:$PATH"
CARGO_HTTP_CAINFO="${SSL_CERT_FILE}" cargo test --manifest-path crates/sim/Cargo.toml

# 2. Rebuild WASM + TypeScript production bundle
npm run build:wasm
npm run build

# 3. Verify asset & dist size budgets
npm run check:budget

# 4. Run LAN multiplayer & headless smoke verification
npm run lan
```

---

*End of handoff guide. Start with **Section 1 (`flood_lights.glb` P0 fix)**, then tackle **Sprint 1 → Sprint 6** sequentially, testing real game feel in both WebGPU/WebGL2 and 1v1 multiplayer at every milestone.*
