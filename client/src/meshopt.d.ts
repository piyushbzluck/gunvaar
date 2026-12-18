declare module 'three/examples/jsm/libs/meshopt_simplifier.module.js' {
  export const MeshoptSimplifier: { ready: Promise<void>; simplify(index: Uint32Array, positions: Float32Array, stride: number, count: number, error: number, flags?: string[]): [Uint32Array, number] };
}
