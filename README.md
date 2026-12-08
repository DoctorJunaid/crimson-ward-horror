# CRIMSON WARD — Chapter I: The Signal at St. Jude's

First-person browser survival horror built on a deterministic **128 Hz Rust/WASM** simulation core (`crates/sim`), **Three.js 0.187 WebGPU / WebGL2** rendering (`src/engine`), and procedural spatial **Web Audio HRTF**.

See [HORROR_GAME_DESIGN.md](./HORROR_GAME_DESIGN.md) for the chapter blueprint and [CRIMSON_WARD_NEXT_AGENT_GUIDE.md](./CRIMSON_WARD_NEXT_AGENT_GUIDE.md) for the active implementation roadmap. *(Legacy AXON-04 PvP code and design notes are archived in branch `archive/pvp` and [`docs/archive/AAA_HANDOFF_GUIDE.md`](./docs/archive/AAA_HANDOFF_GUIDE.md).)*

## Architecture
- **Deterministic Simulation (`crates/sim`):** 128 Hz fixed-timestep Rust/WASM engine running movement inertia, CQB wall pushback, scarce weapon ballistics (`MK18`, `MP7`, `M870`), 3-zone localized enemy hitboxes (`Head`, `Body`, `Legs` with permanent leg-crippling), and melee/fuel-barrel chain detonations.
- **Asylum World & Story (`src/horror/`):** `160m × 160m` six-zone St. Jude's Psychiatric Compound with distance zone streaming, wet cobblestone rain puddles, pooled 4-point-light budget, glowing practical lanterns, `5` recoverable cassette logs, `3` emergency power breakers, unlockable North Morgue castle door, and extraction gate.
- **Gore & Infected (`src/horror/bloodFx.ts`, `zombieManager.ts`):** Alpha-masked 512px WebP splatters, smears, wet expanding corpse pools, and skeletal/biomechanical horror overlays (`Afflicted`, `Stalker`, `Ward Brute`) with zero one-hit kills.
- **Renderer & Audio (`src/engine/`):** Moonlit overcast sky dome, cold-shadow/warm-tungsten post-processing, HRTF spatialized groans/gunfire/occlusion, and analog cassette bandpass voiceover + subtitle support.

## Quick Start
### Prerequisites
- Node.js 20+
- Rust + `wasm-pack` *(only required when rebuilding `crates/sim`; prebuilt WASM is committed in `src/wasm/pkg`)*

### Local Development
```bash
npm install
npm run dev
```
Open `http://localhost:5173`. If modifying Rust code in `crates/sim`:
```bash
npm run build:wasm
```

## Controls
| Key | Action |
| :--- | :--- |
| `W A S D` | Move |
| `Shift` / `C` or `Ctrl` | Sprint / Crouch |
| `Space` | Jump / Vault low cover |
| `Q` / `E` | Lean Left / Lean Right (`E` also interacts near breakers/tapes/pickups) |
| `Left Click` / `Right Click` | Fire / Aim Down Sights (ADS) |
| `1` / `2` / `3` or Wheel | Switch Firearm (`MK18 5.56`, `MP7A1 4.6`, `M870 12G`) |
| `R` / `I` | Reload / Inspect Weapon |
| `F` | Toggle Flashlight |
| `V` | Inject Epinephrine Syringe (`+45 HP`) |
| `G` / `T` or `MMB` | Frag Grenade / Shove Bash |
| `M` / `J` or `Tab` | Compound Ink Blueprint / Case Journal |
| `F1` / `F2` / `F3` | Graphics Presets (`Photoreal`, `High`, `Fast`) |
| `Esc` | Pause / Title Archive |

## Verification & Deployment
```bash
# Run JS tests, Cargo 128 Hz sim tests, TypeScript + Vite build, and 45 MB asset budget check
npm run verify
```
`vercel.json` builds directly with `npm run build` using the committed `src/wasm/pkg` bundle and serves `.wasm` with `application/wasm` headers.
