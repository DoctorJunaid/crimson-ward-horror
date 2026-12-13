import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  dedup,
  join,
  meshopt,
  prune,
  quantize,
  resample,
  simplify,
  textureCompress,
  weld,
} from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'public', 'assets');
const MANIFEST_PATH = path.join(ASSETS, 'manifest.json');

function hash2D(ix, iy, period) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileableValueNoise(u, v, freq) {
  const fx = u * freq;
  const fy = v * freq;
  const ix = Math.floor(fx);
  const iy = Math.floor(fy);
  const tx = fx - ix;
  const ty = fy - iy;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const v00 = hash2D(ix, iy, freq);
  const v10 = hash2D(ix + 1, iy, freq);
  const v01 = hash2D(ix, iy + 1, freq);
  const v11 = hash2D(ix + 1, iy + 1, freq);
  const nx0 = v00 + (v10 - v00) * sx;
  const nx1 = v01 + (v11 - v01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function removeUnusedAssets() {
  const unused = [
    'hdri/burnt_warehouse_1k.hdr',
    'props/jerrycan.glb',
    'props/old_tyre.glb',
    'props/cardboard_box.glb',
    'props/wet_floor_sign.glb',
    'audio/gunshot_auto.mp3',
    'characters/zombie.glb',
    'aistudio/image_f6698f49.png',
    'aistudio/image_6d96450d.png',
  ];
  let saved = 0;
  for (const rel of unused) {
    const full = path.join(ASSETS, rel);
    if (await exists(full)) {
      const st = await fs.stat(full);
      await fs.unlink(full);
      saved += st.size;
      console.log(`[rm unused] ${rel} (${(st.size / 1024).toFixed(1)} KB)`);
    }
  }
  console.log(`[cleanup] removed ${(saved / 1024 / 1024).toFixed(2)} MB of unused assets`);
}

async function optimizePbrTextures() {
  const downscale2K = [
    'brick_wall_001',
    'concrete_floor_worn_001',
    'concrete_wall_001',
    'rusty_metal',
  ];
  for (const dir of downscale2K) {
    for (const file of ['diff.webp', 'arm.webp', 'nor_gl.webp']) {
      const full = path.join(ASSETS, 'textures', dir, file);
      if (!(await exists(full))) continue;
      const before = (await fs.stat(full)).size;
      const meta = await sharp(full).metadata();
      if ((meta.width || 0) <= 1024 && (meta.height || 0) <= 1024) continue;
      const q = file.startsWith('nor') ? 82 : file.startsWith('arm') ? 80 : 80;
      const out = await sharp(full)
        .resize(1024, 1024, { fit: 'fill', kernel: sharp.kernel.lanczos3 })
        .webp({ quality: q, effort: 5 })
        .toBuffer();
      await fs.writeFile(full, out);
      console.log(
        `[tex 2K->1K] ${dir}/${file}: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB`
      );
    }
  }

  // Offline pre-bake wet concrete/cobble/floor puddle maps (eliminates 4x 1M-pixel JS boot loop!)
  const wetSets = [
    'concrete_floor_worn_001',
    'mossy_cobblestone',
    'old_linoleum_flooring_01',
    'dirty_tiles',
  ];
  const bakeSize = 512;
  // Precompute FBM wetness mask once
  const wetMask = new Float32Array(bakeSize * bakeSize);
  for (let py = 0; py < bakeSize; py++) {
    const v = py / bakeSize;
    for (let px = 0; px < bakeSize; px++) {
      const u = px / bakeSize;
      const fbm =
        tileableValueNoise(u, v, 3) * 0.58 +
        tileableValueNoise(u, v, 6) * 0.28 +
        tileableValueNoise(u, v, 12) * 0.14;
      const t = Math.max(0, Math.min(1, (fbm - 0.56) / 0.12));
      wetMask[py * bakeSize + px] = t * t * (3 - 2 * t);
    }
  }

  for (const dir of wetSets) {
    const baseDir = path.join(ASSETS, 'textures', dir);
    const diffPath = path.join(baseDir, 'diff.webp');
    const armPath = path.join(baseDir, 'arm.webp');
    if (!(await exists(diffPath)) || !(await exists(armPath))) continue;

    const diffRaw = await sharp(diffPath)
      .resize(bakeSize, bakeSize)
      .ensureAlpha()
      .raw()
      .toBuffer();
    const armRaw = await sharp(armPath)
      .resize(bakeSize, bakeSize)
      .ensureAlpha()
      .raw()
      .toBuffer();

    for (let idx = 0; idx < bakeSize * bakeSize; idx++) {
      const wet = wetMask[idx];
      if (wet <= 0.01) continue;
      const i = idx * 4;
      const dark = 1.0 - wet * 0.2;
      diffRaw[i] = Math.round(diffRaw[i] * dark);
      diffRaw[i + 1] = Math.round(diffRaw[i + 1] * dark);
      diffRaw[i + 2] = Math.round(diffRaw[i + 2] * dark);
      armRaw[i + 1] = Math.round(armRaw[i + 1] * (1.0 - wet) + 13 * wet);
      armRaw[i + 2] = Math.min(255, Math.round(armRaw[i + 2] + 22 * wet));
    }

    const wetDiffBuf = await sharp(diffRaw, {
      raw: { width: bakeSize, height: bakeSize, channels: 4 },
    })
      .webp({ quality: 80, effort: 5 })
      .toBuffer();
    const wetArmBuf = await sharp(armRaw, {
      raw: { width: bakeSize, height: bakeSize, channels: 4 },
    })
      .webp({ quality: 80, effort: 5 })
      .toBuffer();

    await fs.writeFile(path.join(baseDir, 'wet_diff.webp'), wetDiffBuf);
    await fs.writeFile(path.join(baseDir, 'wet_arm.webp'), wetArmBuf);
    console.log(
      `[wet prebake] ${dir}: wet_diff ${(wetDiffBuf.length / 1024).toFixed(0)}KB, wet_arm ${(wetArmBuf.length / 1024).toFixed(0)}KB`
    );
  }
}

async function optimizeHdri() {
  const hdrPath = path.join(ASSETS, 'hdri', 'courtyard_night_1k.hdr');
  if (!(await exists(hdrPath))) return;
  const before = (await fs.stat(hdrPath)).size;
  if (before < 600_000) {
    console.log(`[hdri] already compact (${(before / 1024).toFixed(0)}KB)`);
    return;
  }
  const tmpOut = '/tmp/courtyard_night_512.hdr';
  try {
    await execFileAsync('convert', [
      `hdr:${hdrPath}`,
      '-resize',
      '512x256!',
      `hdr:${tmpOut}`,
    ]);
    const outBuf = await fs.readFile(tmpOut);
    if (outBuf.length > 10_000 && outBuf.length < before) {
      await fs.writeFile(hdrPath, outBuf);
      console.log(
        `[hdri] courtyard_night_1k.hdr: ${(before / 1024).toFixed(0)}KB -> ${(outBuf.length / 1024).toFixed(0)}KB`
      );
    }
  } catch (err) {
    console.warn('[hdri] skipped downscale:', err instanceof Error ? err.message : err);
  }
}

async function optimizeCharacters(io) {
  // Keep shared Mixamo clips on copzombie.glb (resampled for ~40% smaller size),
  // strip duplicate animation tracks from zombiegirl, parasite, pumpkinhulk!
  const primary = 'copzombie.glb';
  const secondary = ['zombiegirl.glb', 'parasite.glb', 'pumpkinhulk.glb'];

  // 1. Optimize primary (keep resampled animations + cap textures to 512px)
  {
    const full = path.join(ASSETS, 'characters', primary);
    const before = (await fs.stat(full)).size;
    const doc = await io.read(full);
    await doc.transform(
      resample({ tolerance: 0.002 }),
      dedup(),
      prune(),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [512, 512],
        quality: 78,
      }),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' })
    );
    const out = await io.writeBinary(doc);
    await fs.writeFile(full, out);
    console.log(
      `[char primary+shared-anims] ${primary}: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB`
    );
  }

  // 2. Strip duplicate animations (including channels & samplers!) from secondary skins
  for (const name of secondary) {
    const full = path.join(ASSETS, 'characters', name);
    if (!(await exists(full))) continue;
    const before = (await fs.stat(full)).size;
    const doc = await io.read(full);
    for (const anim of [...doc.getRoot().listAnimations()]) {
      for (const ch of [...anim.listChannels()]) ch.dispose();
      for (const sm of [...anim.listSamplers()]) sm.dispose();
      anim.dispose();
    }
    // Also remove any already-orphaned accessors left behind by prior runs
    for (const acc of [...doc.getRoot().listAccessors()]) {
      if (acc.listParents().length <= 1) {
        acc.dispose();
      }
    }
    await doc.transform(
      dedup(),
      prune(),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [512, 512],
        quality: 78,
      }),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' })
    );
    const out = await io.writeBinary(doc);
    await fs.writeFile(full, out);
    console.log(
      `[char skin-only] ${name}: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB`
    );
  }
}

