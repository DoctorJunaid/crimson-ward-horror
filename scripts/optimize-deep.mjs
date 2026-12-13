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

const SMALL_PROPS = new Set([
  'candleholders.glb',
  'handsaw.glb',
  'lantern.glb',
  'crowbar.glb',
  'ammo_box.glb',
  'caged_hanging_light.glb',
  'fluorescent_light.glb',
  'chandelier.glb',
  'barrel_01.glb',
  'barrel_stove.glb',
]);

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

async function removeUnused() {
  const aistudioDir = path.join(ASSETS, 'aistudio');
  if (await exists(aistudioDir)) {
    await fs.rm(aistudioDir, { recursive: true, force: true });
    console.log('[rm] public/assets/aistudio/');
  }
  for (const rel of ['audio/zombie_groan.mp3', 'audio/gunshot_single.mp3']) {
    const full = path.join(ASSETS, rel);
    if (await exists(full)) {
      const st = await fs.stat(full);
      await fs.unlink(full);
      console.log(`[rm] ${rel} (${(st.size / 1024).toFixed(1)} KB)`);
    }
  }
}

async function optimizeCopZombie(io) {
  const full = path.join(ASSETS, 'characters', 'copzombie.glb');
  if (!(await exists(full))) return;
  const before = (await fs.stat(full)).size;
  const doc = await io.read(full);

  for (const anim of [...doc.getRoot().listAnimations()]) {
    const n = (anim.getName() || '').toLowerCase().trim();
    if (n === 'biting') {
      for (const ch of [...anim.listChannels()]) ch.dispose();
      for (const sm of [...anim.listSamplers()]) sm.dispose();
      anim.dispose();
    }
  }

  await doc.transform(
    resample({ tolerance: 0.008 }),
    dedup(),
    prune(),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      resize: [512, 512],
      quality: 76,
    }),
    quantize(),
    meshopt({ encoder: MeshoptEncoder, level: 'high' })
  );

  const animNames = doc.getRoot().listAnimations().map((a) => (a.getName() || '').toLowerCase());
  for (const req of KNOWN_ZOMBIE_CLIPS) {
    if (!animNames.some((n) => n === req || n.includes(req))) {
      throw new Error(`copzombie.glb missing required clip: ${req}`);
    }
  }

  const out = await io.writeBinary(doc);
  if (out.length < before) {
    await fs.writeFile(full, out);
    console.log(`[char] copzombie.glb: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB (${animNames.length} clips)`);
  } else {
    console.log(`[char] copzombie.glb kept at ${(before / 1024).toFixed(0)}KB`);
  }
}

async function optimizeProps(io) {
  const propsDir = path.join(ASSETS, 'props');
  const files = (await fs.readdir(propsDir)).filter((f) => f.endsWith('.glb'));
  let totalBefore = 0;
  let totalAfter = 0;
  let trisBeforeTotal = 0;
  let trisAfterTotal = 0;

  for (const f of files) {
    const full = path.join(propsDir, f);
    const before = (await fs.stat(full)).size;
    totalBefore += before;

    const doc = await io.read(full);
    const trisBefore = countTriangles(doc);
    trisBeforeTotal += trisBefore;

    const maxTex = SMALL_PROPS.has(f) ? 256 : 384;
    const ops = [];
    if (trisBefore > 2500) {
      const ratio = f === 'dead_tree.glb' || f === 'candleholders.glb' ? 0.35 : 0.45;
      ops.push(
        weld({ tolerance: 0.0008 }),
        simplify({
          simplifier: MeshoptSimplifier,
          ratio,
          error: 0.006,
          lockBorder: true,
        })
      );
    }
    ops.push(
      dedup(),
      prune(),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [maxTex, maxTex],
        quality: 74,
      }),
      join({ keepNamed: false }),
      quantize(),
      meshopt({ encoder: MeshoptEncoder, level: 'high' })
    );

    let out = null;
    let trisAfter = trisBefore;
    try {
      await doc.transform(...ops);
      trisAfter = countTriangles(doc);
      out = await io.writeBinary(doc);
    } catch (err) {
      console.warn(`[prop fallback] ${f} simplify skipped: ${err?.message || err}`);
      const fallbackDoc = await io.read(full);
      await fallbackDoc.transform(
        dedup(),
        prune(),
        textureCompress({
          encoder: sharp,
          targetFormat: 'webp',
          resize: [maxTex, maxTex],
          quality: 74,
        }),
        join({ keepNamed: false }),
        quantize(),
        meshopt({ encoder: MeshoptEncoder, level: 'high' })
      );
      trisAfter = countTriangles(fallbackDoc);
      out = await io.writeBinary(fallbackDoc);
    }

    if (out && out.length < before) {
      await fs.writeFile(full, out);
      totalAfter += out.length;
      trisAfterTotal += trisAfter;
      console.log(
        `[prop] ${f}: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB | tris ${trisBefore} -> ${trisAfter}`
      );
    } else {
      totalAfter += before;
      trisAfterTotal += trisBefore;
      console.log(`[prop] ${f}: kept ${(before / 1024).toFixed(0)}KB (tris ${trisBefore})`);
    }
  }
  console.log(
    `[props summary] ${(totalBefore / 1024 / 1024).toFixed(2)}MB -> ${(totalAfter / 1024 / 1024).toFixed(2)}MB | tris ${trisBeforeTotal} -> ${trisAfterTotal}`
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
      resample({ tolerance: 0.004 }),
      dedup(),
      prune(),
      textureCompress({
        encoder: sharp,
        targetFormat: 'webp',
        resize: [512, 512],
        quality: 78,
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
      console.log(`[weapon] ${w}: ${(before / 1024).toFixed(0)}KB -> ${(out.length / 1024).toFixed(0)}KB`);
    } else {
      console.log(`[weapon] ${w}: kept ${(before / 1024).toFixed(0)}KB`);
    }
  }
}

