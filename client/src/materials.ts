import * as THREE from 'three';
import { load, save } from './input.ts';

const gpu = (() => {
  const g = document.createElement('canvas').getContext('webgl'); if (!g) return '';
  const e = g.getExtension('WEBGL_debug_renderer_info'), s = e ? String(g.getParameter(e.UNMASKED_RENDERER_WEBGL)) : '';
  g.getExtension('WEBGL_lose_context')?.loseContext(); return s;
})();
export type Quality = 'auto' | 'min' | 'low' | 'high';
const picked = load('jf-gfx', 'auto') as Quality;
// What the browser tells about the computer. Memory is only known on https and localhost.
const cores = navigator.hardwareConcurrency || 4, memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8;
/** No graphics card at work: switched off in the browser, or missing. */
export const SOFTWARE = !gpu || /SwiftShader|llvmpipe|Basic Render|Software/i.test(gpu);
const light = matchMedia('(pointer: coarse)').matches || /Intel|Mali|Adreno|PowerVR/i.test(gpu);
/** An earlier match ran badly here, so start lighter. Forgotten after three days: maybe something else kept the computer busy. */
const struggled = Date.now() - Number(load('jf-struggled', '0')) < 3 * 864e5;
export const AUTO = !['min', 'low', 'high'].includes(picked);
/** 0 very low: old computers and little memory. 1 low: phones and graphics built into the processor. 2 high. The player can choose. */
const TIER = !AUTO ? ['min', 'low', 'high'].indexOf(picked) : SOFTWARE || (light && (cores <= 4 || memory <= 4)) || (struggled && light) ? 0 : light || cores <= 2 || memory <= 2 || struggled ? 1 : 2;
export const LOW = TIER < 2, MIN = TIER === 0;
export const struggle = () => { if (AUTO) save('jf-struggled', String(Date.now())); };

// Film look: a little more contrast, cool shadows, warm highlights. Done in the tone mapper, so it costs no extra pass.
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace('vec3 CustomToneMapping( vec3 color ) { return color; }', `
  vec3 CustomToneMapping( vec3 color ) {
    color = ACESFilmicToneMapping( color );
    float l = dot( color, vec3( .2126, .7152, .0722 ) );
    color = mix( vec3( l ), color, 1.06 );
    color = mix( color, color * color * ( 3. - 2. * color ), .22 );
    color *= mix( vec3( .94, .985, 1.07 ), vec3( 1.035, 1.0, .955 ), smoothstep( .0, .55, l ) );
    return saturate( color );
  }`);
// Haze glows towards the sun
THREE.ShaderChunk.fog_fragment = `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  vec3 haze = fogColor;
  #if defined( LAMBERT ) || defined( STANDARD )
    #if NUM_DIR_LIGHTS > 0
      haze += directionalLights[ 0 ].color * .05 * pow( max( dot( normalize( - vViewPosition ), directionalLights[ 0 ].direction ), 0. ), 5. );
    #endif
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, haze, fogFactor );
#endif`;

export interface Extra {
  /** Geometry carries baked light in aAO. */ ao?: boolean;
  /** Breaks up texture repeats with a second, larger sample. */ vary?: boolean;
  /** Rain marks and dirt running down walls. */ streak?: boolean;
  /** Snow settles on whatever faces up, 0 to 1. */ snow?: number;
  /** Instances shaded below .62 stand under a roof and get no snow. */ roof?: boolean;
  /** Alpha-tested leaves: clean edges, soft round shading, sway in the wind. */ leaf?: boolean; sway?: number;
  /** Shrink away with distance instead of popping, metres. */ fade?: number;
  /** Drawn in front of the world: first-person hands and gun. */ view?: boolean;
  /** Repaint the texture: keeps its light and dark, replaces its colour. */ dye?: THREE.Color;
  /** Uniform colour for soldiers; the part of the atlas that holds faces and eyes is left alone. */ cloth?: THREE.Color;
  /** Light of nearby lamps on something that moves. */ glow?: { value: THREE.Color };
  /** Geometry carries baked lamp light in aLamp. */ lamp?: boolean;
  /** Windows: the brightest parts of the picture give off light. */ lit?: number;
}
export const clock = { value: 0 };

