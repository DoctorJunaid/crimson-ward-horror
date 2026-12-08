# CRIMSON WARD — Next-Agent Implementation Guide

**Repo:** `DoctorJunaid/crimson-ward-horror` · **Stack:** Rust/WASM 128 Hz sim (`crates/sim`) + Three.js 0.187 WebGPU/WebGL2 (`src/engine`) + Vite/TS · **Audited:** 2026-12-08 (commit `8d5a729`)

---

## 0. Kickoff prompt

> You are taking over **Crimson Ward**, a browser first-person survival-horror game (Rust/WASM sim + Three.js). Read `CRIMSON_WARD_NEXT_AGENT_GUIDE.md` fully before touching code. The game works end to end but **feels lifeless**. Zombies have one animation, deaths are faked by tipping the mesh over, the FPS arms are grey boxes, getting hit has no direction, camera shake is random jitter, and dying restarts the whole chapter.
>
> Work **in the phase order in §4**. After each task:
> 1. Run `npm run verify`, which covers Rust tests, node tests, the build and the asset budget.
> 2. Play the change in a browser and describe what it feels like now.
> 3. Commit with a clear message.
>
> Keep these rules:
> - Don't add one-hit kills.
> - Keep the colour and type system in `HORROR_GAME_DESIGN.md §6`.
> - Keep `public/assets` under the 45 MB budget.
> - Never add an asset without a license entry in `THIRD_PARTY_LICENSES.md`.
> - Every gameplay event the renderer reacts to must come from the sim as an **event** (with position, direction and magnitude). Don't infer it on the JS side.

---

## 1. Baseline audit notes (`8d5a729`)

- **Dead code archived to `archive/pvp` in Phase 0**: `server/*`, `src/net/*`, unused PvP `src/game/*` modules (`botManager.ts`, `destructibleManager.ts`, `liveMap.ts`, `livingWorld.ts`, `physicsPropManager.ts`, `remotePlayerManager.ts`, `soldierRig.ts`, `warehouseLayout.ts`), `scripts/lan-server.mjs`, `scripts/fetch-assets.mjs`, `soldier.glb`, `flood_lights.glb`, killcam code in `cameraRig.ts`, and `AAA_HANDOFF_GUIDE.md` moved to `docs/archive/`.
- **Sim Event Queue + FeelDirector (Phase 1)** -> **Rigged Infected & Licensed FP Arms/Weapons (Phase 2)** -> **Ragdolls, Dynamic Music, Checkpoints & Scares (Phase 3)** -> **Production Polish (Phase 4)**.

*(Preserved from the Next-Agent Implementation Guide pasted on 2026-12-08.)*
