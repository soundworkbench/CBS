export const MiB = 1024 * 1024;
export const dxfLimit = 10 * MiB;
export type PreviewMode = 'file' | 'list' | 'board' | 'structure';
export type PreviewEntry = { name: string; size: number; directory: boolean; layer?: string };
export type Board = { top: string; bottom: string };
export type Structure = { pages: { name: string; refs: string[] }[]; streams: number; truncated: boolean };

export function previewKind(name: string) {
  if (/\.(zip|rar)$/i.test(name)) return 'archive';
  if (/\.dsn$/i.test(name)) return 'structure';
  if (/\.dxf$/i.test(name)) return 'dxf';
  if (/\.(png|jpe?g|webp|gif|bmp)$/i.test(name)) return 'image';
  if (/\.(step|stp|iges|igs|brep|obj|stl)$/i.test(name)) return 'model';
  if (/\.pdf$/i.test(name)) return 'pdf';
  return null;
}
