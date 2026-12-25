import { projectLines, signalLabels } from './product-lines.json';

/** An enabled entry from the shell's `platform/product_lines` dictionary. */
export interface PlatformLine {
  code: string;
  label: string;
}

/** Codes stored on insight and intel records. The platform dictionary can only rename them. */
export type SignalLine = keyof typeof signalLabels;
export const signalLineLabels: Record<SignalLine, string> = signalLabels;
export const signalLines = Object.keys(signalLabels) as [SignalLine, ...SignalLine[]];

export function signalLineLabel(code: SignalLine, lines?: readonly PlatformLine[]) {
  return lines?.find((line) => line.code === code)?.label ?? signalLabels[code];
}

// Projects store the line name, which the project schema limits to 80 characters.
export function projectLineNames(lines: readonly PlatformLine[] = []): string[] {
  const names = new Set(lines.map((line) => line.label).filter((label) => label.length <= 80));
  return names.size ? [...names] : [...projectLines];
}

export function editableProjectLines(lines?: readonly PlatformLine[], existing: string[] = []) {
  return [...new Set([...projectLineNames(lines), '公研', ...existing.map(name => name.trim()).filter(Boolean)])];
}
