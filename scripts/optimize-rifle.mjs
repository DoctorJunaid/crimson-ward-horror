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
const DEFAULT_OUT = path.join(ROOT, 'public', 'assets', 'weapons', 'rifle.glb');

async function main() {
  const inputArg = process.argv[2];
  if (!inputArg) {
    console.error('Usage: npm run optimize-rifle -- <path-to-rifle.glb-or-gltf> [output.glb]');
    process.exit(1);
  }

  const inputPath = path.resolve(process.cwd(), inputArg);
  const outputPath = process.argv[3]
    ? path.resolve(process.cwd(), process.argv[3])
    : DEFAULT_OUT;

  await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });

  console.log(`Reading ${inputPath}...`);
  const doc = await io.read(inputPath);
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

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const glbBytes = await io.writeBinary(doc);
  await fs.writeFile(outputPath, glbBytes);
  console.log(`Compressed rifle written to ${outputPath} (${(glbBytes.byteLength / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
