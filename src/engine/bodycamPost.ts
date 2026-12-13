import * as THREE from 'three';

const VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform float uTime;
  uniform float uExposureSpike;
  uniform float uDamageFlash;
  uniform float uShockwave;
  uniform float uSuppression;
  uniform float uLowHp;
  uniform float uBloodDrops;
  uniform float uDistortion;
  uniform float uGrain;
  uniform float uAspect;
  uniform vec2 uTexelSize;
  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec3 acesFilm(vec3 x) {
    float a = 2.51;
    float b = 0.03;
    float c = 2.43;
    float d = 0.59;
    float e = 0.14;
    return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
  }

  float screenDroplets(vec2 uv, float edgeFactor) {
    if (uBloodDrops < 0.01) return 0.0;
    vec2 grid = vec2(14.0 * uAspect, 11.0);
    vec2 id = floor(uv * grid);
    vec2 f = fract(uv * grid) - 0.5;
    float rnd = hash12(id);
    if (rnd < 0.55) return 0.0;
    vec2 center = vec2((rnd - 0.72) * 0.35, -fract(uTime * (0.04 + rnd * 0.04) + rnd) * 0.35);
    float d = length(vec2(f.x - center.x, (f.y - center.y) * 0.78));
    float rad = 0.09 + 0.09 * fract(rnd * 17.3);
    return smoothstep(rad, rad * 0.45, d) * smoothstep(0.28, 1.05, edgeFactor) * uBloodDrops;
  }

  void main() {
    vec2 centered = vUv * 2.0 - 1.0;
    vec2 aspectCentered = vec2(centered.x * uAspect, centered.y);
    float r2 = dot(aspectCentered, aspectCentered);
    float r = sqrt(r2);

    // Tunable Axon barrel distortion + blast shockwave ripple + edge blood droplet refraction
    float wave = sin(r * 18.0 - uTime * 36.0) * exp(-r * 2.2) * uShockwave * 0.016;
    float barrel = 1.0 + (0.036 * uDistortion) * r2 + wave;
    vec2 warpedUv = (centered * barrel) * 0.5 + 0.5;

    if (warpedUv.x < 0.0 || warpedUv.x > 1.0 || warpedUv.y < 0.0 || warpedUv.y > 1.0) {
      gl_FragColor = vec4(0.01, 0.01, 0.012, 1.0);
      return;
    }

    float drop = screenDroplets(vUv, r2);
    vec2 refrUv = clamp(warpedUv + centered * drop * 0.018, 0.001, 0.999);

    // Crisp subtle chromatic aberration (skip extra taps when negligible)
    float caScale = 0.0007 * uDistortion * r2 + uShockwave * 0.0028 + uSuppression * 0.0020 * r2;
    vec3 hdr;
    if (caScale < 0.00015) {
      hdr = texture2D(tDiffuse, refrUv).rgb;
    } else {
      vec2 caOffset = centered * caScale;
      float red = texture2D(tDiffuse, clamp(refrUv + caOffset, 0.001, 0.999)).r;
      float green = texture2D(tDiffuse, refrUv).g;
      float blue = texture2D(tDiffuse, clamp(refrUv - caOffset, 0.001, 0.999)).b;
      hdr = vec3(red, green, blue);
    }

    // Contrast-Adaptive Sharpening (CAS-style clamped unsharp restore to counteract bilinear warp blur)
    vec3 nTap = texture2D(tDiffuse, clamp(refrUv + vec2(0.0, uTexelSize.y), 0.001, 0.999)).rgb;
    vec3 sTap = texture2D(tDiffuse, clamp(refrUv - vec2(0.0, uTexelSize.y), 0.001, 0.999)).rgb;
    vec3 eTap = texture2D(tDiffuse, clamp(refrUv + vec2(uTexelSize.x, 0.0), 0.001, 0.999)).rgb;
    vec3 wTap = texture2D(tDiffuse, clamp(refrUv - vec2(uTexelSize.x, 0.0), 0.001, 0.999)).rgb;
    vec3 avgNbr = (nTap + sTap + eTap + wTap) * 0.25;
    vec3 detail = clamp(hdr - avgNbr, vec3(-0.22), vec3(0.22));
    hdr = max(vec3(0.0), hdr + detail * 0.48);

    // Suppression directional blur tap on perimeter
    if (uSuppression > 0.02) {
      vec2 supTap = centered * 0.006 * uSuppression * smoothstep(0.2, 1.2, r2);
      vec3 blurred = (texture2D(tDiffuse, clamp(refrUv + supTap, 0.001, 0.999)).rgb +
                      texture2D(tDiffuse, clamp(refrUv - supTap, 0.001, 0.999)).rgb) * 0.5;
      hdr = mix(hdr, blurred, 0.45 * uSuppression);
    }

    // Reuse already-fetched CAS taps for bright-pass bloom (saves 4 extra texture fetches per pixel)
    vec3 lumaW = vec3(0.2126, 0.7152, 0.0722);
    vec3 bloom = hdr * max(0.0, dot(hdr, lumaW) - 0.98)
               + nTap * max(0.0, dot(nTap, lumaW) - 0.98)
               + sTap * max(0.0, dot(sTap, lumaW) - 0.98)
               + eTap * max(0.0, dot(eTap, lumaW) - 0.98)
               + wTap * max(0.0, dot(wTap, lumaW) - 0.98);
    hdr += bloom * (0.16 * 0.22);
    // Calibrated to match Fast preset ACESFilmic exposure without crushing shadows
    hdr *= (1.28 + uExposureSpike * 0.42);

    vec3 mapped = acesFilm(hdr);
    mapped = pow(max(mapped, vec3(0.0)), vec3(1.0 / 2.2));
    float luma = dot(mapped, vec3(0.299, 0.587, 0.114));

    // Balanced survival-horror grade: crisp midnight shadows + warm tungsten highlights + wet crimson
    float crimsonDom = clamp((mapped.r - max(mapped.g, mapped.b)) * 3.2, 0.0, 1.0);
    vec3 coldShadow = mapped * vec3(0.92, 0.96, 1.04);
    vec3 warmHighlight = mapped * vec3(1.05, 0.98, 0.88);
    vec3 graded = mix(coldShadow, warmHighlight, smoothstep(0.18, 0.72, luma));
    mapped = mix(mapped, graded, 0.50 * (1.0 - crimsonDom * 0.7));

    // Subtle horror desaturation (protecting wet crimson blood tones)
    float desatAmt = clamp(0.14 + uLowHp * 0.46 + uSuppression * 0.28, 0.0, 0.72) * (1.0 - crimsonDom * 0.75);
    mapped = mix(mapped, vec3(luma), desatAmt);

    // Subtle peripheral vignette (keeps High & Photoreal clear and readable, never dim)
    float vig = smoothstep(1.75 - uSuppression * 0.28, 0.45, r2);
    mapped *= mix(0.78 - uLowHp * 0.22, 1.0, vig);

    // Wet arterial droplets tint on lens
    mapped = mix(mapped, vec3(0.46, 0.03, 0.03), clamp(drop * 0.82, 0.0, 0.82));

    // Fine 35mm horror grain
    float grain = (hash12(gl_FragCoord.xy + fract(uTime * 19.37) * 512.0) - 0.5) * 0.024 * uGrain;
    mapped += grain;

    // Arterial crimson vignette pulse on claw injury / critical HP
    float pulse = uLowHp * (0.28 + 0.18 * sin(uTime * 8.5));
    float edgeMask = smoothstep(0.30, 1.30, r2) * max(uDamageFlash, pulse);
    mapped = mix(mapped, vec3(0.68, 0.03, 0.03), clamp(edgeMask * 0.74, 0.0, 0.82));

    gl_FragColor = vec4(clamp(mapped, 0.0, 1.0), 1.0);
  }
