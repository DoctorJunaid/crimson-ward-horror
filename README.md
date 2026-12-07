# AXON-04 // `bodycam-wasm`

Browser tactical CQB bodycam shooter built with a deterministic **128 Hz Rust/WASM** simulation core, **Three.js WebGPU / WebGL2** rendering, **3D HRTF spatial audio**, destructible killhouse walls, and zero-dependency **LAN 1v1 multiplayer** (with automatic Solo Warmup <-> 1v1 TDM detection).

## Architecture
- **Deterministic Simulation (`crates/sim`):** 128 Hz fixed-timestep Rust/WASM engine handling movement (sprint-slide, cover vaulting, counter-strafe acceleration, `Q/E` lean), multi-weapon ballistics, fragmentation grenades, physics props, and destructible cover stages.
- **Renderer & Post-FX (`src/engine/`):** Three.js WebGPU + WebGL2 fallback renderer with wet concrete FBM puddles, procedural equirectangular sky dome, ACES tone mapping, lens distortion, chromatic aberration, blood/sweat screen droplets, and suppression blur.
- **First- & Third-Person Systems (`src/game/`):** Rigged FPS arms with multi-stage reloads (falling magazines), ballistic plate insertion (`[V]`), melee bash (`[T]` / MMB), inspect (`[I]`), Mixamo skeletal crouching/pitch/lean, and surface-differentiated ballistics FX.
- **3D Spatial Audio (`src/engine/audio.ts`):** WebAudio `AudioListener` + pooled `PannerNode` (HRTF) spatialization with convolution warehouse reverb and configurable Master/SFX/Ambience buses.
- **LAN Multiplayer (`server/` + `src/net/`):** Custom RFC 6455 WebSocket server (`wsLite.mjs`, `lanGameServer.mjs`) with 550 ms pose-history rewind hit validation, `85 ms` client snapshot interpolation buffer, selectable 40/100-kill TDM, mid-match blackout event, `[Tab]` roster scoreboard, and `3.5 s` Killcam replay.

## Quick Start

### Prerequisites
- Node.js 20+
- Rust + `wasm-pack` (needed when rebuilding WASM from `crates/sim`)

### Install & Run
```bash
npm install
npm run build:wasm
npm run lan
```
- Open the printed local URL (`http://localhost:5173`) in your browser.
- Share the LAN URL shown in the lobby (`http://<your-ip>:5173`) so a second PC on the same network auto-starts **1v1 TDM**.
- For frontend-only hot reload during development: `npm run dev`.

## Controls
| Key | Action |
| :--- | :--- |
| `W A S D` | Move |
| `Shift` / `Shift + C` | Tactical Sprint / Slide |
| `Space` | Jump / Vault low cover (`0.55–1.48 m`) |
| `Q` / `E` | Peek Lean Left / Right |
| `Left Click` / `Right Click` | Fire / Aim Down Sights (ADS) |
| `1` / `2` / `3` | Switch Weapon (`MK18 5.56`, `MP7 PDW`, `M870 12G Breacher`) |
| `R` / `I` | Reload / Weapon Inspect |
| `V` | Insert Ballistic Armor Plate |
| `G` | Throw Frag Grenade |
| `T` / `Middle Mouse` | Close-Quarters Melee Bash |
| `F` | Toggle Tactical Flashlight |
| `M` | Expand Live Breach & Radar Map |
| `Tab` | Scoreboard Overlay |
| `F1` / `F2` / `F3` | Graphics Presets (`Photoreal`, `High`, `Fast`) |
| `Esc` | Pause / Live 3D Lobby (`PLAY`, `LOADOUT`, `SETTINGS`) |

## Verification
```bash
# Run Rust 128 Hz simulation tests
npm run test:sim

# Build WASM + TypeScript + Vite production bundle
npm run build:wasm
npm run build

# Verify asset & bundle budgets (< 45 MB)
npm run check:budget
```
