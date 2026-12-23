export function is3dViewableFileName(fileName: string): boolean {
  return /\.(step|stp|iges|igs|brep|stl|obj)$/i.test(fileName.trim());
}
