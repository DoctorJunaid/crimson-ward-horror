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
    envIntensity: 0.95,
    dustCount: 380,
    postFx: true,
    antialias: true,
  },
  High: {
    id: 'High',
    dprCap: 1.15,
    shadowMapSize: 1024,
    flashlightShadows: true,
    overheadShadows: true,
    envIntensity: 0.95,
    dustCount: 220,
    postFx: true,
    antialias: true,
  },
  Fast: {
    id: 'Fast',
    dprCap: 0.9,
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
