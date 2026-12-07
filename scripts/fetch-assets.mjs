import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import sharp from 'sharp';

const execFileAsync = promisify(execFile);
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, quantize, textureCompress } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PUBLIC_ASSETS = path.join(ROOT, 'public', 'assets');
const TMP_DIR = path.join(ROOT, '.tmp-assets');
const USER_AGENT = 'bodycam-wasm-pipeline/1.0';
const FORCE = process.argv.includes('--force');

const HDRIS = [
  { id: 'burnt_warehouse', res: '1k', out: 'hdri/burnt_warehouse_1k.hdr' },
];

const TEXTURES = [
  'concrete_floor_worn_001',
  'concrete_wall_001',
  'brick_wall_001',
  'rusty_metal',
];

const PROPS = [
  { id: 'Barrel_01', out: 'props/barrel_01.glb' },
  { id: 'concrete_road_barrier', out: 'props/concrete_road_barrier.glb' },
  { id: 'old_military_crate', out: 'props/old_military_crate.glb' },
  { id: 'ammo_box', out: 'props/ammo_box.glb' },
  { id: 'caged_hanging_light', out: 'props/caged_hanging_light.glb' },
  { id: 'mounted_fluorescent_lights', out: 'props/fluorescent_light.glb' },
  { id: 'Shelf_01', out: 'props/industrial_shelf.glb' },
  { id: 'cardboard_box_01', out: 'props/cardboard_box.glb' },
  { id: 'portable_generator', out: 'props/generator.glb' },
  { id: 'metal_jerrycan', out: 'props/jerrycan.glb' },
  { id: 'old_tyre', out: 'props/old_tyre.glb' },
  { id: 'WetFloorSign_01', out: 'props/wet_floor_sign.glb' },
  { id: 'modular_industrial_pipes_01', out: 'props/industrial_pipes.glb' },
  { id: 'flood_lights', out: 'props/flood_lights.glb' },
];

const CHARACTERS = [
  {
    id: 'threejs-mixamo-soldier',
    url: 'https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Soldier.glb',
    out: 'characters/soldier.glb',
    license: 'MIT (Three.js / Mixamo)',
  },
];

const WEAPONS = [
  {
    id: 'carbine-rifle-glb',
    url: 'https://raw.githubusercontent.com/GGG792/realistic-fps-game/main/assets/weapon_carbinerifle.glb',
    out: 'weapons/rifle.glb',
    license: 'Open-Source GLB (GGG792/realistic-fps-game)',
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

async function isAtLeast2K(filePath) {
  try {
    const meta = await sharp(filePath).metadata();
    return (meta.width ?? 0) >= 2048 || (meta.height ?? 0) >= 2048;
  } catch {
    return false;
  }
}

async function fetchBuffer(url) {
  const { stdout } = await execFileAsync(
    'curl',
    ['-fsSL', '--retry', '3', '--retry-delay', '1', '--connect-timeout', '15', '-A', USER_AGENT, url],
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
  if (obj['2k']) return '2k';
  if (obj['1k']) return '1k';
  return Object.keys(obj)[0];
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
  if (!info?.url) {
    throw new Error(`No HDR file found for ${entry.id} at ${res}`);
  }

  const buf = await fetchBuffer(info.url);
  await ensureDir(path.dirname(outPath));
  await fs.writeFile(outPath, buf);
  console.log(`[ok]   ${entry.out} (${(buf.byteLength / 1024).toFixed(1)} KB)`);
  return { category: 'hdri', id: entry.id, path: entry.out, bytes: buf.byteLength };
}

async function downloadTextureSet(id) {
  const outDir = path.join(PUBLIC_ASSETS, 'textures', id);
  const maps = [
    { key: 'Diffuse', file: 'diff.webp', quality: 84 },
    { key: 'arm', file: 'arm.webp', quality: 84 },
    { key: 'nor_gl', file: 'nor_gl.webp', quality: 92 },
  ];

  const results = [];
  let filesApi = null;

  for (const map of maps) {
    const relOut = `textures/${id}/${map.file}`;
    const outPath = path.join(outDir, map.file);

    if (!FORCE && (await exists(outPath)) && (await isAtLeast2K(outPath))) {
      const stat = await fs.stat(outPath);
      console.log(`[skip] ${relOut} (${(stat.size / 1024).toFixed(1)} KB)`);
      results.push({ category: 'texture', id, map: map.key, path: relOut, bytes: stat.size });
      continue;
    }

    if (!filesApi) {
      console.log(`[fetch] Texture ${id} (2k)...`);
      filesApi = await fetchJson(`https://api.polyhaven.com/files/${id}`);
    }

    const section = filesApi[map.key];
    if (!section) {
      throw new Error(`Texture ${id} missing map ${map.key}`);
    }
    const res = pickRes(section, '2k');
    const info = section[res]?.jpg ?? section[res]?.png;
    if (!info?.url) {
      throw new Error(`Texture ${id} map ${map.key} missing jpg/png at ${res}`);
    }

    const rawBuf = await fetchBuffer(info.url);
    const webpBuf = await sharp(rawBuf)
      .resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: map.quality, effort: 5 })
      .toBuffer();

    await ensureDir(outDir);
    await fs.writeFile(outPath, webpBuf);
    console.log(`[ok]   ${relOut} (${(webpBuf.byteLength / 1024).toFixed(1)} KB)`);
    results.push({ category: 'texture', id, map: map.key, path: relOut, bytes: webpBuf.byteLength });
  }

  return results;
}

async function downloadAndCompressProp(entry, io) {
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
  if (!info?.url) {
    throw new Error(`Prop ${entry.id} missing gltf at ${res}`);
  }

  const propTmp = path.join(TMP_DIR, entry.id);
  await fs.rm(propTmp, { recursive: true, force: true });
  await ensureDir(propTmp);

  const gltfFileName = path.basename(new URL(info.url).pathname);
  const gltfPath = path.join(propTmp, gltfFileName);
  const gltfBuf = await fetchBuffer(info.url);
  await fs.writeFile(gltfPath, gltfBuf);

  const includes = info.include ?? {};
  await Promise.all(
    Object.entries(includes).map(async ([relPath, incInfo]) => {
      const dest = path.join(propTmp, relPath);
      await ensureDir(path.dirname(dest));
      const buf = await fetchBuffer(incInfo.url);
      await fs.writeFile(dest, buf);
    })
  );

  const doc = await io.read(gltfPath);
  await doc.transform(
    dedup(),
    prune(),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      resize: [1024, 1024],
      quality: 82,
    }),
    quantize(),
    meshopt({
      encoder: MeshoptEncoder,
      level: 'medium',
    })
  );

  await ensureDir(path.dirname(outPath));
  const glbBytes = await io.writeBinary(doc);
  await fs.writeFile(outPath, glbBytes);
  await fs.rm(propTmp, { recursive: true, force: true });

  console.log(`[ok]   ${entry.out} (${(glbBytes.byteLength / 1024).toFixed(1)} KB)`);
  return { category: 'prop', id: entry.id, path: entry.out, bytes: glbBytes.byteLength };
}

