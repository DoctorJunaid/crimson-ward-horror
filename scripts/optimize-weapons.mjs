import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, quantize, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'raw_assets');
const OUT_DIR = path.join(ROOT, 'public', 'assets', 'weapons');

const WEAPON_JOBS = [
  {
    input: 'm4_animations.glb',
    output: 'm4_animations.glb',
    rebaseAnimations: true,
    maxTex: 1024,
    quality: 80,
  },
  {
    input: 'model_12_pump_action_shotgun_free_standard.glb',
    output: 'shotgun_model12.glb',
    rebaseAnimations: true,
    maxTex: 1024,
    quality: 80,
  },
  {
    input: 'makarov_pistol.glb',
    output: 'makarov_pistol.glb',
    rebaseAnimations: true,
    maxTex: 1024,
    quality: 80,
  },
];

/**
 * FAB/Sketchfab FBX->GLB exports often concatenate animation takes along one
 * master timeline (e.g. Fire starts at t=7.533s). Rebase every animation clip
 * so its earliest keyframe begins at t=0.000s.
 */
function rebaseAnimationClips(doc) {
  const root = doc.getRoot();
  for (const anim of root.listAnimations()) {
    let minT = Infinity;
    const seenInputs = new Set();
    for (const sampler of anim.listSamplers()) {
      const input = sampler.getInput();
      if (!input) continue;
      const arr = input.getArray();
      if (arr && arr.length > 0 && arr[0] < minT) {
        minT = arr[0];
      }
    }
    if (!Number.isFinite(minT) || minT <= 0.0001) continue;

    for (const sampler of anim.listSamplers()) {
      const input = sampler.getInput();
      if (!input || seenInputs.has(input)) continue;
      seenInputs.add(input);
      const src = input.getArray();
      if (!src) continue;
      const rebased = new Float32Array(src.length);
      for (let i = 0; i < src.length; i++) {
        rebased[i] = Math.max(0, src[i] - minT);
      }
      input.setArray(rebased);
    }
  }
}

async function exists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function main() {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  await fs.mkdir(OUT_DIR, { recursive: true });

  for (const job of WEAPON_JOBS) {
    const inputPath = path.join(RAW_DIR, job.input);
    const outputPath = path.join(OUT_DIR, job.output);
    if (!(await exists(inputPath))) {
      console.log(`[skip] ${job.input} not present in raw_assets/`);
      continue;
    }

    const srcStat = await fs.stat(inputPath);
    console.log(`[pack] ${job.input} (${(srcStat.size / 1024 / 1024).toFixed(2)} MB)...`);
    const doc = await io.read(inputPath);

    if (job.rebaseAnimations) {
      rebaseAnimationClips(doc);
    }

    await doc.transform(
      dedup(),
      prune(),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [job.maxTex, job.maxTex],
        quality: job.quality,
      }),
      quantize(),
      meshopt({
        encoder: MeshoptEncoder,
        level: 'medium',
      })
    );

    const bytes = await io.writeBinary(doc);
    await fs.writeFile(outputPath, bytes);
    const animSummary = doc
      .getRoot()
      .listAnimations()
      .map((a) => {
        let maxT = 0;
        for (const s of a.listSamplers()) {
          const inp = s.getInput();
          if (inp) maxT = Math.max(maxT, inp.getMax([])[0]);
        }
        return `${a.getName()}(${maxT.toFixed(2)}s)`;
      })
      .join(', ');

    console.log(
      `[done] ${job.output}: ${(bytes.byteLength / 1024).toFixed(1)} KB` +
        (animSummary ? ` | clips: ${animSummary}` : '')
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
