/**
 * Pure mobile viewport, aspect-ratio, GPU pixel-budget, and PUBG-style touch math.
 * Decoupled from DOM/Three.js so it can be unit-tested deterministically.
 */

export interface ViewportMetrics {
  cssWidth: number;
  cssHeight: number;
  aspect: number;
  effectiveDpr: number;
  bufferWidth: number;
  bufferHeight: number;
  isLandscape: boolean;
}

/**
 * Computes distortion-free viewport dimensions and a mobile-friendly GPU pixel budget.
 * - Always matches the exact CSS canvas aspect ratio so 3D geometry is never stretched/squished.
 * - On mobile GPUs (Snapdragon Adreno / Dimensity Mali) in Fast mode, caps total shaded pixels
 *   around ~580K (roughly crisp 720p widescreen) so 3D survival horror holds a smooth 60 FPS
 *   without overheating or choking high-DPR (2.75x–3.5x) phone screens.
 */
export function computeViewportMetrics(
  rawWidth: number,
  rawHeight: number,
  devicePixelRatio: number,
  presetDprCap: number,
  isMobileFast: boolean
): ViewportMetrics {
  const cssWidth = Math.max(1, Math.round(rawWidth));
  const cssHeight = Math.max(1, Math.round(rawHeight));
  const aspect = cssWidth / cssHeight;
  const safeDpr = Math.max(0.5, Math.min(4, devicePixelRatio || 1));

  let effectiveDpr = Math.min(safeDpr, presetDprCap);
  if (isMobileFast) {
    // Crisp HD mobile budget (~1.35M px, ~1550x870) while preventing 3x+ phone screens from over-shading 4K
    const maxPixels = 1_350_000;
    const rawPixels = cssWidth * cssHeight * effectiveDpr * effectiveDpr;
    if (rawPixels > maxPixels) {
      effectiveDpr = Math.sqrt(maxPixels / Math.max(1, cssWidth * cssHeight));
    }
    const minCrispDpr = Math.min(safeDpr, Math.max(1.0, Math.min(1.25, presetDprCap)));
    effectiveDpr = Math.max(minCrispDpr, Math.min(presetDprCap, effectiveDpr));
  }

  return {
    cssWidth,
    cssHeight,
    aspect,
    effectiveDpr,
    bufferWidth: Math.max(1, Math.round(cssWidth * effectiveDpr)),
    bufferHeight: Math.max(1, Math.round(cssHeight * effectiveDpr)),
    isLandscape: cssWidth >= cssHeight,
  };
}

export interface JoystickOutput {
  forward: number;
  strafe: number;
  sprinting: boolean;
  knobX: number;
  knobY: number;
  magnitude: number;
}

/**
 * PUBG Mobile-style responsive analog joystick math:
 * - Low 6% deadzone for instant micro-positioning in corridors
 * - Smooth power curve (1.18) gives precise slow stealth creep at small tilt and snappy full stride
 * - Pushing forward past 78% within a generous cone engages auto-sprint smoothly
 */
export function computeMobileJoystickAxes(
  dx: number,
  dy: number,
  maxRadius: number
): JoystickOutput {
  const safeMax = Math.max(12, maxRadius);
  const dist = Math.hypot(dx, dy);
  const clamped = Math.min(safeMax, dist);
  const ang = Math.atan2(dy, dx);
  const knobX = Math.cos(ang) * clamped;
  const knobY = Math.sin(ang) * clamped;
  const norm = clamped / safeMax;

  if (norm < 0.06) {
    return { forward: 0, strafe: 0, sprinting: false, knobX, knobY, magnitude: 0 };
  }

  // Remap [0.06..1] -> [0..1] with slight precision curve
  const remapped = Math.min(1, (norm - 0.06) / 0.94);
  const curved = Math.pow(remapped, 1.15);
  const dirX = Math.cos(ang);
  const dirY = Math.sin(ang);

  // Boost diagonal dominance slightly so circular thumb movement still reaches full forward/strafe speed
  const strafe = Math.max(-1, Math.min(1, dirX * curved * 1.08));
  const forward = Math.max(-1, Math.min(1, -dirY * curved * 1.08));
  const sprinting = forward > 0.78 && Math.abs(strafe) < 0.62;

  return { forward, strafe, sprinting, knobX, knobY, magnitude: curved };
}

/**
 * Viewport-normalized touch camera look with subtle PUBG-style velocity acceleration:
 * - Slow thumb drags stay crisp and surgical for headshots
 * - Fast thumb swipes accelerate smoothly so 180-degree corridor turns take a single swipe
 */
export function computeMobileTouchLookDelta(
  dx: number,
  dy: number,
  viewportWidth: number
): { outDx: number; outDy: number } {
  const refWidth = Math.max(320, viewportWidth || 844);
  // Normalize swipe distance to a reference 844px landscape phone width
  const widthScale = 844 / refWidth;
  const speed = Math.hypot(dx, dy);
  // Gentle velocity boost from 1.0x (micro aim) up to 1.65x (fast 180° flick)
  const accel = 1.0 + Math.min(0.65, Math.max(0, (speed - 3.5) * 0.022));
  const baseGainX = 1.85 * widthScale * accel;
  const baseGainY = 1.48 * widthScale * accel;

  return {
    outDx: Math.max(-190, Math.min(190, dx * baseGainX)),
    outDy: Math.max(-160, Math.min(160, dy * baseGainY)),
  };
}

/**
 * Returns true when a mobile touch player is holding the phone upright (portrait)
 * and should be prompted to rotate / enter fullscreen landscape.
 */
export function shouldShowRotatePrompt(
  isTouchMode: boolean,
  viewportWidth: number,
  viewportHeight: number,
  dismissedByUser: boolean
): boolean {
  if (!isTouchMode || dismissedByUser) return false;
  return viewportHeight > viewportWidth * 1.06;
}
