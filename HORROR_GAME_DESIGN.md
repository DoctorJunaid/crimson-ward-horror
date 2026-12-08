# CRIMSON WARD — *Chapter I: The Signal at St. Jude's*
> **Browser-Native 18+ Psychological Survival Horror Blueprint** (Inspired by *The Evil Within* & *Resident Evil 7*, Single-Player Story Mode)

---

## 1. Core Identity & Creative Pillars

- **Perspective**: Visceral First-Person Survival Horror with physical flashlight weight, CQB barrel pull-back, 128 Hz Rust/WASM inertia, and 35mm horror film grain + moonlight/tungsten contrast.
- **Scope**: Single-player narrative horror across a **160m × 160m (`±80 m`) interconnected open-estate** (`St. Jude's Sanatorium`), masked by thick drifting night fog (`FogExp2`, density `0.044`, zero harsh pop-in). Online multiplayer TDM is removed cleanly on the `horror-story` branch.
- **No Cheap Arcade Slop**:
  - **No one-hit kills**: Healthy infected require deliberate aim, headshot crits, leg-crippling shots, or close-range shotgun blasts to bring down.
  - **No blocky `BoxGeometry` blood cubes**: All blood uses photoreal alpha-masked 512px WebP splatters, wet specular (`roughness: 0.06–0.10`) expanding corpse pools that catch flashlight beams, and arterial mist ribbons.
  - **Real open-licensed internet assets**: Animated CC BY 4.0 zombie rig (`zombie.glb`), Poly Haven CC0 horror props/PBR maps/night HDRI (`courtyard_night`), real MIT MP3 horror groans & gunfire, and drop-in radio voice support.

---

## 2. Chapter I Story & 5 Cassette Radio Logs

### Premise
In **1998**, Detective **Sebastian Mercer** follows a dead-frequency distress signal to the abandoned **St. Jude's Sanatorium**, quarantined after an undisclosed neurological outbreak. His cruiser breaks down outside the rusted iron gate. To reach the **North Extraction Gate**, Mercer must infiltrate the darkened grounds, restore auxiliary power via **West Ward Breaker A** and **East Yard Breaker B**, unseal the **North Morgue Castle Door**, activate **Chapel Core Breaker C**, survive **The Ward Brute**, and escape into the treeline.

### 5 Recoverable Cassette Radio Logs (`log_01` – `log_05`)
| ID | Zone | Speaker | Summary |
| :--- | :--- | :--- | :--- |
| `log_01` | Perimeter Gatehouse | Det. S. Mercer | Arrival notes; radio carrier wave looping from inside the Chapel Basement. |
| `log_02` | West Ward Reception | Nurse Claire Bennett | Patients began tearing off restraints after the 02:14 power surge. |
| `log_03` | Electroshock Room | Dr. Elena Vance | Head trauma induces temporary stun, **severing lower-limb nerve clusters** stops pursuit; warns standard sidearms won't drop them in one shot. |
| `log_04` | East Generator Yard | Orderly Marcus Hale | Cut power to both wings to lock down the Morgue steel door; heavy brute locked inside Chapel. |
| `log_05` | Morgue Altar | Dr. Elena Vance | "The signal isn't an SOS. It's a metronome keeping them awake." Extraction gate override engaged. |

---

## 3. Interconnected `160m × 160m` Estate Architecture & Streaming Budgets

Each of the 6 districts wraps its geometry and props inside a zone `THREE.Group` with bounding center `(cx, cz)` and radius `R`. Every frame, zones with `distanceXZ > 58 m + R` are hidden (`visible = false`), staying invisible inside dense `FogExp2(0x050608, 0.044)` fog.

1. **Perimeter Road & Iron Gatehouse (`z: +38 .. +76`)**: Breakdown cruiser (`covered_car.glb`), flickering sodium streetlamps, `large_iron_gate.glb`, dead pine treeline, bloody drag trail, `log_01`, starter ammo stash.
2. **Central Courtyard & Weeping Statue Plaza (`z: +4 .. +38, x: -34 .. +34`)**: `mossy_cobblestone` yard, blood-ringed `gothic_statue.glb` with `candleholders.glb`, burning `barrel_stove.glb`, Infected Afflicted patrols.
3. **West Asylum Ward — Dormitory & Treatment (`x: -74 .. -22, z: -26 .. +28`)**: Enclosed PBR wing (`old_linoleum_flooring_01` + `peeling_painted_wall`), `GothicBed_01`, blood-soaked `BarberShopChair_01`, `Rockingchair_01`, **Breaker A**, Trench Shotgun ammo, Syringes, `log_02` & `log_03`.
4. **East Generator Yard & Alley (`x: +22 .. +74, z: -26 .. +28`)**: Covered industrial generator yard (`generator.glb`, `industrial_pipes.glb`, shelves, flammable red trap barrels), Feral Stalkers, **Breaker B**, PDW/Carbine stashes, `log_04`.
5. **North Slaughterhouse, Morgue & Chapel (`x: -36 .. +36, z: -76 .. -24`)**: Sealed behind physical **unlockable `large_castle_door.glb`** (opens once Breaker A + B are pulled), `dirty_tiles` flooded with wet crimson pools, `lantern_chandelier_01.glb`, surgical saws/crowbars, **Breaker C**, **Ward Brute (340 HP mini-boss)**, `log_05`, **Extraction Gate (`z = -74`)**.
6. **Outer Foggy Woods & Flanking Ring (`±80 m`)**: `fir_tree_01.glb` & `dead_tree.glb` treeline, perimeter stone walls, dirt trails with hidden lantern supply caches.

