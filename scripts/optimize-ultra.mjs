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
  meshopt,
  prune,
  quantize,
  simplify,
  textureCompress,
  weld,
} from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const ASSETS = path.join(ROOT, 'public', 'assets');
const MANIFEST_PATH = path.join(ASSETS, 'manifest.json');

const KNOWN_ZOMBIE_CLIPS = new Set([
  'idle',
  'walk',
  'run',
  'crawl',
  'running_crawl',
  'attack',
  'neck_bite',
  'reaction_hit',
  'scream',
  'agonizing',
  'dying',
  'death',
]);

const TOP_STATIC_PROPS = [
  'gothic_statue.glb',
  'candleholders.glb',
  'industrial_pipes.glb',
  'generator.glb',
  'large_castle_door.glb',
  'dead_tree.glb',
  'covered_car.glb',
  'chandelier.glb',
  'gothic_cabinet.glb',
  'shock_chair.glb',
];

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function countTriangles(doc) {
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      if (idx) {
        tris += idx.getCount() / 3;
      } else {
        const pos = p.getAttribute('POSITION');
        if (pos) tris += pos.getCount() / 3;
      }
    }
  }
  return Math.round(tris);
}

async function optimizeHdri() {
  const hdrPath = path.join(ASSETS, 'hdri', 'courtyard_night_1k.hdr');
  if (!(await exists(hdrPath))) return;
  const before = (await fs.stat(hdrPath)).size;
  if (before < 80 * 1024) {
    console.log(`[hdri] already compact (${(before / 1024).toFixed(1)} KB)`);
    return;
  }
  const tmp = '/tmp/hdr_128_check.hdr';
  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      hdrPath,
      '-vf',
      'scale=128:64:flags=area',
      '-f',
      'image2',
      '-update',
      '1',
      '-frames:v',
      '1',
      '-c:v',
      'hdr',
      tmp,
    ]);
    const buf = await fs.readFile(tmp);
    const loader = new HDRLoader();
    const parsed = loader.parse(
      buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    );
    if (
      parsed.width !== 128 ||
      parsed.height !== 64 ||
      !parsed.data ||
      parsed.data.length === 0
    ) {
      throw new Error(
        `Unexpected parsed HDRI dimensions: ${parsed.width}x${parsed.height}`
      );
    }
    if (buf.length < before) {
      await fs.writeFile(hdrPath, buf);
      console.log(
        `[hdri] courtyard_night_1k.hdr: ${(before / 1024).toFixed(1)}KB -> ${(buf.length / 1024).toFixed(1)}KB (${parsed.width}x${parsed.height} HDRLoader verified)`
      );
    }
  } finally {
    await fs.rm(tmp, { force: true });
  }
}

async function optimizeAudioSecondPass() {
  const audioDir = path.join(ASSETS, 'audio');
  const skip = new Set(['rain_loop.ogg', 'thunder_1.ogg', 'thunder_2.ogg']);
  let beforeTotal = 0;
  let afterTotal = 0;

  async function walk(dir) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!e.name.endsWith('.ogg')) continue;
      const before = (await fs.stat(full)).size;
      beforeTotal += before;
      if (skip.has(e.name) || before <= 10 * 1024) {
        afterTotal += before;
        continue;
      }
      const tmp = `/tmp/ultra_audio_${e.name}.ogg`;
      try {
        await execFileAsync('ffmpeg', [
          '-y',
          '-i',
          full,
          '-ac',
          '1',
          '-ar',
          '24000',
          '-c:a',
          'libvorbis',
          '-q:a',
          '1',
          tmp,
        ]);
        const afterBuf = await fs.readFile(tmp);
        if (afterBuf.length > 0 && afterBuf.length < before) {
          await fs.writeFile(full, afterBuf);
          afterTotal += afterBuf.length;
        } else {
          afterTotal += before;
        }
      } finally {
        await fs.rm(tmp, { force: true });
      }
    }
  }
  await walk(audioDir);
  console.log(
    `[audio] ${(beforeTotal / 1024).toFixed(1)}KB -> ${(afterTotal / 1024).toFixed(1)}KB`
  );
}

