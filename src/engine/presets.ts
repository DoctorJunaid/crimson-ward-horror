export type GraphicsPreset = 'Photoreal' | 'High' | 'Fast';

export interface PresetConfig {
  id: GraphicsPreset;
  dprCap: number;
  shadowMapSize: number;
  flashlightShadows: boolean;
  overheadShadows: boolean;
  envIntensity: number;
  dustCount: number;
  postFx: boolean;
  antialias: boolean;
}

export const PRESET_CONFIGS: Record<GraphicsPreset, PresetConfig> = {
  Photoreal: {
    id: 'Photoreal',
    dprCap: 1.5,
    shadowMapSize: 1024,
    flashlightShadows: true,
    overheadShadows: true,
    envIntensity: 0.78,
    dustCount: 420,
    postFx: true,
    antialias: true,
  },
  High: {
    id: 'High',
    dprCap: 1.0,
    shadowMapSize: 512,
    flashlightShadows: true,
    overheadShadows: true,
    envIntensity: 0.92,
    dustCount: 220,
    postFx: true,
    antialias: true,
  },
  Fast: {
    id: 'Fast',
    dprCap: 0.85,
    shadowMapSize: 512,
    flashlightShadows: false,
    overheadShadows: false,
    envIntensity: 0.95,
    dustCount: 80,
    postFx: false,
    antialias: false,
  },
};

export function detectInitialPreset(): GraphicsPreset {
  return 'High';
}
