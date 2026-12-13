import { PGlite, type Transaction } from '@electric-sql/pglite';
import type { Database } from '@nocobase/database';
import { describe, expect, it } from 'vitest';
import { searchCompanyParts } from '../src/server/part-selector/company-search';
import { engineeringValue, externalParameters } from '../src/server/part-selector/projection';
import { matchesCatalogFilters, parseOperatingTemperatureRange } from '../src/shared/part-selector';

const ranges = [
  ['-40 - +105°C', 105],
  ['-40 - 105°C', 105],
  ['-40-+105°C', 105],
  ['-20 - +50 ℃', 50],
  ['-40 ~ +105°C', 105],
  ['-40 to +105°C', 105],
  ['-40--20°C', -20],
  ['-40 – −20 °C', -20],
  ['-40 - +185°F', 85],
] as const;

describe('catalog operating temperature', () => {
  it.each(ranges)('projects %s and reads its signed upper endpoint', (raw, maximum) => {
    expect(engineeringValue('operating_temperature', raw)).toBe(raw);
    expect(parseOperatingTemperatureRange(raw)).toBe(maximum);
    const parameters = externalParameters([['Operating Temperature Range', raw]]);
    expect(matchesCatalogFilters({ parameters, packageCode: '', lifecycle: '' }, { minTemp: 85 }))
      .toBe(maximum >= 85);
  });

  it('rejects unrelated suffixes and never reads a minimum-only value as a maximum', () => {
    expect(engineeringValue('operating_temperature', '-40 - +105°C 实采单价 300')).toBe('');
    expect(parseOperatingTemperatureRange('-40 - +105°C extra')).toBeUndefined();
    expect(matchesCatalogFilters({
      parameters: [{ key: 'temp_min_c', label: '最低工作温度', value: '90°C' }],
      packageCode: '', lifecycle: '',
    }, { minTemp: 85 })).toBe(false);
  });

  it('counts one matching PostgreSQL row for either separator with a NULL numeric value', async () => {
    const pg = new PGlite();
    try {
      await pg.exec(`
        CREATE TABLE rd_plm_parts (
          sap_code varchar PRIMARY KEY, name text, spec text, mfr_brand text, mpn text,
          package_spec text, lifecycle text, category text, eng_category text,
          preferred_grade text, reuse_grade text, product_type text
        );
        CREATE TABLE rd_plm_part_params (
          sap_code varchar, category_code text, param_key text, raw_display_value text,
          numeric_base_value numeric, unit text
        );
        CREATE TABLE rd_plm_bom_rows (
          sap_code varchar, parent_material varchar, product_id varchar, child_material varchar, diff_type text
        );
        INSERT INTO rd_plm_parts (sap_code, name, package_spec, lifecycle)
        VALUES ('QA-TEMP-HYPHEN', '温区核验一', '0603', '已发布'),
               ('QA-TEMP-TILDE', '温区核验二', '0603', '已发布'),
               ('QA-TEMP-LOW', '温区核验三', '0603', '已发布');
        INSERT INTO rd_plm_part_params VALUES
          ('QA-TEMP-HYPHEN', 'fixture', 'operating_temperature', '-40 - +105°C', NULL, '°C'),
          ('QA-TEMP-TILDE', 'fixture', 'operating_temperature', '-40 ~ +105°C', NULL, '°C'),
          ('QA-TEMP-LOW', 'fixture', 'operating_temperature', '-20 - +50 ℃', NULL, '°C');
      `);
      const db = {
        sequelize: {
          transaction: (fn: (tx: Transaction) => Promise<unknown>) => pg.transaction(fn),
          query: async (sql: string, { bind = {}, transaction }: {
            bind?: Record<string, unknown>; transaction?: Transaction;
          } = {}) => {
            const names: string[] = [];
            const statement = sql.replace(/\$([a-z][\w]*)/gi, (_, key: string) => {
              if (!names.includes(key)) names.push(key);
              return `$${names.indexOf(key) + 1}`;
            });
            const result = await (transaction ?? pg).query(statement, names.map((name) => bind[name]));
            return [result.rows];
          },
        },
      } as unknown as Database;
      const filters = { packageCode: '0603', activeOnly: true, minTemp: 85 };
      for (const [code, raw] of [['QA-TEMP-HYPHEN', '-40 - +105°C'], ['QA-TEMP-TILDE', '-40 ~ +105°C']] as const) {
        const result = await searchCompanyParts(db, code, filters);
        expect(result.companyTotal).toBe(1);
        expect(result.company.map(({ sapCode, parameters }) => [sapCode, parameters[0]?.value])).toEqual([[code, raw]]);
        expect(externalParameters([['Operating Temperature Range', raw]])
          .filter((parameter) => matchesCatalogFilters({
            parameters: [parameter], packageCode: '0603', lifecycle: 'Active',
          }, filters))).toHaveLength(result.companyTotal);
      }
      expect((await searchCompanyParts(db, 'QA-TEMP-LOW', filters)).companyTotal).toBe(0);
      expect((await searchCompanyParts(db, 'QA-TEMP', filters)).companyTotal).toBe(2);
    } finally {
      await pg.close();
    }
  }, 15000);
});
