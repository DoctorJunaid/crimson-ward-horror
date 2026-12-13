import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { computeViewportMetrics } from '../core/mobileViewport.ts';
import { PRESET_CONFIGS, type GraphicsPreset, type PresetConfig } from './presets.ts';

export type RenderBackendName = 'WebGPU' | 'WebGL2';

export interface UnifiedRenderer {
  backendName: RenderBackendName;
  isSoftwareGl: boolean;
  isMobileGpu: boolean;
  maxAnisotropy: number;
  webglRenderer: THREE.WebGLRenderer | null;
  webgpuRenderer: WebGPURenderer | null;
  getPixelRatio(): number;
  setResolutionScale(scale: number): void;
  resize(width: number, height: number): void;
  applyPreset(preset: GraphicsPreset): PresetConfig;
  precompile(scene: THREE.Scene, camera: THREE.Camera): Promise<void>;
  render(scene: THREE.Scene, camera: THREE.Camera): void;
  setExposure(exposure: number): void;
  dispose(): void;
}

function detectMobileHardware(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches ?? false;
  const touchPts = navigator.maxTouchPoints ?? 0;
  const ua = navigator.userAgent || '';
  const mobileUa = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua);
  const shortSide = Math.min(window.screen?.width || window.innerWidth, window.screen?.height || window.innerHeight);
  return mobileUa || (coarse && touchPts > 0 && shortSide <= 960);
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
  const isMobileGpu = detectMobileHardware();

  const navGpu = (
    navigator as Navigator & {
      gpu?: { requestAdapter(opts?: { powerPreference?: string }): Promise<unknown> };
    }
  ).gpu;

  // On desktop GPUs use WebGPU when available; on mobile phones (Snapdragon Adreno / Dimensity Mali)
  // prefer direct hardware-accelerated WebGL2 (ANGLE/Vulkan ES3) to avoid mobile WebGPU multi-pass
  // render-target stalls & shader pipeline hitching.
  if (navGpu && !isSoftwareGl && !isMobileGpu) {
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
        webgpu.toneMappingExposure = 1.06;
        webgpu.shadowMap.enabled = cfg.flashlightShadows || cfg.overheadShadows;
        webgpu.shadowMap.type = THREE.PCFShadowMap;

        const isGpu =
          'isWebGPUBackend' in webgpu.backend &&
          Boolean((webgpu.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend);
        const backendName: RenderBackendName = isGpu ? 'WebGPU' : 'WebGL2';
        let activePresetCfg: PresetConfig = cfg;
        let currentDpr = Math.min(window.devicePixelRatio || 1, cfg.dprCap);
        let resScale = 1.0;
        let lastCssW = canvas.clientWidth || window.innerWidth;
        let lastCssH = canvas.clientHeight || window.innerHeight;

        const syncSize = (w: number, h: number) => {
          lastCssW = w;
          lastCssH = h;
          const nativeDpr = window.devicePixelRatio || 1;
          const metrics = computeViewportMetrics(
            w,
            h,
            nativeDpr,
            activePresetCfg.dprCap,
            false
          );
          const minResFloor = resScale >= 0.99 ? Math.min(nativeDpr, 1.0) : 0.65;
          currentDpr = Math.max(
            minResFloor,
            Number((metrics.effectiveDpr * resScale).toFixed(3))
          );
          webgpu.setPixelRatio(currentDpr);
          webgpu.setSize(metrics.cssWidth, metrics.cssHeight, false);
        };

        const apply = (preset: GraphicsPreset): PresetConfig => {
          activePresetCfg = PRESET_CONFIGS[preset];
          webgpu.shadowMap.enabled =
            activePresetCfg.flashlightShadows || activePresetCfg.overheadShadows;
          syncSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
          return activePresetCfg;
        };
        apply(initialPreset);

        return {
          backendName,
          isSoftwareGl: false,
          isMobileGpu: false,
          maxAnisotropy: 16,
          webglRenderer: null,
          webgpuRenderer: webgpu,
          getPixelRatio: () => currentDpr,
          setResolutionScale(scale: number) {
            const clamped = Math.max(0.72, Math.min(1.0, scale));
            if (Math.abs(clamped - resScale) < 0.01) return;
            resScale = clamped;
            syncSize(lastCssW, lastCssH);
          },
          resize(w: number, h: number) {
            syncSize(w, h);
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
    antialias: !isSoftwareGl && !isMobileGpu && !cfg.postFx && cfg.antialias,
    powerPreference: 'high-performance',
    stencil: false,
    depth: true,
    alpha: false,
    preserveDrawingBuffer: false,
  });
  webgl.toneMapping = THREE.ACESFilmicToneMapping;
  webgl.toneMappingExposure = 1.06;
  webgl.outputColorSpace = THREE.SRGBColorSpace;
  webgl.shadowMap.enabled = !isSoftwareGl && (cfg.flashlightShadows || cfg.overheadShadows);
  webgl.shadowMap.type = isMobileGpu ? THREE.BasicShadowMap : THREE.PCFShadowMap;

  let activePresetCfg: PresetConfig = cfg;
  let currentDpr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, cfg.dprCap);
  let resScale = 1.0;
  let lastCssW = canvas.clientWidth || window.innerWidth;
  let lastCssH = canvas.clientHeight || window.innerHeight;

  const syncSize = (w: number, h: number) => {
    lastCssW = w;
    lastCssH = h;
    const nativeDpr = isSoftwareGl ? 1 : window.devicePixelRatio || 1;
    const mobileFast = isMobileGpu && activePresetCfg.id === 'Fast';
    const metrics = computeViewportMetrics(
      w,
      h,
      nativeDpr,
      isSoftwareGl ? 1 : activePresetCfg.dprCap,
      mobileFast
    );
    const minResFloor = resScale >= 0.99 ? Math.min(nativeDpr, 1.0) : 0.65;
    currentDpr = isSoftwareGl
      ? 1
      : Math.max(minResFloor, Number((metrics.effectiveDpr * resScale).toFixed(3)));
    webgl.setPixelRatio(currentDpr);
    webgl.setSize(metrics.cssWidth, metrics.cssHeight, false);
  };

  const apply = (preset: GraphicsPreset): PresetConfig => {
    activePresetCfg = PRESET_CONFIGS[preset];
    webgl.shadowMap.enabled =
      !isSoftwareGl && (activePresetCfg.flashlightShadows || activePresetCfg.overheadShadows);
    syncSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight);
    return isSoftwareGl
      ? { ...activePresetCfg, postFx: false, flashlightShadows: false, overheadShadows: false }
      : activePresetCfg;
  };
  apply(initialPreset);

  return {
    backendName: 'WebGL2',
    isSoftwareGl,
    isMobileGpu,
    maxAnisotropy: isSoftwareGl
      ? 1
      : isMobileGpu
        ? Math.min(4, webgl.capabilities.getMaxAnisotropy())
        : Math.min(16, webgl.capabilities.getMaxAnisotropy()),
    webglRenderer: webgl,
    webgpuRenderer: null,
    getPixelRatio: () => currentDpr,
    setResolutionScale(scale: number) {
      if (isSoftwareGl) return;
      const minScale = isMobileGpu ? 0.68 : 0.72;
      const clamped = Math.max(minScale, Math.min(1.0, scale));
      if (Math.abs(clamped - resScale) < 0.01) return;
      resScale = clamped;
      syncSize(lastCssW, lastCssH);
    },
    resize(w: number, h: number) {
      syncSize(w, h);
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