async function optimizeCharacters(io) {
  const charsDir = path.join(ASSETS, 'characters');
  const files = ['copzombie.glb', 'zombiegirl.glb', 'parasite.glb', 'pumpkinhulk.glb'];
  for (const f of files) {
    const full = path.join(charsDir, f);
    if (!(await exists(full))) continue;
    const before = (await fs.stat(full)).size;
    const doc = await io.read(full);

    await doc.transform(
      dedup(),
      prune(),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [384, 384],
        quality: 72,
        effort: 6,
      }),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'high' })
    );

    if (f === 'copzombie.glb') {
      const animNames = doc
        .getRoot()
        .listAnimations()
        .map((a) => (a.getName() || '').toLowerCase());
      for (const req of KNOWN_ZOMBIE_CLIPS) {
        if (!animNames.some((n) => n === req || n.includes(req))) {
          throw new Error(`copzombie.glb missing required clip: ${req}`);
        }
      }
    }

    const out = await io.writeBinary(doc);
    if (out.length < before) {
      await fs.writeFile(full, out);
      console.log(
        `[char] ${f}: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB`
      );
    } else {
      console.log(`[char] ${f}: kept ${(before / 1024).toFixed(0)}KB`);
    }
  }
}

async function optimizeTopProps(io) {
  const propsDir = path.join(ASSETS, 'props');
  let beforeTotal = 0;
  let afterTotal = 0;

  for (const f of TOP_STATIC_PROPS) {
    const full = path.join(propsDir, f);
    if (!(await exists(full))) continue;
    const before = (await fs.stat(full)).size;
    beforeTotal += before;
    const doc = await io.read(full);
    const trisBefore = countTriangles(doc);

    let out = null;
    let trisAfter = trisBefore;
    try {
      const ops = [dedup(), prune()];
      if (trisBefore > 1200) {
        ops.push(
          weld({ tolerance: 0.0008 }),
          simplify({
            simplifier: MeshoptSimplifier,
            ratio: 0.72,
            error: 0.008,
            lockBorder: true,
          })
        );
      }
      ops.push(
        textureCompress({
          encoder: sharp,
          targetFormat: 'webp',
          resize: [256, 256],
          quality: 70,
          effort: 6,
        }),
        quantize(),
        meshopt({ encoder: MeshoptEncoder, level: 'high' })
      );
      await doc.transform(...ops);
      trisAfter = countTriangles(doc);
      out = await io.writeBinary(doc);
    } catch (err) {
      console.warn(`[prop fallback] ${f}: ${err?.message || err}`);
      const fbDoc = await io.read(full);
      await fbDoc.transform(
        dedup(),
        prune(),
        textureCompress({
          encoder: sharp,
          targetFormat: 'webp',
          resize: [256, 256],
          quality: 70,
          effort: 6,
        }),
        quantize(),
        meshopt({ encoder: MeshoptEncoder, level: 'high' })
      );
      trisAfter = countTriangles(fbDoc);
      out = await io.writeBinary(fbDoc);
    }

    if (out && out.length < before) {
      await fs.writeFile(full, out);
      afterTotal += out.length;
      console.log(
        `[prop] ${f}: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB | tris ${trisBefore} -> ${trisAfter}`
      );
    } else {
      afterTotal += before;
      console.log(`[prop] ${f}: kept ${(before / 1024).toFixed(0)}KB`);
    }
  }
  console.log(
    `[top props summary] ${(beforeTotal / 1024).toFixed(0)}KB -> ${(afterTotal / 1024).toFixed(0)}KB`
  );
}

async function optimizeWeapons(io) {
  const weaponsDir = path.join(ASSETS, 'weapons');
  for (const w of ['m4_animations.glb', 'makarov_pistol.glb', 'shotgun_model12.glb']) {
    const full = path.join(weaponsDir, w);
    if (!(await exists(full))) continue;
    const before = (await fs.stat(full)).size;
    const doc = await io.read(full);
    await doc.transform(
      dedup(),
      prune(),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [384, 384],
        quality: 74,
        effort: 6,
      }),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'high' })
    );
    if (w === 'm4_animations.glb') {
      const clips = doc.getRoot().listAnimations().map((a) => a.getName());
      for (const req of ['Reload', 'Reload_Empty', 'Fire', 'Holster', 'Draw']) {
        if (!clips.includes(req)) {
          throw new Error(`m4_animations.glb missing required clip: ${req}`);
        }
      }
    }
    const out = await io.writeBinary(doc);
    if (out.length < before) {
      await fs.writeFile(full, out);
      console.log(
        `[weapon] ${w}: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB`
      );
    } else {
      console.log(`[weapon] ${w}: kept ${(before / 1024).toFixed(0)}KB`);
    }
  }
}

async function syncManifest() {
  const entries = [];
  async function walk(dir) {
    const list = await fs.readdir(dir, { withFileTypes: true });
    for (const e of list) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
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

  await optimizeHdri();
  await optimizeAudioSecondPass();
  await optimizeCharacters(io);
  await optimizeTopProps(io);
  await optimizeWeapons(io);
  await syncManifest();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
