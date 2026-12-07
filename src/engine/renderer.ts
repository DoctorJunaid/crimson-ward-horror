import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { PRESET_CONFIGS, type GraphicsPreset, type PresetConfig } from './presets.ts';

export type RenderBackendName = 'WebGPU' | 'WebGL2';

export interface UnifiedRenderer {
  backendName: RenderBackendName;
  maxAnisotropy: number;
  webglRenderer: THREE.WebGLRenderer | null;
  webgpuRenderer: WebGPURenderer | null;
  getPixelRatio(): number;
  resize(width: number, height: number): void;
  applyPreset(preset: GraphicsPreset): PresetConfig;
  precompile(scene: THREE.Scene, camera: THREE.Camera): Promise<void>;
  render(scene: THREE.Scene, camera: THREE.Camera): void;
  setExposure(exposure: number): void;
  dispose(): void;
}

export async function createUnifiedRenderer(
  canvas: HTMLCanvasElement,
  initialPreset: GraphicsPreset
): Promise<UnifiedRenderer> {
  const cfg = PRESET_CONFIGS[initialPreset];

  const navGpu = (
    navigator as Navigator & {
      gpu?: { requestAdapter(opts?: { powerPreference?: string }): Promise<unknown> };
    }
  ).gpu;

  if (navGpu) {
    try {
      const adapter = await navGpu.requestAdapter({
        powerPreference: 'high-performance',
      });
      if (adapter) {
        const { WebGPURenderer: WebGpuCtor } = await import('three/webgpu');
        const webgpu = new WebGpuCtor({
          canvas,
          antialias: cfg.antialias,
          powerPreference: 'high-performance',
        });
        await webgpu.init();

        webgpu.toneMapping = THREE.ACESFilmicToneMapping;
        webgpu.toneMappingExposure = 1.0;
        webgpu.shadowMap.enabled = true;
        webgpu.shadowMap.type = THREE.PCFSoftShadowMap;

        const isGpu =
          'isWebGPUBackend' in webgpu.backend &&
          Boolean((webgpu.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend);
        const backendName: RenderBackendName = isGpu ? 'WebGPU' : 'WebGL2';
        let currentDpr = Math.min(window.devicePixelRatio || 1, cfg.dprCap);

        const apply = (preset: GraphicsPreset): PresetConfig => {
          const next = PRESET_CONFIGS[preset];
          currentDpr = Math.min(window.devicePixelRatio || 1, next.dprCap);
          webgpu.setPixelRatio(currentDpr);
          webgpu.setSize(window.innerWidth, window.innerHeight, false);
          return next;
        };
        apply(initialPreset);

        return {
          backendName,
          maxAnisotropy: 8,
          webglRenderer: null,
          webgpuRenderer: webgpu,
          getPixelRatio: () => currentDpr,
          resize(w: number, h: number) {
            webgpu.setSize(w, h, false);
          },
          applyPreset: apply,
          async precompile(scene: THREE.Scene, camera: THREE.Camera) {
            await webgpu.compileAsync(scene, camera);
          },
          render(scene: THREE.Scene, camera: THREE.Camera) {
            webgpu.render(scene, camera);
          },
          setExposure(exposure: number) {
            webgpu.toneMappingExposure = exposure;
          },
          dispose() {
            webgpu.dispose();
          },
        };
      }
    } catch (err) {
      console.warn('WebGPURenderer init failed, falling back to WebGL2:', err);
    }
  }

  const webgl = new THREE.WebGLRenderer({
    canvas,
    antialias: cfg.antialias,
    powerPreference: 'high-performance',
  });
  webgl.toneMapping = THREE.ACESFilmicToneMapping;
  webgl.toneMappingExposure = 1.0;
  webgl.outputColorSpace = THREE.SRGBColorSpace;
  webgl.shadowMap.enabled = true;
  webgl.shadowMap.type = THREE.PCFSoftShadowMap;

  let currentDpr = Math.min(window.devicePixelRatio || 1, cfg.dprCap);
  const apply = (preset: GraphicsPreset): PresetConfig => {
    const next = PRESET_CONFIGS[preset];
    currentDpr = Math.min(window.devicePixelRatio || 1, next.dprCap);
    webgl.shadowMap.enabled = next.flashlightShadows || next.overheadShadows;
    webgl.setPixelRatio(currentDpr);
    webgl.setSize(window.innerWidth, window.innerHeight, false);
    return next;
  };
  apply(initialPreset);

  return {
    backendName: 'WebGL2',
    maxAnisotropy: Math.min(8, webgl.capabilities.getMaxAnisotropy()),
    webglRenderer: webgl,
    webgpuRenderer: null,
    getPixelRatio: () => currentDpr,
    resize(w: number, h: number) {
      webgl.setSize(w, h, false);
    },
    applyPreset: apply,
    async precompile(scene: THREE.Scene, camera: THREE.Camera) {
      await webgl.compileAsync(scene, camera);
    },
    render(scene: THREE.Scene, camera: THREE.Camera) {
      webgl.render(scene, camera);
    },
    setExposure(exposure: number) {
      webgl.toneMappingExposure = exposure;
    },
    dispose() {
      webgl.dispose();
    },
  };
}
