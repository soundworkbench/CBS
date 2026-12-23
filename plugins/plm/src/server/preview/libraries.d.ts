declare module 'whats-that-gerber' {
  export default function identify(names: string[]): Record<string, { side: string | null; type: string | null }>;
}
declare module 'pcb-stackup' {
  type Side = { svg: string; viewBox: number[] };
  export default function stackup(layers: { filename: string; gerber: string }[], options: { id: string; outlineGapFill?: number }):
    Promise<{ top: Side; bottom: Side }>;
}
declare module 'node-unrar-js/dist/js/unrar.wasm' {
  const binary: Uint8Array;
  export default binary;
}
