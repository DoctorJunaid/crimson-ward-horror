import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, quantize, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const RAW_DIR = path.join(ROOT, 'raw_assets');
const ZIP_PATH = path.join(RAW_DIR, 'Scary Zombie Pack.zip');
const ZOMBIE_GLB = path.join(ROOT, 'public', 'assets', 'characters', 'zombie.glb');

/**
 * Canonical clip table mapped onto Mixamo bone hierarchy.
 * Locomotion clips (`walk`, `run`, `crawl`, `running_crawl`) have Hips root XZ
 * translation stripped so locomotion speed is 100% controlled by Rust/WASM sim.
 */
const CLIP_SPECS = [
  { name: 'idle', files: ['zombie idle.fbx'], stripRootXZ: false, maxFps: 24 },
  { name: 'walk', files: ['zombie walk.fbx'], stripRootXZ: true, maxFps: 24 },
  { name: 'run', files: ['zombie run.fbx'], stripRootXZ: true, maxFps: 24 },
  { name: 'crawl', files: ['Zombie Crawl.fbx', 'zombie crawl.fbx'], stripRootXZ: true, maxFps: 24 },
  { name: 'running_crawl', files: ['running crawl.fbx'], stripRootXZ: true, maxFps: 24 },
  { name: 'attack', files: ['Zombie Attack.fbx', 'zombie attack.fbx'], stripRootXZ: false, maxFps: 24 },
  { name: 'neck_bite', files: ['Zombie Neck Bite.fbx', 'zombie neck bite.fbx'], stripRootXZ: false, maxFps: 24 },
  { name: 'reaction_hit', files: ['Zombie Reaction Hit.fbx'], stripRootXZ: false, maxFps: 24 },
  { name: 'scream', files: ['Zombie Scream.fbx', 'zombie scream.fbx'], stripRootXZ: false, maxFps: 24 },
  { name: 'agonizing', files: ['Zombie Agonizing.fbx'], stripRootXZ: false, maxFps: 24 },
  { name: 'dying', files: ['Zombie Dying.fbx', 'zombie dying.fbx'], stripRootXZ: false, maxFps: 24 },
  { name: 'death', files: ['zombie death.fbx'], stripRootXZ: false, maxFps: 24 },
];

function normalizeBoneName(name) {
  return name
    .replace(/^mixamorig:/i, '')
    .replace(/^mixamorig/i, '')
    .replace(/_\d+$/, '')
    .toLowerCase();
}

async function resolveFile(candidates, tmpDir) {
  for (const fname of candidates) {
    const p1 = path.join(RAW_DIR, fname);
    try {
      await fs.access(p1);
      return p1;
    } catch {
      // try extracted zip dir
    }
    const p2 = path.join(tmpDir, fname);
    try {
      await fs.access(p2);
      return p2;
    } catch {
      // continue
    }
  }
  return null;
}

/**
 * Downsample tracks gently to target fps (~24Hz) so packing 12 full Mixamo
 * clips into zombie.glb stays well under the 3 MB per-character budget.
 */
function sampleTrackAtTimes(times, values, stride, targetTimes) {
  const out = new Float32Array(targetTimes.length * stride);
  let srcIdx = 0;
  const lastSrc = times.length - 1;
  for (let i = 0; i < targetTimes.length; i++) {
    const t = targetTimes[i];
    while (srcIdx < lastSrc - 1 && times[srcIdx + 1] < t) {
      srcIdx++;
    }
    const t0 = times[srcIdx];
    const t1 = times[Math.min(lastSrc, srcIdx + 1)];
    const alpha = t1 > t0 ? Math.max(0, Math.min(1, (t - t0) / (t1 - t0))) : 0;
    const base0 = srcIdx * stride;
    const base1 = Math.min(lastSrc, srcIdx + 1) * stride;
    const outBase = i * stride;
    if (stride === 4) {
      // Nlerp with shortest-path hemisphere check for quaternions
      let dot =
        values[base0] * values[base1] +
        values[base0 + 1] * values[base1 + 1] +
        values[base0 + 2] * values[base1 + 2] +
        values[base0 + 3] * values[base1 + 3];
      const sign = dot < 0 ? -1 : 1;
      let qx = values[base0] + (sign * values[base1] - values[base0]) * alpha;
      let qy = values[base0 + 1] + (sign * values[base1 + 1] - values[base0 + 1]) * alpha;
      let qz = values[base0 + 2] + (sign * values[base1 + 2] - values[base0 + 2]) * alpha;
      let qw = values[base0 + 3] + (sign * values[base1 + 3] - values[base0 + 3]) * alpha;
      const len = Math.hypot(qx, qy, qz, qw) || 1;
      out[outBase] = qx / len;
      out[outBase + 1] = qy / len;
      out[outBase + 2] = qz / len;
      out[outBase + 3] = qw / len;
    } else {
      for (let c = 0; c < stride; c++) {
        out[outBase + c] = values[base0 + c] + (values[base1 + c] - values[base0 + c]) * alpha;
      }
    }
  }
  return out;
}

