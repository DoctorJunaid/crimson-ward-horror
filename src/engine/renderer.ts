import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { PRESET_CONFIGS, type GraphicsPreset, type PresetConfig } from './presets.ts';

export type RenderBackendName = 'WebGPU' | 'WebGL2';

export interface UnifiedRenderer {
  backendName: RenderBackendName;
  isSoftwareGl: boolean;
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

function detectSoftwareGl(): boolean {
  try {
    const probe = document.createElement('canvas').getContext('webgl2');
    if (!probe) return true;
    const ext = probe.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
    const gpu = String(probe.getParameter(param) ?? '');
    probe.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export async function createUnifiedRenderer(
  canvas: HTMLCanvasElement,
  initialPreset: GraphicsPreset
): Promise<UnifiedRenderer> {
  const cfg = PRESET_CONFIGS[initialPreset];
  const isSoftwareGl = detectSoftwareGl();

  const navGpu = (
    navigator as Navigator & {
      gpu?: { requestAdapter(opts?: { powerPreference?: string }): Promise<unknown> };
    }
  ).gpu;

  if (navGpu && !isSoftwareGl) {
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
        webgpu.toneMappingExposure = 0.86;
        webgpu.shadowMap.enabled = true;
        webgpu.shadowMap.type = THREE.PCFShadowMap;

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
          isSoftwareGl: false,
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
    antialias: !isSoftwareGl && cfg.antialias,
    powerPreference: 'high-performance',
  });
  webgl.toneMapping = THREE.ACESFilmicToneMapping;
  webgl.toneMappingExposure = 0.86;
  webgl.outputColorSpace = THREE.SRGBColorSpace;
  webgl.shadowMap.enabled = !isSoftwareGl;
  webgl.shadowMap.type = THREE.PCFShadowMap;

  let currentDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, cfg.dprCap);
  const apply = (preset: GraphicsPreset): PresetConfig => {
    const next = PRESET_CONFIGS[preset];
    currentDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, next.dprCap);
    webgl.shadowMap.enabled = !isSoftwareGl && (next.flashlightShadows || next.overheadShadows);
    webgl.setPixelRatio(currentDpr);
    webgl.setSize(window.innerWidth, window.innerHeight, false);
    return isSoftwareGl
      ? { ...next, postFx: false, flashlightShadows: false, overheadShadows: false }
      : next;
  };
  apply(initialPreset);

  return {
    backendName: 'WebGL2',
    isSoftwareGl,
    maxAnisotropy: isSoftwareGl ? 1 : Math.min(8, webgl.capabilities.getMaxAnisotropy()),
    webglRenderer: webgl,
    webgpuRenderer: null,
    getPixelRatio: () => currentDpr,
    resize(w: number, h: number) {
      webgl.setSize(w, h, false);
    },
    applyPreset: apply,
    async precompile(scene: THREE.Scene, camera: THREE.Camera) {
      if (!isSoftwareGl) {
        await webgl.compileAsync(scene, camera);
      }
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
