# AGENTS.md — CRIMSON WARD (`bodycam-wasm`)

Instructions for **Muse Code** and autonomous coding agents working in this repository.

## Project Overview
**CRIMSON WARD — Chapter I: The Signal at St. Jude's** is a first-person browser survival-horror game:
- **Simulation (`crates/sim`):** Deterministic 128 Hz Rust/WASM engine (movement inertia, CQB wall pushback, ballistics, 3-zone enemy hitboxes, melee/fuel-barrel chains). Prebuilt WASM is committed in `src/wasm/pkg`.
- **Renderer & Audio (`src/engine`, `src/horror`):** Three.js 0.187 WebGPU/WebGL2 + procedural spatial Web Audio HRTF.
- **Roadmap & Blueprint:** Read [CRIMSON_WARD_NEXT_AGENT_GUIDE.md](./CRIMSON_WARD_NEXT_AGENT_GUIDE.md) and [HORROR_GAME_DESIGN.md](./HORROR_GAME_DESIGN.md) before making architectural or gameplay changes.

## Commands
- `npm run dev` — Start Vite dev server (`http://localhost:5173`)
- `npm run build` — Typecheck (`tsc --noEmit`) + Vite production build
- `npm run build:wasm` — Rebuild Rust/WASM sim (`crates/sim` -> `src/wasm/pkg`, requires Rust + `wasm-pack`)
- `npm run test` — Run Node unit tests (`node --test src/core/careerStats.test.mjs`)
- `npm run test:sim` — Run Rust simulation tests (`cargo test --manifest-path crates/sim/Cargo.toml`)
- `npm run check:budget` — Verify `public/assets` stays under the 45 MB asset budget
- `npm run verify` — Run full verification (`test`, `test:sim`, `build`, `check:budget`)

## Hard Rules
1. **No one-hit kills** on healthy infected.
2. **Sim-driven events:** Every gameplay event the renderer reacts to must come from the Rust/WASM sim as an explicit event (with position, direction, and magnitude) — do not infer gameplay events on the JS side.
3. **UI & Palette (`HORROR_GAME_DESIGN.md §6`):** Use soot black (`#070809`), weathered iron (`#121417`), aged bone (`#cfc8ba`), muted ash (`#837c72`), arterial crimson (`#8c1419`), and tungsten amber (`#c98a3b`) with editorial serif headings. Avoid purple/indigo gradients, neon cyan, and rounded glassmorphism cards.
4. **Asset Budget & Licensing:** Keep `public/assets` under 45 MB (`npm run check:budget`) and document every added asset in `THIRD_PARTY_LICENSES.md`.
5. **Verify before finishing:** Run `npm run verify` after edits.
