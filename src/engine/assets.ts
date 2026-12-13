import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export interface CharacterAsset {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

function hash2D(ix: number, iy: number, period: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function tileableValueNoise(u: number, v: number, freq: number): number {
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

function bakeWetConcreteMaps(
  diffImg: CanvasImageSource,
  armImg: CanvasImageSource,
  maxAnisotropy: number
): { diffTex: THREE.CanvasTexture; armTex: THREE.CanvasTexture } {
  const size = 1024;

  const diffCanvas = document.createElement('canvas');
  diffCanvas.width = size;
  diffCanvas.height = size;
  const dctx = diffCanvas.getContext('2d')!;
  dctx.drawImage(diffImg, 0, 0, size, size);
  const diffPixels = dctx.getImageData(0, 0, size, size);

  const armCanvas = document.createElement('canvas');
  armCanvas.width = size;
  armCanvas.height = size;
  const actx = armCanvas.getContext('2d')!;
  actx.drawImage(armImg, 0, 0, size, size);
  const armPixels = actx.getImageData(0, 0, size, size);

  const dd = diffPixels.data;
  const ad = armPixels.data;
  for (let py = 0; py < size; py++) {
    const v = py / size;
    for (let px = 0; px < size; px++) {
      const u = px / size;
      // Seamless 3-octave FBM noise for organic irregular concrete puddles
      const fbm =
        tileableValueNoise(u, v, 3) * 0.58 +
        tileableValueNoise(u, v, 6) * 0.28 +
        tileableValueNoise(u, v, 12) * 0.14;
      // Smooth shoreline transition around 0.61 threshold (realistic damp patches, no dark ink ovals)
      const t = Math.max(0, Math.min(1, (fbm - 0.56) / 0.12));
      const wet = t * t * (3 - 2 * t);
      if (wet > 0.01) {
        const i = (py * size + px) * 4;
        const dark = 1.0 - wet * 0.20;
        dd[i] = Math.round(dd[i] * dark);
        dd[i + 1] = Math.round(dd[i + 1] * dark);
        dd[i + 2] = Math.round(dd[i + 2] * dark);

        // Mirror-smooth roughness (~13/255 = 0.05) inside puddles for crisp HDR reflections
        ad[i + 1] = Math.round(ad[i + 1] * (1.0 - wet) + 13 * wet);
        ad[i + 2] = Math.min(255, Math.round(ad[i + 2] + 22 * wet));
      }
    }
  }
  dctx.putImageData(diffPixels, 0, 0);
  actx.putImageData(armPixels, 0, 0);

  const diffTex = new THREE.CanvasTexture(diffCanvas);
  diffTex.colorSpace = THREE.SRGBColorSpace;
  const armTex = new THREE.CanvasTexture(armCanvas);
  armTex.colorSpace = THREE.NoColorSpace;

  for (const tex of [diffTex, armTex]) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(7.5, 5.5);
    tex.anisotropy = maxAnisotropy;
    tex.needsUpdate = true;
  }
  return { diffTex, armTex };
}

export class AssetStore {
  private readonly texLoader = new THREE.TextureLoader();
  private readonly hdrLoader = new HDRLoader();
  private readonly gltfLoader = new GLTFLoader();
  private readyPromise: Promise<void> | null = null;
  private manifestPaths: Set<string> | null = null;

  constructor(private readonly maxAnisotropy: number) {}

  private async ensureReady(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = (async () => {
        await MeshoptDecoder.ready;
        this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);
        try {
          const res = await fetch('/assets/manifest.json');
          if (res.ok) {
            const data = (await res.json()) as { entries?: Array<{ path?: string }> };
            const set = new Set<string>();
            for (const entry of data.entries ?? []) {
              if (entry.path) {
                const rel = entry.path.replace(/^\/+/, '').replace(/^assets\//, '');
                set.add(`/assets/${rel}`);
              }
            }
            this.manifestPaths = set;
          }
        } catch {
          // Proceed without manifest gating if offline
        }
      })();
    }
    return this.readyPromise;
  }

  async loadHdri(path: string): Promise<THREE.DataTexture> {
    const url = path.startsWith('/') || path.startsWith('http') ? path : `/assets/hdri/${path}`;
    const tex = await this.hdrLoader.loadAsync(url);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.needsUpdate = true;
    return tex;
  }

  async loadTexture(path: string, srgb = true): Promise<THREE.Texture> {
    const tex = await this.texLoader.loadAsync(path);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = this.maxAnisotropy;
    tex.needsUpdate = true;
    return tex;
  }

  private async loadTextureSet(
    textureId: string,
    repeatX: number,
    repeatY: number
  ): Promise<{ diff: THREE.Texture; arm: THREE.Texture; nor: THREE.Texture }> {
    const base = `/assets/textures/${textureId}`;
    const [diff, arm, nor] = await Promise.all([
      this.texLoader.loadAsync(`${base}/diff.webp`),
      this.texLoader.loadAsync(`${base}/arm.webp`),
      this.texLoader.loadAsync(`${base}/nor_gl.webp`),
    ]);

    diff.colorSpace = THREE.SRGBColorSpace;
    arm.colorSpace = THREE.NoColorSpace;
    nor.colorSpace = THREE.NoColorSpace;

    for (const tex of [diff, arm, nor]) {
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repeatX, repeatY);
      tex.anisotropy = this.maxAnisotropy;
      tex.needsUpdate = true;
    }

    return { diff, arm, nor };
  }

  async loadPbrMaterial(
    textureId: string,
    repeatX: number,
    repeatY: number,
    options?: {
      roughness?: number;
      metalness?: number;
      normalScale?: number;
      aoIntensity?: number;
      color?: number;
    }
  ): Promise<THREE.MeshStandardMaterial> {
    const { diff, arm, nor } = await this.loadTextureSet(textureId, repeatX, repeatY);

    return new THREE.MeshStandardMaterial({
      color: options?.color ?? 0xffffff,
      map: diff,
      aoMap: arm,
      aoMapIntensity: options?.aoIntensity ?? 0.9,
      roughnessMap: arm,
      metalnessMap: arm,
      roughness: options?.roughness ?? 1.0,
      metalness: options?.metalness ?? 0.0,
      normalMap: nor,
      normalScale: new THREE.Vector2(
        options?.normalScale ?? 1.0,
        options?.normalScale ?? 1.0
      ),
    });
  }

  async createWetConcreteFloorMaterial(): Promise<THREE.MeshStandardMaterial> {
    const { diff, arm, nor } = await this.loadTextureSet('concrete_floor_worn_001', 15, 11);
    const { diffTex, armTex } = bakeWetConcreteMaps(
      diff.image as CanvasImageSource,
      arm.image as CanvasImageSource,
      this.maxAnisotropy
    );
    diff.dispose();
    arm.dispose();

    return new THREE.MeshStandardMaterial({
      color: 0xc2c6ca,
      map: diffTex,
      aoMap: armTex,
      aoMapIntensity: 0.95,
      roughnessMap: armTex,
      metalnessMap: armTex,
      roughness: 1.0,
      metalness: 1.0,
      normalMap: nor,
      normalScale: new THREE.Vector2(1.15, 1.15),
    });
  }

  async createWetCobbleMaterial(repeatX = 28, repeatY = 28): Promise<THREE.MeshStandardMaterial> {
    const { diff, arm, nor } = await this.loadTextureSet('mossy_cobblestone', repeatX, repeatY);
    const { diffTex, armTex } = bakeWetConcreteMaps(
      diff.image as CanvasImageSource,
      arm.image as CanvasImageSource,
      this.maxAnisotropy
    );
    diff.dispose();
    arm.dispose();

    for (const tex of [diffTex, armTex, nor]) {
      tex.repeat.set(repeatX, repeatY);
      tex.needsUpdate = true;
    }

    return new THREE.MeshStandardMaterial({
      color: 0xd4d2cc,
      map: diffTex,
      aoMap: armTex,
      aoMapIntensity: 0.95,
      roughnessMap: armTex,
      metalnessMap: armTex,
      roughness: 1.0,
      metalness: 0.0,
      normalMap: nor,
      normalScale: new THREE.Vector2(1.55, 1.55),
    });
  }

  /**
   * Bakes damp grime pools & specular contrast onto interior hospital floors
   * (linoleum hallways, surgery/morgue tiles) for realistic Evil Within light grazing.
   */
  async createWetInteriorFloorMaterial(
    textureId: string,
    repeatX: number,
    repeatY: number,
    options?: { color?: number; normalScale?: number; aoIntensity?: number }
  ): Promise<THREE.MeshStandardMaterial> {
    const { diff, arm, nor } = await this.loadTextureSet(textureId, repeatX, repeatY);
    const { diffTex, armTex } = bakeWetConcreteMaps(
      diff.image as CanvasImageSource,
      arm.image as CanvasImageSource,
      this.maxAnisotropy
    );
    diff.dispose();
    arm.dispose();

    for (const tex of [diffTex, armTex, nor]) {
      tex.repeat.set(repeatX, repeatY);
      tex.needsUpdate = true;
    }

    return new THREE.MeshStandardMaterial({
      color: options?.color ?? 0x9b958b,
      map: diffTex,
      aoMap: armTex,
      aoMapIntensity: options?.aoIntensity ?? 1.32,
      roughnessMap: armTex,
      metalnessMap: armTex,
      roughness: 0.96,
      metalness: 0.04,
      normalMap: nor,
      normalScale: new THREE.Vector2(options?.normalScale ?? 1.9, options?.normalScale ?? 1.9),
    });
  }

  async loadProp(filename: string): Promise<THREE.Group> {
    await this.ensureReady();
    const gltf = await this.gltfLoader.loadAsync(`/assets/props/${filename}`);
    const root = gltf.scene;
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        if (obj.geometry && obj.geometry.attributes.uv) {
          if (!obj.geometry.attributes.uv1) {
            obj.geometry.setAttribute('uv1', obj.geometry.attributes.uv);
          }
          if (!obj.geometry.attributes.uv2) {
            obj.geometry.setAttribute('uv2', obj.geometry.attributes.uv);
          }
        }
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (mat instanceof THREE.MeshPhysicalMaterial && mat.transmission > 0) {
            mat.transmission = 0;
            mat.transparent = true;
            mat.opacity = 0.38;
            mat.roughness = 0.08;
            mat.depthWrite = false;
            if (filename.includes('lantern') || filename.includes('chandelier')) {
              mat.emissive.setHex(0xffa042);
              mat.emissiveIntensity = 1.65;
              mat.opacity = 0.72;
            }
            mat.needsUpdate = true;
          }
        }
      }
    });
    return root;
  }

  async loadCharacter(filename: string): Promise<CharacterAsset> {
    await this.ensureReady();
    const gltf = await this.gltfLoader.loadAsync(`/assets/characters/${filename}`);
    gltf.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    return {
      scene: gltf.scene,
      animations: gltf.animations,
    };
  }

  async tryLoadCharacter(filename: string): Promise<CharacterAsset | null> {
    const asset = await this.loadGlbAsset(`/assets/characters/${filename}`);
    if (!asset) return null;
    asset.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
      }
    });
    return asset;
  }

  async loadGlbAsset(url: string): Promise<CharacterAsset | null> {
    await this.ensureReady();
    if (this.manifestPaths && !this.manifestPaths.has(url)) {
      return null;
    }
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      if (buf.byteLength < 12) return null;
      const magic = new DataView(buf).getUint32(0, true);
      if (magic !== 0x46546c67) {
        // Not a binary GLB ('glTF' magic) — e.g. SPA HTML fallback
        return null;
      }
      const gltf = await this.gltfLoader.parseAsync(buf, '');
      return {
        scene: gltf.scene,
        animations: gltf.animations,
      };
    } catch {
      return null;
    }
  }

  async tryLoadOptionalModel(url: string): Promise<THREE.Group | null> {
    const asset = await this.loadGlbAsset(url);
    return asset ? asset.scene : null;
  }
}
