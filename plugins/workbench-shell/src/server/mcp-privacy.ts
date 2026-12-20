const sensitiveField = /password|passwd|secret|token|api[_ -]?key|cookie|authorization|private[_ -]?key/i;
const patterns = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/gi,
  /\bBearer\s+[^\s"',;]+/gi,
  /swb_mcp_[a-f0-9]{16}\.[\w-]+|\beyJ[\w-]+\.[\w-]+\.[\w-]+/gi,
  /\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AKIA)[\w-]{10,}/g,
  /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu,
  /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)|\+\d(?:[- ().]*\d){7,14}\b/g,
  /(?:\/(?:home|srv|Users|root|opt|var|private|etc|tmp|usr|mnt|app|data)\/|[a-z]:[\\/])[^\s"'<>]+/gi,
];

export function redactText(value: string) {
  return patterns.reduce((text, pattern) => text.replace(pattern, '[redacted]'), value);
}

export function redactMcpResult(value: unknown, depth = 0): unknown {
  if (depth > 48) return '[redacted]';
  if (typeof value === 'string') return redactText(value);
  if (typeof value === 'bigint') return String(value);
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(item => redactMcpResult(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !sensitiveField.test(key) && key !== 'toJSON')
      .map(([key, item]) => [redactText(key), redactMcpResult(item, depth + 1)]));
  }
  return typeof value === 'number' || typeof value === 'boolean' ? value : null;
}
