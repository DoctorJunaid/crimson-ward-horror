import * as THREE from 'three';
import { PostProcessing, type WebGPURenderer } from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  mix,
  pass,
  pow,
  sin,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';

/**
 * WebGPU TSL Bodycam Post-Processing Pipeline matching BodycamPostPipeline features:
 * Barrel distortion, radial CA, exposure spike, ACES/Filmic grading, suppression vignette,
 * low-HP desaturation, crimson damage/droplet tinting.
 */
export class WebGpuBodycamPostPipeline {
  private readonly post: PostProcessing;
  private readonly uTime = uniform(0);
  private readonly uExposureSpike = uniform(0);
  private readonly uDamageFlash = uniform(0);
  private readonly uShockwave = uniform(0);
  private readonly uSuppression = uniform(0);
  private readonly uLowHp = uniform(0);
  private readonly uBloodDrops = uniform(0);
  private readonly uDistortion = uniform(1);
  private readonly uGrain = uniform(1);
  private readonly uAspect = uniform(window.innerWidth / Math.max(1, window.innerHeight));
  private readonly uTexelSize = uniform(
    new THREE.Vector2(
      1 / Math.max(1, Math.floor(window.innerWidth * (window.devicePixelRatio || 1))),
      1 / Math.max(1, Math.floor(window.innerHeight * (window.devicePixelRatio || 1)))
    )
  );
  private failed = false;

  constructor(
    private readonly renderer: WebGPURenderer,
    scene: THREE.Scene,
    camera: THREE.Camera
  ) {
    this.post = new PostProcessing(renderer);
    // Prevent WebGPU PostProcessing from double-tonemapping & double-gamma-darkening our graded sRGB output
    this.post.outputColorTransform = false;
    const scenePass = pass(scene, camera);
    scenePass.setResolutionScale(1);

    const screenUv = uv();
    const centered = screenUv.mul(2.0).sub(1.0);
    const aspectCentered = vec2(centered.x.mul(this.uAspect), centered.y);
    const r2 = dot(aspectCentered, aspectCentered);
    const r = r2.sqrt();

    const wave = sin(r.mul(18.0).sub(this.uTime.mul(36.0)))
      .mul(r.negate().mul(2.2).exp())
      .mul(this.uShockwave)
      .mul(0.014);
    const barrel = float(1.0).add(float(0.036).mul(this.uDistortion).mul(r2)).add(wave);
    const warpedUv = clamp(centered.mul(barrel).mul(0.5).add(0.5), 0.001, 0.999);

    const caOffset = centered.mul(
      float(0.0007)
        .mul(this.uDistortion)
        .mul(r2)
        .add(this.uShockwave.mul(0.0028))
        .add(this.uSuppression.mul(0.0020).mul(r2))
    );

    const tex = scenePass.getTextureNode('output');
    const colR = tex.sample(clamp(warpedUv.add(caOffset), 0.001, 0.999)).r;
    const colG = tex.sample(warpedUv).g;
    const colB = tex.sample(clamp(warpedUv.sub(caOffset), 0.001, 0.999)).b;
    const baseHdr = vec3(colR, colG, colB);

    // 5-tap Contrast-Adaptive Sharpening to eliminate barrel-warp bilinear softening on WebGPU
    const nTap = tex.sample(clamp(warpedUv.add(vec2(0.0, this.uTexelSize.y)), 0.001, 0.999)).rgb;
    const sTap = tex.sample(clamp(warpedUv.sub(vec2(0.0, this.uTexelSize.y)), 0.001, 0.999)).rgb;
    const eTap = tex.sample(clamp(warpedUv.add(vec2(this.uTexelSize.x, 0.0)), 0.001, 0.999)).rgb;
    const wTap = tex.sample(clamp(warpedUv.sub(vec2(this.uTexelSize.x, 0.0)), 0.001, 0.999)).rgb;
    const avgNbr = nTap.add(sTap).add(eTap).add(wTap).mul(0.25);
    const detail = clamp(baseHdr.sub(avgNbr), vec3(-0.22), vec3(0.22));
    const sharpHdr = baseHdr.add(detail.mul(0.48)).max(vec3(0.0));
    const hdr = sharpHdr.mul(float(1.28).add(this.uExposureSpike.mul(0.42)));

    // ACES Filmic curve + single sRGB gamma transform matching WebGL2 and Fast preset luminance
    const acesNum = hdr.mul(hdr.mul(2.51).add(0.03));
    const acesDen = hdr.mul(hdr.mul(2.43).add(0.59)).add(0.14);
    const mapped0 = pow(clamp(acesNum.div(acesDen), 0.0, 1.0), vec3(1.0 / 2.2));
    const luma = dot(mapped0, vec3(0.299, 0.587, 0.114));
    const coldShadow = mapped0.mul(vec3(0.92, 0.96, 1.04));
    const warmHighlight = mapped0.mul(vec3(1.05, 0.98, 0.88));
    const graded = mix(mapped0, mix(coldShadow, warmHighlight, smoothstep(0.18, 0.72, luma)), float(0.50));
    const desatAmt = clamp(float(0.14).add(this.uLowHp.mul(0.46)).add(this.uSuppression.mul(0.28)), 0.0, 0.72);
    const mapped1 = mix(graded, vec3(luma), desatAmt);

    const vig = smoothstep(float(1.75).sub(this.uSuppression.mul(0.28)), float(0.45), r2);
    const mapped2 = mapped1.mul(mix(float(0.78).sub(this.uLowHp.mul(0.22)), float(1.0), vig));

    // Edge damage/blood pulse
    const pulse = this.uLowHp.mul(float(0.28).add(sin(this.uTime.mul(8.5)).mul(0.16)));
    const edgeStrength = this.uDamageFlash.max(pulse).max(this.uBloodDrops.mul(0.55));
    const edgeMask = smoothstep(float(0.3), float(1.3), r2).mul(edgeStrength);
    const finalCol = mix(mapped2, vec3(0.68, 0.03, 0.03), clamp(edgeMask.mul(0.74), 0.0, 0.82));

    this.post.outputNode = vec4(clamp(finalCol, 0.0, 1.0), 1.0);
  }

  resize(width: number, height: number, dpr: number): void {
    const pw = Math.max(1, Math.floor(width * dpr));
    const ph = Math.max(1, Math.floor(height * dpr));
    this.uAspect.value = width / Math.max(1, height);
    this.uTexelSize.value.set(1 / pw, 1 / ph);
  }

  render(
    scene: THREE.Scene,
    camera: THREE.Camera,
    timeSec: number,
    exposureSpike: number,
    damageFlash: number,
    shockwave: number,
    suppression = 0,
    lowHp = 0,
    bloodDrops = 0,
    distortion = 1.0,
    grain = 1.0
  ): void {
    if (this.failed) {
      this.renderer.toneMappingExposure = 1.0 + exposureSpike * 0.65;
      this.renderer.render(scene, camera);
      return;
    }

    this.uTime.value = timeSec;
    this.uExposureSpike.value = exposureSpike;
    this.uDamageFlash.value = damageFlash;
    this.uShockwave.value = shockwave;
    this.uSuppression.value = suppression;
    this.uLowHp.value = lowHp;
    this.uBloodDrops.value = bloodDrops;
    this.uDistortion.value = distortion;
    this.uGrain.value = grain;

    try {
      this.post.render();
    } catch {
      this.failed = true;
      this.renderer.render(scene, camera);
    }
  }

  dispose(): void {
    this.post.dispose();
  }
}
