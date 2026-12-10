/**
 * Deterministic seeded 3D gradient noise (Perlin-style) for trauma camera shake
 * and subtle organic weapon sway. Zero Math.random() calls in feel code.
 */
const PERM = new Uint8Array(512);

(function initPerm(seed = 0x517cc1b7) {
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  let s = seed >>> 0;
  for (let i = 255; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    const tmp = p[i];
    p[i] = p[j];
    p[j] = tmp;
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
})();

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function grad3(hash: number, x: number, y: number, z: number): number {
  const h = hash & 15;
  const u = h < 8 ? x : y;
  const v = h < 4 ? y : h === 12 || h === 14 ? x : z;
  return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

/** Returns smooth deterministic noise in [-1, 1]. */
export function noise3D(x: number, y: number, z: number): number {
  const X = Math.floor(x) & 255;
  const Y = Math.floor(y) & 255;
  const Z = Math.floor(z) & 255;

  const fx = x - Math.floor(x);
  const fy = y - Math.floor(y);
  const fz = z - Math.floor(z);

  const u = fade(fx);
  const v = fade(fy);
  const w = fade(fz);

  const A = PERM[X] + Y;
  const AA = PERM[A] + Z;
  const AB = PERM[A + 1] + Z;
  const B = PERM[X + 1] + Y;
  const BA = PERM[B] + Z;
  const BB = PERM[B + 1] + Z;

  const n = lerp(
    lerp(
      lerp(grad3(PERM[AA], fx, fy, fz), grad3(PERM[BA], fx - 1, fy, fz), u),
      lerp(grad3(PERM[AB], fx, fy - 1, fz), grad3(PERM[BB], fx - 1, fy - 1, fz), u),
      v
    ),
    lerp(
      lerp(grad3(PERM[AA + 1], fx, fy, fz - 1), grad3(PERM[BA + 1], fx - 1, fy, fz - 1), u),
      lerp(grad3(PERM[AB + 1], fx, fy - 1, fz - 1), grad3(PERM[BB + 1], fx - 1, fy - 1, fz - 1), u),
      v
    ),
    w
  );
  return Math.max(-1, Math.min(1, n));
}
