import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

const execFileAsync = promisify(execFile);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ASSETS = path.join(ROOT, 'public', 'assets');
const TMP_DIR = path.join(ROOT, '.tmp-horror-assets');
const USER_AGENT = 'crimson-ward-horror-pipeline/1.0';
const FORCE = process.argv.includes('--force');

const HDRIS = [
  { id: 'courtyard_night', res: '1k', out: 'hdri/courtyard_night_1k.hdr' },
];

const TEXTURES = [
  'old_linoleum_flooring_01',
  'peeling_painted_wall',
  'dirty_tiles',
  'dark_brick_wall',
  'mossy_cobblestone',
];

const PROPS = [
  { id: 'large_iron_gate', out: 'props/large_iron_gate.glb', ratio: 0.18, error: 0.008 },
  { id: 'large_castle_door', out: 'props/large_castle_door.glb', ratio: 0.18, error: 0.008 },
  { id: 'gothic_statue', out: 'props/gothic_statue.glb', ratio: 0.14, error: 0.008 },
  { id: 'GothicBed_01', out: 'props/gothic_bed.glb', ratio: 0.16, error: 0.008 },
  { id: 'GothicCabinet_01', out: 'props/gothic_cabinet.glb', ratio: 0.16, error: 0.008 },
  { id: 'BarberShopChair_01', out: 'props/shock_chair.glb', ratio: 0.16, error: 0.008 },
  { id: 'Rockingchair_01', out: 'props/rocking_chair.glb', ratio: 0.16, error: 0.008 },
  { id: 'Lantern_01', out: 'props/lantern.glb', ratio: 0.22, error: 0.006 },
  { id: 'lantern_chandelier_01', out: 'props/chandelier.glb', ratio: 0.16, error: 0.008 },
  { id: 'brass_candleholders', out: 'props/candleholders.glb', ratio: 0.2, error: 0.006 },
  { id: 'covered_car', out: 'props/covered_car.glb', ratio: 0.14, error: 0.008 },
  { id: 'dead_tree_trunk', out: 'props/dead_tree.glb', ratio: 0.16, error: 0.01 },
  { id: 'dead_quiver_trunk', out: 'props/fir_tree.glb', ratio: 0.2, error: 0.01 },
  { id: 'barrel_stove', out: 'props/barrel_stove.glb', ratio: 0.18, error: 0.008 },
  { id: 'handsaw_wood', out: 'props/handsaw.glb', ratio: 0.25, error: 0.005 },
  { id: 'crowbar_01', out: 'props/crowbar.glb', ratio: 0.25, error: 0.005 },
];

const ZOMBIE_CHARACTER = {
  id: 'zombie-walk-test',
  url: 'https://raw.githubusercontent.com/LeoOpenBotDevelopment/Three.js-3D-FPS-Game/main/Zombie.glb',
  out: 'characters/zombie.glb',
  license: 'CC BY 4.0 (OSCAR CREATIVO via LeoOpenBotDevelopment)',
};

const AUDIO_FILES = [
  {
    id: 'zombie_groan',
    url: 'https://raw.githubusercontent.com/apoorvdarshan/zombie-game/main/assets/zombie.mp3',
    out: 'audio/zombie_groan.mp3',
    license: 'MIT (apoorvdarshan/zombie-game)',
  },
  {
    id: 'gunshot_single',
    url: 'https://raw.githubusercontent.com/apoorvdarshan/zombie-game/main/assets/single%20gun%20shot.mp3',
    out: 'audio/gunshot_single.mp3',
    license: 'MIT (apoorvdarshan/zombie-game)',
  },
  {
    id: 'gunshot_auto',
    url: 'https://raw.githubusercontent.com/apoorvdarshan/zombie-game/main/assets/machine%20gun%20(rapid%20fire).mp3',
    out: 'audio/gunshot_auto.mp3',
    license: 'MIT (apoorvdarshan/zombie-game)',
  },
];

async function exists(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.size > 0;
  } catch {
    return false;
  }
}

async function fetchBuffer(url) {
  const { stdout } = await execFileAsync(
    'curl',
    ['-fsSL', '--retry', '3', '--retry-delay', '1', '--connect-timeout', '20', '-A', USER_AGENT, url],
    { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }
  );
  return stdout;
}

async function fetchJson(url) {
  const buf = await fetchBuffer(url);
  return JSON.parse(buf.toString('utf8'));
}

async function ensureDir(dirPath) {
  await fs.mkdir(dirPath, { recursive: true });
}

function pickRes(obj, preferred = '1k') {
  if (obj[preferred]) return preferred;
  if (obj['1k']) return '1k';
  if (obj['2k']) return '2k';
  return Object.keys(obj)[0];
}

function countTris(doc) {
  let tris = 0;
  for (const m of doc.getRoot().listMeshes()) {
    for (const p of m.listPrimitives()) {
      const idx = p.getIndices();
      const pos = p.getAttribute('POSITION');
      if (idx) tris += idx.getCount() / 3;
      else if (pos) tris += pos.getCount() / 3;
    }
  }
  return Math.round(tris);
}

