import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

/** The last touch: crisper edges, darker corners, a little film grain and colour fringe at the edge of the picture. Runs after tone mapping. */
const GRADE = {
  uniforms: { tDiffuse: { value: null as THREE.Texture | null }, texel: { value: new THREE.Vector2() }, time: { value: 0 }, calm: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform vec2 texel; uniform float time, calm; varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + time) * 43758.5453); }
    void main() {
      vec2 c = vUv - .5; float r2 = dot(c, c);
      vec2 fringe = c * r2 * .0045;
      vec3 col = vec3(texture2D(tDiffuse, vUv + fringe).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - fringe).b);
      vec3 blur = (texture2D(tDiffuse, vUv + vec2(texel.x, 0.)).rgb + texture2D(tDiffuse, vUv - vec2(texel.x, 0.)).rgb + texture2D(tDiffuse, vUv + vec2(0., texel.y)).rgb + texture2D(tDiffuse, vUv - vec2(0., texel.y)).rgb) * .25;
      col += clamp(col - blur, -.08, .08) * 1.1; // sharpen
      col *= 1. - smoothstep(.12, .62, r2) * (.34 + calm * .2); // vignette
      col += (hash(vUv * 1.7e3) - .5) * .012; // grain
      gl_FragColor = vec4(clamp(col, 0., 1.), 1.);
    }`,
};

/** Before the glow: a stray NaN or huge value from a particle would smear into black or white blocks that blink, so wipe those out. */
const CLEAN = {
  uniforms: { tDiffuse: { value: null as THREE.Texture | null } },
  vertexShader: GRADE.vertexShader,
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
    void main() { vec4 c = texture2D(tDiffuse, vUv); if (any(isnan(c)) || any(isinf(c))) c = vec4(0., 0., 0., 1.); gl_FragColor = vec4(clamp(c.rgb, 0., 4.), 1.); }`,
};

export class Post {
  private composer: EffectComposer; private bloom: UnrealBloomPass; private grade: ShaderPass;
  constructor(private renderer: THREE.WebGLRenderer, scene: THREE.Scene, private camera: THREE.PerspectiveCamera) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const target = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.composer.addPass(new RenderPass(scene, camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.13, 0.45, 0.98); // only the very bright: sun glints, lamps, windows, muzzle flash
    this.composer.addPass(new ShaderPass(CLEAN));
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GRADE); this.composer.addPass(this.grade);
  }
  resize(ratio: number) {
    const w = innerWidth, h = innerHeight; this.composer.setPixelRatio(ratio); this.composer.setSize(w, h);
    this.grade.uniforms.texel.value.set(1 / (w * ratio), 1 / (h * ratio));
  }
  /** calm: looking through a scope, so darken the edges a little more. */
  render(dt: number, calm: number) { this.grade.uniforms.time.value = (this.grade.uniforms.time.value + dt * 1.5) % 100; this.grade.uniforms.calm.value = calm; this.composer.render(dt); }
  dispose() { this.composer.dispose(); }
}