async function optimizeTextures() {
  const texDir = path.join(ASSETS, 'textures');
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
      if (!e.name.endsWith('.webp')) continue;
      const beforeBuf = await fs.readFile(full);
      const before = beforeBuf.length;
      beforeTotal += before;

      const low = e.name.toLowerCase();
      const maxDim = low.includes('arm') ? 256 : 512;
      const quality = low.includes('arm') ? 68 : low.includes('nor') ? 70 : 72;

      const meta = await sharp(beforeBuf).metadata();
      let pipeline = sharp(beforeBuf);
      if ((meta.width || 0) > maxDim || (meta.height || 0) > maxDim) {
        pipeline = pipeline.resize(maxDim, maxDim, { fit: 'inside', withoutEnlargement: true });
      }
      const outBuf = await pipeline.webp({ quality, effort: 6 }).toBuffer();
      if (outBuf.length < before) {
        await fs.writeFile(full, outBuf);
        afterTotal += outBuf.length;
      } else {
        afterTotal += before;
      }
    }
  }
  await walk(texDir);
  console.log(
    `[textures] ${(beforeTotal / 1024 / 1024).toFixed(2)}MB -> ${(afterTotal / 1024 / 1024).toFixed(2)}MB`
  );
}

async function optimizeAudio() {
  const targets = [
    'audio/modern/rain_loop.ogg',
    'audio/modern/thunder_1.ogg',
    'audio/modern/thunder_2.ogg',
  ];
  for (const rel of targets) {
    const full = path.join(ASSETS, rel);
    if (!(await exists(full))) continue;
    const before = (await fs.stat(full)).size;
    const tmp = `${full}.tmp.ogg`;
    try {
      await execFileAsync('ffmpeg', [
        '-y',
        '-i',
        full,
        '-ac',
        '1',
        '-ar',
        '22050',
        '-c:a',
        'libvorbis',
        '-q:a',
        '1',
        tmp,
      ]);
      const afterBuf = await fs.readFile(tmp);
      if (afterBuf.length > 0 && afterBuf.length < before) {
        await fs.writeFile(full, afterBuf);
        console.log(`[audio] ${rel}: ${(before / 1024).toFixed(0)}KB -> ${(afterBuf.length / 1024).toFixed(0)}KB`);
      }
    } finally {
      await fs.rm(tmp, { force: true });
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
  console.log(`[manifest] synced ${entries.length} entries (${(totalBytes / 1024 / 1024).toFixed(2)} MB)`);
}

async function main() {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  await removeUnused();
  await optimizeCopZombie(io);
  await optimizeProps(io);
  await optimizeWeapons(io);
  await optimizeTextures();
  await optimizeAudio();
  await syncManifest();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