async function downloadHdri(entry) {
  const outPath = path.join(PUBLIC_ASSETS, entry.out);
  if (!FORCE && (await exists(outPath))) {
    const stat = await fs.stat(outPath);
    console.log(`[skip] ${entry.out} (${(stat.size / 1024).toFixed(1)} KB)`);
    return { category: 'hdri', id: entry.id, path: entry.out, bytes: stat.size };
  }
  console.log(`[fetch] HDRI ${entry.id} (${entry.res})...`);
  const files = await fetchJson(`https://api.polyhaven.com/files/${entry.id}`);
  const res = pickRes(files.hdri, entry.res);
  const info = files.hdri[res]?.hdr;
  if (!info?.url) throw new Error(`No HDR file for ${entry.id}`);
  const buf = await fetchBuffer(info.url);
  await ensureDir(path.dirname(outPath));
  await fs.writeFile(outPath, buf);
  console.log(`[ok]   ${entry.out} (${(buf.byteLength / 1024).toFixed(1)} KB)`);
  return { category: 'hdri', id: entry.id, path: entry.out, bytes: buf.byteLength };
}

async function downloadTextureSet(id) {
  const outDir = path.join(PUBLIC_ASSETS, 'textures', id);
  const maps = [
    { keys: ['Diffuse', 'diffuse', 'col', 'albedo'], file: 'diff.webp', quality: 80 },
    { keys: ['arm', 'ARM', 'rough_ao', 'Rough'], file: 'arm.webp', quality: 80 },
    { keys: ['nor_gl', 'Nor', 'normal'], file: 'nor_gl.webp', quality: 88 },
  ];

  const results = [];
  let filesApi = null;

  for (const map of maps) {
    const relOut = `textures/${id}/${map.file}`;
    const outPath = path.join(outDir, map.file);
    if (!FORCE && (await exists(outPath))) {
      const stat = await fs.stat(outPath);
      console.log(`[skip] ${relOut} (${(stat.size / 1024).toFixed(1)} KB)`);
      results.push({ category: 'texture', id, map: map.file, path: relOut, bytes: stat.size });
      continue;
    }

    if (!filesApi) {
      console.log(`[fetch] Texture ${id} (1k)...`);
      filesApi = await fetchJson(`https://api.polyhaven.com/files/${id}`);
    }

    const foundKey = map.keys.find((k) => filesApi[k]);
    if (!foundKey) {
      throw new Error(`Texture ${id} missing map in [${map.keys.join(',')}] (available: ${Object.keys(filesApi).join(',')})`);
    }
    const section = filesApi[foundKey];
    const res = pickRes(section, '1k');
    const info = section[res]?.jpg ?? section[res]?.png;
    if (!info?.url) {
      throw new Error(`Texture ${id} map ${foundKey} missing jpg/png at ${res}`);
    }

    const rawBuf = await fetchBuffer(info.url);
    const webpBuf = await sharp(rawBuf)
      .resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: map.quality, effort: 5 })
      .toBuffer();

    await ensureDir(outDir);
    await fs.writeFile(outPath, webpBuf);
    console.log(`[ok]   ${relOut} (${(webpBuf.byteLength / 1024).toFixed(1)} KB)`);
    results.push({ category: 'texture', id, map: foundKey, path: relOut, bytes: webpBuf.byteLength });
  }
  return results;
}

async function downloadAndOptimizeProp(entry, io) {
  const outPath = path.join(PUBLIC_ASSETS, entry.out);
  if (!FORCE && (await exists(outPath))) {
    const stat = await fs.stat(outPath);
    console.log(`[skip] ${entry.out} (${(stat.size / 1024).toFixed(1)} KB)`);
    return { category: 'prop', id: entry.id, path: entry.out, bytes: stat.size };
  }

  console.log(`[fetch] Prop ${entry.id}...`);
  const filesApi = await fetchJson(`https://api.polyhaven.com/files/${entry.id}`);
  const res = pickRes(filesApi.gltf, '1k');
  const info = filesApi.gltf[res]?.gltf;
  if (!info?.url) throw new Error(`Prop ${entry.id} missing gltf at ${res}`);

  const propTmp = path.join(TMP_DIR, entry.id);
  await fs.rm(propTmp, { recursive: true, force: true });
  await ensureDir(propTmp);

  const gltfFileName = path.basename(new URL(info.url).pathname);
  const gltfPath = path.join(propTmp, gltfFileName);
  await fs.writeFile(gltfPath, await fetchBuffer(info.url));

  const includes = info.include ?? {};
  await Promise.all(
    Object.entries(includes).map(async ([relPath, incInfo]) => {
      const dest = path.join(propTmp, relPath);
      await ensureDir(path.dirname(dest));
      await fs.writeFile(dest, await fetchBuffer(incInfo.url));
    })
  );

  const doc = await io.read(gltfPath);
  const trisBefore = countTris(doc);
  await doc.transform(
    dedup(),
    weld({ tolerance: 0.0005 }),
    simplify({
      simplifier: MeshoptSimplifier,
      ratio: entry.ratio,
      error: entry.error,
    }),
    prune(),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      resize: [512, 512],
      quality: 78,
    }),
    quantize(),
    meshopt({
      encoder: MeshoptEncoder,
      level: 'medium',
    })
  );
  const trisAfter = countTris(doc);

  await ensureDir(path.dirname(outPath));
  const glbBytes = await io.writeBinary(doc);
  await fs.writeFile(outPath, glbBytes);
  await fs.rm(propTmp, { recursive: true, force: true });

  console.log(`[ok]   ${entry.out} tris: ${trisBefore} -> ${trisAfter} (${(glbBytes.byteLength / 1024).toFixed(1)} KB)`);
  return { category: 'prop', id: entry.id, path: entry.out, bytes: glbBytes.byteLength };
}

