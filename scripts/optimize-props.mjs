import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  dedup,
  flatten,
  join,
  meshopt,
  prune,
  quantize,
  simplify,
  weld,
} from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PROPS_DIR = path.join(ROOT, 'public', 'assets', 'props');

// Target game-ready decimation ratios per prop (keeps silhouettes + 1K WebP PBR maps intact)
const PROP_RATIOS = {
  'concrete_road_barrier.glb': { ratio: 0.06, error: 0.0025, joinMeshes: true },
  'flood_lights.glb': { ratio: 0.12, error: 0.014, joinMeshes: false, opaqueGlass: true },
  'cardboard_box.glb': { ratio: 0.08, error: 0.0025, joinMeshes: true },
  'jerrycan.glb': { ratio: 0.10, error: 0.0025, joinMeshes: true },
  'caged_hanging_light.glb': { ratio: 0.12, error: 0.0025, joinMeshes: true },
  'fluorescent_light.glb': { ratio: 0.14, error: 0.0025, joinMeshes: true },
  'generator.glb': { ratio: 0.16, error: 0.014, joinMeshes: false },
  'industrial_pipes.glb': { ratio: 0.20, error: 0.012, joinMeshes: true },
  'old_military_crate.glb': { ratio: 0.20, error: 0.0025, joinMeshes: false },
  'ammo_box.glb': { ratio: 0.28, error: 0.0025, joinMeshes: false },
};

function countStats(doc) {
  let tris = 0;
  let prims = 0;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      prims++;
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      if (idx) tris += idx.getCount() / 3;
      else if (pos) tris += pos.getCount() / 3;
    }
  }
  return { tris: Math.round(tris), prims };
}

async function main() {
  await Promise.all([
    MeshoptEncoder.ready,
    MeshoptDecoder.ready,
    MeshoptSimplifier.ready,
  ]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  for (const [filename, cfg] of Object.entries(PROP_RATIOS)) {
    const filePath = path.join(PROPS_DIR, filename);
    const rawBuf = await fs.readFile(filePath);
    const doc = await io.readBinary(new Uint8Array(rawBuf));
    const before = countStats(doc);

    // Skip if already decimated well below original sculpt count
    if (before.tris <= 8500 && before.prims <= 6 && !cfg.opaqueGlass) {
      console.log(
        `[skip] ${filename.padEnd(28)} tris=${before.tris} prims=${before.prims}`
      );
      continue;
    }

    const detachedGlass = [];
    if (cfg.opaqueGlass) {
      for (const mat of doc.getRoot().listMaterials()) {
        const mName = mat.getName();
        mat.setAlphaMode('OPAQUE');
        mat.setDoubleSided(true);
        if (mName.includes('glass')) {
          mat.setDoubleSided(false);
          mat.setEmissiveFactor([1.0, 0.90, 0.72]);
          mat.setRoughnessFactor(0.14);
        }
      }
      // Preserve low-poly lamp glass lenses cleanly while simplifying tripod/cable geometry
      for (const mesh of doc.getRoot().listMeshes()) {
        for (const prim of mesh.listPrimitives()) {
          if ((prim.getMaterial()?.getName() || '').includes('glass')) {
            mesh.removePrimitive(prim);
            detachedGlass.push({ mesh, prim });
          }
        }
      }
    }

    await doc.transform(
      dedup(),
      weld({ tolerance: 0.0005 }),
      simplify({
        simplifier: MeshoptSimplifier,
        ratio: cfg.ratio,
        error: cfg.error,
      })
    );
    for (const { mesh, prim } of detachedGlass) {
      mesh.addPrimitive(prim);
    }

    const transforms = [];
    if (cfg.joinMeshes) {
      transforms.push(flatten(), join());
    }
    transforms.push(
      prune(),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' })
    );

    await doc.transform(...transforms);
    const after = countStats(doc);
    const outBytes = await io.writeBinary(doc);
    await fs.writeFile(filePath, outBytes);

    console.log(
      `[opt]  ${filename.padEnd(28)} tris: ${String(before.tris).padStart(6)} -> ${String(after.tris).padStart(5)} | prims: ${String(before.prims).padStart(2)} -> ${String(after.prims).padStart(2)} | ${(outBytes.byteLength / 1024).toFixed(0)} KB`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
