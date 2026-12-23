import { describe, expect, it } from 'vitest';
import { checkMatrix, readMatrix, validateMatrix } from '../quality/matrix.mjs';

describe('研发工作台业务验收用例清单', () => {
  it('validates schema, ID uniqueness, domain and role coverage, and automation files', () => {
    expect(() => readMatrix()).not.toThrow();
  });

  it('detects a duplicate scenario, a missing role cell, and an out-of-repository automation path', () => {
    const duplicate = readMatrix();
    duplicate.cases[1].id = duplicate.cases[0].id;
    expect(() => validateMatrix(duplicate)).toThrow(/重复用例/u);

    const missingRole = readMatrix();
    const anonymous = missingRole.cases.find((entry: { role: string }) => entry.role === 'anonymous');
    if (!anonymous) throw new Error('需要匿名用例夹具');
    anonymous.role = 'rd_viewer';
    expect(() => validateMatrix(missingRole)).toThrow(/缺少覆盖/u);

    const missingFile = readMatrix();
    missingFile.cases[0].automation = [{ type: 'vitest', file: '../external.test.ts' }];
    expect(() => validateMatrix(missingFile)).toThrow(/必须位于仓内/u);
  });

  it('keeps the Markdown byte-for-byte in sync with the JSON', () => {
    expect(() => checkMatrix()).not.toThrow();
  });
});