export function extend<T extends THREE.Material>(m: T, x: Extra): T {
  if (MIN) x = { ...x, vary: false, streak: false }; // each is another texture read on every pixel
  m.customProgramCacheKey = () => JSON.stringify([x.ao, x.vary, x.streak, x.snow, x.roof, x.leaf, x.sway, x.fade, x.view, !!x.dye, !!x.cloth, !!x.glow, x.lamp, x.lit]);
  m.onBeforeCompile = (s) => {
    let v = s.vertexShader, f = s.fragmentShader;
    const vs = (at: string, code: string) => { v = v.replace(`#include <${at}>`, `#include <${at}>\n${code}`); };
    const fs = (at: string, code: string) => { f = f.replace(`#include <${at}>`, `#include <${at}>\n${code}`); };
    s.uniforms.uTime = clock; v = 'uniform float uTime;\n' + v;
    if (x.ao) { v = 'attribute float aAO; varying float vAO;\n' + v; vs('begin_vertex', 'vAO = aAO;'); f = 'varying float vAO;\n' + f; }
    if (x.vary) fs('map_fragment', 'diffuseColor.rgb *= .62 + .76 * dot(texture2D(map, vMapUv * .137 + .31).rgb, vec3(.33)) / max(.08, dot(textureLod(map, vMapUv, 9.).rgb, vec3(.33)));');
    if (x.streak) fs('map_fragment', 'float run = dot(texture2D(map, vec2(vMapUv.x * 1.9 + .17, vMapUv.y * .07)).rgb, vec3(.33)) / max(.08, dot(textureLod(map, vMapUv, 9.).rgb, vec3(.33))); diffuseColor.rgb *= mix(vec3(.5, .46, .42), vec3(1.04), smoothstep(.72, 1.06, run));');
    if (x.dye) { s.uniforms.uDye = { value: x.dye }; f = 'uniform vec3 uDye;\n' + f; fs('map_fragment', 'diffuseColor.rgb = mix(diffuseColor.rgb, uDye * (dot(diffuseColor.rgb, vec3(.3, .6, .1)) * 2.6 + .02), .82);'); }
    if (x.cloth) { s.uniforms.uCloth = { value: x.cloth }; f = 'uniform vec3 uCloth;\n' + f; fs('map_fragment', 'if (vMapUv.x < .5 || vMapUv.x > .75 || vMapUv.y > .5) diffuseColor.rgb *= mix(uCloth, vec3(1.), smoothstep(1.6, 2., diffuseColor.r / max(diffuseColor.g, .01)));'); }
    if (x.snow) {
      v = 'varying float vUp; varying vec3 vSn;\n' + v;
      vs('begin_vertex', `vec3 sn = normal; vec3 sp = position;
        #ifdef USE_INSTANCING
          sn = normalize(mat3(instanceMatrix) * sn); sp = (instanceMatrix * vec4(position, 1.)).xyz;
        #endif
        vUp = sn.y; vSn = sp;`);
      f = 'varying float vUp; varying vec3 vSn;\n' + f;
      f = f.replace('#include <aomap_fragment>', '#include <aomap_fragment>');
      fs('color_fragment', `float sw = smoothstep(.5, .78, vUp + sin(vSn.x * 2.1) * cos(vSn.z * 1.7) * .12 + sin(vSn.x * 7.3 + vSn.z * 5.1) * .06) ${x.ao ? '* smoothstep(.62, .8, vAO)' : x.roof ? '* smoothstep(.61, .68, vColor.r)' : ''};
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.78, .83, .9), sw * ${x.snow.toFixed(2)});`);
    }
    if (x.ao) fs('aomap_fragment', `vec3 room = pow(vec3(clamp(vAO * 1.12, 0., 1.)), vec3(1.35, 1.45, 1.6));
      reflectedLight.indirectDiffuse *= room; reflectedLight.indirectSpecular *= room; reflectedLight.directDiffuse *= .55 + .45 * vAO;`);
    if (x.glow) { s.uniforms.uGlow = x.glow; f = 'uniform vec3 uGlow;\n' + f; fs('lights_fragment_end', 'reflectedLight.indirectDiffuse += diffuseColor.rgb * uGlow;'); }
    if (x.lamp) { v = 'attribute vec3 aLamp; varying vec3 vLamp;\n' + v; vs('begin_vertex', 'vLamp = aLamp;'); f = 'varying vec3 vLamp;\n' + f; fs('aomap_fragment', 'reflectedLight.indirectDiffuse += diffuseColor.rgb * vLamp;'); }
    if (x.lit) fs('emissivemap_fragment', `totalEmissiveRadiance += sampledDiffuseColor.rgb * smoothstep(.42, .7, max(sampledDiffuseColor.r, sampledDiffuseColor.b)) * ${x.lit.toFixed(2)};`);
    if (x.leaf) {
      f = f.replace('#include <alphatest_fragment>', `
        vec2 px = vMapUv * vec2(textureSize(map, 0)); float lod = max(0., .5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px)))));
        diffuseColor.rgb /= max(sampledDiffuseColor.a, .02); diffuseColor.a *= 1. + lod * .3;
        #include <alphatest_fragment>`);
      f = f.replace('#include <normal_fragment_begin>', 'vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;');
    }
    if (x.sway) vs('begin_vertex', `vec3 ip = vec3(instanceMatrix[3]); float gust = sin(uTime * 1.6 + ip.x * .3 + ip.z * .4 + position.y * .5) + .4 * sin(uTime * 3.7 + position.x * 2. + ip.x);
      transformed.x += gust * ${x.sway.toFixed(3)} * max(position.y, 0.); transformed.z += gust * ${(x.sway * 0.6).toFixed(3)} * max(position.y, 0.);`);
    if (x.fade) vs('begin_vertex', `transformed *= 1. - smoothstep(${(x.fade * 0.7).toFixed(1)}, ${x.fade.toFixed(1)}, distance(vec3(instanceMatrix[3]).xz, cameraPosition.xz)); transformed *= smoothstep(.6, 2.2, distance(vec3(instanceMatrix[3]), cameraPosition));`);
    if (x.view) vs('project_vertex', 'gl_Position.z = (gl_Position.z + gl_Position.w) * .03 - gl_Position.w;');
    s.vertexShader = v; s.fragmentShader = f;
  };
  return m;
}

/** Full PBR on real GPUs, cheap diffuse shading on weak ones. */
export function surface(o: THREE.MeshStandardMaterialParameters, x: Extra = {}): THREE.MeshStandardMaterial | THREE.MeshLambertMaterial {
  if (!LOW) return extend(new THREE.MeshStandardMaterial(o), x);
  const { roughness: _r, metalness: _m, ...rest } = o;
  return extend(new THREE.MeshLambertMaterial(rest), x);
}