async function optimizeWeaponsAndProps(io) {
  // Decimate 59k-vert shotgun_model12.glb -> ~12k verts & compress weapon textures
  const shotgunPath = path.join(ASSETS, 'weapons', 'shotgun_model12.glb');
  if (await exists(shotgunPath)) {
    const before = (await fs.stat(shotgunPath)).size;
    const doc = await io.read(shotgunPath);
    await doc.transform(
      weld({ tolerance: 0.0005 }),
      simplify({
        simplifier: MeshoptSimplifier,
        ratio: 0.24,
        error: 0.004,
        lockBorder: true,
      }),
      resample({ tolerance: 0.002 }),
      dedup(),
      prune(),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [768, 768],
        quality: 78,
      }),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' })
    );
    const out = await io.writeBinary(doc);
    await fs.writeFile(shotgunPath, out);
    console.log(
      `[weapon simplify] shotgun_model12.glb: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB`
    );
  }

  for (const w of ['makarov_pistol.glb', 'm4_animations.glb']) {
    const full = path.join(ASSETS, 'weapons', w);
    if (!(await exists(full))) continue;
    const before = (await fs.stat(full)).size;
    const doc = await io.read(full);
    await doc.transform(
      resample({ tolerance: 0.002 }),
      dedup(),
      prune(),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [768, 768],
        quality: 78,
      }),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' })
    );
    const out = await io.writeBinary(doc);
    await fs.writeFile(full, out);
    console.log(
      `[weapon] ${w}: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB`
    );
  }

  // Re-compress heavy prop GLBs (cap embedded prop textures to 512px WebP + join static primitives)
  const propsDir = path.join(ASSETS, 'props');
  const propFiles = (await fs.readdir(propsDir)).filter((f) => f.endsWith('.glb'));
  let propBefore = 0;
  let propAfter = 0;
  for (const f of propFiles) {
    const full = path.join(propsDir, f);
    const before = (await fs.stat(full)).size;
    propBefore += before;
    if (before < 180_000) {
      propAfter += before;
      continue;
    }
    const doc = await io.read(full);
    await doc.transform(
      dedup(),
      prune(),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [512, 512],
        quality: 76,
      }),
      join({ keepNamed: false }),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'medium' })
    );
    const out = await io.writeBinary(doc);
    await fs.writeFile(full, out);
    propAfter += out.length;
    console.log(
      `[prop] ${f}: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB`
    );
  }
  console.log(
    `[props total] ${(propBefore / 1024 / 1024).toFixed(2)}MB -> ${(propAfter / 1024 / 1024).toFixed(2)}MB`
  );
}

async function syncManifest() {
  const entries = [];
  async function walk(dir) {
    const list = await fs.readdir(dir, { withFileTypes: true });
    for (const e of list) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === 'aistudio') continue;
        await walk(full);
      } else {
        const rel = path.relative(ASSETS, full).replace(/\\/g, '/');
        if (rel === 'manifest.json') continue;
        const st = await fs.stat(full);
        entries.push({ path: rel, bytes: st.size });
      }
    }
  }
  await walk(ASSETS);
  entries.sort((a, b) => a.path.localeCompare(b.path));
  const totalBytes = entries.reduce((sum, e) => sum + e.bytes, 0);
  await fs.writeFile(
    MANIFEST_PATH,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        totalBytes,
        entries,
      },
      null,
      2
    ) + '\n'
  );
  console.log(
    `[manifest] synced ${entries.length} entries (${(totalBytes / 1024 / 1024).toFixed(2)} MB)`
  );
}

async function main() {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  await removeUnusedAssets();
  await optimizePbrTextures();
  await optimizeHdri();
  await optimizeCharacters(io);
  await optimizeWeaponsAndProps(io);
  await syncManifest();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