### Lighting Performance Budget
- Maximum **1 active shadow-casting `SpotLight`** (Player's tungsten flashlight: `1024×1024`, soft penumbra).
- Maximum **4 pooled `THREE.PointLight`s** dynamically assigned per frame to the **4 nearest practical fixtures** (lanterns, emergency red beacons, barrel stove) — enabling 30+ lit landmarks across `160m × 160m` without shader recompilation stalls.

---

## 4. Non-One-Hit-Kill Localized Combat & Survival Balance

### Infected Archetypes (`crates/sim/src/bot.rs`)
| Archetype | ID | Max HP | Leg Cripple HP | Base Speed | Chase Speed | Lunge Reach | Melee DMG | Visual Cue |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Afflicted** | `0` | `135` | `38` | `1.45 m/s` | `2.85 m/s` | `1.65 m` | `18` | Pale necrotic skin, stumbling gait |
| **Stalker** | `1` | `95` | `28` | `1.90 m/s` | `4.55 m/s` | `1.55 m` | `15` | Lean dark hunched sprinter |
| **Ward Brute** | `2` | `340` | `110` | `1.10 m/s` | `2.25 m/s` | `2.10 m` | `34` | `1.28×` towering butcher + eerie pale eye glint |

### Hit-Zone Multipliers & Crippling
- **Head (`HitZone::Head`)**: **`2.1×`** damage + violent skull whip stagger (`0.34s`). Zero 1-hit kills on healthy enemies (`28 × 2.1 = 58.8` vs `135 HP`).
- **Torso (`HitZone::Body`)**: **`1.0×`** damage + gut stagger (`0.18s`).
- **Legs (`HitZone::Legs`)**: **`0.72×`** damage; depleting `leg_hp` triggers **Permanent Leg Cripple** (`0.55s` collapse stumble + permanent `42%` chase speed reduction + crouched limping animation + sickening bone-snap foley).
- **Melee Shove (`[T]` / `MMB`)**: `24` damage + heavy `5.8 m/s` knockback impulse to buy reload space in tight ward doorways.

### Scarce Survival Arsenal (`crates/sim/src/weapon.rs`)
| Slot | Weapon | Mag / Start Reserve | RPM | Body Base DMG | Headshot DMG | Alert Radius |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `[1]` | Service Carbine (MK18) | `18 / 36` | `480` | `28.0` | `58.8` | `24.0 m` |
| `[2]` | Suppressed PDW (MP7) | `20 / 40` | `680` | `18.0` | `37.8` | `9.0 m` |
| `[3]` | 12G Trench Shotgun (M870) | `5 / 10` (`7` pellets) | `Pump` | `14.0 × 7` (`98` PB) | `29.4 × pellet` | `30.0 m` |

- **Player Vitals**: `100 Max HP` (slow partial passive recovery stops below `35 HP` unless using **Medical Syringe `[V]`** for `+45 HP`), zero ballistic armor plates.

---

## 5. Audio, Voice Acting & Blood VFX Pipeline

- **SFX Assets**: Loads real MIT MP3s (`zombie_groan.mp3`, `gunshot_single.mp3`, `gunshot_auto.mp3`) into Web Audio `AudioBuffer`s with HRTF 3D spatial panning, `sim.has_los` wall lowpass occlusion, and multi-layered flesh/skull-crunch/bone-snap foley.
- **Voice-Over Logs**: Looks for studio recordings at `public/assets/audio/voices/log_01.ogg` .. `log_05.ogg`, routed through a `300–2800 Hz` analog magnetic cassette bandpass filter; when absent, plays realistic cassette motor hum + optional Web Speech vocal synthesis + subtitle transcript strip.
- **Blood VFX**: Zero cubes or blocky squares. Uses alpha-masked `blood_splatter.webp`, `blood_pool.webp`, `blood_smear.webp` (`512×512`) on `InstancedMesh` materials (`roughness: 0.06–0.10`) so wet pools shimmer under the flashlight beam.

---

## 6. Anti-AI-Slop UI Architecture (`index.html`, `src/style.css`)

- **Color System**: Soot black (`#070809`), weathered iron (`#121417`), aged bone (`#cfc8ba`), muted ash (`#837c72`), arterial crimson (`#8c1419`), tungsten amber (`#c98a3b`). Banned: purple/indigo gradients, neon cyan, rounded glassmorphism cards, arcade popups.
- **Typography**: Editorial serif (`Georgia, 'Times New Roman', serif`) for chapter titles/headlines, restrained tracked uppercase labels, monospace solely for cassette timestamps and round counts.
- **Layout**: Asymmetric left-aligned title overlay over the live dark rainy St. Jude's iron gate camera; austere HUD with fading top-left objective, bottom-left crimson vital bar + syringes, bottom-right ammo + flashlight battery, center-bottom `[E]` interact & cassette subtitle strip, and `[J]` Case Journal modal.

---

## 7. Roadmap Beyond Chapter I
- **Chapter II — Sublevel Boiler Halls**: Vertical multi-floor stairwell streaming, dynamic match-burning mechanic to prevent Stalker reanimation, stealth knife backstab from crouch.
- **Recorded Voice Pack**: Drop 5 `.ogg` studio voiceovers into `public/assets/audio/voices/` with zero code changes.
- **Boss Phase 2**: Ward Brute chandelier-trap environmental takedown & screaming shockwave stagger.