async function downloadZombieCharacter(io) {
  const outPath = path.join(PUBLIC_ASSETS, ZOMBIE_CHARACTER.out);
  if (!FORCE && (await exists(outPath))) {
    const stat = await fs.stat(outPath);
    console.log(`[skip] ${ZOMBIE_CHARACTER.out} (${(stat.size / 1024).toFixed(1)} KB)`);
    return { category: 'character', id: ZOMBIE_CHARACTER.id, license: ZOMBIE_CHARACTER.license, path: ZOMBIE_CHARACTER.out, bytes: stat.size };
  }

  console.log(`[fetch] Character ${ZOMBIE_CHARACTER.id}...`);
  const rawBuf = await fetchBuffer(ZOMBIE_CHARACTER.url);
  const doc = await io.readBinary(new Uint8Array(rawBuf));
  // Preserve skeleton, weights, and animations — ONLY compress embedded textures!
  await doc.transform(
    dedup(),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      resize: [1024, 1024],
      quality: 82,
    })
  );

  await ensureDir(path.dirname(outPath));
  const glbBytes = await io.writeBinary(doc);
  await fs.writeFile(outPath, glbBytes);

  const anims = doc.getRoot().listAnimations().map((a) => a.getName() || '(unnamed)');
  const skins = doc.getRoot().listSkins().length;
  console.log(`[ok]   ${ZOMBIE_CHARACTER.out} (${(glbBytes.byteLength / 1024).toFixed(1)} KB) skins=${skins} anims=${JSON.stringify(anims)}`);
  return {
    category: 'character',
    id: ZOMBIE_CHARACTER.id,
    license: ZOMBIE_CHARACTER.license,
    path: ZOMBIE_CHARACTER.out,
    bytes: glbBytes.byteLength,
  };
}

async function downloadAudio(entry) {
  const outPath = path.join(PUBLIC_ASSETS, entry.out);
  if (!FORCE && (await exists(outPath))) {
    const stat = await fs.stat(outPath);
    console.log(`[skip] ${entry.out} (${(stat.size / 1024).toFixed(1)} KB)`);
    return { category: 'audio', id: entry.id, license: entry.license, path: entry.out, bytes: stat.size };
  }
  console.log(`[fetch] Audio ${entry.id}...`);
  const buf = await fetchBuffer(entry.url);
  await ensureDir(path.dirname(outPath));
  await fs.writeFile(outPath, buf);
  console.log(`[ok]   ${entry.out} (${(buf.byteLength / 1024).toFixed(1)} KB)`);
  return { category: 'audio', id: entry.id, license: entry.license, path: entry.out, bytes: buf.byteLength };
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

  await ensureDir(PUBLIC_ASSETS);
  await ensureDir(TMP_DIR);

  const entries = [];
  for (const hdri of HDRIS) entries.push(await downloadHdri(hdri));
  for (const tex of TEXTURES) entries.push(...(await downloadTextureSet(tex)));
  for (const prop of PROPS) entries.push(await downloadAndOptimizeProp(prop, io));
  entries.push(await downloadZombieCharacter(io));
  for (const snd of AUDIO_FILES) entries.push(await downloadAudio(snd));

  await fs.rm(TMP_DIR, { recursive: true, force: true });

  // Merge with existing manifest entries
  const manifestPath = path.join(PUBLIC_ASSETS, 'manifest.json');
  let prevEntries = [];
  try {
    const prev = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    if (Array.isArray(prev.entries)) prevEntries = prev.entries;
  } catch {
    // Ignore missing manifest
  }
  const byPath = new Map();
  for (const e of prevEntries) byPath.set(e.path, e);
  for (const e of entries) byPath.set(e.path, e);
  const merged = Array.from(byPath.values());
  const totalBytes = merged.reduce((sum, e) => sum + (e.bytes || 0), 0);

  await fs.writeFile(
    manifestPath,
    JSON.stringify(
      {
        source: 'Poly Haven (CC0) + OSCAR CREATIVO Zombie (CC BY 4.0) + apoorvdarshan Audio (MIT)',
        generatedAt: new Date().toISOString(),
        totalBytes,
        entries: merged,
      },
      null,
      2
    ) + '\n'
  );

  console.log(`\nDone. Merged horror asset manifest size: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
