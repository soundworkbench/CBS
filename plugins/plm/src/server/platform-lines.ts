import type { Database } from '@nocobase/database';
import { productLines } from '../../../workbench-shell/src/shared/platform-config';
import type { PlatformLine } from '../shared/product-lines';
import { CANONICAL_PRODUCT_LINES, type CanonicalProductLineCode } from '../shared/product-workbench/canonical-lines';

/**
 * Enabled lines in display order. Empty when the shell table is missing or has no usable
 * lines, so callers keep their defaults. Do not call inside a transaction: a missing table
 * would abort it on PostgreSQL.
 */
export async function readPlatformLines(db: Database): Promise<PlatformLine[]> {
  try {
    const [rows] = await db.sequelize.query(
      "SELECT payload FROM wb_platform_configs WHERE namespace = 'platform' AND module = 'product_lines'");
    const payload: unknown = (rows as { payload?: unknown }[])[0]?.payload;
    const { items } = productLines.parse(typeof payload === 'string' ? JSON.parse(payload) : payload);
    return items.filter((item) => item.enabled).sort((a, b) => a.order - b.order)
      .map(({ code, label }) => ({ code, label }));
  } catch {
    return [];
  }
}

// Match only L1 to L5. Codes such as IM can name a planning division that spans several lines.
export function canonicalLineNames(lines: readonly PlatformLine[]) {
  const names = new Map(CANONICAL_PRODUCT_LINES.map(({ code, displayName }) =>
    [code, lines.find((line) => line.code === code)?.label ?? displayName]));
  return {
    name: (code: CanonicalProductLineCode) => names.get(code)!,
    code: (name: string) => CANONICAL_PRODUCT_LINES.find((line) => names.get(line.code) === name)?.code,
  };
}
