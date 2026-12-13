import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CHAR_DIR = path.join(ROOT, 'public', 'assets', 'characters');
const WEAP_DIR = path.join(ROOT, 'public', 'assets', 'weapons');
const MANIFEST_PATH = path.join(ROOT, 'public', 'assets', 'manifest.json');

async function fixCharacterGlb(io, filename) {
  const fullPath = path.join(CHAR_DIR, filename);
  const doc = await io.read(fullPath);
  const root = doc.getRoot();
  const textures = root.listTextures();

  const findTex = (predicate) => textures.find((t) => predicate((t.getName() || '').toLowerCase())) || null;

  for (const mat of root.listMaterials()) {
    const mName = (mat.getName() || '').toLowerCase();
    const isHair = mName.includes('hair') || mName.includes('glass');

    // Collect all textures currently referenced by this material or matching its character
    const curBase = mat.getBaseColorTexture();
    const curNorm = mat.getNormalTexture();
    const specExt = mat.getExtension('KHR_materials_specular');

    const bodyDiff = findTex((n) => n.includes('body_diffuse'));
    const mainDiff = findTex((n) => n.includes('diffuse') && !n.includes('body_diffuse'));
    const normTex = findTex((n) => n.includes('normal'));

    // Pick best diffuse for this material slot
    let chosenDiff = curBase;
    if (mName.includes('body_m1') || mName === 'zombiegirl_material' || mName === 'parasitezombie_material') {
      chosenDiff = bodyDiff || mainDiff || curBase;
    } else {
      chosenDiff = mainDiff || bodyDiff || curBase;
    }

    if (chosenDiff) {
      mat.setBaseColorTexture(chosenDiff);
    }
    if (normTex) {
      mat.setNormalTexture(normTex);
    } else if (curNorm && (curNorm.getName() || '').toLowerCase().includes('diffuse')) {
      mat.setNormalTexture(null);
    }

    if (specExt) {
      specExt.dispose();
    }
    if (!isHair && mat.getAlphaMode() === 'BLEND') {
      mat.setAlphaMode('OPAQUE');
    }
    mat.setRoughnessFactor(0.72);
    mat.setMetallicFactor(0.04);
  }

  const outBytes = await io.writeBinary(doc);
  await fs.writeFile(fullPath, outBytes);
  console.log(`[fixed] ${filename} (${(outBytes.byteLength / 1024).toFixed(1)} KB)`);
}

async function syncManifest() {
  const manifest = JSON.parse(await fs.readFile(MANIFEST_PATH, 'utf8'));
  const byPath = new Map();
  for (const e of manifest.entries || []) {
    if (!e?.path) continue;
    const rel = e.path.replace(/^\/+/, '').replace(/^assets\//, '');
    byPath.set(rel, { path: rel, bytes: e.bytes });
  }

  for (const [dir, prefix] of [
    [CHAR_DIR, 'characters'],
    [WEAP_DIR, 'weapons'],
  ]) {
    const files = await fs.readdir(dir);
    for (const f of files) {
      if (!f.endsWith('.glb')) continue;
      const st = await fs.stat(path.join(dir, f));
      const assetPath = `${prefix}/${f}`;
      byPath.set(assetPath, { path: assetPath, bytes: st.size });
    }
  }

  const entries = Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path));
  const totalBytes = entries.reduce((sum, e) => sum + (e.bytes || 0), 0);
  await fs.writeFile(
    MANIFEST_PATH,
    JSON.stringify(
      {
        ...manifest,
        generatedAt: new Date().toISOString(),
        totalBytes,
        entries,
      },
      null,
      2
    ) + '\n'
  );
  console.log(`[manifest] synced ${entries.length} entries (${(totalBytes / (1024 * 1024)).toFixed(2)} MB)`);
}

async function cleanWeaponGlb(io, filename, shouldStripNode) {
  const fullPath = path.join(WEAP_DIR, filename);
  const doc = await io.read(fullPath);
  let removed = 0;
  for (const node of doc.getRoot().listNodes()) {
    const name = node.getName() || '';
    if (shouldStripNode(name)) {
      node.dispose();
      removed++;
    }
  }
  const outBytes = await io.writeBinary(doc);
  await fs.writeFile(fullPath, outBytes);
  console.log(`[cleaned] ${filename}: stripped ${removed} showcase nodes (${(outBytes.byteLength / 1024).toFixed(1)} KB)`);
}

async function main() {
  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  for (const f of ['copzombie.glb', 'zombiegirl.glb', 'parasite.glb', 'pumpkinhulk.glb']) {
    await fixCharacterGlb(io, f);
  }
  await cleanWeaponGlb(io, 'shotgun_model12.glb', (name) =>
    /^(shell[1-6]|shellshot)/i.test(name)
  );
  await cleanWeaponGlb(io, 'makarov_pistol.glb', (name) =>
    /^(magazine\.001|magcatch_low|magspring_low)/i.test(name)
  );
  await syncManifest();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