function logModelBounds(label, doc) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const mesh of doc.getRoot().listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      if (!pos) continue;
      const pMin = pos.getMin([]);
      const pMax = pos.getMax([]);
      for (let i = 0; i < 3; i++) {
        if (pMin[i] < min[i]) min[i] = pMin[i];
        if (pMax[i] > max[i]) max[i] = pMax[i];
      }
    }
  }
  const size = max.map((v, i) => Number((v - min[i]).toFixed(3)));
  console.log(`[bounds] ${label}: min=${JSON.stringify(min.map((v) => Number(v.toFixed(3))))}, max=${JSON.stringify(max.map((v) => Number(v.toFixed(3))))}, size=${JSON.stringify(size)}`);
}

async function downloadAndCompressBinaryGlb(category, entry, io, texQuality = 82) {
  const outPath = path.join(PUBLIC_ASSETS, entry.out);
  if (!FORCE && (await exists(outPath))) {
    const stat = await fs.stat(outPath);
    console.log(`[skip] ${entry.out} (${(stat.size / 1024).toFixed(1)} KB)`);
    if (category === 'weapon') {
      const existingDoc = await io.readBinary(new Uint8Array(await fs.readFile(outPath)));
      logModelBounds(entry.out, existingDoc);
    }
    return {
      category,
      id: entry.id,
      license: entry.license,
      path: entry.out,
      bytes: stat.size,
    };
  }

  console.log(`[fetch] ${category} ${entry.id}...`);
  const rawBuf = await fetchBuffer(entry.url);
  const doc = await io.readBinary(new Uint8Array(rawBuf));
  await doc.transform(
    dedup(),
    prune(),
    textureCompress({
      encoder: sharp,
      targetFormat: 'webp',
      resize: [1024, 1024],
      quality: texQuality,
    }),
    quantize(),
    meshopt({
      encoder: MeshoptEncoder,
      level: 'medium',
    })
  );

  await ensureDir(path.dirname(outPath));
  const glbBytes = await io.writeBinary(doc);
  await fs.writeFile(outPath, glbBytes);
  logModelBounds(entry.out, doc);

  console.log(`[ok]   ${entry.out} (${(glbBytes.byteLength / 1024).toFixed(1)} KB)`);
  return {
    category,
    id: entry.id,
    license: entry.license,
    path: entry.out,
    bytes: glbBytes.byteLength,
  };
}

async function main() {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  await ensureDir(PUBLIC_ASSETS);
  await ensureDir(TMP_DIR);

  const manifestEntries = [];

  for (const hdri of HDRIS) {
    manifestEntries.push(await downloadHdri(hdri));
  }

  for (const tex of TEXTURES) {
    const entries = await downloadTextureSet(tex);
    manifestEntries.push(...entries);
  }

  for (const prop of PROPS) {
    manifestEntries.push(await downloadAndCompressProp(prop, io));
  }

  for (const character of CHARACTERS) {
    manifestEntries.push(await downloadAndCompressBinaryGlb('character', character, io, 82));
  }

  for (const weapon of WEAPONS) {
    manifestEntries.push(await downloadAndCompressBinaryGlb('weapon', weapon, io, 85));
  }

  await fs.rm(TMP_DIR, { recursive: true, force: true });

  const totalBytes = manifestEntries.reduce((sum, e) => sum + e.bytes, 0);
  const manifest = {
    source: 'Poly Haven (CC0) + Three.js Mixamo Soldier (MIT) + Open-Source Rifle GLB',
    generatedAt: new Date().toISOString(),
    totalBytes,
    entries: manifestEntries,
  };

  await fs.writeFile(
    path.join(PUBLIC_ASSETS, 'manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n'
  );

  console.log(`\nDone. Total assets: ${(totalBytes / (1024 * 1024)).toFixed(2)} MB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