async function main() {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cw-mixamo-'));
  try {
    execFileSync('unzip', ['-qo', ZIP_PATH, '-d', tmpDir]);

    const doc = await io.read(ZOMBIE_GLB);
    const root = doc.getRoot();
    const buffer = root.listBuffers()[0] ?? doc.createBuffer();

    // Build Mixamo bone lookup map from existing zombie.glb skeleton
    const boneByNorm = new Map();
    for (const skin of root.listSkins()) {
      for (const joint of skin.listJoints()) {
        boneByNorm.set(normalizeBoneName(joint.getName()), joint);
      }
    }
    const hipsNode = boneByNorm.get('hips');
    if (!hipsNode) {
      throw new Error('Could not find Mixamo Hips joint in zombie.glb');
    }
    const baseHipsT = hipsNode.getTranslation();

    // Clear legacy single-loop animation
    for (const oldAnim of [...root.listAnimations()]) {
      oldAnim.dispose();
    }

    const fbxLoader = new FBXLoader();
    let packedCount = 0;

    for (const spec of CLIP_SPECS) {
      const fbxPath = await resolveFile(spec.files, tmpDir);
      if (!fbxPath) {
        console.warn(`[warn] clip not found: ${spec.name}`);
        continue;
      }

      const rawBuf = await fs.readFile(fbxPath);
      const ab = rawBuf.buffer.slice(rawBuf.byteOffset, rawBuf.byteOffset + rawBuf.byteLength);
      const group = fbxLoader.parse(ab, '');
      const srcClip = group.animations[0];
      if (!srcClip) {
        console.warn(`[warn] no animation track in ${fbxPath}`);
        continue;
      }

      const dur = Math.max(0.1, srcClip.duration);
      const steps = Math.max(2, Math.round(dur * spec.maxFps));
      const targetTimes = new Float32Array(steps + 1);
      for (let i = 0; i <= steps; i++) {
        targetTimes[i] = (i / steps) * dur;
      }

      const timeAccessor = doc
        .createAccessor(`${spec.name}_times`)
        .setType('SCALAR')
        .setArray(targetTimes)
        .setBuffer(buffer);

      const gltfAnim = doc.createAnimation(spec.name);
      let channelCount = 0;

      for (const track of srcClip.tracks) {
        const dotIdx = track.name.lastIndexOf('.');
        if (dotIdx < 0) continue;
        const boneRaw = track.name.slice(0, dotIdx);
        const prop = track.name.slice(dotIdx + 1);
        const norm = normalizeBoneName(boneRaw);
        const targetNode = boneByNorm.get(norm);
        if (!targetNode) continue;

        if (prop === 'quaternion') {
          const vals = sampleTrackAtTimes(track.times, track.values, 4, targetTimes);
          const outAcc = doc
            .createAccessor(`${spec.name}_${norm}_rot`)
            .setType('VEC4')
            .setArray(vals)
            .setBuffer(buffer);
          const sampler = doc
            .createAnimationSampler()
            .setInput(timeAccessor)
            .setOutput(outAcc)
            .setInterpolation('LINEAR');
          const channel = doc
            .createAnimationChannel()
            .setTargetNode(targetNode)
            .setTargetPath('rotation')
            .setSampler(sampler);
          gltfAnim.addSampler(sampler).addChannel(channel);
          channelCount++;
        } else if (prop === 'position' && norm === 'hips') {
          const vals = sampleTrackAtTimes(track.times, track.values, 3, targetTimes);
          const x0 = vals[0];
          const z0 = vals[2];
          for (let i = 0; i < targetTimes.length; i++) {
            const bi = i * 3;
            if (spec.stripRootXZ) {
              // Strip root XZ translation completely so Rust sim velocity drives world travel
              vals[bi] = baseHipsT[0];
              vals[bi + 2] = baseHipsT[2];
            } else {
              // Keep subtle in-place root sway anchored around rest XZ
              vals[bi] = baseHipsT[0] + (vals[bi] - x0);
              vals[bi + 2] = baseHipsT[2] + (vals[bi + 2] - z0);
            }
            // Preserve Mixamo Y elevation (crucial for crawl ~20cm, dying/death floor drop, standing ~98cm)
          }
          const outAcc = doc
            .createAccessor(`${spec.name}_hips_pos`)
            .setType('VEC3')
            .setArray(vals)
            .setBuffer(buffer);
          const sampler = doc
            .createAnimationSampler()
            .setInput(timeAccessor)
            .setOutput(outAcc)
            .setInterpolation('LINEAR');
          const channel = doc
            .createAnimationChannel()
            .setTargetNode(targetNode)
            .setTargetPath('translation')
            .setSampler(sampler);
          gltfAnim.addSampler(sampler).addChannel(channel);
          channelCount++;
        }
      }

      packedCount++;
      console.log(
        `[clip] ${spec.name.padEnd(14)} dur=${dur.toFixed(2)}s channels=${channelCount}` +
          (spec.stripRootXZ ? ' [root-XZ-stripped]' : '')
      );
    }

    await doc.transform(
      dedup(),
      prune(),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [1024, 1024],
        quality: 80,
      }),
      quantize(),
      meshopt({
        encoder: MeshoptEncoder,
        level: 'medium',
      })
    );

    const bytes = await io.writeBinary(doc);
    await fs.writeFile(ZOMBIE_GLB, bytes);
    console.log(
      `\n[done] Packed ${packedCount} Mixamo clips into ${path.relative(ROOT, ZOMBIE_GLB)} (${(
        bytes.byteLength /
        1024 /
        1024
      ).toFixed(2)} MB)`
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
