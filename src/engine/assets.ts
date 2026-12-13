import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/examples/jsm/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export interface CharacterAsset {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

export class AssetStore {
  private readonly texLoader = new THREE.TextureLoader();
  private readonly hdrLoader = new HDRLoader();
  private readonly gltfLoader = new GLTFLoader();
  private readonly baseTexCache = new Map<string, Promise<THREE.Texture>>();
  private readyPromise: Promise<void> | null = null;
  private manifestPaths: Set<string> | null = null;

  constructor(private readonly maxAnisotropy: number) {}

  private loadSharedTex(url: string, srgb: boolean): Promise<THREE.Texture> {
    let p = this.baseTexCache.get(url);
    if (!p) {
      p = this.texLoader.loadAsync(url).then((tex) => {
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = this.maxAnisotropy;
        tex.needsUpdate = true;
        return tex;
      });
      this.baseTexCache.set(url, p);
    }
    return p;
  }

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
    repeatY: number,
    usePrebakedWet = false
  ): Promise<{ diff: THREE.Texture; arm: THREE.Texture; nor: THREE.Texture }> {
    const base = `/assets/textures/${textureId}`;
    const diffName = usePrebakedWet ? 'wet_diff.webp' : 'diff.webp';
    const armName = usePrebakedWet ? 'wet_arm.webp' : 'arm.webp';
    const [baseDiff, baseArm, baseNor] = await Promise.all([
      this.loadSharedTex(`${base}/${diffName}`, true),
      this.loadSharedTex(`${base}/${armName}`, false),
      this.loadSharedTex(`${base}/nor_gl.webp`, false),
    ]);

    const cloneWithRepeat = (src: THREE.Texture): THREE.Texture => {
      const tex = src.clone();
      tex.repeat.set(repeatX, repeatY);
      tex.needsUpdate = true;
      return tex;
    };

    return {
      diff: repeatX === 1 && repeatY === 1 ? baseDiff : cloneWithRepeat(baseDiff),
      arm: repeatX === 1 && repeatY === 1 ? baseArm : cloneWithRepeat(baseArm),
      nor: repeatX === 1 && repeatY === 1 ? baseNor : cloneWithRepeat(baseNor),
    };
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
    const { diff, arm, nor } = await this.loadTextureSet(textureId, repeatX, repeatY, false);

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
    const { diff, arm, nor } = await this.loadTextureSet('concrete_floor_worn_001', 15, 11, true);

    return new THREE.MeshStandardMaterial({
      color: 0xc2c6ca,
      map: diff,
      aoMap: arm,
      aoMapIntensity: 0.95,
      roughnessMap: arm,
      metalnessMap: arm,
      roughness: 1.0,
      metalness: 1.0,
      normalMap: nor,
      normalScale: new THREE.Vector2(1.15, 1.15),
    });
  }

  async createWetCobbleMaterial(repeatX = 28, repeatY = 28): Promise<THREE.MeshStandardMaterial> {
    const { diff, arm, nor } = await this.loadTextureSet('mossy_cobblestone', repeatX, repeatY, true);

    return new THREE.MeshStandardMaterial({
      color: 0xd4d2cc,
      map: diff,
      aoMap: arm,
      aoMapIntensity: 0.95,
      roughnessMap: arm,
      metalnessMap: arm,
      roughness: 1.0,
      metalness: 0.0,
      normalMap: nor,
      normalScale: new THREE.Vector2(1.55, 1.55),
    });
  }

  /**
   * Uses offline pre-baked damp grime pools & specular contrast onto interior hospital floors
   * (zero main-thread CPU pixel baking at boot!).
   */
  async createWetInteriorFloorMaterial(
    textureId: string,
    repeatX: number,
    repeatY: number,
    options?: { color?: number; normalScale?: number; aoIntensity?: number }
  ): Promise<THREE.MeshStandardMaterial> {
    const { diff, arm, nor } = await this.loadTextureSet(textureId, repeatX, repeatY, true);

    return new THREE.MeshStandardMaterial({
      color: options?.color ?? 0x9b958b,
      map: diff,
      aoMap: arm,
      aoMapIntensity: options?.aoIntensity ?? 1.32,
      roughnessMap: arm,
      metalnessMap: arm,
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