`;

export class BodycamPostPipeline {
  private target: THREE.WebGLRenderTarget;
  private readonly postScene = new THREE.Scene();
  private readonly postCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly material: THREE.ShaderMaterial;
  private readonly _bufSize = new THREE.Vector2();

  constructor(private readonly renderer: THREE.WebGLRenderer, isMobileGpu = false) {
    renderer.getDrawingBufferSize(this._bufSize);
    const pw = Math.max(1, this._bufSize.x);
    const ph = Math.max(1, this._bufSize.y);

    this.target = new THREE.WebGLRenderTarget(pw, ph, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      samples: isMobileGpu ? 0 : renderer.capabilities.isWebGL2 ? 2 : 0,
    });

    const geo = new THREE.PlaneGeometry(2, 2);
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: this.target.texture },
        uTime: { value: 0 },
        uExposureSpike: { value: 0 },
        uDamageFlash: { value: 0 },
        uShockwave: { value: 0 },
        uSuppression: { value: 0 },
        uLowHp: { value: 0 },
        uBloodDrops: { value: 0 },
        uDistortion: { value: 1.0 },
        uGrain: { value: 1.0 },
        uAspect: { value: window.innerWidth / Math.max(1, window.innerHeight) },
        uTexelSize: { value: new THREE.Vector2(1 / pw, 1 / ph) },
      },
    });
    const quad = new THREE.Mesh(geo, this.material);
    quad.frustumCulled = false;
    this.postScene.add(quad);
  }

  setMsaaSamples(samples: number): void {
    const clamped = this.renderer.capabilities.isWebGL2 ? Math.max(0, Math.min(4, samples | 0)) : 0;
    if (this.target.samples === clamped) return;
    this.target.samples = clamped;
    this.target.dispose();
  }

  resize(width: number, height: number, dpr: number): void {
    this.renderer.getDrawingBufferSize(this._bufSize);
    const pw = Math.max(1, this._bufSize.x || Math.floor(width * dpr));
    const ph = Math.max(1, this._bufSize.y || Math.floor(height * dpr));
    this.target.setSize(pw, ph);
    this.material.uniforms.uAspect.value = width / Math.max(1, height);
    (this.material.uniforms.uTexelSize.value as THREE.Vector2).set(1 / pw, 1 / ph);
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
    const prevToneMapping = this.renderer.toneMapping;
    const prevOutput = this.renderer.outputColorSpace;

    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.setRenderTarget(this.target);
    this.renderer.clear();
    this.renderer.render(scene, camera);

    this.material.uniforms.uTime.value = timeSec;
    this.material.uniforms.uExposureSpike.value = exposureSpike;
    this.material.uniforms.uDamageFlash.value = damageFlash;
    this.material.uniforms.uShockwave.value = shockwave;
    this.material.uniforms.uSuppression.value = suppression;
    this.material.uniforms.uLowHp.value = lowHp;
    this.material.uniforms.uBloodDrops.value = bloodDrops;
    this.material.uniforms.uDistortion.value = distortion;
    this.material.uniforms.uGrain.value = grain;

    this.renderer.setRenderTarget(null);
    this.renderer.render(this.postScene, this.postCamera);

    this.renderer.toneMapping = prevToneMapping;
    this.renderer.outputColorSpace = prevOutput;
  }

  precompile(): void {
    this.renderer.compile(this.postScene, this.postCamera);
  }

  dispose(): void {
    this.target.dispose();
    this.material.dispose();
  }
}
