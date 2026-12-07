import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BUDGET_BYTES = 45 * 1024 * 1024;

async function walk(dir) {
  const out = [];
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walk(full)));
    } else if (entry.isFile()) {
      const stat = await fs.stat(full);
      out.push({ path: full, bytes: stat.size });
    }
  }
  return out;
}

function fmtBytes(bytes) {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(bytes / 1024).toFixed(1)} KB`;
}

async function summarizeDir(label, targetDir) {
  const files = await walk(targetDir);
  if (files.length === 0) {
    console.log(`${label}: not present`);
    return 0;
  }

  const buckets = new Map();
  let total = 0;

  for (const f of files) {
    const rel = path.relative(targetDir, f.path);
    const cat = rel.split(path.sep)[0] || 'root';
    buckets.set(cat, (buckets.get(cat) ?? 0) + f.bytes);
    total += f.bytes;
  }

  console.log(`\n=== ${label} ===`);
  for (const [cat, bytes] of [...buckets.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${cat.padEnd(16)} ${fmtBytes(bytes).padStart(10)}`);
  }
  console.log(`  ${'TOTAL'.padEnd(16)} ${fmtBytes(total).padStart(10)} / 45.00 MB`);
  return total;
}

async function main() {
  const assetsBytes = await summarizeDir('public/assets', path.join(ROOT, 'public', 'assets'));
  const distBytes = await summarizeDir('dist', path.join(ROOT, 'dist'));

  const checked = distBytes > 0 ? distBytes : assetsBytes;
  if (checked === 0) {
    console.error('No assets found in public/assets or dist.');
    process.exit(1);
  }
  if (assetsBytes > BUDGET_BYTES || distBytes > BUDGET_BYTES) {
    console.error(`ERROR: Payload exceeds 45 MB budget (${fmtBytes(Math.max(assetsBytes, distBytes))})`);
    process.exit(1);
  }
  console.log('\nBudget check PASSED (< 45 MB).');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
