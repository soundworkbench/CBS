/**
 * 目标分两档：达标目标用于对账、预算和费用包；挑战目标用于激励，不对账、不进预算。
 * 各单元的目标由负责人填在本单元“三年目标”表的“达标”行和“挑战”行里。
 */
export type TargetTier = '达标' | '挑战';
export const TARGET_TIERS: readonly TargetTier[] = ['达标', '挑战'];

/** 三年目标表在各类单元里的位置：板块、表序号、两行的行键，以及第 1、2、3 年所在的列键。 */
export const TIER_TABLES = {
  company: { section: '2.1', table: 0, rows: { 达标: 't0', 挑战: 't1' }, columns: ['2', '3', '4'] },
  product_line: { section: '3.1', table: 0, rows: { 达标: 't0', 挑战: 't1' }, columns: ['2', '4', '6'] },
  sales: { section: '2.1', table: 0, rows: { 达标: 't0', 挑战: 't1' }, columns: ['2', '4', '6'] },
} as const;
export type TierScope = keyof typeof TIER_TABLES;
export const isTierScope = (value: string): value is TierScope => value in TIER_TABLES;

const factors: Record<string, number> = { '万元': 1, '万': 1, '亿元': 10000, '亿': 10000, '元': 0.0001 };

export function targetAmountInWan(value: number, unit: string): number | null {
  const amount = value * (Object.hasOwn(factors, unit) ? factors[unit] : NaN);
  if (!Number.isFinite(amount)) return null;
  return Math.abs(amount) < Number.MAX_SAFE_INTEGER ? Math.round(amount * 1e6) / 1e6 : amount;
}

/** 把“31,200”“31200 万元”“3.12 亿元”这类文本读成万元数；读不出来返回 null（未填）。 */
export function parseTargetAmount(text: unknown): number | null {
  if (typeof text !== 'string') return null;
  const match = /^(\d+(?:\.\d+)?)(万元|万|亿元|亿|元)?$/.exec(text.replace(/[\s,， ]/g, ''));
  if (!match) return null;
  return targetAmountInWan(Number(match[1]), match[2] ?? '万元');
}

export type TierYears = { 达标: (number | null)[]; 挑战: (number | null)[] };
type StoredCellLike = { v?: string; src?: string };
type StoredRowLike = { key: string; deleted?: boolean; cells?: Record<string, StoredCellLike> };

/** 从三年目标表读取两档目标。概览可在指定档位读取尚未确认的助理预填值。 */
export function readTierYears(rows: StoredRowLike[] | null | undefined, scope: TierScope, confirmed: boolean, includePrefillFor?: TargetTier | true): TierYears {
  const layout = TIER_TABLES[scope];
  const read = (tier: TargetTier) => {
    const row = (rows ?? []).find(item => item.key === layout.rows[tier] && !item.deleted);
    return layout.columns.map(column => {
      const cell = row?.cells?.[column];
      return cell && (cell.src !== 'assistant' || confirmed || (includePrefillFor === true || tier === includePrefillFor)) ? parseTargetAmount(cell.v) : null;
    });
  };
  return { 达标: read('达标'), 挑战: read('挑战') };
}
